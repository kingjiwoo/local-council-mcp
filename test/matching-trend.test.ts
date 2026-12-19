import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { matchingOf } from "../src/finance/analyze.js";
import { FinanceData, normalize } from "../src/finance/data.js";
import { LawClient } from "../src/law/client.js";
import { LofinClient, type Row } from "../src/lofin/client.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
import { RegionIndex } from "../src/regions/index.js";
import { fakeHub, rawRow } from "./helpers.js";

const NOW = new Date("2026-12-17T01:00:00Z");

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

// 도봉: 국비 사업(구비 매칭 1억) + 시비 사업(구비 매칭 1억) + 구비만 사업 2억 → 매칭 50%
const dobong = (fyr: string) => [
  rawRow({ fyr, dbiz_nm: "기초연금", cpl_amt: 10e8, bdg_ntep: 8e8, capep: 1e8, sggep: 1e8 }),
  rawRow({ fyr, dbiz_nm: "고립가구 전담기구", cpl_amt: 3e8, capep: 2e8, sggep: 1e8 }),
  rawRow({ fyr, dbiz_nm: "청년 고립 지원", cpl_amt: 2e8 }),
];
// 강북: 구비만 → 매칭 0%, 시비 0
const gangbuk = [rawRow({ fyr: "2025", laf_cd: "1119000", dbiz_nm: "청년 고립 지원", cpl_amt: 4e8 })];

describe("매칭 부담", () => {
  it("보조사업에 묶인 자체 재원의 비중", () => {
    const m = matchingOf(dobong("2025").map(normalize), "기초");
    expect(m.subsidyCount).toBe(2);
    expect(m.matchOwn).toBe(2e8);
    expect(m.ownTotal).toBe(4e8);
    expect(m.share).toBe(0.5);
    // 광역은 국비 사업만 보조사업, 시도비가 자체
    const p = matchingOf(dobong("2025").map(normalize), "광역");
    expect(p.subsidyCount).toBe(1);
    expect(p.matchOwn).toBe(2e8);
  });

  it("get_budget이 매칭 부담 줄을 보여 준다", async () => {
    const d = deps({ "1120000:2025:20251231": dobong("2025") });
    const t = await call(d, "get_budget", { region: "도봉", year: 2025, compare_prev: false });
    expect(t).toContain("매칭 부담: 국비나 시도비가 든 보조사업 2개(예산 13.0억원)에 자체(시군구비) 2.0억원이 들어갑니다.");
    expect(t).toContain("4.0억원의 50.0%");
  });
});

describe("compare_regions 재원 보기", () => {
  const d = deps({ "1120000:2025:20251231": dobong("2025"), "1119000:2025:20251231": gangbuk });

  it("국비·시도비·1인당 시도비·매칭 비중 열과 정렬", async () => {
    const t = await call(d, "compare_regions", { base: "도봉구", regions: ["강북구"], year: 2025, view: "재원", sort_by: "매칭 비중" });
    expect(t).toContain("| 순위 | 자치단체 | 대상 예산 | 국비 | 시도비 | 주민 1인당 시도비 | 자체(시군구비) | 보조사업 매칭 | 매칭 비중 | 재원 |");
    expect(t).toMatch(/\| 1 \| \*\*서울특별시 도봉구\*\* \| 15\.0억원 \| 8\.0억원 \| 3\.0억원 \| [\d,]+원 \| 4\.0억원 \| 2\.0억원 \| 50\.0% \|/);
    expect(t).toMatch(/\| 2 \| 서울특별시 강북구 \|.*\| 0\.0% \|/);
    expect(t).toContain("매칭 비중 기준 2곳 중 1위");
  });

  it("precedent='국비'면 국비를 받은 사업 목록", async () => {
    const t = await call(d, "compare_regions", { base: "도봉구", regions: ["강북구"], year: 2025, precedent: "국비" });
    expect(t).toContain("### 국비를 받은 대상 사업 (선례)");
    expect(t).toMatch(/\| 서울특별시 도봉구 \| 기초연금 \|.*\| 8\.0억원 \|/);
    expect(t).not.toContain("### 시도비를 받은 대상 사업");
  });
});

describe("get_budget 연도별 추이", () => {
  const data: Record<string, Row[]> = {
    "1120000:2022:20221231": [rawRow({ fyr: "2022", dbiz_nm: "다른 사업", cpl_amt: 1e8 })],
    "1120000:2023:20231231": [rawRow({ fyr: "2023", dbiz_nm: "청년 고립 지원", cpl_amt: 1e8 })],
    "1120000:2024:20241231": [rawRow({ fyr: "2024", dbiz_nm: "청년 고립 지원", cpl_amt: 3e8 })],
    "1120000:2025:20251231": dobong("2025"),
  };

  it("해마다 같은 조건 합계와 기준 연도 전후 연평균", async () => {
    const t = await call(deps(data), "get_budget", {
      region: "도봉",
      year: 2025,
      keywords: ["고립"],
      group_by: "세부사업",
      compare_prev: false,
      trend_from: 2022,
      mark_year: 2024,
    });
    expect(t).toContain("### 연도별 추이 (2022~2025)");
    expect(t).toMatch(/\| 2022 \| 0\.0억원 \| - \| 0 \|/);
    expect(t).toMatch(/\| 2023 \| 1\.0억원 \| 신규 \| 1 \|/);
    expect(t).toMatch(/\| \*\*2024\*\* \(기준\) \| 3\.0억원 \| \+200\.0% \| 1 \|/);
    expect(t).toContain("2024년 전(2년) 연평균 0.5억원 → 2024년부터(2년) 연평균 4.0억원");
    expect(t).toContain("단정할 수는 없습니다");
  });

  it("받지 못한 연도는 따로 적는다", async () => {
    const { "1120000:2023:20231231": _, ...rest } = data;
    const t = await call(deps(rest), "get_budget", { region: "도봉", year: 2025, keywords: ["고립"], compare_prev: false, trend_from: 2023 });
    expect(t).toContain("**받지 못한 연도**");
    expect(t).toMatch(/- 2023년 /);
  });
});
