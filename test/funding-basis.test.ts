import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { FinanceData } from "../src/finance/data.js";
import { LawClient } from "../src/law/client.js";
import { LofinClient } from "../src/lofin/client.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
import { RegionIndex } from "../src/regions/index.js";
import { timingNote } from "../src/tools/findFundingBasis.js";
import { fakeHub, fakeLaw, rawRow } from "./helpers.js";

const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");
const NOW = new Date("2026-12-19T01:00:00Z");

// 2026-12-19 실제 응답(org=6110000, knd=30001). 인증키는 가림
const SEARCH = {
  고립: fx("search_seoul_goryp.xml"),
  보조금: fx("search_seoul_bojogeum.xml"),
  // knd=30002(규칙)
  "서울특별시 지방보조금 관리 조례 시행규칙": fx("search_seoul_bojogeum_rule.xml"),
  // 2026-12-20 국가 법령 검색(target=law)
  "law:보조금 관리에 관한 법률": fx("search_law_bojogeum.xml"),
  "law:보조금 관리에 관한 법률 시행령": fx("search_law_bojogeum.xml"),
  "law:국가재정법": fx("search_law_fiscal.xml"),
  "law:고독사": fx("search_law_godoksa.xml"),
};
const TEXTS = {
  "2001369": fx("ordin_2001369.json"),
  "2054509": fx("ordin_2054509.json"),
  "2070423": fx("ordin_2070423.json"),
  // 시행규칙: 조문 앞 4개, 별표 1·2만 남김
  "2130717": fx("ordin_2130717.json"),
  // 국가 법령: 필요한 조문과 별표만 남김
  "292123": fx("law_292123.json"),
  "286449": fx("law_286449.json"),
  "292785": fx("law_292785.json"),
  "254853": fx("law_254853.json"),
};

function deps(): ServerDeps {
  const lofin = new LofinClient({
    apiKey: "k",
    fetchImpl: fakeHub({
      "1120000:2026:20261218": [
        rawRow({ fyr: "2026", dbiz_nm: "고립위기가구 지원 체계 구축", cpl_amt: 1.5e7 }),
        rawRow({ fyr: "2026", dbiz_nm: "지역단위 고립가구 전담기구 운영사업", cpl_amt: 2e7, capep: 2e7, sggep: 0 }),
      ],
      "1100000:2026:20261218": [rawRow({ fyr: "2026", laf_cd: "1100000", dbiz_nm: "지역단위 고립가구 전담기구 운영", dept_nm: "복지실 고독대응과", cpl_amt: 7e8 })],
    }),
    backoffMs: 0,
  });
  return {
    lofin,
    law: new LawClient({ oc: "x", fetchImpl: fakeLaw(SEARCH, TEXTS), backoffMs: 0 }),
    councils: loadCouncils(config.councilsDir),
    regions: RegionIndex.fromFile(config.regionsPath),
    finance: new FinanceData(lofin, { now: () => NOW }),
  };
}

async function call(args: Record<string, unknown>) {
  const server = createServer(deps());
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name: "find_funding_basis", arguments: args })) as { content: { text: string }[]; isError?: boolean };
  await client.close();
  return { text: r.content[0]!.text, isError: r.isError };
}

describe("find_funding_basis", () => {
  it("우리 구 자체 재원 사업, 광역 조례의 자치구 지원 조항, 보조율, 광역 사업, 시기를 모은다", async () => {
    const { text } = await call({ region: "도봉", keywords: ["고립"] });
    expect(text).toContain("자체 재원만으로 하는 사업 1개: 고립위기가구 지원 체계 구축");
    // 고독사 조례 제7조④: 자치구 등에 비용 지원
    expect(text).toContain("「서울특별시 고독사 예방 및 사회적 고립가구 안전망 확충을 위한 조례」");
    expect(text).toMatch(/제7조\(예방 및 지원사업\) — \*\*기초자치단체가 대상에 들어 있음\*\*/);
    expect(text).toContain("자치구 및 기관");
    // 고립청년 조례 제9조: 비영리법인·단체만
    expect(text).toMatch(/제9조\(지원사업\) — 기초자치단체가 대상으로 명시되지 않음/);
    expect(text).toContain("'구·시·군 사업 지원' 조항 신설");
    // 지방보조금 관리 조례
    expect(text).toContain("「서울특별시 지방보조금 관리 조례」");
    expect(text).toContain("사회복지 : 30퍼센트부터 100퍼센트까지");
    expect(text).toContain("제6조(자치구의 부담의무)");
    expect(text).not.toContain("제10조(지방보조금의 교부 신청)");
    // 시행규칙 별표 1: 고립 사업은 없고 포괄 항목(91)을 인용
    expect(text).toContain("「서울특별시 지방보조금 관리 조례 시행규칙」");
    expect(text).toContain("보조 대상 사업 91개");
    expect(text).toContain("'고립'가 든 보조 대상 사업이 없습니다");
    expect(text).toMatch(/\| 91 \| 그 밖에 서울특별시와 자치구 상호간에 이해관계가 있고 보조금의 교부가 필요한 사업 \|/);
    expect(text).not.toContain("kind='규칙')로 확인하세요");
    // 광역 예산과 시기
    expect(text).toMatch(/\| 지역단위 고립가구 전담기구 운영 \| 복지실 고독대응과 \| 7\.0억원 \|/);
    expect(text).toContain("지방재정법 제23조②");
    expect(text).toContain("2027년 광역 추가경정예산이나 2028년 본예산");
  });

  it("시행규칙 별표에서 낱말이 든 사업의 보조율을 인용한다", async () => {
    const { text } = await call({ region: "도봉", keywords: ["노인맞춤돌봄"], ordinance_queries: ["고립"] });
    expect(text).toContain("사업명에 '노인맞춤돌봄'가 든 사업 1개");
    expect(text).toMatch(/\| 33 \| 노인맞춤돌봄서비스 \| 지방비의 50% \|/);
  });

  it("국비: 기준보조율 별표, 법률의 국가 보조 조항, 신청 시기", async () => {
    const { text } = await call({ region: "도봉", keywords: ["돌봄"], law_queries: ["고독사"] });
    expect(text).toContain("### 5. 국비(국고보조) 근거");
    expect(text).toContain("보조금 지급 대상 사업의 범위와 기준보조율(제4조제1항 본문 관련): 보조 대상 사업 122개");
    expect(text).toMatch(/\| 79 \| 방과 후 돌봄서비스 \| 서울: 30 지방: 50 \|/);
    expect(text).toMatch(/\| 122 \| 그 밖에 국가와/);
    expect(text).toContain("「고독사 예방 및 관리에 관한 법률」 (시행 2024-03-15, 소관 보건복지부 지역복지과 044-202-3124)");
    expect(text).toMatch(/제19조\(비용의 지원 등\) — \*\*지방자치단체에 보조·지원할 수 있다고 명시\*\*/);
    expect(text).toMatch(/제16조\(고독사 예방을 위한 상담ㆍ교육\) — 지방자치단체가 받는 쪽으로 명시되지 않음/);
    expect(text).toContain("해당 회계연도의 전년도 4월 30일 이전");
    expect(text).toContain("매년 5월 31일까지");
    expect(text).toContain("가장 빠른 대상은 2028년 국가 예산(2027-04-30 이전 신청)");
    expect(text).not.toContain("[UNCONFIRMED]");
  });

  it("국비 근거 법률을 못 찾으면 law_queries를 안내한다", async () => {
    const { text } = await call({ region: "도봉", keywords: ["고립"] });
    expect(text).toContain("찾지 못함 [NO_MATCH]: 법률 이름에서 '고립'를 찾지 못했습니다. law_queries");
  });

  it("광역을 주면 되묻는다", async () => {
    const r = await call({ region: "서울특별시", keywords: ["고립"] });
    expect(r.text).toMatch(/^\[NEEDS_INPUT\]/);
  });

  it("요청 시기: 의결 기한 전후", () => {
    expect(timingNote("20261110")).toContain("2027년 광역 본예산은 2026-12-16");
    expect(timingNote("20261219")).toContain("기한(2026-12-16, 회계연도 시작 15일 전)이 지났습니다");
  });
});
