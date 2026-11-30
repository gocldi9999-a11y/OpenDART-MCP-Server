// 공공데이터포털(data.go.kr) 금융위원회 OpenAPI 클라이언트
// https://apis.data.go.kr/1160100/{서비스경로}/{오퍼레이션}?serviceKey=...&resultType=json
import { fetchText, mapLimit, requireEnvKey, SourceError } from "./http";

const BASE = "https://apis.data.go.kr/1160100";
const SRC = "공공데이터포털(금융위원회)";
const PAGE = 1000;
export const FSC_MAX_ROWS = 30000;

// 확인된 서비스(2026-11 기준, V2 오퍼레이션은 이름 끝에 _V2)
export const FSC_SERVICES = {
  stockPrice: { path: "GetStockSecuritiesInfoService_V2", op: "getStockPriceInfo_V2", name: "주식시세정보" },
  krxListed: { path: "GetKrxListedInfoService_V2", op: "getItemInfo_V2", name: "KRX상장종목정보" },
  corpOutline: { path: "service/GetCorpBasicInfoService_V2", op: "getCorpOutline_V2", name: "기업기본정보(기업개요)" },
  finSummary: { path: "service/GetFinaStatInfoService_V2", op: "getSummFinaStat_V2", name: "기업재무정보(요약재무제표)" },
  bondBasic: { path: "GetBondIssuInfoService_V2", op: "getBondBasiInfo_V2", name: "채권기본정보" },
} as const;

type Item = Record<string, unknown>;

function parseError(text: string): string | null {
  const auth = text.match(/<returnAuthMsg>([^<]+)<\/returnAuthMsg>/)?.[1];
  const reason = text.match(/<returnReasonCode>([^<]+)<\/returnReasonCode>/)?.[1];
  if (auth || reason) return `${auth ?? "ERROR"} (code ${reason ?? "?"})`;
  return null;
}

async function fscPage(
  servicePath: string,
  operation: string,
  params: Record<string, string>,
  pageNo: number,
  numOfRows: number
): Promise<{ total: number; items: Item[] }> {
  const url = new URL(`${BASE}/${servicePath}/${operation}`);
  url.searchParams.set("serviceKey", requireEnvKey("DATA_GO_KR_API_KEY"));
  url.searchParams.set("resultType", "json");
  url.searchParams.set("numOfRows", String(numOfRows));
  url.searchParams.set("pageNo", String(pageNo));
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, v);

  const { status, text } = await fetchText(url.toString(), SRC, { timeout: 25000 });
  const xmlErr = parseError(text);
  if (xmlErr) throw new SourceError(SRC, `${servicePath}/${operation}: ${xmlErr}`);
  if (status >= 400) {
    throw new SourceError(
      SRC,
      `${servicePath}/${operation}: HTTP ${status}. 오퍼레이션 이름·활용신청 상태를 확인하세요. ${text.slice(0, 200)}`
    );
  }
  let j: { response?: { header?: { resultCode?: string; resultMsg?: string }; body?: Record<string, unknown> } };
  try {
    j = JSON.parse(text);
  } catch {
    throw new SourceError(SRC, `JSON 아님(HTTP ${status}): ${text.slice(0, 200)}`);
  }
  const header = j.response?.header;
  if (header?.resultCode && header.resultCode !== "00") {
    throw new SourceError(SRC, `${header.resultCode}: ${header.resultMsg}`);
  }
  const body = j.response?.body || {};
  const raw = (body.items as { item?: Item[] | Item } | string | undefined) ?? undefined;
  let items: Item[] = [];
  if (raw && typeof raw === "object" && raw.item) items = Array.isArray(raw.item) ? raw.item : [raw.item];
  return { total: Number(body.totalCount || 0), items };
}

// 모든 페이지 수집(최대 maxRows)
export async function fscQuery(
  servicePath: string,
  operation: string,
  params: Record<string, string>,
  maxRows = FSC_MAX_ROWS
): Promise<{ total: number; items: Item[]; truncated: boolean }> {
  if (!/^[A-Za-z0-9_]+(\/[A-Za-z0-9_]+)?$/.test(servicePath) || !/^[A-Za-z0-9_]+$/.test(operation)) {
    throw new SourceError(SRC, "서비스 경로/오퍼레이션 이름 형식이 올바르지 않습니다.");
  }
  const cap = Math.min(maxRows, FSC_MAX_ROWS);
  const size = Math.min(PAGE, cap);
  const first = await fscPage(servicePath, operation, params, 1, size);
  const items = [...first.items];
  const target = Math.min(first.total, cap);
  const pages: number[] = [];
  for (let p = 2; (p - 1) * size < target; p++) pages.push(p);
  const rest = await mapLimit(pages, 4, (p) => fscPage(servicePath, operation, params, p, size));
  for (const r of rest) items.push(...r.items);
  return { total: first.total, items: items.slice(0, cap), truncated: first.total > cap };
}

// 기준일(basDt) 스냅샷형 API에서 최근 영업일 데이터를 찾는다.
export async function latestBasDt(
  servicePath: string,
  operation: string,
  params: Record<string, string>,
  lookbackDays = 12
): Promise<string | null> {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  for (let d = 0; d <= lookbackDays; d++) {
    const t = new Date(now.getTime() - d * 86400000);
    const basDt = t.toISOString().slice(0, 10).replace(/-/g, "");
    const r = await fscPage(servicePath, operation, { ...params, basDt }, 1, 1);
    if (r.total > 0) return basDt;
  }
  return null;
}
