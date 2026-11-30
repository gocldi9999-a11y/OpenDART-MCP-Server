// 대량 데이터를 사용자 비공개 GitHub 저장소에 CSV로 저장한다.
// 필요 환경변수:
//   GITHUB_EXPORT_TOKEN  — fine-grained PAT (대상 저장소 Contents: Read and write)
//   GITHUB_EXPORT_REPO   — "owner/repo" (예: gocldi9999-a11y/findata-exports)
//   GITHUB_EXPORT_BRANCH — 선택, 기본 main

export function exportConfigured(): boolean {
  return !!(process.env.GITHUB_EXPORT_TOKEN && process.env.GITHUB_EXPORT_REPO);
}

export function exportTarget() {
  return {
    repo: (process.env.GITHUB_EXPORT_REPO || "").trim(),
    branch: (process.env.GITHUB_EXPORT_BRANCH || "main").trim(),
  };
}

function slug(s: string): string {
  const t = s
    .normalize("NFC")
    .replace(/[^\p{L}\p{N}._-]+/gu, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "");
  return (t || "data").slice(0, 80);
}

function kstStamp() {
  const d = new Date(Date.now() + 9 * 3600 * 1000);
  const iso = d.toISOString(); // 2026-11-30T19:45:12.345Z (KST로 이동한 값)
  return { day: iso.slice(0, 10), time: iso.slice(11, 19).replace(/:/g, "") };
}

function toBase64Utf8(s: string): string {
  return Buffer.from(s, "utf8").toString("base64");
}

export async function exportCsvToGithub(
  name: string,
  csv: string,
  message: string
): Promise<{ repo: string; branch: string; path: string; bytes: number; htmlUrl: string }> {
  const token = (process.env.GITHUB_EXPORT_TOKEN || "").trim();
  const { repo, branch } = exportTarget();
  if (!token || !repo) throw new Error("[export] GITHUB_EXPORT_TOKEN / GITHUB_EXPORT_REPO 환경변수가 필요합니다.");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`[export] GITHUB_EXPORT_REPO 형식 오류: ${repo} (owner/repo)`);

  const { day, time } = kstStamp();
  const path = `exports/${day}/${time}_${slug(name)}.csv`;
  const body = "﻿" + csv; // 엑셀에서 한글이 깨지지 않도록 BOM
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes > 50 * 1024 * 1024) throw new Error(`[export] 파일이 너무 큽니다(${(bytes / 1048576).toFixed(1)} MB). 기간이나 항목을 나눠 주세요.`);

  const res = await fetch(`https://api.github.com/repos/${repo}/contents/${encodeURI(path)}`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "krdata-mcp-export",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ message: `export: ${message}`, content: toBase64Utf8(body), branch }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`[export] GitHub 저장 실패 HTTP ${res.status}: ${t.slice(0, 300)}`);
  }
  const j = (await res.json()) as { content?: { html_url?: string } };
  return { repo, branch, path, bytes, htmlUrl: j.content?.html_url || `https://github.com/${repo}/blob/${branch}/${path}` };
}
