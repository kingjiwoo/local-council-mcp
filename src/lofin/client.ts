/**
 * 지방재정365 Open API 허브 호출기.
 *
 * 호출 형식: https://www.lofin365.go.kr/lf/hub/{데이터코드}?Key=&Type=json&pIndex=&pSize=&{필터}
 * 결과 코드:
 *   INFO-000  정상
 *   INFO-200  해당 데이터 없음      → kind: "empty"   ("없음")
 *   ERROR-*   인증키 오류(290), 필수 값 누락(300) 등 → kind: "unavailable" ("확인하지 못함")
 * 네트워크 오류, 시간 초과, 형식이 다른 응답도 "unavailable"로 돌려준다.
 * "없음"과 "확인하지 못함"을 섞으면 LLM이 없는 사실을 단정하게 되므로 반드시 구분한다.
 */

import { type Cache, cacheKey } from "../cache/store.js";
import { createHash } from "node:crypto";
import { reportUnavailable } from "../log.js";
import { attemptTimeout, Inflight, remainingMs, upstreamGate } from "../runtime.js";
import { type Unavailable, unavailable } from "../outcome.js";

export const LOFIN_HUB = "https://www.lofin365.go.kr/lf/hub";
export const MAX_PAGE_SIZE = 1000;

export type Row = Record<string, string | number | null>;

export type FetchOutcome =
  | { kind: "ok"; rows: Row[]; total: number }
  | { kind: "empty" }
  | Unavailable;

export interface LofinClientOptions {
  apiKey?: string;
  baseUrl?: string;
  timeoutMs?: number;
  retries?: number;
  /** 테스트용 주입 */
  fetchImpl?: typeof fetch;
  /** 재시도 간격(ms). 테스트에서 0으로 둔다. */
  backoffMs?: number;
  /** 페이지 응답을 공유 저장소에 둔다(인증키는 저장 이름에 넣지 않음). 메모리 단계는 FinanceData가 맡는다 */
  cache?: Cache;
  now?: () => Date;
  /** 키 주인. member(의원이 넣은 본인 키)면 키 오류·한도를 '키를 확인하세요'로 안내한다 */
  keyOwner?: "server" | "member";
  /** 공용 키 하루 상한 확인. 자료원 호출 직전에 부르고 false면 부르지 않는다 */
  quota?: () => Promise<boolean>;
}

/** 한 번의 fetchAll에서 동시에 받는 쪽 수 */
const PAGE_CONCURRENCY = 4;

/** 같은 키·같은 요청이 동시에 오면 한 번만 부른다(인스턴스 안) */
const inflight = new Inflight<PageResult>();
const deadline = () =>
  unavailable("lofin", "DEADLINE", "이번 질문에 쓸 수 있는 시간이 다 되어 지방재정365 응답을 끝까지 기다리지 못했습니다. 범위를 좁히거나 잠시 뒤 다시 조회하세요");

/** 지난 회계연도는 하루, 올해·연도 없는 요청은 1시간 */
const PAST_TTL = 24 * 3600_000;
const CURRENT_TTL = 3600_000;

interface PageResult {
  outcome: FetchOutcome;
}

export class LofinClient {
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly backoffMs: number;
  private readonly cache: Cache | undefined;
  private readonly now: () => Date;
  private readonly keyOwner: "server" | "member";
  private readonly quota: (() => Promise<boolean>) | undefined;
  private readonly opts: LofinClientOptions;

  constructor(opts: LofinClientOptions = {}) {
    this.opts = opts;
    this.apiKey = opts.apiKey || undefined;
    this.baseUrl = opts.baseUrl ?? LOFIN_HUB;
    this.timeoutMs = opts.timeoutMs ?? 40_000;
    this.retries = opts.retries ?? 3;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.backoffMs = opts.backoffMs ?? 3_000;
    this.cache = opts.cache;
    this.now = opts.now ?? (() => new Date());
    this.keyOwner = opts.keyOwner ?? "server";
    this.quota = opts.quota;
  }

  /** 같은 설정·캐시로 의원 본인 키를 쓰는 복사본(공용 키 상한은 세지 않음) */
  withMemberKey(apiKey: string): LofinClient {
    const { quota: _q, ...rest } = this.opts;
    return new LofinClient({ ...rest, apiKey, keyOwner: "member" });
  }

  get hasKey(): boolean {
    return Boolean(this.apiKey);
  }

  /**
   * 모든 페이지를 받아 합친다.
   * dedupKeys를 주면 같은 키의 행은 뒤 페이지 값만 남긴다.
   * (지방재정365가 스냅샷을 채우는 중에 받으면 페이지 사이로 행이 밀려 중복이 생긴다.)
   */
  async fetchAll(
    dataset: string,
    params: Record<string, string | number>,
    opts: { dedupKeys?: string[]; maxPages?: number; pageSize?: number } = {},
  ): Promise<FetchOutcome> {
    const out = await this.fetchAllPages(dataset, params, opts);
    return out.kind === "unavailable" ? reportUnavailable(out, dataset) : out;
  }

  private async fetchAllPages(
    dataset: string,
    params: Record<string, string | number>,
    opts: { dedupKeys?: string[]; maxPages?: number; pageSize?: number },
  ): Promise<FetchOutcome> {
    const pageSize = Math.min(opts.pageSize ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE);
    const maxPages = opts.maxPages ?? 50;

    // 첫 쪽에서 전체 건수를 알고, 나머지 쪽은 동시에 받는다(PAGE_CONCURRENCY개씩, 전체 상한은 upstreamGate)
    const first = (await this.fetchPage(dataset, params, 1, pageSize)).outcome;
    if (first.kind !== "ok") return first;
    const total = first.total;
    // 인증키가 없으면 허브는 표본 5건만 준다. 이때 전체를 받았다고 착각하지 않게 막는다.
    if (!this.hasKey && first.rows.length < total) {
      return unavailable(
        "lofin",
        "NO_KEY",
        `인증키가 없어 전체 ${total}건 중 표본 ${first.rows.length}건만 받았습니다. 서버에 LOFIN365_API_KEY를 설정해야 합니다.`,
      );
    }
    const pages = first.rows.length < pageSize ? 1 : Math.ceil(total / pageSize);
    if (pages > maxPages) {
      return unavailable("lofin", "TOO_MANY_PAGES", `결과가 너무 많아(${total}건) 일부만 받았습니다. 조회 범위를 좁혀야 합니다.`);
    }
    const rest: FetchOutcome[] = new Array(Math.max(0, pages - 1));
    let next = 2;
    const worker = async () => {
      while (next <= pages) {
        const page = next++;
        rest[page - 2] = (await this.fetchPage(dataset, params, page, pageSize)).outcome;
        if (rest[page - 2]!.kind === "unavailable") next = pages + 1; // 하나라도 못 받으면 더 부르지 않는다
      }
    };
    await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, pages - 1) }, worker));
    const rows: Row[] = [...first.rows];
    for (const o of rest) {
      if (!o) continue;
      if (o.kind === "unavailable") return o;
      if (o.kind === "ok") rows.push(...o.rows); // 뒤 쪽 순서대로(dedup은 뒤 값을 남김)
    }

    const deduped = opts.dedupKeys ? dedup(rows, opts.dedupKeys) : rows;
    return { kind: "ok", rows: deduped, total };
  }

  /** 조건에 맞는 전체 건수만 확인한다(행 1건만 받음). 기준일 탐색에 쓴다. */
  async count(dataset: string, params: Record<string, string | number>): Promise<FetchOutcome> {
    const { outcome } = await this.fetchPage(dataset, params, 1, 1);
    return outcome.kind === "unavailable" ? reportUnavailable(outcome, dataset) : outcome;
  }

  private async fetchPage(
    dataset: string,
    params: Record<string, string | number>,
    page: number,
    pageSize: number,
  ): Promise<PageResult> {
    const shared = this.cache?.hasShared ? this.cache : undefined;
    const key = shared && cacheKey("lofin", JSON.stringify([dataset, Object.entries(params).sort(([a], [b]) => a.localeCompare(b)), page, pageSize]));
    if (shared && key) {
      const hit = await shared.get<FetchOutcome>(key, { memory: false });
      if (hit) return { outcome: hit };
    }
    if (this.keyOwner === "server" && this.quota && !(await this.quota())) {
      return { outcome: unavailable("lofin", "QUOTA", "지방재정365 공용 키가 오늘 이 서버의 사용 한도에 닿았습니다") };
    }
    const flightKey = createHash("sha256")
      .update(JSON.stringify([this.apiKey ?? "", dataset, Object.entries(params).sort(([a], [b]) => a.localeCompare(b)), page, pageSize]))
      .digest("base64url");
    const result = keyed(await inflight.run(flightKey, () => this.fetchPageRemote(dataset, params, page, pageSize)), this.keyOwner);
    // 인증키 없이 받은 표본(5건)은 저장하지 않는다. 확인하지 못한 결과도 저장하지 않는다
    if (shared && key && this.hasKey && result.outcome.kind !== "unavailable") {
      const fyr = Number(params.fyr);
      const thisYear = Number(new Date(this.now().getTime() + 9 * 3600_000).toISOString().slice(0, 4));
      await shared.set(key, result.outcome, fyr && fyr < thisYear ? PAST_TTL : CURRENT_TTL, { memory: false });
    }
    return result;
  }

  private async fetchPageRemote(
    dataset: string,
    params: Record<string, string | number>,
    page: number,
    pageSize: number,
  ): Promise<PageResult> {
    const url = new URL(`${this.baseUrl}/${encodeURIComponent(dataset)}`);
    url.searchParams.set("Type", "json");
    url.searchParams.set("pIndex", String(page));
    url.searchParams.set("pSize", String(pageSize));
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    if (this.apiKey) url.searchParams.set("Key", this.apiKey);

    let lastError = "알 수 없는 오류";
    let lastCode = "NETWORK";
    let lastStatus: number | undefined;
    const gate = upstreamGate("lofin");
    for (let attempt = 0; attempt < this.retries; attempt++) {
      if (attempt > 0 && this.backoffMs > 0) {
        const wait = this.backoffMs * attempt;
        // 기다린 뒤 한 번 더 부를 시간이 없으면 재시도하지 않는다
        if (remainingMs() - wait < 3_000) break;
        await sleep(wait);
      }
      const timeout = attemptTimeout(this.timeoutMs);
      if (timeout < 1_000) return { outcome: deadline() };
      if (!(await gate.acquire(remainingMs() - 2_000))) return { outcome: deadline() };
      try {
        const res = await this.fetchImpl(url, {
          headers: { "User-Agent": "local-council-mcp" },
          signal: AbortSignal.timeout(attemptTimeout(this.timeoutMs)),
        });
        if (!res.ok) {
          lastError = `HTTP ${res.status}`;
          lastCode = "HTTP";
          lastStatus = res.status;
          if (res.status >= 500) continue;
          return { outcome: unavailable("lofin", "HTTP", lastError, res.status) };
        }
        const body: unknown = await res.json();
        return { outcome: parseHubResponse(dataset, body) };
      } catch (e) {
        if (remainingMs() < 1_500) return { outcome: deadline() };
        lastError = e instanceof Error ? e.message : String(e);
        lastCode = "NETWORK";
        lastStatus = undefined;
      } finally {
        gate.release();
      }
    }
    return {
      outcome: unavailable("lofin", lastCode, `지방재정365 응답을 받지 못했습니다 (${lastError}).`, lastStatus),
    };
  }

}

/** 키 오류·이용 한도를 키 주인에 맞게 바꾼다 */
function keyed(r: PageResult, owner: "server" | "member"): PageResult {
  const o = r.outcome;
  if (o.kind !== "unavailable") return r;
  if (o.code === "ERROR-337") {
    return owner === "member"
      ? { outcome: unavailable("lofin", "MEMBER_KEY", "넣어 주신 지방재정365 인증키가 이용 한도에 닿았습니다(ERROR-337). 내일 다시 쓰거나 다른 키를 넣으세요") }
      : { outcome: unavailable("lofin", "QUOTA", "지방재정365 공용 키가 이용 한도에 닿았습니다(ERROR-337)") };
  }
  if (o.code === "ERROR-290" && owner === "member") {
    return { outcome: unavailable("lofin", "MEMBER_KEY", "넣어 주신 지방재정365 인증키를 지방재정365가 거부했습니다(ERROR-290). 키를 다시 확인하세요") };
  }
  return r;
}

/** 허브 응답 JSON을 해석한다. 형식이 다르면 unavailable. */
export function parseHubResponse(dataset: string, body: unknown): FetchOutcome {
  if (!isObject(body)) return malformed();

  // 오류·데이터 없음: { "RESULT": [ { CODE, MESSAGE } ] } 또는 { "RESULT": { CODE, MESSAGE } }
  if ("RESULT" in body) {
    const r = firstResult(body.RESULT);
    if (!r) return malformed();
    if (r.code === "INFO-200") return { kind: "empty" };
    return unavailable("lofin", r.code, describeError(r.code, r.message));
  }

  // 정상: { "<코드>": [ { head: [ {list_total_count}, {RESULT} ] }, { row: [...] } ] }
  const blocks = body[dataset];
  if (!Array.isArray(blocks)) return malformed();
  let total = 0;
  let code = "INFO-000";
  let message = "";
  let rows: Row[] = [];
  for (const block of blocks) {
    if (!isObject(block)) continue;
    if (Array.isArray(block.head)) {
      for (const h of block.head) {
        if (!isObject(h)) continue;
        if (typeof h.list_total_count === "number") total = h.list_total_count;
        if ("RESULT" in h) {
          const r = firstResult(h.RESULT);
          if (r) {
            code = r.code;
            message = r.message;
          }
        }
      }
    }
    if (Array.isArray(block.row)) rows = block.row.filter(isObject) as Row[];
  }
  if (code === "INFO-200") return { kind: "empty" };
  if (code !== "INFO-000") return unavailable("lofin", code, describeError(code, message));
  if (rows.length === 0) return { kind: "empty" };
  return { kind: "ok", rows, total: total || rows.length };
}

function describeError(code: string, message: string): string {
  if (code === "ERROR-290") {
    return `지방재정365 인증키 오류(${code}). 서버의 LOFIN365_API_KEY를 확인해야 합니다.`;
  }
  if (code === "ERROR-300") {
    return `지방재정365 요청에 필수 값이 빠졌습니다(${code}). 서버 코드의 요청 인자를 확인해야 합니다.`;
  }
  return `지방재정365 오류(${code}): ${message.replace(/\\n/g, " ")}`;
}

function firstResult(v: unknown): { code: string; message: string } | undefined {
  const r = Array.isArray(v) ? v[0] : v;
  if (!isObject(r) || typeof r.CODE !== "string") return undefined;
  return { code: r.CODE, message: typeof r.MESSAGE === "string" ? r.MESSAGE : "" };
}

function malformed(): FetchOutcome {
  return unavailable("lofin", "MALFORMED", "지방재정365 응답 형식이 예상과 다릅니다.");
}

export function dedup(rows: Row[], keys: string[]): Row[] {
  const map = new Map<string, Row>();
  for (const r of rows) map.set(keys.map((k) => String(r[k] ?? "")).join("\u0001"), r);
  return [...map.values()];
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
