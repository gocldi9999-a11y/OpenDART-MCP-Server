import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { FSC_SERVICES, fscQuery } from "@/lib/krdata/fsc";
import { exportConfigured, exportTarget } from "@/lib/krdata/export";
import { num, pickColumns, renderTable, type Row } from "@/lib/krdata/table";
import { annotations, errorResult, maxRowsParam, outputParam, textResult } from "./krdata-common";

const NUMERIC_HINT = /(Amt|Cnt|clpr|mkp|hipr|lopr|vs|fltRt|trqu|trPrc|Inrt|Rt|Bal)$/;

function normalize(items: Record<string, unknown>[]): Row[] {
  return items.map((it) => {
    const r: Row = {};
    for (const [k, v] of Object.entries(it)) {
      // 코드·일자 성격의 값(앞자리 0 유지)은 문자열 그대로
      r[k] = NUMERIC_HINT.test(k) ? num(v) : v === null || v === undefined ? null : String(v);
    }
    return r;
  });
}

export function registerFscTools(server: McpServer) {
  server.registerTool(
    "fsc_stock_price",
    {
      title: "주가 시계열 (금융위 주식시세정보)",
      description: `상장 종목의 일별 시세(종가·시가총액·거래대금 등)를 기간 전체 수집합니다. 데이터는 영업일 기준 하루 늦게 반영됩니다.
- query: 6자리 단축코드(예 088350), ISIN(KR7...), 또는 정확한 종목명(예 한화생명)
- begin/end: YYYYMMDD
- 수백 행 이상이면 output="export"`,
      inputSchema: {
        query: z.string().min(1).describe("종목코드/ISIN/종목명"),
        begin: z.string().regex(/^\d{8}$/).describe("시작일 YYYYMMDD"),
        end: z.string().regex(/^\d{8}$/).describe("종료일 YYYYMMDD"),
        columns: z.array(z.string()).optional().describe("출력 열 지정(기본: basDt,srtnCd,itmsNm,mrktCtg,clpr,vs,fltRt,mkp,hipr,lopr,trqu,trPrc,lstgStCnt,mrktTotAmt)"),
        output: outputParam,
        max_rows: maxRowsParam,
      },
      annotations,
    },
    async ({ query, begin, end, columns, output, max_rows }) => {
      try {
        const s = FSC_SERVICES.stockPrice;
        const base = { beginBasDt: begin, endBasDt: addDay(end) };
        const q = query.trim();
        let params: Record<string, string>;
        if (/^\d{6}$/.test(q)) params = { ...base, likeSrtnCd: q };
        else if (/^KR[0-9A-Z]{10}$/.test(q)) params = { ...base, isinCd: q };
        else params = { ...base, itmsNm: q };
        let r = await fscQuery(s.path, s.op, params);
        if (r.items.length === 0 && params.itmsNm) r = await fscQuery(s.path, s.op, { ...base, likeItmsNm: q });
        const rows = normalize(r.items).sort((a, b) => String(a.basDt).localeCompare(String(b.basDt)) || String(a.srtnCd).localeCompare(String(b.srtnCd)));
        const cols = pickColumns(rows, columns, ["basDt", "srtnCd", "itmsNm", "mrktCtg", "clpr", "vs", "fltRt", "mkp", "hipr", "lopr", "trqu", "trPrc", "lstgStCnt", "mrktTotAmt"]);
        const notes = ["clpr=종가, vs=전일대비, fltRt=등락률(%), trqu=거래량, trPrc=거래대금(원), lstgStCnt=상장주식수, mrktTotAmt=시가총액(원)"];
        if (r.truncated) notes.push(`⚠️ 최대 수집 한도로 잘림(전체 ${r.total}행) — 기간을 나눠 조회`);
        return textResult(
          await renderTable({
            title: `주가 시계열 — ${q} (${begin}~${end})`,
            source: `공공데이터포털 금융위원회_${s.name}`,
            rows,
            columns: cols,
            notes,
            output,
            maxRows: max_rows,
            exportName: `stock_${q}_${begin}_${end}`,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "fsc_corp_lookup",
    {
      title: "법인등록번호(crno)·종목 기본정보 찾기",
      description: `상장 종목명/코드로 법인등록번호(crno), ISIN, 시장구분을 찾습니다(금융위 KRX상장종목정보).
비상장사(예: 교보생명, KDB생명) crno는 OpenDART opendart_get_company_info 결과의 법인등록번호(jurir_no)를 사용하세요.
crno를 주면 기업기본정보(기업개요: 대표자, 설립일, 주소 등)를 반환합니다.`,
      inputSchema: {
        name_or_code: z.string().optional().describe("상장 종목명 일부 또는 6자리 코드"),
        crno: z.string().regex(/^\d{13}$/).optional().describe("법인등록번호 13자리 — 기업개요 조회"),
      },
      annotations,
    },
    async ({ name_or_code, crno }) => {
      try {
        if (crno) {
          const s = FSC_SERVICES.corpOutline;
          const r = await fscQuery(s.path, s.op, { crno }, 20);
          const rows = normalize(r.items).slice(0, 1);
          return textResult(
            await renderTable({
              title: `기업개요 — crno ${crno}`,
              source: `공공데이터포털 금융위원회_${s.name}`,
              rows,
              columns: pickColumns(rows),
              output: "inline",
              exportName: `corp_${crno}`,
            })
          );
        }
        if (!name_or_code) return textResult("name_or_code 또는 crno 중 하나를 지정하세요.");
        const s = FSC_SERVICES.krxListed;
        const q = name_or_code.trim();
        const params: Record<string, string> = /^\d{6}$/.test(q) ? { likeSrtnCd: q } : { likeItmsNm: q };
        const r = await fscQuery(s.path, s.op, params, 3000);
        // 기준일별로 같은 종목이 반복되므로 최신 기준일만
        const latest = new Map<string, Row>();
        for (const row of normalize(r.items)) {
          const k = String(row.isinCd);
          const prev = latest.get(k);
          if (!prev || String(row.basDt) > String(prev.basDt)) latest.set(k, row);
        }
        const rows = Array.from(latest.values());
        return textResult(
          await renderTable({
            title: `상장종목 검색 — ${q}`,
            source: `공공데이터포털 금융위원회_${s.name}`,
            rows,
            columns: pickColumns(rows, undefined, ["basDt", "srtnCd", "isinCd", "itmsNm", "mrktCtg", "crno", "corpNm"]),
            output: "inline",
            maxRows: 100,
            exportName: `krx_${q}`,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "fsc_bond_issues",
    {
      title: "발행 채권 목록 (금융위 채권기본정보)",
      description: `법인등록번호(crno) 기준으로 그 회사가 발행한 채권(신종자본증권·후순위채·회사채 등)의 기본정보를 종목별 최신 기준일로 정리해 반환합니다.
- 발행일·만기일·표면금리·발행금액 등 / status=outstanding 이면 만기 미도래만
- crno는 fsc_corp_lookup 또는 OpenDART 기업개황(jurir_no)에서 확인
- name_filter로 종목명 필터 (예: "신종", "후순위")`,
      inputSchema: {
        crno: z.string().regex(/^\d{13}$/).describe("법인등록번호 13자리"),
        status: z.enum(["all", "outstanding"]).default("all"),
        name_filter: z.string().optional().describe("종목명(isinCdNm) 포함 필터"),
        columns: z.array(z.string()).optional(),
        output: outputParam,
        max_rows: maxRowsParam,
      },
      annotations,
    },
    async ({ crno, status, name_filter, columns, output, max_rows }) => {
      try {
        const s = FSC_SERVICES.bondBasic;
        const r = await fscQuery(s.path, s.op, { crno });
        const latest = new Map<string, Row>();
        for (const row of normalize(r.items)) {
          const k = String(row.isinCd ?? row.isinCdNm);
          const prev = latest.get(k);
          if (!prev || String(row.basDt) > String(prev.basDt)) latest.set(k, row);
        }
        let rows = Array.from(latest.values());
        const today = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10).replace(/-/g, "");
        if (status === "outstanding") rows = rows.filter((x) => !x.bondExprDt || String(x.bondExprDt) >= today);
        if (name_filter) rows = rows.filter((x) => String(x.isinCdNm ?? "").includes(name_filter));
        rows.sort((a, b) => String(b.bondIssuDt ?? "").localeCompare(String(a.bondIssuDt ?? "")));
        const cols = pickColumns(rows, columns, [
          "isinCd", "isinCdNm", "bondIssuDt", "bondExprDt", "bondIssuAmt", "bondBal", "bondSrfcInrt",
          "bondIssuCurCdNm", "scrsItmsKcdNm", "bondRnknDcdNm", "irtChngDcdNm", "optnTcdNm", "basDt",
        ]);
        const notes = [`원자료 ${r.items.length}행 → 종목 ${latest.size}개(종목별 최신 기준일)`, "전체 열이 필요하면 columns에 열 이름 지정"];
        if (r.truncated) notes.push(`⚠️ 수집 한도로 잘림(전체 ${r.total}행)`);
        return textResult(
          await renderTable({
            title: `발행 채권 — crno ${crno}${status === "outstanding" ? " (미상환)" : ""}`,
            source: `공공데이터포털 금융위원회_${s.name}`,
            rows,
            columns: cols,
            notes,
            output,
            maxRows: max_rows,
            exportName: `bonds_${crno}`,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "fsc_query",
    {
      title: "공공데이터포털 금융위원회 API 범용 조회",
      description: `apis.data.go.kr/1160100 하위 금융위원회 API를 직접 호출합니다(전 페이지 자동 수집). 전용 도구가 없는 API용.
- service_path 예: GetStockSecuritiesInfoService_V2, service/GetFinaStatInfoService_V2, GetBondIssuInfoService_V2, GetStkIssuInfoService
- operation 예: getStockPriceInfo_V2, getSummFinaStat_V2, getBondBasiInfo_V2 (V2 서비스는 오퍼레이션 끝에 _V2)
- params: 요청 변수 (serviceKey·resultType·numOfRows·pageNo는 자동)
- ⚠️ 필터 없이 호출하면 수십만 행이 될 수 있으니 crno·basDt 등으로 좁히세요(최대 30,000행)`,
      inputSchema: {
        service_path: z.string().describe("서비스 경로"),
        operation: z.string().describe("오퍼레이션 이름"),
        params: z.record(z.string(), z.string()).default({}).describe("요청 변수"),
        max_fetch: z.number().int().min(1).max(30000).default(5000).describe("최대 수집 행 수"),
        columns: z.array(z.string()).optional(),
        output: outputParam,
        max_rows: maxRowsParam,
      },
      annotations,
    },
    async ({ service_path, operation, params, max_fetch, columns, output, max_rows }) => {
      try {
        const r = await fscQuery(service_path, operation, params, max_fetch);
        const rows = normalize(r.items);
        const notes = [`totalCount ${r.total.toLocaleString()}`];
        if (r.truncated) notes.push(`⚠️ max_fetch(${max_fetch})에서 잘림`);
        return textResult(
          await renderTable({
            title: `${service_path}/${operation}`,
            source: "공공데이터포털 금융위원회",
            rows,
            columns: pickColumns(rows, columns),
            notes,
            output,
            maxRows: max_rows,
            exportName: `${service_path.replace(/\//g, "_")}_${operation}`,
          })
        );
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.registerTool(
    "krdata_status",
    {
      title: "국내 금융데이터 연결 상태",
      description: "ECOS·FISIS·공공데이터포털 키와 대량 내보내기(GitHub) 설정 여부를 확인합니다. 키 값은 노출하지 않습니다.",
      inputSchema: {},
      annotations,
    },
    async () => {
      const yes = (v?: string) => (v ? "✅ 설정됨" : "❌ 없음");
      const t = exportTarget();
      return textResult(
        [
          "### 국내 금융데이터 연결 상태",
          `- ECOS_API_KEY: ${yes(process.env.ECOS_API_KEY)}`,
          `- FISIS_API_KEY: ${yes(process.env.FISIS_API_KEY)}`,
          `- DATA_GO_KR_API_KEY: ${yes(process.env.DATA_GO_KR_API_KEY)}`,
          `- 내보내기(GitHub): ${exportConfigured() ? `✅ ${t.repo} (${t.branch})` : "❌ GITHUB_EXPORT_TOKEN / GITHUB_EXPORT_REPO 필요"}`,
        ].join("\n")
      );
    }
  );
}

// endBasDt는 '미만' 조건으로 동작하는 API가 있어 하루 더해 종료일을 포함시킨다.
function addDay(yyyymmdd: string): string {
  const d = new Date(`${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}
