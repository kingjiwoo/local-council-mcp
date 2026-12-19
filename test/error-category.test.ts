import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { FinanceData } from "../src/finance/data.js";
import { LawClient } from "../src/law/client.js";
import { LofinClient } from "../src/lofin/client.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
import { categorize, OUTCOME_META_KEY, unavailable } from "../src/outcome.js";
import { RegionIndex } from "../src/regions/index.js";
import { fakeHub } from "./helpers.js";

const NOW = new Date("2026-12-17T01:00:00Z");

describe("categorize: 고칠 것과 피할 수 없는 것", () => {
  it.each([
    ["lofin", "ERROR-290", "fix"],
    ["lofin", "ERROR-300", "fix"],
    ["lofin", "ERROR-337", "fix"],
    ["lofin", "ERROR-999", "fix"],
    ["lofin", "NO_KEY", "fix"],
    ["lofin", "MALFORMED", "fix"],
    ["lofin", "ERROR-500", "upstream"],
    ["lofin", "ERROR-600", "upstream"],
    ["lofin", "NETWORK", "upstream"],
    ["lofin", "TOO_MANY_PAGES", "data"],
    ["law", "NO_KEY", "fix"],
    ["law", "AUTH", "fix"],
    ["law", "FORMAT", "fix"],
    ["law", "HTML", "upstream"],
    ["law", "EMPTY_BODY", "upstream"],
    ["law", "NETWORK", "upstream"],
    ["law", "INCOMPLETE", "data"],
  ] as const)("%s %s → %s", (source, code, cat) => {
    expect(categorize(unavailable(source, code, "x"))).toBe(cat);
  });

  it("HTTP는 상태 코드로 가른다", () => {
    expect(categorize(unavailable("law", "HTTP", "x", 503))).toBe("upstream");
    expect(categorize(unavailable("law", "HTTP", "x", 429))).toBe("upstream");
    expect(categorize(unavailable("lofin", "HTTP", "x", 404))).toBe("fix");
  });
});

type R = { content: { text: string }[]; isError?: boolean; _meta?: Record<string, unknown> };

async function call(d: ServerDeps, name: string, args: Record<string, unknown>) {
  const server = createServer(d);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name, arguments: args })) as R;
  await client.close();
  return { text: r.content[0]!.text, isError: r.isError, meta: r._meta?.[OUTCOME_META_KEY] };
}

function deps(lofinFetch: typeof fetch, lawFetch?: typeof fetch): ServerDeps {
  const lofin = new LofinClient({ apiKey: "k", fetchImpl: lofinFetch, retries: 1, backoffMs: 0 });
  return {
    lofin,
    law: new LawClient(lawFetch ? { oc: "x", fetchImpl: lawFetch, retries: 1, backoffMs: 0 } : {}),
    councils: loadCouncils(config.councilsDir),
    regions: RegionIndex.fromFile(config.regionsPath),
    finance: new FinanceData(lofin, { now: () => NOW }),
  };
}

const hubError = (code: string) =>
  (async () => new Response(JSON.stringify({ RESULT: { CODE: code, MESSAGE: "m" } }), { headers: { "content-type": "application/json" } })) as typeof fetch;

describe("도구 결과에 분류가 붙는다", () => {
  it("인증키 오류 → [UNCONFIRMED], fix, isError, 다시 조회해도 같다고 안내", async () => {
    const r = await call(deps(hubError("ERROR-290")), "get_budget", { region: "도봉", year: 2025 });
    expect(r.text).toMatch(/^확인하지 못함 \[UNCONFIRMED\]/);
    expect(r.text).toContain("'없다'고 답하지 마세요");
    expect(r.text).toContain("서버 운영자 확인 필요");
    expect(r.isError).toBe(true);
    expect(r.meta).toEqual({ category: "fix", source: "lofin", code: "ERROR-290" });
  });

  it("자료원 서버 오류 → upstream, 잠시 뒤 다시 조회 안내", async () => {
    const r = await call(deps(hubError("ERROR-500")), "get_budget", { region: "도봉", year: 2025 });
    expect(r.text).toContain("잠시 뒤 한 번 더 조회");
    expect(r.meta).toEqual({ category: "upstream", source: "lofin", code: "ERROR-500" });
  });

  it("자료 없음 → [NO_DATA], data, isError 아님", async () => {
    const r = await call(deps(fakeHub({})), "get_budget", { region: "도봉", year: 2025 });
    expect(r.text).toMatch(/^해당 데이터 없음 \[NO_DATA\]/);
    expect(r.isError).toBeUndefined();
    expect(r.meta).toEqual({ category: "data" });
  });

  it("모호한 자치단체 → [NEEDS_INPUT], input", async () => {
    const r = await call(deps(fakeHub({})), "get_budget", { region: "중구" });
    expect(r.text).toMatch(/^\[NEEDS_INPUT\]/);
    expect(r.isError).toBe(true);
    expect(r.meta).toEqual({ category: "input" });
  });

  it("법령정보센터 인증 거부 → law AUTH fix", async () => {
    const auth = (async () => new Response("<Response><result>사용자 정보 검증에 실패하였습니다.</result></Response>")) as typeof fetch;
    const r = await call(deps(fakeHub({}), auth), "search_ordinance", { query: "은둔" });
    expect(r.meta).toEqual({ category: "fix", source: "law", code: "AUTH" });
  });

  it("검색 0건 → [NO_MATCH], data", async () => {
    const empty = (async () => new Response("<OrdinSearch><totalCnt>0</totalCnt></OrdinSearch>")) as typeof fetch;
    const r = await call(deps(fakeHub({}), empty), "search_ordinance", { query: "없는말", regions: ["도봉"] });
    expect(r.text).toContain("찾지 못함 [NO_MATCH]");
    expect(r.text).toContain("없다고 단정할 수 없습니다");
    expect(r.isError).toBeUndefined();
    expect(r.meta).toEqual({ category: "data" });
  });
});
