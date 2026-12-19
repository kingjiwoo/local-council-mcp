import { afterEach, describe, expect, it } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LawClient } from "../src/law/client.js";
import { type OutcomeEvent, setOutcomeSink } from "../src/log.js";
import { LofinClient } from "../src/lofin/client.js";
import { fakeHub } from "./helpers.js";

const events: OutcomeEvent[] = [];
setOutcomeSink((e) => events.push(e));
afterEach(() => {
  events.length = 0;
});

const hubError = (code: string) => (async () => new Response(JSON.stringify({ RESULT: { CODE: code, MESSAGE: "m" } }))) as typeof fetch;

describe("운영 로그", () => {
  it("고칠 것(fix)은 자료원·코드·데이터셋을 남긴다", async () => {
    const c = new LofinClient({ apiKey: "k", fetchImpl: hubError("ERROR-300"), backoffMs: 0 });
    await c.fetchAll("QWGJK", { laf_cd: "1120000" });
    expect(events).toEqual([{ evt: "outcome", category: "fix", source: "lofin", code: "ERROR-300", op: "QWGJK" }]);
  });

  it("자료원 일시 문제(upstream)는 상태 코드와 함께 남긴다", async () => {
    const law = new LawClient({ oc: "x", fetchImpl: (async () => new Response("x", { status: 503 })) as typeof fetch, retries: 1, backoffMs: 0 });
    await law.searchOrdinance({ query: "은둔" });
    expect(events).toEqual([{ evt: "outcome", category: "upstream", source: "law", code: "HTTP", op: "lawSearch.do", status: 503 }]);
  });

  it("자료 없음(data)은 남기지 않고, 검색어도 남기지 않는다", async () => {
    const c = new LofinClient({ apiKey: "k", fetchImpl: fakeHub({}), backoffMs: 0 });
    await c.fetchAll("QWGJK", { laf_cd: "1120000" });
    expect(events).toEqual([]);
    const law = new LawClient({ oc: "x", fetchImpl: (async () => new Response("<html>점검</html>")) as typeof fetch, retries: 1, backoffMs: 0 });
    await law.searchOrdinance({ query: "고립은둔비밀검색어" });
    expect(JSON.stringify(events)).not.toContain("고립은둔비밀검색어");
  });

  it("도구 예외는 도구 이름과 함께 fix·EXCEPTION으로 남긴다", async () => {
    const { createServer } = await import("../src/mcp-server.js");
    const { config } = await import("../src/config.js");
    const { loadCouncils } = await import("../src/councils/load.js");
    const { RegionIndex } = await import("../src/regions/index.js");
    const lofin = new LofinClient({ apiKey: "k", fetchImpl: fakeHub({}), backoffMs: 0 });
    const finance = { year: () => Promise.reject(new Error("boom")) } as never;
    const server: McpServer = createServer({
      lofin,
      law: new LawClient(),
      councils: loadCouncils(config.councilsDir),
      regions: RegionIndex.fromFile(config.regionsPath),
      finance,
    });
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const r = (await client.callTool({ name: "get_budget", arguments: { region: "도봉", year: 2025 } })) as { isError?: boolean };
    await client.close();
    expect(r.isError).toBe(true);
    expect(events).toMatchObject([{ category: "fix", source: "server", code: "EXCEPTION", op: "get_budget", message: "Error: boom" }]);
  });
});
