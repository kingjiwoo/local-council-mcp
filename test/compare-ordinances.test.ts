import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { FinanceData } from "../src/finance/data.js";
import { LawClient, parseOrdinanceJson } from "../src/law/client.js";
import { diffItems, itemsOf } from "../src/law/compare.js";
import { LofinClient } from "../src/lofin/client.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
import { RegionIndex } from "../src/regions/index.js";
import { fakeHub, fakeLaw } from "./helpers.js";

const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");
const TEXTS = { "1871109": fx("ordin_1871109.json"), "2054509": fx("ordin_2054509.json"), "2001369": fx("ordin_2001369.json") };
const parsed = (s: keyof typeof TEXTS) => {
  const r = parseOrdinanceJson(s, TEXTS[s]);
  if (r.kind !== "ok") throw new Error();
  return r.value;
};

describe("조례 조문 비교", () => {
  it("조 제목으로 항목을 가린다(도봉 고립ㆍ은둔청년 vs 서울 사회적 고립청년)", () => {
    const a = itemsOf(parsed("1871109"));
    const b = itemsOf(parsed("2054509"));
    expect(a.get("실태조사")!.map((x) => x.title)).toEqual(["실태조사 등"]);
    expect(a.has("위원회")).toBe(false);
    expect(b.get("위원회")!.map((x) => x.title)).toEqual(["위원회의 심의"]);
    expect(b.get("센터·지원시설")!.map((x) => x.title)).toEqual(["지원시설 등의 설치 및 운영"]);
    const d = diffItems(a, [b]);
    expect(d.missing).toEqual(["위원회", "센터·지원시설", "전문인력", "위탁", "포상"]);
    expect(d.onlyBase).toEqual(["홍보·교육"]);
  });

  it("도구: 표, 기준 조례에 없는 항목의 참고 문안, 항목 원문", async () => {
    const lofin = new LofinClient({ apiKey: "k", fetchImpl: fakeHub({}), backoffMs: 0 });
    const d: ServerDeps = {
      lofin,
      law: new LawClient({ oc: "x", fetchImpl: fakeLaw({}, TEXTS), backoffMs: 0 }),
      councils: loadCouncils(config.councilsDir),
      regions: RegionIndex.fromFile(config.regionsPath),
      finance: new FinanceData(lofin),
    };
    const server = createServer(d);
    const client = new Client({ name: "t", version: "0" });
    const [x, y] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(x), client.connect(y)]);
    const r = (await client.callTool({ name: "compare_ordinances", arguments: { seqs: ["1871109", "2054509", "2001369"], quote_items: ["지원 대상"] } })) as {
      content: { text: string }[];
    };
    await client.close();
    const t = r.content[0]!.text;
    expect(t).toContain("| 항목 | A. 도봉구 | B. 서울특별시 | C. 서울특별시 |");
    expect(t).toContain("| 위원회 | — | 제8조(위원회의 심의) | — |");
    expect(t).toContain("| 지원 대상 | — | — | 제6조(지원대상) |");
    expect(t).toContain("### A. 도봉구에 없는 항목");
    expect(t).toMatch(/B\. 서울특별시 제13조\(운영의 위탁\)\n> 제13조\(운영의 위탁\)/);
    expect(t).toContain("### 항목 원문: 지원 대상");
    expect(t).toContain("A. 도봉구: 해당 조를 찾지 못함");
    expect(t).toMatch(/C\. 서울특별시 제6조\(지원대상\)/);
  });
});
