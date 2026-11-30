import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { unzipSync } from "fflate";
import { getBinary, resolveApiKey } from "@/lib/opendart/client";
import { formatApiError } from "@/lib/opendart/errors";

const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const DEFAULT_MAX_CHARS = 20000;
const HARD_MAX_CHARS = 60000;

function decodeXml(bytes: Uint8Array): string {
  const head = new TextDecoder("ascii").decode(bytes.slice(0, 200));
  const m = head.match(/encoding=["']([^"']+)["']/i);
  const enc = m ? m[1].toLowerCase() : "utf-8";
  return new TextDecoder(enc === "euc-kr" || enc === "cp949" || enc === "ks_c_5601-1987" ? "euc-kr" : "utf-8").decode(bytes);
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

// DART 원문 XML → 읽기 쉬운 텍스트 (제목은 "## ", 표 셀은 " | ")
function xmlToText(xml: string): { text: string; headings: string[] } {
  const headings: string[] = [];
  let s = xml.replace(/<\?xml[^>]*\?>/g, "").replace(/<!--[\s\S]*?-->/g, "");
  s = s.replace(/<TITLE[^>]*>([\s\S]*?)<\/TITLE>/gi, (_, t) => {
    const title = decodeEntities(String(t).replace(/<[^>]+>/g, "")).replace(/\s+/g, " ").trim();
    if (title) headings.push(title);
    return `\n\n## ${title}\n`;
  });
  s = s
    .replace(/<\/(TD|TH|TE|TU)>/gi, " | ")
    .replace(/<\/TR>/gi, "\n")
    .replace(/<(BR|BR\/|BR \/)>/gi, "\n")
    .replace(/<\/(P|SPAN|TABLE|SECTION-\d|LIBRARY|COVER|BODY|PART)>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  s = decodeEntities(s)
    .replace(/[ \t\u00a0]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/(\| )+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text: s, headings };
}

function keywordSnippets(text: string, keywords: string[], context: number, maxChars: number): string {
  const lines = text.split("\n");
  const hit = new Set<number>();
  lines.forEach((line, i) => {
    if (keywords.some((k) => line.includes(k))) {
      for (let j = Math.max(0, i - context); j <= Math.min(lines.length - 1, i + context); j++) hit.add(j);
    }
  });
  if (hit.size === 0) return "";
  const idx = Array.from(hit).sort((a, b) => a - b);
  const out: string[] = [];
  let prev = -2;
  let len = 0;
  for (const i of idx) {
    if (i !== prev + 1) out.push(`\n--- (line ${i + 1}) ---`);
    out.push(lines[i]);
    len += lines[i].length + 1;
    prev = i;
    if (len > maxChars) {
      out.push("\n…(출력 한도 도달: keyword를 좁히거나 max_chars를 늘리세요)");
      break;
    }
  }
  return out.join("\n");
}

export function registerDocumentTools(server: McpServer) {
  server.registerTool(
    "opendart_document",
    {
      title: "공시서류 원문 (Disclosure Original Document)",
      description:
        "Fetch the ORIGINAL text of a DART filing (공시서류원본파일, document.xml) by receipt number and return it as plain text. " +
        "Use for details not in structured APIs (e.g. 증권신고서 일정·신주배정기준일·청약/납입일·인수인/주선인·실권주 처리, 투자설명서, 증권발행실적보고서, 정관 등). " +
        "First call without keyword to see the table of contents (headings) and the first chunk; then use keyword (comma-separated) or offset to read further.\n" +
        "Args: rcept_no (14 digits, from opendart_search_disclosure), keyword?, offset?, max_chars?, context_lines?",
      inputSchema: {
        rcept_no: z.string().regex(/^\d{14}$/).describe("14-digit receipt number (접수번호), e.g. 20251118000168"),
        keyword: z.string().optional().describe("Comma-separated keywords; returns matching lines with context (예: 신주배정기준일,청약,납입)"),
        offset: z.number().int().min(0).optional().describe("Character offset to start reading (without keyword). Default 0"),
        max_chars: z.number().int().min(1000).max(HARD_MAX_CHARS).optional().describe(`Max characters to return (default ${DEFAULT_MAX_CHARS})`),
        context_lines: z.number().int().min(0).max(20).optional().describe("Lines of context around keyword hits (default 3)"),
        api_key: z.string().optional().describe("Optional: your own OpenDART API key"),
      },
      annotations,
    },
    async (params) => {
      try {
        const key = resolveApiKey(params.api_key);
        const buf = new Uint8Array(await getBinary("document", { rcept_no: params.rcept_no }, key));

        // 오류 시 OpenDART는 ZIP 대신 XML 상태 메시지를 돌려줌
        if (buf[0] !== 0x50 || buf[1] !== 0x4b) {
          const msg = new TextDecoder("utf-8").decode(buf.slice(0, 600));
          const st = msg.match(/<status>([^<]*)<\/status>/);
          const mm = msg.match(/<message>([^<]*)<\/message>/);
          return {
            content: [{ type: "text" as const, text: `[OpenDART document] 원문을 받지 못했습니다. status=${st ? st[1] : "?"} ${mm ? mm[1] : msg.slice(0, 200)}` }],
            isError: true,
          };
        }

        const files = unzipSync(buf);
        const names = Object.keys(files).sort();
        const parts: string[] = [];
        const allHeadings: string[] = [];
        for (const name of names) {
          if (!/\.(xml|htm|html)$/i.test(name)) continue;
          const { text, headings } = xmlToText(decodeXml(files[name]));
          allHeadings.push(...headings.map((h) => `[${name}] ${h}`));
          parts.push(`\n\n# 파일: ${name}\n\n${text}`);
        }
        const full = parts.join("");
        const maxChars = params.max_chars ?? DEFAULT_MAX_CHARS;

        const header =
          `# 공시서류 원문 (접수번호 ${params.rcept_no})\n` +
          `파일 ${names.length}개, 전체 ${full.length.toLocaleString()}자\n`;

        if (params.keyword) {
          const kws = params.keyword.split(",").map((k) => k.trim()).filter(Boolean);
          const body = keywordSnippets(full, kws, params.context_lines ?? 3, maxChars);
          return {
            content: [{
              type: "text" as const,
              text: header + `키워드: ${kws.join(", ")}\n` + (body || "(일치하는 내용 없음)"),
            }],
          };
        }

        const offset = params.offset ?? 0;
        const chunk = full.slice(offset, offset + maxChars);
        const next = offset + maxChars < full.length ? `\n\n…(계속: offset=${offset + maxChars})` : "\n\n(끝)";
        const toc = offset === 0 && allHeadings.length
          ? `\n## 목차\n${allHeadings.slice(0, 200).map((h) => `- ${h}`).join("\n")}\n`
          : "";
        return {
          content: [{ type: "text" as const, text: header + toc + `\n## 본문 (offset ${offset})\n` + chunk + next }],
        };
      } catch (err) {
        return { content: [{ type: "text" as const, text: formatApiError(err) }], isError: true };
      }
    }
  );
}
