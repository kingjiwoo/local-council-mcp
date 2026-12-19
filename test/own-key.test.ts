import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { Cache, MemoryKv } from "../src/cache/store.js";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { FinanceData } from "../src/finance/data.js";
import { handleMcp } from "../src/handler.js";
import { publicQuota, readOwnKeys, withOwnKeys } from "../src/keys.js";
import { LawClient } from "../src/law/client.js";
import { LofinClient } from "../src/lofin/client.js";
import { createServer, type ServerDeps } from "../src/mcp-server.js";
import { categorize } from "../src/outcome.js";
import { RegionIndex } from "../src/regions/index.js";

const NOW = () => new Date("2026-12-19T01:00:00Z");
const h = (o: Record<string, string>) => new Headers(o);
const url = (q = "") => new URL(`https://x.test/mcp${q}`);

describe("본인 키 읽기", () => {
  it("헤더가 먼저, 없으면 주소 값", () => {
    expect(readOwnKeys(h({ "X-Lofin365-Key": "HEADERKEY1" }), url("?lofin_key=QUERYKEY1&law_oc=myoc"))).toEqual({ lofin: "HEADERKEY1", law: "myoc" });
  });
  it("형식이 이상한 값은 버린다", () => {
    expect(readOwnKeys(h({ "x-lofin365-key": "a b<script>" }), url("?law_oc=x"))).toEqual({});
  });
  it("키가 없으면 공용 의존성을 그대로 쓴다", () => {
    const base = { lofin: new LofinClient() } as unknown as ServerDeps;
    expect(withOwnKeys(base, {})).toBe(base);
  });
});

describe("공용 키 하루 상한", () => {
  it("상한을 넘으면 false", async () => {
    const q = publicQuota(new Cache(new MemoryKv()), "lofin", 2, NOW);
    expect([await q(), await q(), await q()]).toEqual([true, true, false]);
  });
});

/** 지방재정365 허브 흉내: 키별로 다른 응답 */
function hub(byKey: Record<string, unknown>, calls: string[] = []): typeof fetch {
  return (async (u: URL | string) => {
    const k = new URL(String(u)).searchParams.get("Key") ?? "";
    calls.push(k);
    return new Response(JSON.stringify(byKey[k] ?? { RESULT: { CODE: "ERROR-290", MESSAGE: "키" } }));
  }) as typeof fetch;
}
const quotaBody = { RESULT: { CODE: "ERROR-337", MESSAGE: "일일 이용 한도 초과" } };

describe("키 주인에 맞춘 안내", () => {
  it("공용 키의 ERROR-337은 quota, 본인 키의 오류는 input", async () => {
    const pub = await new LofinClient({ apiKey: "PUB", fetchImpl: hub({ PUB: quotaBody }), backoffMs: 0 }).count("QWGJK", { fyr: 2025 });
    expect(pub).toMatchObject({ code: "QUOTA" });
    expect(categorize(pub as never)).toBe("quota");
    const mine = await new LofinClient({ apiKey: "MINE", keyOwner: "member", fetchImpl: hub({}), backoffMs: 0 }).count("QWGJK", { fyr: 2025 });
    expect(mine).toMatchObject({ code: "MEMBER_KEY" });
    expect(categorize(mine as never)).toBe("input");
  });

  it("서버 상한에 닿으면 자료원을 부르지 않는다", async () => {
    const calls: string[] = [];
    const c = new LofinClient({ apiKey: "PUB", fetchImpl: hub({}, calls), quota: async () => false, backoffMs: 0 });
    expect(await c.count("QWGJK", { fyr: 2025 })).toMatchObject({ code: "QUOTA" });
    expect(calls).toEqual([]);
  });

  it("법령정보: 본인 OC 거부는 MEMBER_KEY", async () => {
    const f = (async () => new Response('{"result":"사용자 정보 검증에 실패하였습니다.","msg":"x"}')) as unknown as typeof fetch;
    const r = await new LawClient({ oc: "mine", keyOwner: "member", fetchImpl: f, backoffMs: 0 }).getOrdinance("1");
    expect(r).toMatchObject({ code: "MEMBER_KEY" });
  });
});

function deps(fetchImpl: typeof fetch): ServerDeps {
  const cache = new Cache(new MemoryKv());
  const lofin = new LofinClient({ apiKey: "PUB", fetchImpl, backoffMs: 0, cache });
  return {
    cache,
    lofin,
    law: new LawClient({ cache }),
    councils: loadCouncils(config.councilsDir),
    regions: RegionIndex.fromFile(config.regionsPath),
    finance: new FinanceData(lofin, { now: NOW }),
  };
}

async function callBudget(d: ServerDeps) {
  const server = createServer(d);
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name: "get_budget", arguments: { region: "도봉구", year: 2025 } })) as {
    content: { text: string }[];
    _meta?: Record<string, { category: string }>;
  };
  await client.close();
  return r;
}

describe("도구 응답", () => {
  it("공용 키가 막히면 본인 키 넣는 법을 안내하고 키 값은 내보내지 않는다", async () => {
    const r = await callBudget(deps(hub({ PUB: quotaBody })));
    expect(r.content[0]!.text).toMatch(/^확인하지 못함 \[UNCONFIRMED\]/);
    expect(r.content[0]!.text).toContain("X-Lofin365-Key");
    expect(r.content[0]!.text).not.toContain("PUB");
    expect(r._meta?.["local-council-mcp/outcome"]?.category).toBe("quota");
  });

  it("본인 키를 넣으면 그 키로 부른다", async () => {
    const calls: string[] = [];
    const ok = { QWGJK: [{ head: [{ list_total_count: 0 }, { RESULT: { CODE: "INFO-200", MESSAGE: "" } }] }] };
    const base = deps(hub({ PUB: quotaBody, MINEKEY: ok }, calls));
    await callBudget(withOwnKeys(base, { lofin: "MINEKEY" }));
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls)).toEqual(new Set(["MINEKEY"]));
  });

  it("HTTP 핸들러가 헤더의 본인 키를 쓴다", async () => {
    const calls: string[] = [];
    const base = deps(hub({ MINEKEY: { RESULT: { CODE: "INFO-200", MESSAGE: "" } } }, calls));
    const req = (body: unknown) =>
      new Request("https://x.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-lofin365-key": "MINEKEY" },
        body: JSON.stringify(body),
      });
    const res = await handleMcp(
      req({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_execution", arguments: { region: "도봉구" } } }),
      { deps: base, rateLimit: 1000 },
    );
    expect(res.status).toBe(200);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((k) => k === "MINEKEY")).toBe(true);
  });
});
