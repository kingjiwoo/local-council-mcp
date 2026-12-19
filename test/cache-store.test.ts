import { describe, expect, it } from "vitest";
import { Cache, cacheKey, MAX_SHARED_BYTES, MemoryKv, RedisKv } from "../src/cache/store.js";
import { LawClient } from "../src/law/client.js";
import { LofinClient } from "../src/lofin/client.js";

/** 공유 저장소 흉내: 넣은 값을 그대로 들고 있고, 몇 번 불렸는지 센다 */
class FakeShared extends MemoryKv {
  gets = 0;
  sets: string[] = [];
  override async get(k: string) {
    this.gets++;
    return super.get(k);
  }
  override async set(k: string, v: string, ttl: number) {
    this.sets.push(k);
    return super.set(k, v, ttl);
  }
}

const hubBody = (rows: unknown[]) => ({ QWGJK: [{ head: [{ list_total_count: rows.length }, { RESULT: { CODE: "INFO-000", MESSAGE: "" } }] }, { row: rows }] });

function countingFetch(body: unknown) {
  const urls: URL[] = [];
  const f = (async (u: URL | string) => {
    urls.push(new URL(String(u)));
    return new Response(JSON.stringify(body));
  }) as typeof fetch;
  return { f, urls };
}

describe("MemoryKv", () => {
  it("보관 시간이 지나면 없음", async () => {
    let t = 0;
    const m = new MemoryKv(10, () => t);
    await m.set("a", "1", 100);
    expect(await m.get("a")).toBe("1");
    t = 100;
    expect(await m.get("a")).toBeUndefined();
  });

  it("꽉 차면 오래 넣은 것부터 지운다", async () => {
    const m = new MemoryKv(2);
    await m.set("a", "1", 1e6);
    await m.set("b", "2", 1e6);
    await m.set("c", "3", 1e6);
    expect(await m.get("a")).toBeUndefined();
    expect(await m.get("c")).toBe("3");
  });

  it("incr는 1부터 센다", async () => {
    const m = new MemoryKv();
    expect(await m.incr("n", 1e6)).toBe(1);
    expect(await m.incr("n", 1e6)).toBe(2);
  });
});

describe("Cache", () => {
  it("저장 이름은 해시라 검색어가 그대로 남지 않는다", () => {
    const k = cacheKey("law", "s:query=고립은둔&org=6110000");
    expect(k).toMatch(/^lcm:v1:law:[A-Za-z0-9_-]{32}$/);
    expect(k).not.toContain("고립");
  });

  it("공유 저장소에서 찾으면 메모리에도 넣고, 값은 gzip으로 줄여 넣는다", async () => {
    const shared = new FakeShared();
    const a = new Cache(new MemoryKv(), shared);
    await a.set("k", { x: "가".repeat(1000) }, 1e6);
    const raw = await shared.get("k");
    expect(raw!.length).toBeLessThan(500);
    const b = new Cache(new MemoryKv(), shared); // 다른 서버
    expect(await b.get("k")).toEqual({ x: "가".repeat(1000) });
    shared.gets = 0;
    await b.get("k");
    expect(shared.gets).toBe(0); // 두 번째는 메모리에서
  });

  it("줄여도 너무 크면 공유 저장소에 넣지 않는다", async () => {
    const shared = new FakeShared();
    const c = new Cache(new MemoryKv(), shared);
    const big = Array.from({ length: 200_000 }, (_, i) => `${i}${Math.sin(i)}`);
    await c.set("big", big, 1e6);
    expect(JSON.stringify(big).length).toBeGreaterThan(MAX_SHARED_BYTES);
    expect(shared.sets).toEqual([]);
    expect(await c.get("big")).toEqual(big); // 메모리에는 있음
  });
});

describe("RedisKv", () => {
  it("연결이 안 되면 없음으로 보고 넘어간다", async () => {
    const r = new RedisKv("redis://x", 50, () => {
      throw new Error("down");
    });
    expect(await r.get("a")).toBeUndefined();
    await r.set("a", "1", 1000);
    expect(await r.incr("n", 1000)).toBe(0);
  });

  it("느리면 시간 안에 포기한다", async () => {
    const never = new Promise<never>(() => {});
    const r = new RedisKv("redis://x", 30, () => ({
      isOpen: true,
      connect: async () => undefined,
      get: () => never,
      set: () => never,
      incr: () => never,
      pExpire: () => never,
      on: () => undefined,
    }));
    const t = Date.now();
    expect(await r.get("a")).toBeUndefined();
    expect(Date.now() - t).toBeLessThan(500);
  });

  it("incr는 처음 만들 때만 만료 시간을 건다", async () => {
    const store = new Map<string, number>();
    const expires: string[] = [];
    const r = new RedisKv("redis://x", 100, () => ({
      isOpen: true,
      connect: async () => undefined,
      get: async () => null,
      set: async () => "OK",
      incr: async (k: string) => {
        store.set(k, (store.get(k) ?? 0) + 1);
        return store.get(k)!;
      },
      pExpire: async (k: string) => {
        expires.push(k);
        return 1;
      },
      on: () => undefined,
    }));
    expect(await r.incr("n", 1000)).toBe(1);
    expect(await r.incr("n", 1000)).toBe(2);
    expect(expires).toEqual(["n"]);
  });
});

describe("지방재정365 페이지 캐시", () => {
  const NOW = () => new Date("2026-12-19T01:00:00Z");

  it("키가 달라도 같은 요청이면 공유 저장소에서 꺼내 쓴다", async () => {
    const cache = new Cache(new MemoryKv(), new FakeShared());
    const one = countingFetch(hubBody([{ a: 1 }]));
    const two = countingFetch(hubBody([{ a: 2 }]));
    const a = new LofinClient({ apiKey: "server-key", fetchImpl: one.f, cache, backoffMs: 0, now: NOW });
    const b = new LofinClient({ apiKey: "member-key", fetchImpl: two.f, cache, backoffMs: 0, now: NOW });
    const r1 = await a.fetchAll("QWGJK", { fyr: 2025, laf_cd: "1120000" });
    const r2 = await b.fetchAll("QWGJK", { laf_cd: "1120000", fyr: 2025 });
    expect(r1).toEqual(r2);
    expect(one.urls).toHaveLength(1);
    expect(two.urls).toHaveLength(0);
  });

  it("인증키 없이 받은 표본과 확인하지 못한 결과는 저장하지 않는다", async () => {
    const shared = new FakeShared();
    const cache = new Cache(new MemoryKv(), shared);
    const sample = countingFetch(hubBody([{ a: 1 }]));
    await new LofinClient({ fetchImpl: sample.f, cache, backoffMs: 0 }).fetchAll("QWGJK", { fyr: 2025 });
    const err = countingFetch({ RESULT: { CODE: "ERROR-337", MESSAGE: "한도" } });
    await new LofinClient({ apiKey: "k", fetchImpl: err.f, cache, backoffMs: 0 }).fetchAll("QWGJK", { fyr: 2024 });
    expect(shared.sets).toEqual([]);
  });

  it("공유 저장소가 없으면 지금처럼 매번 부른다", async () => {
    const one = countingFetch(hubBody([{ a: 1 }]));
    const c = new LofinClient({ apiKey: "k", fetchImpl: one.f, cache: new Cache(new MemoryKv()), backoffMs: 0 });
    await c.fetchAll("QWGJK", { fyr: 2025 });
    await c.fetchAll("QWGJK", { fyr: 2025 });
    expect(one.urls).toHaveLength(2);
  });
});

describe("법령정보 캐시", () => {
  it("다른 서버(클라이언트)도 공유 저장소의 조례 본문을 쓴다", async () => {
    const shared = new FakeShared();
    const body = JSON.stringify({ LawService: { 자치법규기본정보: { 자치법규명: "가 조례" }, 조문: { 조: [{ 조문여부: "Y", 조제목: "목적", 조내용: "제1조(목적) 이 조례는" }] } } });
    const one = countingFetch(JSON.parse(body));
    const two = countingFetch(JSON.parse(body));
    const a = new LawClient({ oc: "x", fetchImpl: one.f, cache: new Cache(new MemoryKv(), shared), backoffMs: 0 });
    const b = new LawClient({ oc: "y", fetchImpl: two.f, cache: new Cache(new MemoryKv(), shared), backoffMs: 0 });
    const r1 = await a.getOrdinance("123");
    const r2 = await b.getOrdinance("123");
    expect(r1.kind).toBe("ok");
    expect(r2).toEqual(r1);
    expect(two.urls).toHaveLength(0);
    expect(shared.sets.join()).not.toContain("123");
  });
});
