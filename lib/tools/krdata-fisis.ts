import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { fisisCompanies, fisisStatInfo, fisisStatList } from "@/lib/krdata/fisis";
import { mapLimit } from "@/lib/krdata/http";
import { num, renderTable, type Row } from "@/lib/krdata/table";
import { annotations, errorResult, maxRowsParam, outputParam, textResult } from "./krdata-common";

const PART_HELP = "권역 코드: H=생명보험, I=손해보험 (확인됨). 그 외 권역은 FISIS 개발가이드 코드 사용";

export function registerFisisTools(server: McpServer) {
  server.registerTool(
    "fisis_search_company",
    {
      title: "FISIS 금융회사 코드 찾기",
      description: `금감원 FISIS 권역별 금융회사 목록과 금융회사코드(finance_cd)를 반환합니다. ${PART_HELP}.
이름에 [폐]가 붙은 회사는 폐업·합병된 회사입니다(기본 제외).`,
      inputSchema: {
        part_div: z.string().min(1).max(2).describe("권역 코드 (예: H 생명보험, I 손해보험)"),
        keyword: z.string().optional().describe("회사명 필터"),
        include_closed: z.boolean().default(false).describe("[폐] 회사 포함 여부"),
      },
      annotations,
    },
    async ({ part_div, keyword, include_closed }) => {
      try {
        const r = await fisisCompanies(part_div);
        let list = r.list;
        if (!include_closed) list = list.filter((c) => !String(c.finance_nm).includes("[폐]"));
        if (keyword) list = list.filter((c) => String(c.finance_nm).includes(keyword));
        const rows: Row[] = list.map((c) => ({ finance_cd: c.finance_cd, finance_nm: c.finance_nm, finance_path: c.finance_path }));
        return textResult(
          await renderTable({
            title: `FISIS 금융회사 목록 (권역 ${part_div})`,
            source: "금감원 FISIS companySearch",
            rows,
            columns: ["finance_cd", "finance_nm", "finance_path"].filter((c) => rows.some((x) => x[c] !== undefined)),
            output: "inline",
            maxRows: 500,
            exportName: `fisis_companies_${part_div}`,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "fisis_list_statistics",
    {
      title: "FISIS 통계표 목록",
      description: `FISIS 권역별 통계표 목록(list_no)을 반환합니다. ${PART_HELP}.
생명보험 예: SH021 자본적정성(지급여력비율, 23년 이후 K-ICS 포함), SH148 RBC 비율(보도자료통계, 22년 이전 RBC 기준), SH142 주요손익현황, SH150/SH151 요약재무상태표(23.3월 이후), SH154 요약손익계산서(23.3월 이후), SH166 보험료수입(23.3월 이후), SH114 경영효율지표.
IFRS17 전환 때문에 "(22.12월 이전)"과 "(23.3월 이후)" 표가 나뉘어 있으니 기간에 맞는 표를 고르세요.`,
      inputSchema: {
        lrg_div: z.string().min(1).max(2).describe("권역 대분류 코드 (예: H, I)"),
        sml_div: z.string().optional().describe("중분류 코드 (선택)"),
        keyword: z.string().optional().describe("통계표명 필터 (예: RBC, 손익, 자본)"),
      },
      annotations,
    },
    async ({ lrg_div, sml_div, keyword }) => {
      try {
        const r = await fisisStatList(lrg_div, sml_div);
        let list = r.list;
        if (keyword) list = list.filter((s) => `${s.list_nm} ${s.sml_div_nm}`.includes(keyword));
        const rows: Row[] = list.map((s) => ({ sml_div_nm: s.sml_div_nm, list_no: s.list_no, list_nm: s.list_nm }));
        return textResult(
          await renderTable({
            title: `FISIS 통계표 목록 (권역 ${lrg_div}${sml_div ? `/${sml_div}` : ""})`,
            source: "금감원 FISIS statisticsListSearch",
            rows,
            columns: ["sml_div_nm", "list_no", "list_nm"],
            output: "inline",
            maxRows: 500,
            exportName: `fisis_lists_${lrg_div}`,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "fisis_get_statistics",
    {
      title: "FISIS 통계 조회 (여러 회사·기간 일괄)",
      description: `FISIS 통계표 값을 여러 금융회사·여러 기간에 대해 한 번에 수집합니다.
- finance_cds를 주거나, 비우고 part_div를 주면 해당 권역의 영업 중인 전 회사(폐업 제외)를 자동 수집
- term: Q=분기, H=반기, Y=연 (통계표별 지원 주기 상이) / start_ym·end_ym: YYYYMM
- 값 열 이름은 통계표 설명(description)의 항목명으로 바뀝니다(a→"임직원수" 등)
- account_keyword로 계정 필터 (예: "지급여력비율", "당기순이익")
- layout=wide: 계정·회사별 행 × 기준월 열 (값 열이 1개인 표에서만)
예) 생보사 전체 지급여력(자본적정성) 3년 분기: list_no=SH021, part_div=H, term=Q, start_ym=202309, end_ym=202609, output=export
※ SH148(RBC 비율)은 K-ICS 도입(2023) 이전 기간용`,
      inputSchema: {
        list_no: z.string().describe("통계표 번호 (예: SH148)"),
        finance_cds: z.array(z.string()).max(60).optional().describe("금융회사코드 목록"),
        part_div: z.string().optional().describe("finance_cds 없을 때 권역 전체 수집 (예: H)"),
        term: z.enum(["Q", "H", "Y"]).default("Q"),
        start_ym: z.string().regex(/^\d{6}$/).describe("시작 기준월 YYYYMM"),
        end_ym: z.string().regex(/^\d{6}$/).describe("종료 기준월 YYYYMM"),
        account_keyword: z.string().optional().describe("계정명 포함 필터"),
        account_cds: z.array(z.string()).optional().describe("계정코드 목록 필터"),
        layout: z.enum(["long", "wide"]).default("long"),
        output: outputParam,
        max_rows: maxRowsParam,
      },
      annotations,
    },
    async ({ list_no, finance_cds, part_div, term, start_ym, end_ym, account_keyword, account_cds, layout, output, max_rows }) => {
      try {
        let companies: { cd: string; nm?: string }[] = [];
        if (finance_cds && finance_cds.length) companies = finance_cds.map((cd) => ({ cd }));
        else if (part_div) {
          const r = await fisisCompanies(part_div);
          companies = r.list.filter((c) => !String(c.finance_nm).includes("[폐]")).map((c) => ({ cd: c.finance_cd, nm: c.finance_nm }));
        } else return textResult("finance_cds 또는 part_div 중 하나를 지정하세요.");

        const results = await mapLimit(companies, 5, async (c) => {
          try {
            return { c, r: await fisisStatInfo({ financeCd: c.cd, listNo: list_no, term, startBaseMm: start_ym, endBaseMm: end_ym }), err: null as string | null };
          } catch (e) {
            return { c, r: null, err: e instanceof Error ? e.message : String(e) };
          }
        });

        const colName = new Map<string, string>();
        let unit = "";
        for (const { r } of results) {
          for (const d of r?.description ?? []) if (!colName.has(d.column_id)) colName.set(d.column_id, d.column_nm || d.column_id);
          if (r?.unit && !unit) unit = r.unit;
        }
        const valueIds = Array.from(colName.keys());
        const valueNames = valueIds.map((id) => colName.get(id)!);

        let rows: Row[] = [];
        for (const { r } of results) {
          for (const it of r?.list ?? []) {
            if (account_cds && account_cds.length && !account_cds.includes(it.account_cd)) continue;
            if (account_keyword && !String(it.account_nm).includes(account_keyword)) continue;
            const row: Row = {
              base_month: it.base_month,
              finance_cd: it.finance_cd,
              finance_nm: it.finance_nm,
              account_cd: it.account_cd,
              account_nm: it.account_nm,
            };
            valueIds.forEach((id, k) => (row[valueNames[k]] = num(it[id])));
            rows.push(row);
          }
        }
        rows.sort((a, b) =>
          `${a.finance_nm}|${a.account_cd}|${a.base_month}`.localeCompare(`${b.finance_nm}|${b.account_cd}|${b.base_month}`)
        );

        let columns = ["base_month", "finance_cd", "finance_nm", "account_cd", "account_nm", ...valueNames];
        const notes: string[] = [`단위: ${unit || "-"}`, `대상 회사 ${companies.length}곳`];
        const failed = results.filter((x) => x.err);
        if (failed.length) notes.push(`⚠️ 실패 ${failed.length}곳: ${failed.map((f) => `${f.c.nm ?? f.c.cd}(${f.err})`).join("; ").slice(0, 400)}`);
        const noData = results.filter((x) => !x.err && (x.r?.list.length ?? 0) === 0);
        if (noData.length) notes.push(`데이터 없음 ${noData.length}곳: ${noData.map((f) => f.c.nm ?? f.c.cd).join(", ").slice(0, 300)}`);

        if (layout === "wide") {
          if (valueNames.length !== 1) {
            notes.push(`wide는 값 열이 1개인 표에서만 지원 — 이 표는 ${valueNames.length}개라 long으로 출력`);
          } else {
            const v = valueNames[0];
            const months = Array.from(new Set(rows.map((r) => String(r.base_month)))).sort();
            const m = new Map<string, Row>();
            for (const r of rows) {
              const k = `${r.finance_cd}|${r.account_cd}`;
              const row = m.get(k) ?? { finance_nm: r.finance_nm, account_cd: r.account_cd, account_nm: r.account_nm };
              row[String(r.base_month)] = r[v];
              m.set(k, row);
            }
            rows = Array.from(m.values());
            columns = ["finance_nm", "account_cd", "account_nm", ...months];
            notes.push(`값: ${v}`);
          }
        }

        return textResult(
          await renderTable({
            title: `FISIS ${list_no} (${term}, ${start_ym}~${end_ym})`,
            source: "금감원 FISIS statisticsInfoSearch",
            rows,
            columns,
            notes,
            output,
            maxRows: max_rows,
            exportName: `fisis_${list_no}_${term}_${start_ym}_${end_ym}`,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );
}
