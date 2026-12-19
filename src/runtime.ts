/**
 * 동시 사용자가 늘 때를 위한 실행 제어.
 *
 * 1. 시간 예산: 도구 호출 하나에 마감 시간을 둔다(TOOL_DEADLINE_MS, 기본 45초. Vercel 함수 제한 60초보다 짧게).
 *    자료원 호출은 남은 시간 안에서만 기다리고 재시도한다. 시간이 다 되면 DEADLINE으로 "확인하지 못함"을 돌려준다.
 *    함수가 중간에 끊겨 아무 안내 없이 오류가 나는 것을 막는다.
 * 2. 전체 동시 호출 상한: 한 서버(인스턴스) 안에서 자료원별로 동시에 나가는 요청 수를 제한한다
 *    (UPSTREAM_CONCURRENCY, 기본 16). 요청 여러 개가 동시에 25개 구 비교를 해도 자료원에 한꺼번에 몰리지 않는다.
 *    자리를 기다리는 시간도 마감 시간에 들어간다.
 * 3. 같은 요청 묶기(inflight): 같은 자료를 동시에 여러 번 부르면 첫 호출의 결과를 같이 기다린다.
 */
import { AsyncLocalStorage } from "node:async_hooks";

interface Budget {
  deadline: number;
}

const als = new AsyncLocalStorage<Budget>();

export function toolDeadlineMs(): number {
  const n = Number(process.env.TOOL_DEADLINE_MS);
  return Number.isFinite(n) && n > 0 ? n : 45_000;
}

/** fn을 마감 시간 안에서 실행한다. 이미 예산 안이면 더 짧은 쪽을 쓴다 */
export function withBudget<T>(ms: number, fn: () => Promise<T>): Promise<T> {
  const outer = als.getStore();
  const deadline = Math.min(Date.now() + ms, outer?.deadline ?? Infinity);
  return als.run({ deadline }, fn);
}

/** 남은 시간(ms). 예산 밖이면 Infinity */
export function remainingMs(): number {
  const b = als.getStore();
  return b ? b.deadline - Date.now() : Infinity;
}

/** 한 번 기다릴 시간: 정해진 시간과 남은 시간(여유 margin을 뺀 것) 중 짧은 쪽 */
export function attemptTimeout(timeoutMs: number, margin = 1_000): number {
  return Math.min(timeoutMs, remainingMs() - margin);
}

/** 동시에 limit개까지만 들여보낸다. 자리를 waitMs 안에 못 받으면 false */
export class Semaphore {
  private active = 0;
  private readonly queue: { go: () => void; timer?: ReturnType<typeof setTimeout> }[] = [];

  constructor(readonly limit: number) {}

  get inUse(): number {
    return this.active;
  }

  get waiting(): number {
    return this.queue.length;
  }

  acquire(waitMs: number): Promise<boolean> {
    if (this.active < this.limit) {
      this.active++;
      return Promise.resolve(true);
    }
    if (waitMs <= 0) return Promise.resolve(false);
    return new Promise((resolve) => {
      const entry: { go: () => void; timer?: ReturnType<typeof setTimeout> } = {
        go: () => {
          clearTimeout(entry.timer);
          this.active++;
          resolve(true);
        },
      };
      if (Number.isFinite(waitMs)) {
        entry.timer = setTimeout(() => {
          const i = this.queue.indexOf(entry);
          if (i >= 0) this.queue.splice(i, 1);
          resolve(false);
        }, waitMs);
      }
      this.queue.push(entry);
    });
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next.go();
  }
}

function concurrencyFromEnv(): number {
  const n = Number(process.env.UPSTREAM_CONCURRENCY);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 16;
}

const gates = new Map<string, Semaphore>();
/** 자료원별 전체 동시 호출 상한(인스턴스 안) */
export function upstreamGate(source: string): Semaphore {
  let g = gates.get(source);
  if (!g) {
    g = new Semaphore(concurrencyFromEnv());
    gates.set(source, g);
  }
  return g;
}

/** 같은 key의 진행 중인 작업이 있으면 그 결과를 같이 기다린다 */
export class Inflight<T> {
  private readonly map = new Map<string, Promise<T>>();

  run(key: string, fn: () => Promise<T>): Promise<T> {
    const cur = this.map.get(key);
    if (cur) return cur;
    const p = fn().finally(() => this.map.delete(key));
    this.map.set(key, p);
    return p;
  }

  get size(): number {
    return this.map.size;
  }
}
