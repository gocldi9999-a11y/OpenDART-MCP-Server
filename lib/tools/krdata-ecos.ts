import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ecosItemList, ecosKeyStatistics, ecosSearch, ecosTableList, seriesLabel } from "@/lib/krdata/ecos";
import { num, renderTable, type Row } from "@/lib/krdata/table";
import { annotations, errorResult, maxRowsParam, outputParam, textResult } from "./krdata-common";

export function registerEcosTools(server: McpServer) {
  server.registerTool(
    "ecos_search_stats",
    {
      title: "ECOS 통계표·항목코드 찾기",
      description: `한국은행 ECOS에서 통계표(stat_code)와 항목코드(item_code)를 찾습니다. ecos_get_series 호출 전에 사용.
- stat_code 없이 keyword → 통계표 목록 검색 (예: "시장금리", "환율", "국고채", "회사채", "GDP")
- stat_code 지정 → 해당 표의 항목코드 목록 (item_keyword로 필터)
자주 쓰는 표: 817Y002 시장금리(일별), 721Y001 시장금리(월·분기·연), 722Y001 한국은행 기준금리, 731Y001 원/달러 등 환율(일별), 200Y101 GDP.
예: 817Y002 항목 — 010200000 국고채(3년), 010300000 회사채(3년, AA-), 010320000 회사채(3년, BBB-)`,
      inputSchema: {
        keyword: z.string().optional().describe("통계표 이름 검색어 (stat_code 없을 때)"),
        stat_code: z.string().optional().describe("통계표 코드 — 지정 시 항목코드 목록 반환"),
        item_keyword: z.string().optional().describe("항목 이름 필터 (stat_code 지정 시)"),
      },
      annotations,
    },
    async ({ keyword, stat_code, item_keyword }) => {
      try {
        if (stat_code) {
          let rows = await ecosItemList(stat_code);
          if (item_keyword) rows = rows.filter((r) => String(r.ITEM_NAME ?? "").includes(item_keyword));
          const out: Row[] = rows.map((r) => ({
            GRP_NAME: r.GRP_NAME,
            ITEM_CODE: r.ITEM_CODE,
            ITEM_NAME: r.ITEM_NAME,
            P_ITEM_NAME: r.P_ITEM_NAME,
            CYCLE: r.CYCLE,
            START_TIME: r.START_TIME,
            END_TIME: r.END_TIME,
            DATA_CNT: r.DATA_CNT,
            UNIT_NAME: r.UNIT_NAME,
          }));
          return textResult(
            await renderTable({
              title: `ECOS 항목코드 — ${rows[0]?.STAT_NAME ?? stat_code} (${stat_code})`,
              source: "한국은행 ECOS StatisticItemList",
              rows: out,
              columns: Object.keys(out[0] ?? { ITEM_CODE: 1 }),
              output: "inline",
              maxRows: 500,
              exportName: `ecos_items_${stat_code}`,
            })
          );
        }
        if (!keyword) return textResult("keyword 또는 stat_code 중 하나를 지정하세요.");
        const all = await ecosTableList();
        const rows = all.filter((r) => String(r.STAT_NAME ?? "").includes(keyword));
        const out: Row[] = rows.map((r) => ({
          STAT_CODE: r.STAT_CODE,
          STAT_NAME: r.STAT_NAME,
          CYCLE: r.CYCLE,
          SRCH_YN: r.SRCH_YN,
          P_STAT_CODE: r.P_STAT_CODE,
        }));
        return textResult(
          await renderTable({
            title: `ECOS 통계표 검색 — "${keyword}"`,
            source: "한국은행 ECOS StatisticTableList (SRCH_YN=Y만 조회 가능)",
            rows: out,
            columns: ["STAT_CODE", "STAT_NAME", "CYCLE", "SRCH_YN", "P_STAT_CODE"],
            output: "inline",
            maxRows: 300,
            exportName: "ecos_tables",
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "ecos_get_series",
    {
      title: "ECOS 시계열 조회 (대량·다계열)",
      description: `한국은행 ECOS 통계를 기간 전체 자동 페이지 수집으로 받아 표로 반환합니다. 여러 계열을 한 번에 받아 날짜별 가로(wide) 표로 합칩니다.
- cycle: D(일) M(월) Q(분기) A(연) S(반기) SM(반월)
- start/end 형식: D=YYYYMMDD, M=YYYYMM, Q=YYYYQ1, A=YYYY, S=YYYYS1
- series: [{item1:"010200000",label:"국고3Y"},{item1:"010300000",label:"회사채AA-3Y"}] — 비우면 표의 전 항목
- 수백 행 이상(예: 수년치 일별)·엑셀 작업용이면 output="export"
예) 국고채3Y·회사채AA-3Y 5년 일별: stat_code=817Y002, cycle=D, start=20211130, end=20261130, output=export`,
      inputSchema: {
        stat_code: z.string().describe("통계표 코드 (예: 817Y002)"),
        cycle: z.enum(["D", "M", "Q", "A", "S", "SM"]).describe("주기"),
        start: z.string().describe("시작 시점 (주기별 형식)"),
        end: z.string().describe("종료 시점 (주기별 형식)"),
        series: z
          .array(
            z.object({
              item1: z.string().optional(),
              item2: z.string().optional(),
              item3: z.string().optional(),
              item4: z.string().optional(),
              label: z.string().optional().describe("열 이름(미지정 시 항목명)"),
            })
          )
          .max(20)
          .optional()
          .describe("조회할 계열 목록 (최대 20개)"),
        layout: z.enum(["wide", "long"]).default("wide").describe("wide=날짜×계열 표(기본), long=행마다 계열·값"),
        output: outputParam,
        max_rows: maxRowsParam,
      },
      annotations,
    },
    async ({ stat_code, cycle, start, end, series, layout, output, max_rows }) => {
      try {
        const specs = series && series.length ? series : [{}];
        const results = await Promise.all(specs.map((s) => ecosSearch(stat_code, cycle, start, end, s)));
        const statName = results.find((r) => r.length)?.[0]?.STAT_NAME ?? stat_code;
        const units = new Set<string>();
        type Obs = { time: string; label: string; value: ReturnType<typeof num> };
        const obs: Obs[] = [];
        results.forEach((rows, i) => {
          const userLabel = (specs[i] as { label?: string }).label;
          // 한 계열 지정이 여러 하위 계열을 돌려주면 라벨 충돌을 막기 위해 항목명을 덧붙인다
          const single = rows.every((x) => seriesLabel(x) === seriesLabel(rows[0]));
          for (const r of rows) {
            if (r.UNIT_NAME) units.add(String(r.UNIT_NAME));
            const label = userLabel ? (single ? userLabel : `${userLabel} | ${seriesLabel(r)}`) : seriesLabel(r);
            obs.push({ time: String(r.TIME), label, value: num(r.DATA_VALUE) });
          }
        });
        const labels: string[] = [];
        for (const o of obs) if (!labels.includes(o.label)) labels.push(o.label);

        let rows: Row[];
        let columns: string[];
        if (layout === "long") {
          rows = obs.map((o) => ({ TIME: o.time, SERIES: o.label, VALUE: o.value }));
          columns = ["TIME", "SERIES", "VALUE"];
        } else {
          const byTime = new Map<string, Row>();
          for (const o of obs) {
            const row = byTime.get(o.time) ?? { TIME: o.time };
            row[o.label] = o.value;
            byTime.set(o.time, row);
          }
          rows = Array.from(byTime.values()).sort((a, b) => String(a.TIME).localeCompare(String(b.TIME)));
          columns = ["TIME", ...labels];
        }
        const empty = results.filter((r) => r.length === 0).length;
        const notes = [`단위: ${Array.from(units).join(", ") || "-"}`, `계열 ${labels.length}개, 관측치 ${obs.length.toLocaleString()}개`];
        if (empty) notes.push(`⚠️ 데이터 없는 계열 ${empty}개 (항목코드·주기·기간 형식 확인)`);
        return textResult(
          await renderTable({
            title: `ECOS ${statName} (${stat_code}, ${cycle}, ${start}~${end})`,
            source: "한국은행 ECOS StatisticSearch",
            rows,
            columns,
            notes,
            output,
            maxRows: max_rows,
            exportName: `ecos_${stat_code}_${cycle}_${start}_${end}`,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "ecos_key_statistics",
    {
      title: "ECOS 100대 통계지표 (최신값)",
      description: "한국은행 100대 통계지표의 최신 값을 반환합니다(기준금리, 국고채, 환율, 물가, 성장률 등). keyword로 필터 가능.",
      inputSchema: { keyword: z.string().optional().describe("지표명 필터 (예: 금리, 환율)") },
      annotations,
    },
    async ({ keyword }) => {
      try {
        let rows = await ecosKeyStatistics();
        if (keyword) rows = rows.filter((r) => `${r.CLASS_NAME ?? ""} ${r.KEYSTAT_NAME ?? ""}`.includes(keyword));
        const out: Row[] = rows.map((r) => ({
          CLASS_NAME: r.CLASS_NAME,
          KEYSTAT_NAME: r.KEYSTAT_NAME,
          DATA_VALUE: num(r.DATA_VALUE),
          CYCLE: r.CYCLE,
          UNIT_NAME: r.UNIT_NAME,
        }));
        return textResult(
          await renderTable({
            title: `ECOS 100대 통계지표${keyword ? ` — "${keyword}"` : ""}`,
            source: "한국은행 ECOS KeyStatisticList",
            rows: out,
            columns: ["CLASS_NAME", "KEYSTAT_NAME", "DATA_VALUE", "CYCLE", "UNIT_NAME"],
            output: "inline",
            maxRows: 120,
            exportName: "ecos_key_stats",
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );
}
