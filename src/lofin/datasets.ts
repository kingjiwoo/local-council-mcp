/**
 * 사용하는 지방재정365 데이터셋 목록.
 * 코드와 필드명은 2026-12 도봉구(1120000)·서울본청(1100000) 실제 호출로 확인했다.
 */
export interface DatasetInfo {
  code: string;
  name: string;
  /** 금액 필드의 단위 */
  unit: "원" | "천원";
  /** 중복 제거 키 */
  rowKey?: string[];
  note: string;
}

export const DATASETS = {
  /** 세부사업별 세출현황(집행). 2016회계연도부터, 일 단위 스냅샷. */
  QWGJK: {
    code: "QWGJK",
    name: "세부사업별 세출현황",
    unit: "원",
    rowKey: ["laf_cd", "acnt_dv_cd", "dept_cd", "dbiz_cd"],
    note:
      "필수 필터 fyr(회계연도), exe_ymd(기준일 YYYYMMDD). " +
      "cpl_amt=최종예산(당초+추경), bdg_cash_amt=예산현액(최종예산+이월 등), ep_amt=집행액. 집행률 분모는 예산현액. " +
      "공식 명세에 필드별 단위가 적혀 있지 않아, 일반회계 집행액 합계가 CDDFA 일반회계 결산액과 원 단위까지 같은 것으로 원 단위를 확인함(scripts/verify-units.ts, 2026-12-20: 도봉구 2023·2024, 강북구 2023 일치, 서울시 본청 2024 차이 21,200원).",
  },
  /** 회계별 단체별 세출결산. 자치단체별 회계유형 결산 총액만 있다. */
  CDDFA: {
    code: "CDDFA",
    name: "회계별 단체별 세출결산",
    unit: "원",
    note: "gen_ane_stl_amt=일반회계, etc_ane_stl_amt=기타특별회계, pbco_ane_stl_amt=공기업특별회계 결산액.",
  },
  /** 구조별 기능별 세출결산. 분야별 결산 총액. */
  GGNSE: {
    code: "GGNSE",
    name: "구조별 기능별 세출결산",
    unit: "원",
    note: "pol_bizct=정책사업, fin_acv_amt=재무활동, padm_oper_exps=행정운영경비.",
  },
} as const satisfies Record<string, DatasetInfo>;

export type DatasetCode = keyof typeof DATASETS;
