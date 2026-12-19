/**
 * 캐시 저장소. 서버 메모리(기본)와, CACHE_URL이 있으면 Redis 호환 공유 저장소를 함께 쓴다.
 *
 * - 어디에 두든 코드는 같다: Vercel이면 Upstash Redis, AWS면 ElastiCache나 Upstash의 redis:// · rediss:// 주소만 바꾼다.
 * - 저장하는 것은 공공 API 응답뿐이다. 저장 이름은 요청 조건을 SHA-256으로 줄인 값이라 검색어가 그대로 남지 않고,
 *   인증키는 저장 이름에도 값에도 넣지 않는다(키가 달라도 같은 자료를 같이 쓴다).
 * - 값은 gzip으로 줄여 base64로 넣는다. 줄여도 MAX_SHARED_BYTES를 넘으면 공유 저장소에는 넣지 않는다.
 * - 공유 저장소가 느리거나 죽으면 '없음'으로 보고 공공 API로 바로 간다. 캐시 오류로 답이 실패하지 않는다.
 */
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

export interface KvStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
  /** 키의 수를 1 올리고 새 값을 돌려준다. 처음 만들 때 ttlMs 뒤 사라진다 */
  incr(key: string, ttlMs: number): Promise<number>;
}

/** 서버 메모리. 오래 넣은 것부터 지운다 */
export class MemoryKv implements KvStore {
  private readonly map = new Map<string, { exp: number; value: string }>();
  constructor(
    private readonly maxEntries = 2000,
    private readonly now: () => number = Date.now,
  ) {}

  async get(key: string): Promise<string | undefined> {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (e.exp <= this.now()) {
      this.map.delete(key);
      return undefined;
    }
    return e.value;
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    this.map.delete(key);
    if (this.map.size >= this.maxEntries) this.map.delete(this.map.keys().next().value!);
    this.map.set(key, { exp: this.now() + ttlMs, value });
  }

  async incr(key: string, ttlMs: number): Promise<number> {
    const cur = await this.get(key);
    const n = (cur ? Number(cur) : 0) + 1;
    const e = this.map.get(key);
    if (e) e.value = String(n);
    else await this.set(key, String(n), ttlMs);
    return n;
  }
}

interface RedisLike {
  isOpen: boolean;
  connect(): Promise<unknown>;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts: { PX: number }): Promise<unknown>;
  incr(key: string): Promise<number>;
  pExpire(key: string, ms: number): Promise<unknown>;
  on(event: "error", fn: (e: unknown) => void): unknown;
}

/** Redis 호환 저장소(redis://, rediss://). 연결은 처음 쓸 때 맺고, 한 번에 TIMEOUT_MS를 넘기면 포기한다 */
export class RedisKv implements KvStore {
  private client: Promise<RedisLike | undefined> | undefined;
  private failedAt = 0;

  constructor(
    private readonly url: string,
    private readonly timeoutMs = 800,
    private readonly make?: (url: string) => RedisLike,
  ) {}

  private async conn(): Promise<RedisLike | undefined> {
    // 연결 실패 뒤 30초는 다시 붙지 않는다(매 요청이 느려지지 않게)
    if (this.failedAt && Date.now() - this.failedAt < 30_000) return undefined;
    this.client ??= (async () => {
      const c = this.make ? this.make(this.url) : await defaultRedis(this.url);
      c.on("error", () => {
        // 주소에 비밀번호가 들어 있으므로 오류 내용은 남기지 않는다
      });
      await c.connect();
      return c;
    })().catch(() => {
      this.failedAt = Date.now();
      this.client = undefined;
      return undefined;
    });
    return this.client;
  }

  private async run<T>(fn: (c: RedisLike) => Promise<T>): Promise<T | undefined> {
    const c = await withTimeout(this.conn(), this.timeoutMs);
    if (!c || !c.isOpen) return undefined;
    try {
      return await withTimeout(fn(c), this.timeoutMs);
    } catch {
      return undefined;
    }
  }

  async get(key: string): Promise<string | undefined> {
    return (await this.run((c) => c.get(key))) ?? undefined;
  }

  async set(key: string, value: string, ttlMs: number): Promise<void> {
    await this.run((c) => c.set(key, value, { PX: Math.max(1, Math.round(ttlMs)) }));
  }

  async incr(key: string, ttlMs: number): Promise<number> {
    const n = await this.run(async (c) => {
      const v = await c.incr(key);
      if (v === 1) await c.pExpire(key, Math.max(1, Math.round(ttlMs)));
      return v;
    });
    return n ?? 0;
  }
}

async function defaultRedis(url: string): Promise<RedisLike> {
  const { createClient } = await import("redis");
  return createClient({ url, socket: { connectTimeout: 2_000, reconnectStrategy: false } }) as unknown as RedisLike;
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const t = new Promise<undefined>((r) => {
    timer = setTimeout(() => r(undefined), ms);
  });
  try {
    return await Promise.race([p, t]);
  } finally {
    clearTimeout(timer);
  }
}

const PREFIX = "lcm:v1:";
/** Upstash 무료 요금제 값 한도(1MB)보다 작게 */
export const MAX_SHARED_BYTES = 900_000;

/** 요청 조건을 저장 이름으로. 검색어가 그대로 남지 않게 해시한다 */
export function cacheKey(ns: string, parts: string): string {
  return `${PREFIX}${ns}:${createHash("sha256").update(parts).digest("base64url").slice(0, 32)}`;
}

/**
 * 메모리(1단계)와 공유 저장소(2단계)를 차례로 보는 JSON 캐시.
 * 공유 저장소에서 찾으면 메모리에도 넣는다.
 */
export class Cache {
  constructor(
    readonly memory: KvStore,
    readonly shared?: KvStore,
  ) {}

  get hasShared(): boolean {
    return Boolean(this.shared);
  }

  async get<T>(key: string, opts: { memory?: boolean } = {}): Promise<T | undefined> {
    const useMem = opts.memory !== false;
    if (useMem) {
      const m = await this.memory.get(key);
      if (m !== undefined) return JSON.parse(m) as T;
    }
    if (!this.shared) return undefined;
    const s = await this.shared.get(key);
    if (s === undefined) return undefined;
    try {
      const json = gunzipSync(Buffer.from(s, "base64")).toString("utf8");
      // 메모리에는 짧게만(공유 저장소의 남은 시간을 모르므로)
      if (useMem) await this.memory.set(key, json, 10 * 60_000);
      return JSON.parse(json) as T;
    } catch {
      return undefined;
    }
  }

  async set(key: string, value: unknown, ttlMs: number, opts: { memory?: boolean } = {}): Promise<void> {
    const json = JSON.stringify(value);
    if (opts.memory !== false) await this.memory.set(key, json, ttlMs);
    if (!this.shared) return;
    const packed = gzipSync(json).toString("base64");
    if (packed.length > MAX_SHARED_BYTES) return;
    await this.shared.set(key, packed, ttlMs);
  }

  /** 공유 저장소가 있으면 거기서, 없으면 메모리에서 센다(서버마다 따로 셈) */
  incr(key: string, ttlMs: number): Promise<number> {
    return (this.shared ?? this.memory).incr(key, ttlMs);
  }
}

export function cacheFromEnv(url = process.env.CACHE_URL?.trim()): Cache {
  return new Cache(new MemoryKv(), url ? new RedisKv(url) : undefined);
}
