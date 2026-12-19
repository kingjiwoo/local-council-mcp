import { describe, expect, it } from "vitest";
import { LawClient } from "../src/law/client.js";
import { LofinClient } from "../src/lofin/client.js";
import { categorize } from "../src/outcome.js";
import { Inflight, remainingMs, Semaphore, upstreamGate, withBudget } from "../src/runtime.js";

const ok = () => new Response(JSON.stringify({ QWGJK: [{ head: [{ list_total_count: 1 }, { RESULT: { CODE: "INFO-000", MESSAGE: "" } }] }, { row: [{ a: 1 }] }] }));

/** 신호가 끊길 때까지 답하지 않는 자료원 */
const hang = (async (_u: unknown, init?: RequestInit) =>
  new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
  })) as unknown as typeof fetch;

describe("시간 예산", () => {
  it("예산 밖에서는 무한, 안에서는 줄어든다", async () => {
    expect(remainingMs()).toBe(Infinity);
    await withBudget(5_000, async () => {
      expect(remainingMs()).toBeLessThanOrEqual(5_000);
      // 안쪽 예산이 더 길어도 바깥 마감을 넘지 않는다
      await withBudget(60_000, async () => expect(remainingMs()).toBeLessThanOrEqual(5_000));
    });
  });

  it("자료원이 답하지 않으면 마감 전에 DEADLINE으로 돌려준다(재시도로 시간을 넘기지 않음)", async () => {
    const c = new LofinClient({ apiKey: "k", fetchImpl: hang, timeoutMs: 40_000, retries: 3, backoffMs: 3_000 });
    const t = Date.now();
    const r = await withBudget(2_500, () => c.count("QWGJK", { fyr: 2025 }));
    expect(Date.now() - t).toBeLessThan(2_600);
    expect(r).toMatchObject({ kind: "unavailable", code: "DEADLINE" });
    expect(categorize(r as never)).toBe("upstream");
  });

  it("법령정보도 같다", async () => {
    const c = new LawClient({ oc: "x", fetchImpl: hang, timeoutMs: 20_000, retries: 2, backoffMs: 1_000 });
    const r = await withBudget(2_000, () => c.getOrdinance("1"));
    expect(r).toMatchObject({ code: "DEADLINE" });
  });
});

describe("전체 동시 호출 상한", () => {
  it("상한까지만 들여보내고, 나가면 다음을 들인다", async () => {
    const s = new Semaphore(2);
    expect(await s.acquire(0)).toBe(true);
    expect(await s.acquire(0)).toBe(true);
    expect(await s.acquire(0)).toBe(false);
    const waiting = s.acquire(1_000);
    s.release();
    expect(await waiting).toBe(true);
    expect(s.inUse).toBe(2);
  });

  it("자리를 기다리다 시간이 지나면 false", async () => {
    const s = new Semaphore(1);
    await s.acquire(0);
    expect(await s.acquire(20)).toBe(false);
    expect(s.waiting).toBe(0);
  });

  it("지방재정365로 동시에 나가는 요청이 상한을 넘지 않는다", async () => {
    let now = 0;
    let peak = 0;
    const slow = (async () => {
      now++;
      peak = Math.max(peak, now);
      await new Promise((r) => setTimeout(r, 20));
      now--;
      return ok();
    }) as unknown as typeof fetch;
    const c = new LofinClient({ apiKey: "k", fetchImpl: slow, backoffMs: 0 });
    const limit = upstreamGate("lofin").limit;
    await Promise.all(Array.from({ length: limit * 3 }, (_, i) => c.count("QWGJK", { fyr: 2025, laf_cd: String(i) })));
    expect(peak).toBeLessThanOrEqual(limit);
    expect(upstreamGate("lofin").inUse).toBe(0);
  });
});

describe("같은 요청 묶기", () => {
  it("Inflight: 진행 중이면 같은 결과를 같이 기다리고, 끝나면 비운다", async () => {
    const f = new Inflight<number>();
    let n = 0;
    const job = () => new Promise<number>((r) => setTimeout(() => r(++n), 10));
    const [a, b] = await Promise.all([f.run("k", job), f.run("k", job)]);
    expect([a, b, n, f.size]).toEqual([1, 1, 1, 0]);
  });

  it("지방재정365: 같은 키·같은 요청이 동시에 오면 한 번만 부른다", async () => {
    let calls = 0;
    const f = (async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return ok();
    }) as unknown as typeof fetch;
    const c = new LofinClient({ apiKey: "k", fetchImpl: f, backoffMs: 0 });
    await Promise.all([c.count("QWGJK", { fyr: 2025, laf_cd: "1" }), c.count("QWGJK", { laf_cd: "1", fyr: 2025 })]);
    expect(calls).toBe(1);
    // 키가 다르면 묶지 않는다(공용 키 한도 실패가 본인 키 요청으로 번지지 않게)
    const other = new LofinClient({ apiKey: "k2", fetchImpl: f, backoffMs: 0 });
    await Promise.all([c.count("QWGJK", { fyr: 2024 }), other.count("QWGJK", { fyr: 2024 })]);
    expect(calls).toBe(3);
  });

  it("법령정보: 같은 조례 본문을 동시에 물으면 한 번만 부른다", async () => {
    let calls = 0;
    const body = JSON.stringify({ LawService: { 자치법규기본정보: { 자치법규명: "가" }, 조문: { 조: [{ 조문여부: "Y", 조제목: "목적", 조내용: "제1조(목적) 가" }] } } });
    const f = (async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 10));
      return new Response(body);
    }) as unknown as typeof fetch;
    const c = new LawClient({ oc: "x", fetchImpl: f, backoffMs: 0 });
    const [a, b] = await Promise.all([c.getOrdinance("9"), c.getOrdinance("9")]);
    expect(a).toEqual(b);
    expect(calls).toBe(1);
  });
});
