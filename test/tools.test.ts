import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { FinanceData } from "../src/finance/data.js";
import { LawClient } from "../src/law/client.js";
import { LofinClient, type Row } from "../src/lofin/client.js";
import { RegionIndex } from "../src/regions/index.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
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
  const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
  await client.close();
  return { text: r.content[0]!.text, isError: r.isError };
}

const dobong2025 = [
  rawRow({ dbiz_nm: "경로당 운영", dbiz_cd: "A", cpl_amt: 10e8 }),
  rawRow({ dbiz_nm: "청년 월세", dbiz_cd: "B", cpl_amt: 2e8 }),
  rawRow({ dbiz_nm: "민생회복 소비쿠폰", dbiz_cd: "C", cpl_amt: 700e8, fld_cd: "010", fld_nm: "일반공공행정" }),
];
const dobong2026 = [
  rawRow({ fyr: "2026", dbiz_nm: "경로당 운영", dbiz_cd: "A", cpl_amt: 20e8 }),
  rawRow({ fyr: "2026", dbiz_nm: "청년 월세", dbiz_cd: "B", cpl_amt: 3e8 }),
  rawRow({ fyr: "2026", dbiz_nm: "고유가 피해지원금", dbiz_cd: "D", cpl_amt: 300e8, fld_cd: "010", fld_nm: "일반공공행정" }),
  rawRow({ fyr: "2026", dbiz_nm: "기금 적립", dbiz_cd: "F", cpl_amt: 999e8, acnt_dv_nm: "통합재정안정화기금" }),
];

describe("get_budget", () => {
  const d = deps({ "1120000:2025:20251231": dobong2025, "1120000:2026:20261216": dobong2026 });

  it("분야별 표, 전년 비교, 눈에 띄는 사업, 출처를 준다", async () => {
    const { text } = await call(d, "get_budget", { region: "도봉" });
    expect(text).toContain("서울특별시 도봉구 2026년 세출예산");
    expect(text).toContain("기준일: 2026-12-16");
    expect(text).toContain("| 사회복지 | 23.0억원");
    expect(text).not.toContain("기금 적립");
    expect(text).toContain("고유가 피해지원금");
    expect(text).toContain("민생회복 소비쿠폰");
    expect(text).toMatch(/경로당 운영.*\+100\.0%/);
    expect(text).toContain("출처: 지방재정365");
    expect(text).toContain("삭감·증액");
  });

  it("키워드로 거른다", async () => {
    const { text } = await call(d, "get_budget", { region: "도봉구", keywords: ["청년"], group_by: "세부사업" });
    expect(text).toContain("청년 월세");
    expect(text).not.toContain("경로당");
  });

  it("동명 자치단체는 되묻는다", async () => {
    const r = await call(d, "get_budget", { region: "중구" });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("물어본 뒤");
  });

  it("자료 없으면 '해당 데이터 없음', 실패와 구분", async () => {
    const r = await call(d, "get_budget", { region: "도봉구", year: 2020 });
    expect(r.text).toContain("해당 데이터 없음");
    expect(r.isError).toBeFalsy();
  });

  it("광역은 시도비를 자체 재원으로 표기한다", async () => {
    const row = rawRow({ fyr: "2026", laf_cd: "1100000", dbiz_nm: "버스 지원", cpl_amt: 10e8, bdg_ntep: 2e8, capep: 8e8, sggep: 0 });
    const d2 = deps({ "1100000:2026:20261216": [row] });
    const r = await call(d2, "get_budget", { region: "서울특별시", compare_prev: false });
    expect(r.text).toContain("자체(시도비) 8.0억원");
    expect(r.text).not.toContain("자체(시군구비)");
  });
});

describe("compare_regions", () => {
  const seoul: Record<string, Row[]> = {};
  for (const r of RegionIndex.fromFile(config.regionsPath).localsOf("1100000")) {
    const share = r.lafCd === "1120000" ? 0.5 : 0.1;
    for (const [fyr, ymd] of [["2025", "20251231"], ["2026", "20261216"]] as const) {
      seoul[`${r.lafCd}:${fyr}:${ymd}`] = [
        rawRow({ fyr, laf_cd: r.lafCd, dbiz_nm: "청년 사업", dbiz_cd: "Y", cpl_amt: share * 100e8 }),
        rawRow({ fyr, laf_cd: r.lafCd, dbiz_nm: "기타 사업", dbiz_cd: "Z", cpl_amt: (1 - share) * 100e8 }),
      ];
    }
  }
  delete seoul["1135000:2026:20261216"]; // 강동구 자료 없음

  it("서울 전체 구를 비교하고 기준 자치단체 순위를 밝힌다", async () => {
    const { text } = await call(deps(seoul), "compare_regions", { base: "도봉구", group: "province_all", keywords: ["청년"] });
    expect(text).toContain("서울특별시의 모든 기초자치단체 25곳");
    expect(text).toMatch(/\| 1 \| \*\*서울특별시 도봉구\*\* \| 50\.0억원/);
    expect(text).toContain("도봉구는 비중 기준 24곳 중 1위");
    expect(text).toContain("자료를 받지 못한 곳");
    expect(text).toContain("서울특별시 강동구: 해당 데이터 없음");
    expect(text).toContain("세부사업명 검색");
  });

  it("광역 비교에는 구조 차이 주의 문구", async () => {
    const { text } = await call(deps({}), "compare_regions", { base: "서울특별시", peer_count: 2 });
    expect(text).toContain("주의: 특별시·광역시는");
  });
});

describe("get_execution", () => {
  const mk = (fyr: string, cash: number, spent: number) => [
    rawRow({ fyr, dbiz_nm: "문화회관 건립", dbiz_cd: "H", cpl_amt: cash, bdg_cash_amt: cash, ep_amt: spent }),
    rawRow({ fyr, dbiz_nm: "경로당 운영", dbiz_cd: "A", cpl_amt: 10e8, bdg_cash_amt: 10e8, ep_amt: 9.5e8 }),
  ];
  const d = deps({
    "1120000:2023:20231231": mk("2023", 50e8, 0),
    "1120000:2024:20241231": mk("2024", 50e8, 0),
    "1120000:2025:20251231": mk("2025", 30e8, 1e8),
  });

  it("기본은 지난 회계연도, 연속 저집행과 불용·이월 한계를 밝힌다", async () => {
    const { text } = await call(d, "get_execution", { region: "도봉구" });
    expect(text).toContain("도봉구 2025년 세출 집행 실적");
    expect(text).toContain("3년 연속 집행률 50% 미만");
    expect(text).toMatch(/문화회관 건립 \| 복지정책과 \| 0\.0% \(50\.0억원\) \| 0\.0% \(50\.0억원\) \| 3\.3% \(30\.0억원\)/);
    expect(text).not.toMatch(/경로당 운영 \| 복지정책과 \| 95/);
    expect(text).toContain("불용액과 다음 해 이월액이 합쳐진");
  });

  it("일부 연도 자료가 없으면 받은 해만으로 보고 밝힌다", async () => {
    const d2 = deps({ "1120000:2024:20241231": mk("2024", 50e8, 0), "1120000:2025:20251231": mk("2025", 30e8, 1e8) });
    const { text } = await call(d2, "get_execution", { region: "도봉구" });
    expect(text).toContain("2023년 자료 없음");
    expect(text).toContain("2년 연속");
  });
});

describe("상임위 필터", () => {
  const d = deps({
    "1120000:2025:20251231": [
      rawRow({ dbiz_nm: "경로당 운영", dbiz_cd: "A", cpl_amt: 10e8, dept_nm: "어르신장애인과" }),
      rawRow({ dbiz_nm: "구청사 보수", dbiz_cd: "B", cpl_amt: 5e8, dept_nm: "행정지원과" }),
    ],
    "1120000:2026:20261216": [
      rawRow({ fyr: "2026", dbiz_nm: "경로당 운영", dbiz_cd: "A", cpl_amt: 12e8, dept_nm: "어르신장애인과" }),
      rawRow({ fyr: "2026", dbiz_nm: "구청사 보수", dbiz_cd: "B", cpl_amt: 6e8, dept_nm: "행정지원과" }),
    ],
  });

  it("복지건설위원회 소관만", async () => {
    const { text } = await call(d, "get_budget", { region: "도봉구", committee: "복지건설", group_by: "부서" });
    expect(text).toContain("도봉구의회 복지건설위원회 소관");
    expect(text).toContain("어르신장애인과");
    expect(text).not.toContain("행정지원과 |");
    expect(text).toContain("도봉구의회 기본 조례");
  });

  it("없는 위원회, 대응표 없는 자치단체", async () => {
    expect((await call(d, "get_budget", { region: "도봉구", committee: "교육위원회" })).text).toContain("찾지 못했습니다");
    const r = await call(d, "get_budget", { region: "강북구", committee: "복지" });
    expect(r.text).toContain("대응표는 선택 사항");
    expect(r.text).toContain("departments=");
    // 서울시의회처럼 설정은 있지만 대응표가 빈 경우도 같은 안내
    expect((await call(d, "get_budget", { region: "서울특별시", committee: "보건복지" })).text).toContain("대응표는 선택 사항");
  });

  it("departments로 부서 이름 일부를 지정하고, 잡힌 부서를 보여 준다", async () => {
    const d3 = deps({ "1120000:2025:20251231": dobong2025, "1120000:2026:20261216": dobong2026 });
    const r = await call(d3, "get_budget", { region: "도봉구", year: 2026, departments: ["복지정책"] });
    expect(r.text).toContain("부서 '복지정책'");
    expect(r.text).toContain("조회된 부서(1곳): 복지정책과");
    const none = await call(d3, "get_budget", { region: "도봉구", year: 2026, departments: ["없는부서"] });
    expect(none.text).toContain("조회된 부서: 없음");
  });
});

describe("프롬프트와 리소스", () => {
  async function client() {
    const server = createServer(deps({}));
    const c = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), c.connect(b)]);
    return c;
  }

  it("업무 프롬프트 4개", async () => {
    const c = await client();
    const { prompts } = await c.listPrompts();
    expect(prompts.map((p) => p.name).sort()).toEqual(["audit_briefing", "budget_questions", "data_request", "ordinance_cost_reference", "speech_evidence"]);
    const p = await c.getPrompt({ name: "data_request", arguments: { region: "도봉구", committee: "복지건설위원회" } });
    const t = (p.messages[0]!.content as { text: string }).text;
    expect(t).toContain("get_execution(region='도봉구', committee='복지건설위원회')");
    expect(t).toContain("지방자치법 제48조");
    expect(t).toContain("확인하지 못함");
    await c.close();
  });

  it("용어, 한계, 의회 대응표 리소스", async () => {
    const c = await client();
    const g = await c.readResource({ uri: "council://glossary" });
    expect((g.contents[0] as { text: string }).text).toContain("예산현액");
    const l = await c.readResource({ uri: "council://data-limits" });
    const lt = (l.contents[0] as { text: string }).text;
    expect(lt).toContain("불용액과 다음 해 이월액");
    expect(lt).toContain("금액 단위는 원입니다");
    expect(lt).toContain("의회에 낸 예산안");
    expect((g.contents[0] as { text: string }).text).toContain("예산안");
    const { resources } = await c.listResources();
    expect(resources.map((r) => r.uri)).toContain("council://councils/dobong");
    const d = await c.readResource({ uri: "council://councils/dobong" });
    expect((d.contents[0] as { text: string }).text).toContain("복지건설위원회");
    await c.close();
  });
});
