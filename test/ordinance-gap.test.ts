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

const NOW = new Date("2026-12-17T01:00:00Z");

// 형식 예시용 검색 결과(이름·일련번호는 테스트용 임의 값)
const item = (seq: string, name: string, org: string, ef: string) =>
  `<law><자치법규일련번호>${seq}</자치법규일련번호><자치법규명><![CDATA[${name}]]></자치법규명><지자체기관명>${org}</지자체기관명><시행일자>${ef}</시행일자></law>`;
const SEARCH =
  `<?xml version="1.0"?><OrdinSearch><totalCnt>4</totalCnt>` +
  item("1", "서울특별시 도봉구 청년 기본 조례", "서울특별시 도봉구", "20200101") +
  item("2", "서울특별시 강북구 청년 기본 조례", "서울특별시 강북구", "20210301") +
  item("3", "서울특별시 노원구의회 청년 기본 조례 연구회 규정", "서울특별시 노원구", "20220101") +
  item("4", "부산광역시 중구 청년 기본 조례", "부산광역시 중구", "20190101") +
  `</OrdinSearch>`;

const youth = (laf: string, amt: number): Row[] => [
  rawRow({ fyr: "2026", laf_cd: laf, dbiz_nm: "청년 월세", cpl_amt: amt }),
  rawRow({ fyr: "2026", laf_cd: laf, dbiz_nm: "경로당", cpl_amt: 100e8 - amt }),
];
const rows = {
  "1120000:2026:20261216": youth("1120000", 3e8),
  "1119000:2026:20261216": youth("1119000", 1e8),
  "1121000:2026:20261216": youth("1121000", 2e8),
};

function deps(oc?: string, search: Record<string, string> = { "청년 기본 조례": SEARCH }, calls?: URL[]): ServerDeps {
  const lofin = new LofinClient({ apiKey: "k", fetchImpl: fakeHub(rows), backoffMs: 0 });
  return {
    lofin,
    law: new LawClient({ oc, fetchImpl: fakeLaw(search, {}, calls), backoffMs: 0 }),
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
  const r = (await client.callTool({ name: "ordinance_gap", arguments: args })) as { content: { text: string }[] };
  await client.close();
  return r.content[0]!.text;
}

const REGIONS = ["도봉구", "강북구", "노원구"];

describe("ordinance_gap", () => {
  it("인증키가 없으면 [UNCONFIRMED]", async () => {
    const t = await call(deps(), { query: "청년 기본 조례", regions: REGIONS });
    expect(t).toContain("[UNCONFIRMED]");
    expect(t).toContain("compare_regions");
  });

  it("전국 검색 한 번으로 자치단체별 유무를 나누고, 의회 규정과 다른 광역의 같은 이름은 빼며, '없다'고 단정하지 않는다", async () => {
    const calls: URL[] = [];
    const t = await call(deps("x", undefined, calls), { query: "청년 기본 조례", regions: REGIONS });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.searchParams.get("knd")).toBe("30001");
    expect(t).toMatch(/서울특별시 도봉구 \| 「서울특별시 도봉구 청년 기본 조례」 \| 2020-01-01/);
    expect(t).toMatch(/서울특별시 노원구 \| 이름 검색에서 찾지 못함/);
    expect(t).toContain("찾은 곳 2곳, 찾지 못한 곳 1곳");
    expect(t).not.toContain("부산광역시");
  });

  it("예산 조건을 주면 비중을 붙이고 조례 유무별 중앙값과 상관관계 주의를 단다", async () => {
    const t = await call(deps("x"), { query: "청년 기본 조례", regions: REGIONS, keywords: ["청년"] });
    expect(t).toContain("관련 예산 비중");
    expect(t).toContain("조례가 있는 곳 2.0%, 찾지 못한 곳 2.0%");
    expect(t).toContain("상관관계");
  });

  it("결과를 다 받지 못하면 못 찾은 곳은 '확인하지 못함'", async () => {
    const big = SEARCH.replace("<totalCnt>4</totalCnt>", "<totalCnt>1500</totalCnt>");
    // 가짜 응답은 쪽수와 상관없이 같은 4건 → 최대 10쪽까지 받아도 1500건에 못 미침
    const t = await call(deps("x", { "청년 기본 조례": big }), { query: "청년 기본 조례", regions: REGIONS });
    expect(t).toMatch(/서울특별시 노원구 \| 확인하지 못함/);
    expect(t).toMatch(/1500건 중 \d+건만/);
  });
});
