import type { BizRow } from "../src/finance/data.js";
import type { Row } from "../src/lofin/client.js";

export function biz(p: Partial<BizRow> & { bizName: string; budget: number }): BizRow {
  return {
    lafCd: "1120000",
    acctName: "일반회계",
    acctType: "일반회계",
    deptCd: "D1",
    deptName: "복지정책과",
    fieldCd: "080",
    fieldName: "사회복지",
    partName: "노인",
    bizCd: p.bizName,
    cash: p.budget,
    spent: 0,
    natl: 0,
    prov: 0,
    local: p.budget,
    etc: 0,
    ...p,
  };
}

/** 지방재정365 QWGJK 원본 행 */
export function rawRow(p: Partial<Record<string, string | number>> & { dbiz_nm: string; cpl_amt: number }): Row {
  return {
    fyr: "2025",
    laf_cd: "1120000",
    laf_hg_nm: "서울도봉구",
    acnt_dv_cd: "100",
    acnt_dv_nm: "일반회계",
    dept_cd: "D1",
    dept_nm: "복지정책과",
    dbiz_cd: String(p.dbiz_nm),
    fld_cd: "080",
    fld_nm: "사회복지",
    part_nm: "노인",
    bdg_cash_amt: p.cpl_amt,
    ep_amt: 0,
    bdg_ntep: 0,
    capep: 0,
    sggep: p.cpl_amt,
    etc_amt: 0,
    ...p,
  } as Row;
}

/** 간단한 가짜 허브: (fyr, exe_ymd, laf_cd) → 행 목록 */
export function fakeHub(data: Record<string, Row[]>, calls: URL[] = []): typeof fetch {
  return (async (input: URL | string) => {
    const url = new URL(String(input));
    calls.push(url);
    const q = url.searchParams;
    const key = `${q.get("laf_cd")}:${q.get("fyr")}:${q.get("exe_ymd")}`;
    const rows = data[key];
    if (!rows?.length) return new Response(JSON.stringify({ RESULT: [{ CODE: "INFO-200", MESSAGE: "없음" }] }));
    const size = Number(q.get("pSize"));
    const page = Number(q.get("pIndex"));
    const slice = rows.slice((page - 1) * size, page * size);
    const code = url.pathname.split("/").at(-1)!;
    return new Response(
      JSON.stringify({
        [code]: [{ head: [{ list_total_count: rows.length }, { RESULT: { CODE: "INFO-000", MESSAGE: "정상" } }] }, { row: slice }],
      }),
    );
  }) as typeof fetch;
}

/** 가짜 법령정보센터: 검색은 query → XML, 본문은 MST → JSON. 없으면 빈 목록 */
export function fakeLaw(search: Record<string, string>, texts: Record<string, string>, calls: URL[] = []): typeof fetch {
  return (async (input: URL | string) => {
    const url = new URL(String(input));
    calls.push(url);
    const q = url.searchParams;
    if (url.pathname.endsWith("lawSearch.do") && q.get("target") === "law") {
      const xml = search[`law:${q.get("query") ?? ""}`];
      return new Response(xml ?? "<?xml version=\"1.0\"?><LawSearch><totalCnt>0</totalCnt></LawSearch>");
    }
    if (url.pathname.endsWith("lawSearch.do") && q.get("target") === "oldAndNew") {
      const xml = search[`oldNew:${q.get("query") ?? ""}`];
      return new Response(xml ?? "<?xml version=\"1.0\"?><OldAndNewLawSearch><totalCnt>0</totalCnt></OldAndNewLawSearch>");
    }
    if (url.pathname.endsWith("lawService.do") && q.get("target") === "oldAndNew") return new Response(texts[`oldNew:${q.get("MST")}`] ?? "{}");
    if (url.pathname.endsWith("lawSearch.do") && q.get("target") === "lnkOrg") {
      const xml = search[`lnkOrg:${q.get("org")}:${q.get("page") ?? "1"}`];
      return new Response(xml ?? "<?xml version=\"1.0\"?><lnkOrgSearch><totalCnt>0</totalCnt></lnkOrgSearch>");
    }
    if (url.pathname.endsWith("lawSearch.do") && q.get("sborg")) {
      const xml = search[`sborg:${q.get("sborg")}:${q.get("page") ?? "1"}`];
      return new Response(xml ?? "<?xml version=\"1.0\"?><OrdinSearch><totalCnt>0</totalCnt></OrdinSearch>");
    }
    if (url.pathname.endsWith("lawSearch.do")) {
      const xml = search[q.get("query") ?? ""];
      return new Response(xml ?? "<?xml version=\"1.0\"?><OrdinSearch><totalCnt>0</totalCnt></OrdinSearch>");
    }
    const t = texts[q.get("MST") ?? ""];
    return new Response(t ?? "{}");
  }) as typeof fetch;
}
