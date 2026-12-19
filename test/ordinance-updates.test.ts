import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { FinanceData } from "../src/finance/data.js";
import { LawClient, parseLinkXml, parseOldNewJson, type LinkRow, type OrdinItem } from "../src/law/client.js";
import { lawOwnOrgCode } from "../src/law/orgs.js";
import { allPages, findStale } from "../src/law/updates.js";
import { LofinClient } from "../src/lofin/client.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
import { RegionIndex } from "../src/regions/index.js";
import { fakeHub, fakeLaw } from "./helpers.js";

const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");
const NOW = new Date("2026-12-20T01:00:00Z");
const regions = RegionIndex.fromFile(config.regionsPath);

const link = (ordSeq: string, ordName: string, lawName: string, lawProm: string, lawEff = lawProm, ordKind = "조례"): LinkRow => ({ ordSeq, ordName, ordKind, lawName, lawId: "1", lawProm, lawEff });
const ord = (seq: string, name: string, promulgated: string, kind = "조례"): OrdinItem => ({ seq, name, org: "서울특별시 도봉구", kind, promulgated, effective: promulgated });

describe("상위법 개정 뒤 그대로인 자치법규", () => {
  it("연계 목록(실제 응답)을 읽는다: 공포일은 상위 법령의 것", () => {
    const r = parseLinkXml(fx("lnkorg_dobong.xml"));
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.value.total).toBe(380);
    expect(r.value.items[0]).toMatchObject({ ordSeq: "1890273", ordName: "서울특별시 도봉구 가축사육제한에 관한 조례", lawName: "가축분뇨의 관리 및 이용에 관한 법률", lawProm: "20260317", lawEff: "20260918" });
  });

  it("신구법 비교(실제 응답)에서 바뀐 조를 가린다: (현행과 같음)·(생략)은 바뀐 것으로 보지 않음", () => {
    const r = parseOldNewJson(fx("oldnew_292991.json"));
    expect(r).toMatchObject({
      kind: "ok",
      value: {
        name: "자동차관리법 시행규칙",
        promulgated: "20261217",
        revision: "일부개정",
        oldEffective: "20261203",
        changed: ["제55조(튜닝의 승인대상 및 승인기준 등)", "제55조의3(자동차제작자등의 튜닝 작업 범위)", "제56조의4(안전성확인 대상 튜닝장치 및 안전성확인 기준)", "제56조의5(안전성확인 절차)"],
      },
    });
  });

  it("상위 법령 공포일이 조례 마지막 공포일보다 늦고 기준일 이후인 것만, 최근 순", () => {
    const { stale, unmatched } = findStale(
      [
        link("1", "가 조례", "가법", "20260317"),
        link("1", "가 조례", "가법 시행령", "20260401"),
        link("2", "나 조례", "나법", "20230101"), // 조례가 더 최근
        link("3", "다 조례", "다법", "20240101"), // 기준일 전
        link("9", "라 조례", "라법", "20260501"), // 목록에 없음 → 이름으로
        link("8", "없는 조례", "마법", "20260501"),
      ],
      [ord("1", "가 조례", "20231228"), ord("2", "나 조례", "20250101"), ord("3", "다 조례", "20200101"), ord("4", "라 조례", "20250101")],
      "20241220",
    );
    expect(stale.map((s) => [s.name, s.laws.map((l) => l.name)])).toEqual([
      ["라 조례", ["라법"]],
      ["가 조례", ["가법 시행령", "가법"]],
    ]);
    expect(unmatched).toBe(1);
  });

  it("나머지 쪽은 전체 건수를 보고 받는다", async () => {
    const calls: number[] = [];
    const r = await allPages(async (page) => {
      calls.push(page);
      return { kind: "ok", value: { total: 250, items: [page] } };
    });
    expect(r).toMatchObject({ kind: "ok", value: { items: [1, 2, 3], truncated: false } });
    expect(calls.sort()).toEqual([1, 2, 3]);
  });

  it("기초 기관코드표: 도봉구 3090000, 광역은 광역 코드", () => {
    expect(lawOwnOrgCode(regions.get("1120000")!)).toBe("3090000");
    expect(lawOwnOrgCode(regions.get("1100000")!)).toBe("6110000");
  });

  it("도구: 타법개정만 남은 후보는 빼고, 시행 예정을 표시한다", async () => {
    const lnk = (rows: string[]) => `<?xml version="1.0"?><lnkOrgSearch><totalCnt>${rows.length}</totalCnt>${rows.join("")}</lnkOrgSearch>`;
    const lrow = (seq: string, name: string, law: string, prom: string, eff: string) =>
      `<law id="1"><자치법규일련번호>${seq}</자치법규일련번호><자치법규명><![CDATA[${name}]]></자치법규명><자치법규종류>조례</자치법규종류><공포일자>${prom}</공포일자><시행일자>${eff}</시행일자><법령명한글>${law}</법령명한글><법령ID>1</법령ID></law>`;
    const ordXml = (rows: [string, string, string][]) =>
      `<?xml version="1.0"?><OrdinSearch><totalCnt>${rows.length}</totalCnt>${rows
        .map(([s, n, p]) => `<law id="1"><자치법규일련번호>${s}</자치법규일련번호><자치법규명><![CDATA[${n}]]></자치법규명><지자체기관명>서울특별시 도봉구</지자체기관명><자치법규종류>조례</자치법규종류><공포일자>${p}</공포일자><시행일자>${p}</시행일자></law>`)
        .join("")}</OrdinSearch>`;
    const lawList = (name: string, rev: string) =>
      `<?xml version="1.0"?><LawSearch><totalCnt>1</totalCnt><law id="1"><법령일련번호>1</법령일련번호><현행연혁코드>현행</현행연혁코드><법령명한글><![CDATA[${name}]]></법령명한글><법령구분명>법률</법령구분명><제개정구분명>${rev}</제개정구분명><공포일자>20260101</공포일자><시행일자>20260101</시행일자></law></LawSearch>`;
    const search = {
      "lnkOrg:3090000:1": lnk([
        lrow("11", "서울특별시 도봉구 주차장 조례", "주차장법", "20260601", "20270101"),
        lrow("12", "서울특별시 도봉구 위원회 조례", "정부조직법", "20261201", "20261201"),
      ]),
      "sborg:3090000:1": ordXml([
        ["11", "서울특별시 도봉구 주차장 조례", "20220101"],
        ["12", "서울특별시 도봉구 위원회 조례", "20220101"],
      ]),
      "law:주차장법": lawList("주차장법", "일부개정"),
      "oldNew:주차장법": fx("oldnew_search_car.xml").replaceAll("자동차관리법 시행규칙", "주차장법"),
      "law:정부조직법": lawList("정부조직법", "타법개정"),
    };
    const lofin = new LofinClient({ apiKey: "k", fetchImpl: fakeHub({}), backoffMs: 0 });
    const d: ServerDeps = {
      lofin,
      law: new LawClient({ oc: "x", fetchImpl: fakeLaw(search, { "oldNew:292991": fx("oldnew_292991.json") }), backoffMs: 0 }),
      councils: loadCouncils(config.councilsDir),
      regions,
      finance: new FinanceData(lofin, { now: () => NOW }),
    };
    const server = createServer(d);
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const r = (await client.callTool({ name: "check_ordinance_updates", arguments: { region: "도봉구" } })) as { content: { text: string }[] };
    await client.close();
    const t = r.content[0]!.text;
    expect(t).toContain("후보 1개. 상위 법령의 최신 개정이 타법개정뿐인 1개는 뺐습니다");
    expect(t).toMatch(/\| 서울특별시 도봉구 주차장 조례 \| 2022-01-01 \| 주차장법 \| 2026-06-01 \| 2027-01-01 \(시행 예정\) \| 일부개정 \| 11 \|/);
    expect(t).not.toContain("위원회 조례 |");
    expect(t).toContain("상위 법령 시행이 아직 오지 않은 후보 1개");
    expect(t).toContain("### 최근 개정에서 바뀐 조 (앞쪽 상위 법령 1개)");
    expect(t).toContain("- **주차장법** (일부개정, 공포 2026-12-17, 시행 2026-12-17): 제55조(튜닝의 승인대상 및 승인기준 등), 제55조의3");
  });
});
