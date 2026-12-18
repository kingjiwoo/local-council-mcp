/**
 * 같은 취지 조례가 비교 대상 자치단체 중 어디에 있고 어디에 없는지.
 * 조례 "이름"을 검색어마다 한 번(광역 하나면 그 광역 안, 아니면 전국) 검색하고 지자체기관명으로 나눈다.
 * 같은 취지라도 이름이 제각각이라(예: '고립·은둔청년 지원', '은둔형 외톨이 지원', '사회적 고립청년 지원')
 * 검색어를 여러 개 받아 합친다.
 */
import type { Region } from "../regions/types.js";
import { type LawClient, ORDIN_KIND, type OrdinItem } from "./client.js";
import { commonOrgCode, isOrgOf } from "./orgs.js";

const squash = (s: string) => s.replace(/\s+/g, "");
const MAX_PAGES = 10;

export type GapStatus =
  | { kind: "있음"; items: OrdinItem[] }
  | { kind: "찾지 못함" }
  | { kind: "확인하지 못함"; reason: string };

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

export async function ordinanceGap(
  law: LawClient,
  queries: string[],
  regions: Region[],
  kind: keyof typeof ORDIN_KIND = "조례",
): Promise<{ kind: "ok"; value: GapResult } | { kind: "unavailable"; reason: string }> {
  const org = commonOrgCode(regions);
  const items = new Map<string, OrdinItem>();
  const searches: GapSearch[] = [];
  for (const query of queries) {
    let total = 0;
    let fetched = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await law.searchOrdinance({ query, knd: ORDIN_KIND[kind], display: 100, page, org });
      if (r.kind === "unavailable") {
        if (page === 1 && !searches.length) return r;
        total = Math.max(total, fetched + 1); // 받지 못한 부분이 있음
        break;
      }
      if (r.kind === "empty") break;
      total = r.value.total;
      fetched += r.value.items.length;
      for (const it of r.value.items) items.set(it.seq, it);
      if (page * 100 >= total) break;
    }
    searches.push({ query, total, fetched });
  }
  const incomplete = searches.filter((s) => s.fetched < s.total);
  const byRegion = new Map<string, GapStatus>();
  for (const region of regions) {
    const mine = [...items.values()].filter((it) => isOrgOf(region, it.org) && !squash(it.name).includes("의회"));
    if (mine.length) byRegion.set(region.lafCd, { kind: "있음", items: mine.sort((a, b) => a.effective.localeCompare(b.effective)) });
    else if (!incomplete.length) byRegion.set(region.lafCd, { kind: "찾지 못함" });
    else
      byRegion.set(region.lafCd, {
        kind: "확인하지 못함",
        reason: incomplete.map((s) => `'${s.query}' 검색 결과 ${s.total}건 중 ${s.fetched}건만 받음`).join(", "),
      });
  }
  return { kind: "ok", value: { searches, org, byRegion } };
}
