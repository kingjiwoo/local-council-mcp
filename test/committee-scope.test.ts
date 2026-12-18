import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { FinanceData } from "../src/finance/data.js";
import { LawClient } from "../src/law/client.js";
import { LofinClient, type Row } from "../src/lofin/client.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
import { RegionIndex } from "../src/regions/index.js";
import { fakeHub, fakeLaw, rawRow } from "./helpers.js";

const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");
const NOW = new Date("2026-12-17T01:00:00Z");

// 2026-12-19 실제 응답(org=6110000). 링크의 인증키는 가림
const SEARCH = {
  "도봉구의회 위원회": fx("search_dobong_uihoe_wiwon.xml"),
  "도봉구의회 기본 조례": fx("search_dobong_uihoe_basic.xml"),
  "도봉구의회 회의규칙": fx("search_dobong_uihoe_rule.xml"),
  "도봉구 행정기구 시행규칙": fx("search_dobong_orgrule.xml"),
  "서울특별시의회 위원회": fx("search_seoul_uihoe_wiwon.xml"),
  "서울특별시의회 기본 조례": fx("search_seoul_uihoe_basic.xml"),
  "서울특별시의회 회의규칙": fx("search_seoul_uihoe_rule.xml"),
};
const TEXTS = { "2160349": fx("ordin_2160349.json"), "2093357": fx("ordin_2093357.json"), "2165313": fx("ordin_2165313.json") };

function deps(opts: { oc?: string; search?: Record<string, string>; texts?: Record<string, string>; calls?: URL[]; rows?: Record<string, Row[]> } = {}): ServerDeps {
  const lofin = new LofinClient({ apiKey: "k", fetchImpl: fakeHub(opts.rows ?? {}), backoffMs: 0 });
  return {
    lofin,
    law: new LawClient({ oc: opts.oc, fetchImpl: fakeLaw(opts.search ?? SEARCH, opts.texts ?? TEXTS, opts.calls), backoffMs: 0 }),
    councils: loadCouncils(config.councilsDir),
    regions: RegionIndex.fromFile(config.regionsPath),
    finance: new FinanceData(lofin, { now: () => NOW }),
  };
}

async function call(d: ServerDeps, args: Record<string, unknown>) {
  const server = createServer(d);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name: "get_committee_scope", arguments: args })) as { content: { text: string }[] };
  await client.close();
  return r.content[0]!.text;
}

describe("get_committee_scope", () => {
  it("의회 설정 대응표가 있으면 그것을 먼저 (도봉구)", async () => {
    const t = await call(deps({ oc: "x" }), { region: "도봉구" });
    expect(t).toContain("의회 설정 대응표");
    expect(t).toContain("복지건설위원회");
  });

  it("인증키가 없으면 [UNCONFIRMED]와 대안 안내, 재정 도구는 영향 없음", async () => {
    const t = await call(deps(), { region: "도봉구", source: "ordinance" });
    expect(t).toContain("[UNCONFIRMED]");
    expect(t).toContain("LAW_OC");
    expect(t).toContain("departments");
  });

  it("조례에서 소관 조문을 찾아 원문과 출처(조문, 시행일, 일련번호)를 돌려준다", async () => {
    const calls: URL[] = [];
    const t = await call(deps({ oc: "x", calls }), { region: "도봉구", source: "ordinance", committee: "복지건설위원회" });
    expect(t).toContain("「서울특별시 도봉구의회 기본 조례」 제35조, 시행 2026-08-13");
    expect(t).toContain("일련번호 2160349");
    // 한 줄로 오는 조문을 항·호·목으로 나누고 개정 표기는 남긴다
    expect(t).toContain("> ② 상임위원회의 소관은 다음과 같다. <개정 2023. 2. 23., 2024. 10. 31.>\n> 1. 운영위원회");
    expect(t).toContain("> 3. 복지건설위원회\n>   가. 복지가족국 소관에 속하는 사항");
    expect(t).toContain("bureaus=");
    // 광역 기관코드로 범위를 좁혀 검색
    expect(calls.filter((u) => u.pathname.endsWith("lawSearch.do")).every((u) => u.searchParams.get("org") === "6110000")).toBe(true);
    // 기본 조례에서 찾았으므로 우선순위가 낮은 회의규칙(2080017)은 읽지 않는다
    expect(calls.some((u) => u.searchParams.get("MST") === "2080017")).toBe(false);
  });

  it("서울특별시의회: 기본 조례 제33조 (전국 검색 1,000건+에 묻히지 않음)", async () => {
    const t = await call(deps({ oc: "x" }), { region: "서울특별시", committee: "보건복지위원회" });
    expect(t).toContain("「서울특별시의회 기본 조례」 제33조, 시행 2026-08-27");
    expect(t).toContain("> 6. 보건복지위원회\n>   가. 복지실 소관에 속하는 사항\n>   나. 시민건강국 소관에 속하는 사항\n>   다. 여성가족실 소관에 속하는 사항");
    expect(t).toContain(">   바. 삭제 <2022.8.8>\n>   사. 인재개발원");
  });

  it("국 이름으로 시행규칙의 국 조문(소속 과)과 지방재정365 부서 이름을 돌려준다", async () => {
    const rows = { "1120000:2026:20261216": [rawRow({ fyr: "2026", dbiz_nm: "경로당", cpl_amt: 1e8, dept_nm: "어르신장애인과" })] };
    const t = await call(deps({ oc: "x", rows }), { region: "도봉구", bureaus: ["복지가족국", "보건소", "없는국"] });
    expect(t).toContain("「서울특별시 도봉구 행정기구 설치 조례 시행규칙」, 시행 2026-01-01");
    expect(t).toContain("제25조(복지가족국)");
    expect(t).toContain("어르신장애인과장");
    expect(t).toContain("제43조(보건소)");
    expect(t).toContain("보건지소장");
    expect(t).toContain("'없는국' 조문을 찾지 못했습니다");
    expect(t).toContain("지방재정365 2026년 예산의 부서 이름(1곳): 어르신장애인과");
  });

  it("인증 실패(키·서버 IP 미등록)는 원인을 밝혀 [UNCONFIRMED]", async () => {
    const f = (async () => new Response(fx("auth_error.xml"))) as typeof fetch;
    const d = { ...deps(), law: new LawClient({ oc: "x", fetchImpl: f, backoffMs: 0 }) };
    const t = await call(d, { region: "도봉구", source: "ordinance" });
    expect(t).toContain("[UNCONFIRMED]");
    expect(t).toContain("IP");
  });

  it("조례를 못 찾으면 '없다'고 하지 않고 [UNCONFIRMED]", async () => {
    const t = await call(deps({ oc: "x", search: {} }), { region: "강북구" });
    expect(t).toContain("[UNCONFIRMED]");
    expect(t).toContain("단정하지 마세요");
  });

  it("다른 자치단체의 같은 이름 의회 조례는 고르지 않는다", async () => {
    // 강동구로 물었는데 검색 결과에는 도봉구 것만 있으면 못 찾음
    const t = await call(deps({ oc: "x", search: { "강동구의회 기본 조례": fx("search_dobong_uihoe_basic.xml") } }), { region: "강동구" });
    expect(t).toContain("[UNCONFIRMED]");
  });
});
