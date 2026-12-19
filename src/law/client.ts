/**
 * 국가법령정보센터 Open API(자치법규) 호출기.
 *
 * - 목록: https://www.law.go.kr/DRF/lawSearch.do?OC=&target=ordin&type=XML&query=&display=&page=&knd=&org=&search=
 *   응답 <OrdinSearch><totalCnt/><resultCode/><law><자치법규일련번호/><자치법규명/><자치법규ID/><지자체기관명/><자치법규종류/>
 *   <공포일자/><시행일자/><자치법규상세링크/>…</law></OrdinSearch>
 *   검색어는 띄어쓰기와 상관없이 낱말로 나뉘어 모두 들어간 이름을 찾는다('도봉구의회' → '도봉구 … 협의회'도 걸림).
 *   display는 100까지, page로 넘긴다. org에 광역 기관코드를 주면 그 광역과 소속 기초만 나온다.
 * - 본문: https://www.law.go.kr/DRF/lawService.do?OC=&target=ordin&type=JSON&MST={자치법규일련번호}
 *   응답 { LawService: { 자치법규기본정보: {자치법규명, 지자체기관명, 시행일자, 공포일자, …}, 조문: { 조: [{조문번호, 조제목, 조내용, 조문여부}] } } }
 *   조내용은 항·호·목이 줄바꿈 없이 이어지고, 개정 이력이 '<개정 2023. 2. 23.>'처럼 꺾쇠 안에 들어 있다.
 *
 * 2026-12-19 실제 호출로 형식을 확인했다(test/fixtures/law).
 * 인증 실패(키 오류·서버 IP 미등록)는 HTTP 200에 '사용자 정보 검증에 실패' 본문으로 온다. 이것과 키 미설정, HTML 안내 페이지,
 * 형식이 다른 응답은 모두 "unavailable"(확인하지 못함)로 돌려준다.
 * 일련번호(MST)는 조례의 판(개정)마다 달라지므로 본문은 일련번호를 키로 오래 캐시해도 된다.
 *
 * 국가 법령(법률·시행령)도 같은 OC로 읽는다(2026-12-20 확인).
 * - 목록: lawSearch.do?target=law&type=XML&query= → <LawSearch><law><법령일련번호/><법령명한글/><법령구분명/><소관부처명/><시행일자/></law>
 * - 본문: lawService.do?target=law&type=JSON&MST= → { 법령: { 기본정보, 조문: { 조문단위: [{조문번호, 조문여부, 조문제목, 조문내용, 항: [{항내용, 호: [{호내용, 목}]}]}] }, 별표: { 별표단위 } } }
 *   조문내용은 '제4조(제목)'만 있고 본문은 항·호·목에 나뉘어 온다(항이 없는 조는 조문내용에 본문까지).
 */

import { Cache, cacheKey, MemoryKv } from "../cache/store.js";
import { reportUnavailable } from "../log.js";
import { attemptTimeout, Inflight, remainingMs, upstreamGate } from "../runtime.js";
import { type Unavailable, unavailable } from "../outcome.js";

export const LAW_DRF = "https://www.law.go.kr/DRF";

/** 자치법규 종류 코드 */
export const ORDIN_KIND = { 조례: "30001", 규칙: "30002", 의회규칙: "30011" } as const;

export type LawOutcome<T> =
  | { kind: "ok"; value: T }
  | { kind: "empty" }
  | Unavailable;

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

export interface LawItem {
  /** 법령일련번호(MST) */
  seq: string;
  name: string;
  /** 법률, 대통령령, 총리령, 부령 등 */
  kind: string;
  ministry: string;
  effective: string;
  promulgated?: string;
  /** 최신 개정의 구분: 일부개정, 전부개정, 타법개정, 제정 등 */
  revision?: string;
}

/** 연계 목록 한 줄. 공포·시행일은 상위 법령의 것(2026-12-20 확인: 가축분뇨법 2026-03-17, 법률 제21462호) */
export interface LinkRow {
  ordSeq: string;
  ordName: string;
  ordKind: string;
  lawName: string;
  lawId: string;
  lawProm: string;
  lawEff: string;
}

/** 한 법령의 최근 개정 전후 대비 */
export interface LawChanges {
  name: string;
  newSeq: string;
  promulgated: string;
  effective: string;
  revision: string;
  oldEffective: string;
  /** 바뀐 조(개정 뒤 표제 기준, 삭제된 조는 개정 전 표제) */
  changed: string[];
}

export interface OrdinArticle {
  title: string;
  text: string;
}

export interface OrdinAnnex {
  /** 예: "별표 1", "서식 2" */
  label: string;
  title: string;
  /** 첨부 파일 주소(법령정보센터 내려받기, 인증키 없음) */
  file?: string;
  /** 별표 본문 줄(표는 상자 그림 문자로 그려져 있다). 없으면 파일로만 제공 */
  content?: string[];
}

export interface OrdinText {
  seq: string;
  name: string;
  org: string;
  promulgated: string;
  effective: string;
  articles: OrdinArticle[];
  /** 제정, 일부개정, 전부개정 등 */
  revision?: string;
  /** 소관 담당부서명. 예: "청년미래과" */
  department?: string;
  phone?: string;
  /** 부칙 원문들 */
  addenda?: string[];
  annexes?: OrdinAnnex[];
  /** 제개정이유 */
  reason?: string;
}

export interface LawClientOptions {
  oc?: string;
  baseUrl?: string;
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** 메모리와 공유 저장소. 없으면 이 클라이언트만의 메모리 */
  cache?: Cache;
  /** member(의원이 넣은 본인 OC)면 인증 거부를 '키를 확인하세요'로 안내한다 */
  keyOwner?: "server" | "member";
  /** 공용 OC 하루 상한 확인. 호출 직전에 부르고 false면 부르지 않는다 */
  quota?: () => Promise<boolean>;
}

const deadline = () =>
  unavailable("law", "DEADLINE", "이번 질문에 쓸 수 있는 시간이 다 되어 법령정보센터 응답을 끝까지 기다리지 못했습니다. 범위를 좁히거나 잠시 뒤 다시 조회하세요");

const SEARCH_TTL = 12 * 3600_000;
const TEXT_TTL = 7 * 24 * 3600_000;

export class LawClient {
  private readonly oc: string | undefined;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly retries: number;
  private readonly backoffMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly cache: Cache;
  /** 같은 요청이 동시에 오면 한 번만 부른다 */
  private readonly inflight = new Inflight<LawOutcome<unknown>>();
  private readonly keyOwner: "server" | "member";
  private readonly quota: (() => Promise<boolean>) | undefined;

  private readonly opts: LawClientOptions;

  constructor(opts: LawClientOptions = {}) {
    this.opts = opts;
    this.oc = opts.oc?.trim() || undefined;
    this.baseUrl = opts.baseUrl ?? LAW_DRF;
    this.timeoutMs = opts.timeoutMs ?? 20_000;
    this.retries = opts.retries ?? 2;
    this.backoffMs = opts.backoffMs ?? 1_000;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    this.cache = opts.cache ?? new Cache(new MemoryKv(2000, this.now));
    this.keyOwner = opts.keyOwner ?? "server";
    this.quota = opts.quota;
  }

  /** 같은 설정·캐시로 의원 본인 OC를 쓰는 복사본 */
  withMemberKey(oc: string): LawClient {
    const { quota: _q, ...rest } = this.opts;
    return new LawClient({ ...rest, oc, keyOwner: "member", cache: this.cache });
  }

  get hasKey(): boolean {
    return Boolean(this.oc);
  }

  /** 자치법규 목록 검색. search=2는 본문 검색 */
  async searchOrdinance(p: {
    /** 비우면 조건(org·sborg)에 맞는 전체 */
    query?: string;
    knd?: string;
    search?: 1 | 2;
    display?: number;
    page?: number;
    /** 광역 기관코드(행정표준코드). 주면 그 광역과 소속 기초만 */
    org?: string;
    /** 기초(또는 광역 자신) 기관코드. org와 함께 주면 그 자치단체의 자치법규만 */
    sborg?: string;
  }): Promise<LawOutcome<{ total: number; items: OrdinItem[] }>> {
    const params = new URLSearchParams({ target: "ordin", type: "XML", display: String(p.display ?? 100) });
    if (p.query) params.set("query", p.query);
    if (p.knd) params.set("knd", p.knd);
    if (p.search === 2) params.set("search", "2");
    if (p.page && p.page > 1) params.set("page", String(p.page));
    if (p.org) params.set("org", p.org);
    if (p.sborg) params.set("sborg", p.sborg);
    return this.cached(`s:${params}`, SEARCH_TTL, "lawSearch.do", async () => {
      const r = await this.get("lawSearch.do", params);
      if (r.kind !== "ok") return r;
      return parseSearchXml(r.value);
    });
  }

  /** 자치법규 본문. seq는 자치법규일련번호(MST) */
  async getOrdinance(seq: string): Promise<LawOutcome<OrdinText>> {
    const params = new URLSearchParams({ target: "ordin", type: "JSON", MST: seq });
    return this.cached(`t:${seq}`, TEXT_TTL, "lawService.do", async () => {
      const r = await this.get("lawService.do", params);
      if (r.kind !== "ok") return r;
      return parseOrdinanceJson(seq, r.value);
    });
  }

  /** 법령-자치법규 연계 목록: 한 자치단체(기관코드)의 자치법규와 그 상위 법령, 상위 법령의 최신 공포·시행일 */
  async linkedLaws(p: { org: string; page?: number; display?: number }): Promise<LawOutcome<{ total: number; items: LinkRow[] }>> {
    const params = new URLSearchParams({ target: "lnkOrg", type: "XML", org: p.org, display: String(p.display ?? 100) });
    if (p.page && p.page > 1) params.set("page", String(p.page));
    return this.cached(`l:${params}`, SEARCH_TTL, "lawSearch.do", async () => {
      const r = await this.get("lawSearch.do", params);
      if (r.kind !== "ok") return r;
      return parseLinkXml(r.value);
    });
  }

  /** 국가 법령(법률·시행령 등) 이름 검색 */
  async searchLaw(p: { query: string; display?: number }): Promise<LawOutcome<{ total: number; items: LawItem[] }>> {
    const params = new URLSearchParams({ target: "law", type: "XML", query: p.query, display: String(p.display ?? 20) });
    return this.cached(`ls:${params}`, SEARCH_TTL, "lawSearch.do", async () => {
      const r = await this.get("lawSearch.do", params);
      if (r.kind !== "ok") return r;
      return parseLawSearchXml(r.value);
    });
  }

  /** 국가 법령 본문. seq는 법령일련번호(MST). 조례 본문과 같은 모양으로 돌려준다(org는 소관부처) */
  /** 신구법 비교: 법령 이름으로 현행 판의 신구법 일련번호를 찾고, 그 판과 직전 판의 조문 대비를 받는다 */
  async lawChanges(name: string): Promise<LawOutcome<LawChanges>> {
    const params = new URLSearchParams({ target: "oldAndNew", type: "XML", query: name, display: "20" });
    const found = await this.cached(`on:${params}`, SEARCH_TTL, "lawSearch.do", async () => {
      const r = await this.get("lawSearch.do", params);
      if (r.kind !== "ok") return r;
      return parseOldNewSearchXml(r.value);
    });
    if (found.kind !== "ok") return found;
    const hit = found.value.find((x) => x.name === name);
    if (!hit) return { kind: "empty" };
    const svc = new URLSearchParams({ target: "oldAndNew", type: "JSON", MST: hit.seq });
    return this.cached(`ot:${hit.seq}`, TEXT_TTL, "lawService.do", async () => {
      const r = await this.get("lawService.do", svc);
      if (r.kind !== "ok") return r;
      return parseOldNewJson(r.value);
    });
  }

  async getLaw(seq: string): Promise<LawOutcome<OrdinText>> {
    const params = new URLSearchParams({ target: "law", type: "JSON", MST: seq });
    return this.cached(`lt:${seq}`, TEXT_TTL, "lawService.do", async () => {
      const r = await this.get("lawService.do", params);
      if (r.kind !== "ok") return r;
      return parseLawJson(seq, r.value);
    });
  }

  private async cached<T>(key: string, ttl: number, op: string, load: () => Promise<LawOutcome<T>>): Promise<LawOutcome<T>> {
    const k = cacheKey("law", key);
    const hit = await this.cache.get<LawOutcome<T>>(k);
    if (hit) return hit;
    return this.inflight.run(k, async () => {
      const value = await load();
      if (value.kind === "unavailable") reportUnavailable(value, op);
      // 확인하지 못한 결과는 캐시하지 않는다(다음 호출에서 다시 시도)
      else await this.cache.set(k, value, ttl);
      return value;
    }) as Promise<LawOutcome<T>>;
  }

  private async get(path: string, params: URLSearchParams): Promise<LawOutcome<string>> {
    if (!this.oc) {
      return unavailable("law", "NO_KEY", "법령정보센터 인증키(LAW_OC)가 서버에 설정되지 않았습니다");
    }
    if (this.keyOwner === "server" && this.quota && !(await this.quota())) {
      return unavailable("law", "QUOTA", "국가법령정보 공용 인증값(OC)이 오늘 이 서버의 사용 한도에 닿았습니다");
    }
    const url = new URL(`${this.baseUrl}/${path}`);
    url.search = new URLSearchParams([["OC", this.oc], ...params]).toString();
    let last: LawOutcome<string> = unavailable("law", "NETWORK", "응답을 받지 못했습니다");
    const gate = upstreamGate("law");
    for (let attempt = 0; attempt < this.retries; attempt++) {
      if (attempt > 0 && this.backoffMs) {
        const wait = this.backoffMs * attempt;
        if (remainingMs() - wait < 3_000) break;
        await new Promise((r) => setTimeout(r, wait));
      }
      if (attemptTimeout(this.timeoutMs) < 1_000) return deadline();
      if (!(await gate.acquire(remainingMs() - 2_000))) return deadline();
      try {
        const res = await this.fetchImpl(url, { signal: AbortSignal.timeout(attemptTimeout(this.timeoutMs)) });
        const body = await res.text();
        if (!res.ok) {
          last = unavailable("law", "HTTP", `HTTP ${res.status}`, res.status);
          if (res.status >= 500) continue;
          return last;
        }
        if (!body.trim()) {
          last = unavailable("law", "EMPTY_BODY", "빈 응답");
          continue;
        }
        if (body.length < 2000 && body.includes("사용자 정보 검증에 실패")) {
          // HTTP 200에 <Response><result>…</result><msg>…</msg></Response> 또는 {"result":…,"msg":…}
          return this.keyOwner === "member"
            ? unavailable("law", "MEMBER_KEY", "넣어 주신 국가법령정보 OC를 법령정보센터가 거부했습니다(사용자 정보 검증 실패). OC 값과 신청 승인 여부를 확인하세요")
            : unavailable("law", "AUTH", "법령정보센터가 인증을 거부했습니다(사용자 정보 검증 실패: 인증키나 이 서버의 IP·도메인이 등록되지 않음)");
        }
        if (/^\s*<!DOCTYPE html|^\s*<html/i.test(body)) {
          // 인증키 오류, 서버 IP 미등록, 점검 안내가 HTML 페이지로 온다
          return unavailable("law", "HTML", "법령정보센터가 안내 페이지를 돌려주었습니다(인증키, 서버 IP 등록, 점검 여부 확인 필요)");
        }
        return { kind: "ok", value: body };
      } catch (e) {
        if (remainingMs() < 1_500) return deadline();
        last = unavailable("law", "NETWORK", `연결 실패 (${(e as Error).message})`);
      } finally {
        gate.release();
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
  if (!/<OrdinSearch[\s>]/.test(xml)) return unavailable("law", "FORMAT", "자치법규 목록 형식이 아닙니다");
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

/** 별표내용은 줄 배열의 배열(또는 문자열)로 온다 */
function annexLines(v: unknown): string[] | undefined {
  const lines = (Array.isArray(v) ? v.flat(2) : v === undefined || v === null ? [] : [v]).map((l) => String(l));
  return lines.some((l) => l.trim()) ? lines : undefined;
}

const toArray = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

/** 조문 HTML 태그와 공백 정리. '<개정 2023. 2. 23.>' 같은 개정 표기는 태그가 아니므로 남긴다 */
export function cleanText(s: string): string {
  return decode(String(s).replace(/<br\s*\/?>/gi, "\n").replace(/<\/?[a-zA-Z][a-zA-Z0-9]*(?:\s[^<>]*)?\/?>/g, ""))
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

const MOK = "가나다라마바사아자차카타파하";

/**
 * 한 줄로 이어진 조문에 항(①)·호(1.)·목(가.) 앞 줄바꿈을 넣는다. 글자는 바꾸지 않고 공백만 바꾼다.
 * 호·목은 차례(1→2→3, 가→나→다)대로 나올 때만 끊고, 개정 표기 '<…>' 안은 건드리지 않는다.
 */
export function structureArticle(text: string): string {
  if (text.includes("\n")) return text; // 이미 줄이 나뉘어 있음
  const parts = text.split(/(<[^<>]*>)/); // 홀수 번째는 꺾쇠 표기
  let ho = 1;
  let mok = 0;
  let inHo = false;
  const out = parts.map((seg, i) => {
    if (i % 2 === 1) return seg;
    let res = "";
    let k = 0;
    while (k < seg.length) {
      const ch = seg[k]!;
      if (/[①-⑳]/.test(ch)) {
        res = res.replace(/ +$/, "") + (res || i ? "\n" : "") + ch;
        ho = 1;
        inHo = false;
        k++;
        continue;
      }
      // 앞 글자: 조각 맨 앞이면 바로 앞 꺾쇠 표기의 '>'
      const prev = k > 0 ? seg[k - 1]! : i > 0 ? ">" : "";
      const hoMark = `${ho}. `;
      if (prev && seg.startsWith(hoMark, k) && /[가-힣\s.>)」]/.test(prev)) {
        res = res.replace(/ +$/, "") + "\n" + hoMark;
        ho++;
        mok = 0;
        inHo = true;
        k += hoMark.length;
        continue;
      }
      const mokMark = `${MOK[mok]}. `;
      if (inHo && mok < MOK.length && seg.startsWith(mokMark, k) && /[가-힣\s)」>]/.test(prev) && /[가-힣「(\d]/.test(seg[k + 3] ?? "")) {
        res = res.replace(/ +$/, "") + "\n  " + mokMark;
        mok++;
        k += mokMark.length;
        continue;
      }
      res += ch;
      k++;
    }
    return res;
  });
  return out.join("").replace(/ +$/gm, "");
}

export function parseOrdinanceJson(seq: string, body: string): LawOutcome<OrdinText> {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return unavailable("law", "FORMAT", "자치법규 본문을 읽지 못했습니다");
  }
  const svc = (json as { LawService?: Record<string, unknown> })?.LawService;
  if (!svc) return unavailable("law", "FORMAT", "자치법규 본문 형식이 아닙니다");
  const info = (svc["자치법규기본정보"] ?? {}) as Record<string, string>;
  const raw = toArray((svc["조문"] as { 조?: unknown } | undefined)?.조) as Record<string, unknown>[];
  const articles = raw
    // 조문여부 'N'은 '제1장 총칙' 같은 장·절 제목
    .filter((a) => a["조문여부"] !== "N")
    .map((a) => ({ title: cleanText(String(a["조제목"] ?? "")), text: structureArticle(cleanText(String(a["조내용"] ?? ""))) }))
    .filter((a) => a.text);
  const addenda = toArray(svc["부칙"] as Record<string, unknown> | Record<string, unknown>[] | undefined)
    .map((b) => cleanText(String(b?.["부칙내용"] ?? "")))
    .filter(Boolean);
  // 별표는 { 별표: { 별표단위 } } 또는 최상위 별표단위로 온다(둘 다 실제 응답에서 확인)
  const annexUnits = ((svc["별표"] as { 별표단위?: unknown } | undefined)?.별표단위 ?? svc["별표단위"]) as
    | Record<string, unknown>
    | Record<string, unknown>[]
    | undefined;
  const annexes = toArray(annexUnits as Record<string, string> | Record<string, string>[] | undefined)
    .map((x) => ({
      label: `${x["별표구분"] || "별표"} ${Number(x["별표번호"] ?? 0) || ""}${Number(x["별표가지번호"] ?? 0) ? `의${Number(x["별표가지번호"])}` : ""}`.trim(),
      title: cleanText(String(x["별표제목"] ?? "")),
      file: x["별표첨부파일명"] || undefined,
      content: annexLines((x as Record<string, unknown>)["별표내용"]),
    }))
    .filter((x) => x.title || x.file);
  const reason = cleanText(String((svc["제개정이유"] as Record<string, unknown> | undefined)?.["제개정이유내용"] ?? ""));
  const opt = (v: string | undefined) => (v && v.trim() ? v.trim() : undefined);
  return {
    kind: "ok",
    value: {
      seq,
      name: info["자치법규명"] ?? "",
      org: info["지자체기관명"] ?? "",
      promulgated: info["공포일자"] ?? "",
      effective: info["시행일자"] ?? "",
      articles,
      revision: opt(info["제개정정보"]),
      department: opt(info["담당부서명"]),
      phone: opt(info["전화번호"]),
      addenda,
      annexes,
      reason: opt(reason),
    },
  };
}

export function parseLawSearchXml(xml: string): LawOutcome<{ total: number; items: LawItem[] }> {
  if (!/<LawSearch[\s>]/.test(xml)) return unavailable("law", "FORMAT", "법령 목록 형식이 아닙니다");
  const total = Number(tag(xml, "totalCnt") || 0);
  const items: LawItem[] = [];
  for (const m of xml.matchAll(/<law(?:\s[^>]*)?>([\s\S]*?)<\/law>/g)) {
    const b = m[1]!;
    const seq = tag(b, "법령일련번호");
    if (!seq || tag(b, "현행연혁코드").replace("현행", "") !== "") continue; // 현행만
    items.push({
      seq,
      name: tag(b, "법령명한글"),
      kind: tag(b, "법령구분명"),
      ministry: tag(b, "소관부처명"),
      effective: tag(b, "시행일자"),
      promulgated: tag(b, "공포일자") || undefined,
      revision: tag(b, "제개정구분명") || undefined,
    });
  }
  if (!items.length) return { kind: "empty" };
  return { kind: "ok", value: { total: total || items.length, items } };
}

type Hang = { 항내용?: unknown; 호?: unknown };
type Ho = { 호내용?: unknown; 목?: unknown };

/** 조문단위 하나를 '제n조(제목) 본문\n① …\n1. …\n  가. …' 한 덩어리로 */
function lawArticleText(a: Record<string, unknown>): string {
  const lines = [cleanText(String(a["조문내용"] ?? ""))];
  for (const h of toArray(a["항"] as Hang | Hang[] | undefined)) {
    if (h?.항내용) lines.push(cleanText(String(h.항내용)));
    for (const ho of toArray(h?.호 as Ho | Ho[] | undefined)) {
      if (ho?.호내용) lines.push(cleanText(String(ho.호내용)));
      for (const mok of toArray(ho?.목 as { 목내용?: unknown } | { 목내용?: unknown }[] | undefined)) {
        if (mok?.목내용) lines.push(`  ${cleanText(String(mok.목내용))}`);
      }
    }
  }
  return lines.filter(Boolean).join("\n");
}

export function parseLawJson(seq: string, body: string): LawOutcome<OrdinText> {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return unavailable("law", "FORMAT", "법령 본문을 읽지 못했습니다");
  }
  const l = (json as { 법령?: Record<string, unknown> })?.법령;
  if (!l) return unavailable("law", "FORMAT", "법령 본문 형식이 아닙니다");
  const info = (l["기본정보"] ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : v && typeof v === "object" && "content" in v ? String((v as { content: unknown }).content) : "");
  const units = toArray((l["조문"] as { 조문단위?: unknown } | undefined)?.조문단위 as Record<string, unknown> | Record<string, unknown>[] | undefined);
  const articles = units
    .filter((a) => a["조문여부"] === "조문")
    .map((a) => ({ title: cleanText(String(a["조문제목"] ?? "")), text: lawArticleText(a) }))
    .filter((a) => a.text);
  const annexUnits = toArray((l["별표"] as { 별표단위?: unknown } | undefined)?.별표단위 as Record<string, unknown> | Record<string, unknown>[] | undefined);
  const annexes = annexUnits
    .map((x) => ({
      label: `${str(x["별표구분"]) || "별표"} ${Number(x["별표번호"] ?? 0) || ""}${Number(x["별표가지번호"] ?? 0) ? `의${Number(x["별표가지번호"])}` : ""}`.trim(),
      title: cleanText(String(x["별표제목"] ?? "")),
      file: str(x["별표PDF파일명"]) || undefined,
      content: annexLines(x["별표내용"]),
    }))
    .filter((x) => x.title);
  const dept = toArray((info["연락부서"] as { 부서단위?: unknown } | undefined)?.부서단위 as Record<string, unknown> | Record<string, unknown>[] | undefined)[0];
  const opt = (v: string) => (v.trim() ? v.trim() : undefined);
  return {
    kind: "ok",
    value: {
      seq,
      name: str(info["법령명_한글"]),
      org: str(info["소관부처"]),
      promulgated: str(info["공포일자"]),
      effective: str(info["시행일자"]),
      articles,
      revision: opt(str(info["제개정구분"])),
      department: dept ? opt(str(dept["부서명"])) : undefined,
      phone: dept ? opt(str(dept["부서연락처"])) : undefined,
      annexes,
    },
  };
}

export function parseLinkXml(xml: string): LawOutcome<{ total: number; items: LinkRow[] }> {
  if (!/<lnkOrgSearch[\s>]/.test(xml)) return unavailable("law", "FORMAT", "법령-자치법규 연계 목록 형식이 아닙니다");
  const total = Number(tag(xml, "totalCnt") || 0);
  const items: LinkRow[] = [];
  for (const m of xml.matchAll(/<law(?:\s[^>]*)?>([\s\S]*?)<\/law>/g)) {
    const b = m[1]!;
    const ordSeq = tag(b, "자치법규일련번호");
    if (!ordSeq) continue;
    items.push({
      ordSeq,
      ordName: tag(b, "자치법규명"),
      ordKind: tag(b, "자치법규종류"),
      lawName: tag(b, "법령명한글"),
      lawId: tag(b, "법령ID"),
      lawProm: tag(b, "공포일자"),
      lawEff: tag(b, "시행일자"),
    });
  }
  if (!items.length) return { kind: "empty" };
  return { kind: "ok", value: { total: total || items.length, items } };
}

export function parseOldNewSearchXml(xml: string): LawOutcome<{ seq: string; name: string }[]> {
  if (!/<OldAndNewLawSearch[\s>]/.test(xml)) return unavailable("law", "FORMAT", "신구법 비교 목록 형식이 아닙니다");
  const out: { seq: string; name: string }[] = [];
  for (const m of xml.matchAll(/<oldAndNew(?:\s[^>]*)?>([\s\S]*?)<\/oldAndNew>/g)) {
    const b = m[1]!;
    if (tag(b, "현행연혁코드") && tag(b, "현행연혁코드") !== "현행") continue;
    const seq = tag(b, "신구법일련번호");
    if (seq) out.push({ seq, name: tag(b, "신구법명") });
  }
  return out.length ? { kind: "ok", value: out } : { kind: "empty" };
}

const plain = (s: string) => s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
const UNCHANGED = /\((현행과 같음|생\s*략)\)/;
const HEADING = /^(제\d+조(?:의\d+)?)\s*(\([^)]*\))?/;

export function parseOldNewJson(raw: string): LawOutcome<LawChanges> {
  let j: any;
  try {
    j = JSON.parse(raw);
  } catch {
    return unavailable("law", "FORMAT", "신구법 비교 본문이 JSON이 아닙니다");
  }
  const s = j?.OldAndNewService;
  if (!s?.신조문목록) return unavailable("law", "FORMAT", "신구법 비교 본문 형식이 아닙니다");
  const list = (x: any): { content: string }[] => (Array.isArray(x?.조문) ? x.조문 : x?.조문 ? [x.조문] : []);
  const nu = list(s.신조문목록);
  const ol = list(s.구조문목록);
  const changed: string[] = [];
  let curNew = "";
  let curOld = "";
  for (let i = 0; i < Math.max(nu.length, ol.length); i++) {
    const n = plain(String(nu[i]?.content ?? ""));
    const o = plain(String(ol[i]?.content ?? ""));
    const hn = n.match(HEADING);
    const ho = o.match(HEADING);
    if (hn) curNew = `${hn[1]}${hn[2] ?? ""}`;
    if (ho) curOld = `${ho[1]}${ho[2] ?? ""}`;
    const same = n === o || (UNCHANGED.test(n) && UNCHANGED.test(o) && n.replace(UNCHANGED, "") === o.replace(UNCHANGED, ""));
    if (same) continue;
    const deleted = /^(<?\s*삭\s*제\s*>?)$/.test(n) || n === "";
    const head = deleted ? curOld : curNew || curOld;
    if (head && !changed.includes(head)) changed.push(head);
  }
  const ni = s.신조문_기본정보 ?? {};
  const oi = s.구조문_기본정보 ?? {};
  return {
    kind: "ok",
    value: {
      name: String(ni.법령명 ?? ""),
      newSeq: String(ni.법령일련번호 ?? ""),
      promulgated: String(ni.공포일자 ?? ""),
      effective: String(ni.시행일자 ?? ""),
      revision: String(ni.제개정구분명 ?? ""),
      oldEffective: String(oi.시행일자 ?? ""),
      changed,
    },
  };
}
