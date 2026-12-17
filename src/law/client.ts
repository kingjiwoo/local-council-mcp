/**
 * 국가법령정보센터 Open API(자치법규) 호출기.
 *
 * - 목록: https://www.law.go.kr/DRF/lawSearch.do?OC=&target=ordin&type=XML&query=&display=&page=&knd=&search=
 *   응답 <OrdinSearch><totalCnt/><law><자치법규일련번호/><자치법규명/><지자체기관명/><공포일자/><시행일자/>…</law></OrdinSearch>
 * - 본문: https://www.law.go.kr/DRF/lawService.do?OC=&target=ordin&type=JSON&MST={자치법규일련번호}
 *   응답 { LawService: { 자치법규기본정보: {자치법규명, 지자체기관명, 시행일자, 공포일자}, 조문: { 조: [{조문번호, 조제목, 조내용}] } } }
 *
 * 응답 형식은 korean-law-mcp(MIT)의 실측 fixture를 참고했다. 이 서버는 인증키(OC)로 실제 호출을 검증하지 못했다.
 * 인증키 미설정·IP 미등록·HTML 오류 페이지·형식이 다른 응답은 모두 "unavailable"(확인하지 못함)로 돌려준다.
 * 일련번호(MST)는 조례의 판(개정)마다 달라지므로 본문은 일련번호를 키로 오래 캐시해도 된다.
 */

export const LAW_DRF = "https://www.law.go.kr/DRF";

/** 자치법규 종류 코드 */
export const ORDIN_KIND = { 조례: "30001", 규칙: "30002", 의회규칙: "30011" } as const;

export type LawOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "empty" }
  | { kind: "unavailable"; reason: string; code?: "NO_KEY" | "HTTP" | "HTML" | "FORMAT" | "NETWORK" };

export interface OrdinItem {
  /** 자치법규일련번호(MST). 판마다 다르다 */
  seq: string;
  name: string;
  /** 지자체기관명. 예: "서울특별시 도봉구" */
  org: string;
  kind: string;
  promulgated: string;
  effective: string;
}

export interface OrdinArticle {
  title: string;
  text: string;
}

export interface OrdinText {
  seq: string;
  name: string;
  org: string;
  promulgated: string;
  effective: string;
  articles: OrdinArticle[];
}

export interface LawClientOptions {
  oc?: string;
  baseUrl?: string;
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

const SEARCH_TTL = 12 * 3600_000;
const TEXT_TTL = 7 * 24 * 3600_000;
const MAX_CACHE = 2000;

export class LawClient {
  private readonly oc: string | undefined;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly backoffMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly cache = new Map<string, { at: number; ttl: number; value: LawOutcome<unknown> }>();

  constructor(opts: LawClientOptions = {}) {
    this.oc = opts.oc?.trim() || undefined;
    this.baseUrl = opts.baseUrl ?? LAW_DRF;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.retries = opts.retries ?? 2;
    this.backoffMs = opts.backoffMs ?? 1_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
  }

  get hasKey(): boolean {
    return Boolean(this.oc);
  }

  /** 자치법규 목록 검색. search=2는 본문 검색 */
  async searchOrdinance(p: {
    query: string;
    knd?: string;
    search?: 1 | 2;
    display?: number;
    page?: number;
  }): Promise<LawOutcome<{ total: number; items: OrdinItem[] }>> {
    const params = new URLSearchParams({ target: "ordin", type: "XML", query: p.query, display: String(p.display ?? 100) });
    if (p.knd) params.set("knd", p.knd);
    if (p.search === 2) params.set("search", "2");
    if (p.page && p.page > 1) params.set("page", String(p.page));
    return this.cached(`s:${params}`, SEARCH_TTL, async () => {
      const r = await this.get("lawSearch.do", params);
      if (r.kind !== "ok") return r;
      return parseSearchXml(r.value);
    });
  }

  /** 자치법규 본문. seq는 자치법규일련번호(MST) */
  async getOrdinance(seq: string): Promise<LawOutcome<OrdinText>> {
    const params = new URLSearchParams({ target: "ordin", type: "JSON", MST: seq });
    return this.cached(`t:${seq}`, TEXT_TTL, async () => {
      const r = await this.get("lawService.do", params);
      if (r.kind !== "ok") return r;
      return parseOrdinanceJson(seq, r.value);
    });
  }

  private async cached<T>(key: string, ttl: number, load: () => Promise<LawOutcome<T>>): Promise<LawOutcome<T>> {
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < hit.ttl) return hit.value as LawOutcome<T>;
    const value = await load();
    // 확인하지 못한 결과는 캐시하지 않는다(다음 호출에서 다시 시도)
    if (value.kind !== "unavailable") {
      if (this.cache.size >= MAX_CACHE) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, { at: this.now(), ttl, value });
    }
    return value;
  }

  private async get(path: string, params: URLSearchParams): Promise<LawOutcome<string>> {
    if (!this.oc) {
      return {
        kind: "unavailable",
        code: "NO_KEY",
        reason: "법령정보센터 인증키(LAW_OC)가 서버에 설정되지 않았습니다",
      };
    }
    const url = new URL(`${this.baseUrl}/${path}`);
    url.search = new URLSearchParams([["OC", this.oc], ...params]).toString();
    let last: LawOutcome<string> = { kind: "unavailable", code: "NETWORK", reason: "응답을 받지 못했습니다" };
    for (let attempt = 0; attempt < this.retries; attempt++) {
      if (attempt > 0 && this.backoffMs) await new Promise((r) => setTimeout(r, this.backoffMs * attempt));
      try {
        const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(this.timeoutMs) });
        const body = await res.text();
        if (!res.ok) {
          last = { kind: "unavailable", code: "HTTP", reason: `HTTP ${res.status}` };
          if (res.status >= 500) continue;
          return last;
        }
        if (!body.trim()) {
          last = { kind: "unavailable", code: "FORMAT", reason: "빈 응답" };
          continue;
        }
        if (/^\s*<!DOCTYPE html|^\s*<html/i.test(body)) {
          // 인증키 오류, 서버 IP 미등록, 점검 안내가 HTML 페이지로 온다
          return {
            kind: "unavailable",
            code: "HTML",
            reason: "법령정보센터가 안내 페이지를 돌려주었습니다(인증키, 서버 IP 등록, 점검 여부 확인 필요)",
          };
        }
        return { kind: "ok", value: body };
      } catch (e) {
        last = { kind: "unavailable", code: "NETWORK", reason: `연결 실패 (${(e as Error).message})` };
      }
    }
    return last;
  }
}

/* ---------- 파싱 ---------- */

function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}>(?:<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>|([\\s\\S]*?))<\\/${name}\\s*>`));
  return decode((m?.[1] ?? m?.[2] ?? "").trim());
}

function decode(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

export function parseSearchXml(xml: string): LawOutcome<{ total: number; items: OrdinItem[] }> {
  if (!/<OrdinSearch[\s>]/.test(xml)) return { kind: "unavailable", code: "FORMAT", reason: "자치법규 목록 형식이 아닙니다" };
  const total = Number(tag(xml, "totalCnt") || 0);
  const items: OrdinItem[] = [];
  for (const m of xml.matchAll(/<law(?:\s[^>]*)?>([\s\S]*?)<\/law>/g)) {
    const b = m[1]!;
    const seq = tag(b, "자치법규일련번호");
    if (!seq) continue;
    items.push({
      seq,
      name: tag(b, "자치법규명"),
      org: tag(b, "지자체기관명"),
      kind: tag(b, "자치법규종류"),
      promulgated: tag(b, "공포일자"),
      effective: tag(b, "시행일자"),
    });
  }
  if (!items.length) return { kind: "empty" };
  return { kind: "ok", value: { total: total || items.length, items } };
}

const toArray = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

/** 조문 HTML 태그와 공백 정리 */
export function cleanText(s: string): string {
  return decode(String(s).replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+/g, " ")
    .trim();
}

export function parseOrdinanceJson(seq: string, body: string): LawOutcome<OrdinText> {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return { kind: "unavailable", code: "FORMAT", reason: "자치법규 본문을 읽지 못했습니다" };
  }
  const svc = (json as { LawService?: Record<string, unknown> })?.LawService;
  if (!svc) return { kind: "unavailable", code: "FORMAT", reason: "자치법규 본문 형식이 아닙니다" };
  const info = (svc["자치법규기본정보"] ?? {}) as Record<string, string>;
  const raw = toArray((svc["조문"] as { 조?: unknown } | undefined)?.조) as Record<string, unknown>[];
  const articles = raw
    .map((a) => ({ title: cleanText(String(a["조제목"] ?? "")), text: cleanText(String(a["조내용"] ?? "")) }))
    .filter((a) => a.text);
  return {
    kind: "ok",
    value: {
      seq,
      name: info["자치법규명"] ?? "",
      org: info["지자체기관명"] ?? "",
      promulgated: info["공포일자"] ?? "",
      effective: info["시행일자"] ?? "",
      articles,
    },
  };
}
