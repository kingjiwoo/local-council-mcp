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

const SEARCH = { "도봉구의회": fx("search_dobong_uihoe.xml"), "도봉구 행정기구 설치 조례 시행규칙": fx("search_dobong_orgrule.xml") };
const TEXTS = { "2160349": fx("ordin_2160349.json"), "2093357": fx("ordin_2093357.json") };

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
    expect(t).toContain("> 3. 복지건설위원회");
    expect(t).toContain("> 가. 복지가족국 소관에 속하는 사항");
    expect(t).toContain("bureaus=");
    // 기본 조례에서 찾았으므로 우선순위가 낮은 회의규칙은 읽지 않는다
    expect(calls.some((u) => u.searchParams.get("MST") === "1900001")).toBe(false);
  });

  it("국 이름으로 시행규칙의 국 조문(소속 과)과 지방재정365 부서 이름을 돌려준다", async () => {
    const rows = { "1120000:2026:20261216": [rawRow({ fyr: "2026", dbiz_nm: "경로당", cpl_amt: 1e8, dept_nm: "어르신장애인과" })] };
    const t = await call(deps({ oc: "x", rows }), { region: "도봉구", bureaus: ["복지가족국", "보건소", "없는국"] });
    expect(t).toContain("「서울특별시 도봉구 행정기구 설치 조례 시행규칙」, 시행 2026-01-01");
    expect(t).toContain("제25조(복지가족국)");
    expect(t).toContain("어르신장애인과장");
    expect(t).toContain("제43조(보건소)");
    expect(t).toContain("'없는국' 조문을 찾지 못했습니다");
    expect(t).toContain("지방재정365 2026년 예산의 부서 이름(1곳): 어르신장애인과");
  });

  it("조례를 못 찾으면 '없다'고 하지 않고 [UNCONFIRMED]", async () => {
    const t = await call(deps({ oc: "x", search: {} }), { region: "강북구" });
    expect(t).toContain("[UNCONFIRMED]");
    expect(t).toContain("단정하지 마세요");
  });

  it("다른 자치단체의 같은 이름 의회 조례는 고르지 않는다", async () => {
    // 강동구로 물었는데 검색 결과에는 도봉구 것만 있으면 못 찾음
    const t = await call(deps({ oc: "x", search: { "강동구의회": fx("search_dobong_uihoe.xml") } }), { region: "강동구" });
    expect(t).toContain("[UNCONFIRMED]");
  });
});
