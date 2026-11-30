import { z } from "zod";

export const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
export const exportAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

export const outputParam = z
  .enum(["inline", "export"])
  .default("inline")
  .describe(
    'inline=대화창에 CSV로 표시(기본, max_rows까지) / export=전체를 CSV 파일로 사용자 GitHub 저장소(GITHUB_EXPORT_REPO)에 저장하고 경로 반환 — 수백 행 이상이거나 엑셀 작업용이면 export'
  );

export const maxRowsParam = z
  .number()
  .int()
  .min(1)
  .max(2000)
  .optional()
  .describe("inline 출력 시 최대 표시 행 수(기본 300, 최대 2000)");

export function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

export function errorResult(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  return { content: [{ type: "text" as const, text: msg }], isError: true };
}
