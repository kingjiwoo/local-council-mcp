import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { fundingMatches, fundingMix } from "../src/finance/analyze.js";
import { FinanceData } from "../src/finance/data.js";
import { LawClient } from "../src/law/client.js";
import { LofinClient, type Row } from "../src/lofin/client.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
import { RegionIndex } from "../src/regions/index.js";
import { fakeHub, rawRow } from "./helpers.js";

const NOW = new Date("2026-12-17T01:00:00Z");

describe("재원 구성", () => {
  it("기초는 국·시도·자체로, 광역은 시도비를 자체로 합친다", () => {
    const t = { natl: 50, prov: 25, local: 25, etc: 0 };
    expect(fundingMix(t, "기초")).toBe("국 50%·시도 25%·자체 25%");
    expect(fundingMix(t, "광역")).toBe("국 50%·자체 50%");
    expect(fundingMix({ natl: 0, prov: 0, local: 0, etc: 0 }, "기초")).toBe("-");
  });

  it("재원으로 거른다", () => {
    const prov = { natl: 0, prov: 1, local: 0, etc: 0 };
    const own = { natl: 0, prov: 0, local: 1, etc: 0 };
    const natl = { natl: 1, prov: 0, local: 1, etc: 0 };
    expect(fundingMatches(prov, "시도비 포함")).toBe(true);
    expect(fundingMatches(own, "시도비 포함")).toBe(false);
    expect(fundingMatches(own, "자체만")).toBe(true);
    expect(fundingMatches(natl, "자체만")).toBe(false);
    expect(fundingMatches(natl, "국비 포함")).toBe(true);
    expect(fundingMatches(own, "전체")).toBe(true);
  });
});

function deps(data: Record<string, Row[]>): ServerDeps {
  const lofin = new LofinClient({ apiKey: "k", fetchImpl: fakeHub(data), backoffMs: 0 });
  return {
    lofin,
    law: new LawClient(),
    councils: loadCouncils(config.councilsDir),
    regions: RegionIndex.fromFile(config.regionsPath),
    finance: new FinanceData(lofin, { now: () => NOW }),
  };
}

async function call(d: ServerDeps, name: string, args: Record<string, unknown>) {
  const server = createServer(d);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[] };
  await client.close();
  return r.content[0]!.text;
}

const rows = [
  rawRow({ dbiz_nm: "고립가구 전담기구", cpl_amt: 2e8, capep: 2e8, sggep: 0 }),
  rawRow({ dbiz_nm: "고립위기가구 지원", cpl_amt: 1e8 }),
];

describe("get_budget 재원", () => {
  const d = deps({ "1120000:2025:20251231": rows });

  it("세부사업마다 재원 비율을 보여 준다", async () => {
    const t = await call(d, "get_budget", { region: "도봉", year: 2025, group_by: "세부사업", keywords: ["고립"], compare_prev: false });
    expect(t).toMatch(/고립가구 전담기구.*\| 시도 100% \|/);
    expect(t).toMatch(/고립위기가구 지원.*\| 자체 100% \|/);
    expect(t).toContain("재원 합계 기준");
  });

  it("funding='시도비 포함'이면 시도비가 들어간 사업만", async () => {
    const t = await call(d, "get_budget", { region: "도봉", year: 2025, group_by: "세부사업", funding: "시도비 포함", compare_prev: false });
    expect(t).toContain("고립가구 전담기구");
    expect(t).not.toContain("고립위기가구 지원");
    expect(t).toContain("재원: 시도비 포함");
  });
});

describe("get_budget 기금 안내", () => {
  it("기금에 조건에 맞는 사업이 있으면 알려 준다", async () => {
    const d = deps({ "1120000:2025:20251231": [...rows, rawRow({ dbiz_nm: "사회적 고립‧은둔 청년 지원", cpl_amt: 2e7, acnt_dv_nm: "청년기금" })] });
    const t = await call(d, "get_budget", { region: "도봉", year: 2025, keywords: ["은둔", "고립"], group_by: "세부사업", compare_prev: false });
    expect(t).toContain("회계 범위(일반+특별) 밖에 조건에 맞는 사업이 1개 더 있습니다: 사회적 고립‧은둔 청년 지원(청년기금");
    const all = await call(d, "get_budget", { region: "도봉", year: 2025, keywords: ["은둔"], scope: "전체", group_by: "세부사업", compare_prev: false });
    expect(all).not.toContain("밖에 조건에 맞는");
  });
});

describe("compare_regions 시도비 선례", () => {
  const data: Record<string, Row[]> = {};
  for (const r of RegionIndex.fromFile(config.regionsPath).localsOf("1100000")) {
    const prov = r.lafCd === "1121000" ? 3e7 : 0; // 노원구만 시도비
    data[`${r.lafCd}:2025:20251231`] = [
      rawRow({ laf_cd: r.lafCd, dbiz_nm: "고립가구 지원", cpl_amt: 4e7, capep: prov, sggep: 4e7 - prov }),
    ];
    data[`${r.lafCd}:2024:20241231`] = [];
  }

  it("시도비 열·비율 정렬과 시도비를 받은 사업 목록을 보여 준다", async () => {
    const t = await call(deps(data), "compare_regions", { base: "도봉구", group: "province_all", keywords: ["고립"], year: 2025, sort_by: "시도비 비율" });
    expect(t).toMatch(/\| 1 \| 서울특별시 노원구 \|.*\| 0\.3억원 \| 시도 75%·자체 25% \|/);
    expect(t).toContain("### 시도비를 받은 대상 사업 (선례)");
    expect(t).toContain("25곳 중 1곳이 조건에 맞는 사업에 시도비를 받았습니다");
    expect(t).toMatch(/\| 서울특별시 노원구 \| 고립가구 지원 \|/);
    expect(t).toContain("서울특별시 도봉구는 조건에 맞는 사업에 시도비가 들어간 것이 없습니다");
  });

  it("광역끼리 비교하면 시도비 열을 내지 않는다", async () => {
    const t = await call(deps({}), "compare_regions", { regions: ["서울특별시", "부산광역시"], keywords: ["고립"], year: 2025 });
    expect(t).not.toContain("선례");
  });
});
