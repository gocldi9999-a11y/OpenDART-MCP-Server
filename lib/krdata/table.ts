// 표 데이터 → CSV 변환, 대화창 출력(inline) 또는 GitHub 내보내기(export)
import { exportCsvToGithub, exportConfigured } from "./export";

export type Cell = string | number | null | undefined;
export type Row = Record<string, Cell>;

export const DEFAULT_INLINE_ROWS = 300;
export const HARD_INLINE_ROWS = 2000;

function csvCell(v: Cell): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Row[], columns: string[]): string {
  const lines = [columns.map(csvCell).join(",")];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(","));
  return lines.join("\n");
}

// 행들에 등장하는 열 이름(등장 순서 유지)
export function unionColumns(rows: Row[]): string[] {
  const seen = new Set<string>();
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); cols.push(k); }
  return cols;
}

// 요청 열 → 실제 존재하는 열만. 없으면 preferred 중 존재하는 열, 그것도 없으면 전체.
export function pickColumns(rows: Row[], requested?: string[], preferred?: string[]): string[] {
  const all = unionColumns(rows);
  if (requested && requested.length) {
    const ok = requested.filter((c) => all.includes(c));
    if (ok.length) return ok;
  }
  if (preferred && preferred.length) {
    const ok = preferred.filter((c) => all.includes(c));
    if (ok.length >= 2) return ok;
  }
  return all;
}

export interface RenderInput {
  title: string;
  source: string;
  rows: Row[];
  columns: string[];
  notes?: string[];
  output: "inline" | "export";
  maxRows?: number;
  exportName: string;
}

export async function renderTable(inp: RenderInput): Promise<string> {
  const { title, source, rows, columns, notes = [], output, exportName } = inp;
  const head = [`### ${title}`, `- 출처: ${source}`, `- 행 수: ${rows.length.toLocaleString()} / 열: ${columns.join(", ")}`];
  for (const n of notes) head.push(`- ${n}`);

  if (rows.length === 0) return [...head, "", "조회된 데이터가 없습니다."].join("\n");

  if (output === "export") {
    if (!exportConfigured()) {
      head.push(
        "- ⚠️ 내보내기 미설정: Vercel 환경변수 GITHUB_EXPORT_TOKEN, GITHUB_EXPORT_REPO 가 필요합니다. 아래는 앞부분 미리보기입니다."
      );
      return [...head, "", "```csv", toCsv(rows.slice(0, 50), columns), "```"].join("\n");
    }
    const csv = toCsv(rows, columns);
    const r = await exportCsvToGithub(exportName, csv, `${title} (${rows.length}행)`);
    head.push(
      `- ✅ 전체 데이터를 CSV로 저장: repo=${r.repo} branch=${r.branch} path=${r.path} (${(r.bytes / 1024).toFixed(1)} KB, UTF-8 BOM)`,
      `- 내려받기: ${r.htmlUrl}`
    );
    const preview = rows.slice(0, 10);
    return [...head, "", "미리보기(앞 10행):", "```csv", toCsv(preview, columns), "```"].join("\n");
  }

  const limit = Math.min(inp.maxRows ?? DEFAULT_INLINE_ROWS, HARD_INLINE_ROWS);
  const shown = rows.slice(0, limit);
  if (rows.length > limit) {
    head.push(`- ⚠️ ${limit}행까지만 표시(전체 ${rows.length}행). 전체가 필요하면 output="export" 로 다시 호출하세요.`);
  }
  return [...head, "", "```csv", toCsv(shown, columns), "```"].join("\n");
}

// 숫자 문자열 → number (쉼표 제거). 숫자가 아니면 원문 유지.
export function num(v: unknown): Cell {
  if (v === null || v === undefined || v === "") return null;
  const s = String(v).replace(/,/g, "").trim();
  if (/^-?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(s)) return Number(s);
  return String(v);
}
