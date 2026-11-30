// 한국은행 경제통계시스템(ECOS) OpenAPI 클라이언트
// https://ecos.bok.or.kr/api/{서비스}/{인증키}/json/kr/{시작}/{끝}/...
import { fetchText, requireEnvKey, SourceError } from "./http";

const BASE = "https://ecos.bok.or.kr/api";
const SRC = "ECOS";
const PAGE = 10000;
const MAX_ROWS = 200000;

type EcosRow = Record<string, string | null>;

async function ecosCall(service: string, segments: string[]): Promise<{ total: number; rows: EcosRow[] }> {
  const key = requireEnvKey("ECOS_API_KEY");
  const url = `${BASE}/${service}/${encodeURIComponent(key)}/json/kr/${segments.map((s) => encodeURIComponent(s)).join("/")}`;
  const { status, text } = await fetchText(url, SRC);
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text);
  } catch {
    throw new SourceError(SRC, `JSON 아님(HTTP ${status}): ${text.slice(0, 200)}`);
  }
  const result = j["RESULT"] as { CODE?: string; MESSAGE?: string } | undefined;
  if (result) {
    if (result.CODE === "INFO-200") return { total: 0, rows: [] }; // 해당 데이터 없음
    throw new SourceError(SRC, `${result.CODE}: ${result.MESSAGE}`);
  }
  const body = j[service] as { list_total_count?: number; row?: EcosRow[] } | undefined;
  if (!body) throw new SourceError(SRC, `예상치 못한 응답: ${text.slice(0, 200)}`);
  return { total: Number(body.list_total_count || 0), rows: body.row || [] };
}

async function ecosAll(service: string, tail: string[]): Promise<EcosRow[]> {
  const first = await ecosCall(service, ["1", String(PAGE), ...tail]);
  const rows = [...first.rows];
  const total = Math.min(first.total, MAX_ROWS);
  for (let start = PAGE + 1; start <= total; start += PAGE) {
    const end = Math.min(start + PAGE - 1, total);
    const page = await ecosCall(service, [String(start), String(end), ...tail]);
    rows.push(...page.rows);
  }
  return rows;
}

// ---- 통계표 목록 (인스턴스 메모리 캐시) ----
let tableCache: { at: number; rows: EcosRow[] } | null = null;
export async function ecosTableList(): Promise<EcosRow[]> {
  if (tableCache && Date.now() - tableCache.at < 6 * 3600 * 1000) return tableCache.rows;
  const rows = await ecosAll("StatisticTableList", []);
  tableCache = { at: Date.now(), rows };
  return rows;
}

export async function ecosItemList(statCode: string): Promise<EcosRow[]> {
  return ecosAll("StatisticItemList", [statCode]);
}

export async function ecosKeyStatistics(): Promise<EcosRow[]> {
  return ecosAll("KeyStatisticList", []);
}

export interface SeriesSpec {
  item1?: string;
  item2?: string;
  item3?: string;
  item4?: string;
  label?: string;
}

// 통계 조회. 항목코드를 비우면 표의 모든 항목을 받는다.
export async function ecosSearch(
  statCode: string,
  cycle: string,
  start: string,
  end: string,
  spec: SeriesSpec
): Promise<EcosRow[]> {
  const items = [spec.item1, spec.item2, spec.item3, spec.item4].map((x) => (x && x.trim()) || "?");
  while (items.length && items[items.length - 1] === "?") items.pop();
  return ecosAll("StatisticSearch", [statCode, cycle, start, end, ...items]);
}

export function seriesLabel(r: EcosRow): string {
  return [r.ITEM_NAME1, r.ITEM_NAME2, r.ITEM_NAME3, r.ITEM_NAME4].filter((x) => x && String(x).trim()).join(" / ");
}
