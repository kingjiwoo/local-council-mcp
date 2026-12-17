/**
 * 같은 취지 조례가 비교 대상 자치단체 중 어디에 있고 어디에 없는지.
 * 조례 "이름"으로 전국을 한 번 검색하고 지자체기관명으로 나눈다(자치단체마다 따로 부르지 않음).
 */
import type { Region } from "../regions/types.js";
import { type LawClient, ORDIN_KIND, type OrdinItem } from "./client.js";

const squash = (s: string) => s.replace(/\s+/g, "");
const MAX_PAGES = 10;

export type GapStatus =
  | { kind: "있음"; items: OrdinItem[] }
  | { kind: "찾지 못함" }
  | { kind: "확인하지 못함"; reason: string };

export interface GapResult {
  query: string;
  total: number;
  fetched: number;
  byRegion: Map<string, GapStatus>;
}

export async function ordinanceGap(
  law: LawClient,
  query: string,
  regions: Region[],
  kind: keyof typeof ORDIN_KIND = "조례",
): Promise<{ kind: "ok"; value: GapResult } | { kind: "unavailable"; reason: string }> {
  const items: OrdinItem[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await law.searchOrdinance({ query, knd: ORDIN_KIND[kind], display: 100, page });
    if (r.kind === "unavailable") {
      if (page === 1) return r;
      break; // 앞쪽 페이지는 받았으니 나머지는 '확인하지 못함'으로
    }
    if (r.kind === "empty") break;
    total = r.value.total;
    items.push(...r.value.items);
    if (page * 100 >= total) break;
  }
  const complete = items.length >= total;
  const byRegion = new Map<string, GapStatus>();
  for (const region of regions) {
    const mine = items.filter((it) => squash(it.org) === squash(region.name) && !squash(it.name).includes("의회"));
    if (mine.length) byRegion.set(region.lafCd, { kind: "있음", items: mine.sort((a, b) => a.effective.localeCompare(b.effective)) });
    else if (complete) byRegion.set(region.lafCd, { kind: "찾지 못함" });
    else
      byRegion.set(region.lafCd, {
        kind: "확인하지 못함",
        reason: `검색 결과 ${total}건 중 ${items.length}건만 받아 나머지에 있을 수 있음`,
      });
  }
  return { kind: "ok", value: { query, total, fetched: items.length, byRegion } };
}
