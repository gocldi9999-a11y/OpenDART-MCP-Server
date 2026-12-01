# OpenDART MCP Server - AI 도구 사용 가이드

## 기본 워크플로우

1. **회사 찾기**: `opendart_search_company`로 corp_code를 먼저 조회
2. **정보 조회**: corp_code를 사용하여 원하는 도구 호출

## 상황별 도구 선택

### 회사 찾기
| 상황 | 도구 |
|------|------|
| 회사명/종목코드로 기업코드 찾기 | `opendart_search_company` |
| 기업 기본정보 (대표이사, 주소, 업종 등) | `opendart_get_company_info` |
| 공시 검색 | `opendart_search_disclosure` |

### 재무 정보
| 상황 | 도구 | 파라미터 참고 |
|------|------|-------------|
| 매출/영업이익/순이익 등 주요 계정 | `opendart_single_financial_accounts` | fs_div: CFS=연결, OFS=별도 |
| 전체 재무제표 (BS/IS/CF 모든 항목) | `opendart_full_financial_statement` | |
| 여러 회사 재무 비교 (최대 100개) | `opendart_multi_financial_accounts` | corp_code를 콤마로 구분 |
| 수익성/안정성/성장성 지표 | `opendart_single_financial_index` | |
| 여러 회사 지표 비교 | `opendart_multi_financial_index` | |
| XBRL 계정 분류 체계 | `opendart_xbrl_taxonomy` | sj_div: BS1, IS1, CF1 등 |
| 배당 정보 | `opendart_dividend_info` | |

### 주주/임원 정보
| 상황 | 도구 |
|------|------|
| 최대주주 현황 | `opendart_largest_shareholder` |
| 최대주주 변동 | `opendart_largest_shareholder_change` |
| 소액주주 현황 | `opendart_minority_shareholder` |
| 임원 현황 (직위, 담당업무) | `opendart_executive_status` |
| 직원 현황 (인원, 급여) | `opendart_employee_status` |
| 보수 상위 5인 | `opendart_top5_compensation` |
| 이사/감사 개인별 보수 | `opendart_individual_compensation` |
| 이사/감사 전체 보수 | `opendart_total_compensation` |
| 사외이사 현황 | `opendart_outside_director` |

### 주식/자본 정보
| 상황 | 도구 |
|------|------|
| 발행주식 총수 | `opendart_total_shares` |
| 증자/감자 현황 | `opendart_stock_issuance_status` |
| 자기주식 취득/처분 | `opendart_treasury_stock` |

### 대량보유/임원 보유
| 상황 | 도구 |
|------|------|
| 대량보유 (5%+ 지분) | `opendart_major_stockholding` |
| 임원 주식 보유 | `opendart_executive_stockholding` |

### 주요사항보고서 (기간 검색: bgn_de ~ end_de)
| 상황 | 도구 |
|------|------|
| 유상증자 결정 | `opendart_capital_increase` |
| 무상증자 결정 | `opendart_free_capital_increase` |
| 감자 결정 | `opendart_capital_decrease` |
| 합병 결정 | `opendart_merger` |
| 회사분할 | `opendart_division` |
| 전환사채(CB) 발행 | `opendart_convertible_bond` |
| 신주인수권부사채(BW) | `opendart_bond_with_warrant` |
| 교환사채(EB) | `opendart_exchangeable_bond` |
| 자기주식 취득 결정 | `opendart_treasury_acquisition_decision` |
| 자기주식 처분 결정 | `opendart_disposal_treasury_stock` |
| 영업양수 | `opendart_business_acquisition` |
| 영업양도 | `opendart_business_transfer` |
| 소송 | `opendart_lawsuit` |
| 회생절차 | `opendart_rehabilitation` |

### 감사/채무
| 상황 | 도구 |
|------|------|
| 감사인/감사의견 | `opendart_auditor_opinion` |
| 회계감사 계약 | `opendart_audit_service_contract` |
| 채무증권 발행실적 | `opendart_debt_securities` |
| 회사채 잔액 | `opendart_corporate_bond` |
| 타법인 출자 현황 | `opendart_investment_in_others` |

## ⚠️ 연도 해석 규칙 (중요)

`bsns_year`는 보고서가 **다루는 사업연도**이며, 제출 연도가 아닙니다.
- "2025년 사업보고서" → `bsns_year: "2025"` (O)
- "2025년 사업보고서" → `bsns_year: "2024"` (X, 절대 1을 빼지 마세요)
- 2025년 사업보고서는 2025 사업연도를 다루며, 2026년 3월경에 제출됩니다.

## 파라미터 참고

### reprt_code (보고서 구분)
| 코드 | 의미 |
|------|------|
| 11011 | 사업보고서 (연간) |
| 11012 | 반기보고서 |
| 11013 | 1분기보고서 |
| 11014 | 3분기보고서 |

### fs_div (재무제표 구분)
| 코드 | 의미 |
|------|------|
| CFS | 연결재무제표 (기본값, 추천) |
| OFS | 별도재무제표 |

### 날짜 형식
- `bgn_de`, `end_de`: YYYYMMDD (예: "20240101")
- `bsns_year`: YYYY (예: "2024")

---

# 국내 공공 금융데이터 도구 (ECOS · FISIS · 공공데이터포털)

키는 Vercel 환경변수로만 설정합니다(이 저장소는 공개 저장소): `ECOS_API_KEY`, `FISIS_API_KEY`, `DATA_GO_KR_API_KEY`.
대량 내보내기: `GITHUB_EXPORT_TOKEN`(fine-grained, 대상 저장소 Contents 읽기·쓰기), `GITHUB_EXPORT_REPO`(owner/repo), 선택 `GITHUB_EXPORT_BRANCH`(기본 main).
설정 확인: `krdata_status`

| 상황 | 도구 |
|------|------|
| 금리·환율·거시 시계열 (여러 계열을 날짜별 표로) | `ecos_get_series` |
| ECOS 통계표·항목코드 찾기 | `ecos_search_stats` |
| 100대 통계지표 최신값 | `ecos_key_statistics` |
| FISIS 금융회사 코드 (H 생명, I 손해) | `fisis_search_company` |
| FISIS 통계표 목록 (RBC·손익·재무상태 등) | `fisis_list_statistics` |
| FISIS 값 — 여러 회사·기간 일괄 | `fisis_get_statistics` |
| 주가 시계열 | `fsc_stock_price` |
| 법인등록번호(crno)·기업개요 | `fsc_corp_lookup` |
| 회사별 발행 채권(신종·후순위 등) | `fsc_bond_issues` |
| 그 밖의 금융위원회 API | `fsc_query` |

## 출력 방식
- `output: "inline"` (기본): 대화창에 CSV로 표시, `max_rows`까지(기본 300)
- `output: "export"`: 전체를 CSV(UTF-8 BOM)로 `GITHUB_EXPORT_REPO`의 `exports/YYYY-MM-DD/` 에 저장하고 경로 반환 — 수백 행 이상, 엑셀 작업용

## 참고
- ECOS 817Y002(시장금리 일별): 010200000 국고채3년, 010300000 회사채3년 AA-, 010320000 회사채3년 BBB-
- 생보 지급여력: 2023년 이후(K-ICS)는 SH021 자본적정성, SH148 RBC 비율은 2022년 이전 기간용
- FISIS는 IFRS17 전환으로 "(22.12월 이전)" / "(23.3월 이후)" 표가 나뉨 — 기간에 맞는 표 선택
- 금융위원회 V2 API는 오퍼레이션 이름 끝에 `_V2` (예: getStockPriceInfo_V2)
- 주가는 영업일 기준 하루 늦게 반영
