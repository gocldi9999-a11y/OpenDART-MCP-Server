// 금융감독원 금융통계정보시스템(FISIS) OpenAPI 클라이언트
// https://fisis.fss.or.kr/openapi/{서비스}.json?auth=...&lang=kr
import { fetchText, requireEnvKey, SourceError } from "./http";

const BASE = "https://fisis.fss.or.kr/openapi";
const SRC = "FISIS";

export interface FisisResult {
  total: number;
  list: Record<string, string>[];
  description?: { column_id: string; column_nm: string }[];
  unit?: string;
  date_of_settlement?: string;
}

async function fisisCall(service: string, params: Record<string, string | undefined>): Promise<FisisResult> {
  const url = new URL(`${BASE}/${service}.json`);
  url.searchParams.set("auth", requireEnvKey("FISIS_API_KEY"));
  url.searchParams.set("lang", "kr");
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const { status, text } = await fetchText(url.toString(), SRC);
  let j: { result?: Record<string, unknown> };
  try {
    j = JSON.parse(text);
  } catch {
    throw new SourceError(SRC, `JSON 아님(HTTP ${status}): ${text.slice(0, 200)}`);
  }
  const r = j.result;
  if (!r) throw new SourceError(SRC, `예상치 못한 응답: ${text.slice(0, 200)}`);
  const code = String(r.err_cd ?? "");
  if (code !== "000") {
    // 데이터 없음 계열은 빈 결과로
    if (/없|no data/i.test(String(r.err_msg ?? ""))) return { total: 0, list: [] };
    throw new SourceError(SRC, `${code}: ${r.err_msg}`);
  }
  return {
    total: Number(r.total_count || 0),
    list: (r.list as Record<string, string>[]) || [],
    description: r.description as FisisResult["description"],
    unit: r.unit as string | undefined,
    date_of_settlement: r.date_of_settlement as string | undefined,
  };
}

// 권역별 금융회사 목록 (partDiv: H=생명보험, I=손해보험 등)
export async function fisisCompanies(partDiv: string) {
  return fisisCall("companySearch", { partDiv });
}

// 통계표 목록 (lrgDiv: 권역 대분류, smlDiv: 중분류 선택)
export async function fisisStatList(lrgDiv: string, smlDiv?: string) {
  return fisisCall("statisticsListSearch", { lrgDiv, smlDiv });
}

// 통계 값 조회 (회사 1곳 × 통계표 1개 × 기간)
export async function fisisStatInfo(p: {
  financeCd: string;
  listNo: string;
  term: string; // Y=연, H=반기, Q=분기 (통계표마다 지원 주기 다름)
  startBaseMm: string; // YYYYMM
  endBaseMm: string; // YYYYMM
  accountCd?: string;
}) {
  return fisisCall("statisticsInfoSearch", {
    financeCd: p.financeCd,
    listNo: p.listNo,
    term: p.term,
    startBaseMm: p.startBaseMm,
    endBaseMm: p.endBaseMm,
    accountCd: p.accountCd,
  });
}
