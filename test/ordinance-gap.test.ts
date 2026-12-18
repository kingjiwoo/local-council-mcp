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
  item("5", "전남광주통합특별시 북구 청년 기본 조례", "전남광주통합특별시 북구", "20260701") +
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

  it("검색 한 번(같은 광역이면 광역 기관코드로 좁힘)으로 유무를 나누고, 의회 규정과 다른 광역의 같은 이름은 빼며, '없다'고 단정하지 않는다", async () => {
    const calls: URL[] = [];
    const t = await call(deps("x", undefined, calls), { query: "청년 기본 조례", regions: REGIONS });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.searchParams.get("knd")).toBe("30001");
    expect(calls[0]!.searchParams.get("org")).toBe("6110000");
    expect(t).toMatch(/서울특별시 도봉구 \| 「서울특별시 도봉구 청년 기본 조례」 \| 2020-01-01/);
    expect(t).toMatch(/서울특별시 노원구 \| 이름 검색에서 찾지 못함/);
    expect(t).toContain("찾은 곳 2곳, 찾지 못한 곳 1곳");
    expect(t).not.toContain("부산광역시");
  });

  it("광역이 섞이면 전국 검색, 광주·전남은 법령정보센터의 '전남광주통합특별시' 이름으로 맞춘다", async () => {
    const calls: URL[] = [];
    const t = await call(deps("x", undefined, calls), { query: "청년 기본 조례", regions: ["도봉구", "광주광역시 북구"] });
    expect(calls[0]!.searchParams.get("org")).toBeNull();
    expect(t).toMatch(/광주광역시 북구 \| 「전남광주통합특별시 북구 청년 기본 조례」/);
  });

  it("실제 응답: 이름이 제각각인 조례를 여러 검색어로 합쳐 찾는다 (서울 25개 구)", async () => {
    const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");
    const search = {
      "고립 은둔 청년": fx("search_gap_goripeundun.xml"),
      "은둔형 외톨이": fx("search_gap_eundunhyeong.xml"),
      "고립 청년": fx("search_gap_goripcheongnyeon.xml"),
    };
    const one = await call(deps("x", search), { query: "고립 은둔 청년", base: "도봉구" });
    expect(one).toContain("찾은 곳 1곳");
    const t = await call(deps("x", search), { query: "고립 은둔 청년", alt_queries: ["은둔형 외톨이", "고립 청년"], base: "도봉구" });
    expect(t).toContain("「서울특별시 도봉구 고립ㆍ은둔청년 지원에 관한 조례」 | 2023-11-09");
    expect(t).toContain("서울특별시 강북구 | 「서울특별시 강북구 은둔형 외톨이 지원에 관한 조례」");
    expect(t).toContain("서울특별시 강동구 | 「서울특별시 강동구 사회적 고립청년 지원 조례」");
    expect(t).toMatch(/서울특별시 강남구 \| 이름 검색에서 찾지 못함/);
    expect(t).toContain("25곳 중 조례 이름 검색에서 찾은 곳 20곳, 찾지 못한 곳 5곳");
    expect(t).toContain("'은둔형 외톨이' 12건");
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
