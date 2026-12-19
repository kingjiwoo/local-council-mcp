/**
 * 같은 취지 조례가 비교 대상 자치단체 중 어디에 있고 어디에 없는지.
 * 조례 "이름"을 검색어마다 한 번(광역 하나면 그 광역 안, 아니면 전국) 검색하고 지자체기관명으로 나눈다.
 * 같은 취지라도 이름이 제각각이라(예: '고립·은둔청년 지원', '은둔형 외톨이 지원', '사회적 고립청년 지원')
 * 검색어를 여러 개 받아 합친다.
 */
import type { Region } from "../regions/types.js";
import { type LawClient, ORDIN_KIND, type OrdinItem } from "./client.js";
import { commonOrgCode, isOrgOf } from "./orgs.js";
import { type Unavailable, unavailable } from "../outcome.js";

const squash = (s: string) => s.replace(/\s+/g, "");
const MAX_PAGES = 10;

export type GapStatus =
  | { kind: "있음"; items: OrdinItem[] }
  | { kind: "찾지 못함" }
  | { kind: "확인하지 못함"; failure: Unavailable };

export interface GapSearch {
  query: string;
  total: number;
  fetched: number;
}

export interface GapResult {
  searches: GapSearch[];
  /** 검색 범위를 좁힌 광역 기관코드 */
  org?: string;
  byRegion: Map<string, GapStatus>;
}

export interface Collected {
  items: Map<string, OrdinItem>;
  searches: GapSearch[];
}

/**
 * 검색어마다 maxPages쪽(쪽당 100건)까지 받아 일련번호로 합친다.
 * 첫 검색어 첫 쪽부터 받지 못하면 unavailable, 그 뒤에 끊기면 받은 만큼과 함께 total>fetched로 표시한다.
 */
export async function collectOrdinances(
  law: LawClient,
  queries: string[],
  opts: { knd?: string; org?: string; search?: 1 | 2; maxPages?: number },
): Promise<{ kind: "ok"; value: Collected } | Unavailable> {
  const maxPages = opts.maxPages ?? MAX_PAGES;
  // 검색어끼리는 동시에, 한 검색어의 쪽은 차례로(전체 건수를 보고 멈춘다)
  const one = async (query: string) => {
    let total = 0;
    let fetched = 0;
    const found: OrdinItem[] = [];
    let firstFail: Unavailable | undefined;
    for (let page = 1; page <= maxPages; page++) {
      const r = await law.searchOrdinance({ query, knd: opts.knd, search: opts.search, display: 100, page, org: opts.org });
      if (r.kind === "unavailable") {
        if (page === 1) firstFail = r;
        total = Math.max(total, fetched + 1); // 받지 못한 부분이 있음
        break;
      }
      if (r.kind === "empty") break;
      total = r.value.total;
      fetched += r.value.items.length;
      found.push(...r.value.items);
      if (page * 100 >= total) break;
    }
    return { search: { query, total, fetched }, found, firstFail };
  };
  const results = await Promise.all(queries.map(one));
  // 첫 검색어 첫 쪽부터 받지 못하면 전체를 확인하지 못한 것으로 본다(차례로 받던 때와 같은 규칙)
  if (results[0]?.firstFail) return results[0].firstFail;
  const items = new Map<string, OrdinItem>();
  for (const r of results) for (const it of r.found) items.set(it.seq, it);
  return { kind: "ok", value: { items, searches: results.map((r) => r.search) } };
}

export async function ordinanceGap(
  law: LawClient,
  queries: string[],
  regions: Region[],
  kind: keyof typeof ORDIN_KIND = "조례",
): Promise<{ kind: "ok"; value: GapResult } | Unavailable> {
  const org = commonOrgCode(regions);
  const c = await collectOrdinances(law, queries, { knd: ORDIN_KIND[kind], org });
  if (c.kind === "unavailable") return c;
  const { items, searches } = c.value;
  const incomplete = searches.filter((s) => s.fetched < s.total);
  const byRegion = new Map<string, GapStatus>();
  for (const region of regions) {
    const mine = [...items.values()].filter((it) => isOrgOf(region, it.org) && !squash(it.name).includes("의회"));
    if (mine.length) byRegion.set(region.lafCd, { kind: "있음", items: mine.sort((a, b) => a.effective.localeCompare(b.effective)) });
    else if (!incomplete.length) byRegion.set(region.lafCd, { kind: "찾지 못함" });
    else
      byRegion.set(region.lafCd, {
        kind: "확인하지 못함",
        failure: unavailable(
          "law",
          "INCOMPLETE",
          incomplete.map((s) => `'${s.query}' 검색 결과 ${s.total}건 중 ${s.fetched}건만 받음`).join(", "),
        ),
      });
  }
  return { kind: "ok", value: { searches, org, byRegion } };
}
