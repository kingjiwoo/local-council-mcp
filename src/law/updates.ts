/**
 * 상위 법령이 개정됐는데 우리 자치법규는 그 뒤로 바뀌지 않은 곳(정비 검토 후보) 찾기.
 *
 * 법령정보센터 법령-자치법규 연계 목록(lnkOrg)은 자치단체의 자치법규마다 상위 법령과 그 법령의 최신 공포·시행일을 준다.
 * 같은 자치단체의 자치법규 목록(org=광역&sborg=기관코드)에서 자치법규 자신의 마지막 공포일을 받아,
 * 상위 법령 공포일이 더 늦으면 후보로 본다. 상위 법령의 개정이 그 자치법규와 관련 없는 조문일 수도 있어 '후보'일 뿐이다.
 */
import type { LawClient, LawOutcome, LinkRow, OrdinItem } from "./client.js";

const PAGE = 100;

/** 첫 쪽에서 전체 건수를 보고 나머지 쪽은 동시에 받는다. 한 쪽이라도 못 받으면 확인하지 못함 */
export async function allPages<T>(
  load: (page: number) => Promise<LawOutcome<{ total: number; items: T[] }>>,
  maxPages = 20,
): Promise<LawOutcome<{ total: number; items: T[]; truncated: boolean }>> {
  const first = await load(1);
  if (first.kind !== "ok") return first;
  const pages = Math.ceil(first.value.total / PAGE);
  const last = Math.min(pages, maxPages);
  const rest = await Promise.all(Array.from({ length: Math.max(0, last - 1) }, (_, i) => load(i + 2)));
  const items = [...first.value.items];
  for (const r of rest) {
    if (r.kind === "unavailable") return r;
    if (r.kind === "ok") items.push(...r.value.items);
  }
  return { kind: "ok", value: { total: first.value.total, items, truncated: pages > maxPages } };
}

export interface StaleOrdinance {
  seq: string;
  name: string;
  kind: string;
  /** 자치법규의 마지막 공포일·시행일 */
  promulgated: string;
  effective: string;
  /** 그 뒤에 개정(공포)된 상위 법령. 최근 공포 순 */
  laws: { name: string; promulgated: string; effective: string; revision?: string }[];
}

/**
 * 상위 법령 공포일이 자치법규 마지막 공포일보다 늦은 것. since(YYYYMMDD) 이후 공포된 법령만 본다.
 * 연계 목록의 일련번호가 목록과 다르면(개정으로 바뀜) 이름으로 맞춘다.
 */
export function findStale(links: LinkRow[], ords: OrdinItem[], since: string): { stale: StaleOrdinance[]; unmatched: number } {
  const bySeq = new Map(ords.map((o) => [o.seq, o]));
  const byName = new Map(ords.map((o) => [o.name.replace(/\s+/g, ""), o]));
  const out = new Map<string, StaleOrdinance>();
  const unmatchedSet = new Set<string>();
  for (const l of links) {
    const o = bySeq.get(l.ordSeq) ?? byName.get(l.ordName.replace(/\s+/g, ""));
    if (!o) {
      unmatchedSet.add(l.ordSeq);
      continue;
    }
    if (!/^\d{8}$/.test(l.lawProm) || !/^\d{8}$/.test(o.promulgated)) continue;
    if (l.lawProm <= o.promulgated || l.lawProm < since) continue;
    const s = out.get(o.seq) ?? { seq: o.seq, name: o.name, kind: o.kind, promulgated: o.promulgated, effective: o.effective, laws: [] };
    if (!s.laws.some((x) => x.name === l.lawName)) s.laws.push({ name: l.lawName, promulgated: l.lawProm, effective: l.lawEff });
    out.set(o.seq, s);
  }
  const stale = [...out.values()];
  for (const s of stale) s.laws.sort((a, b) => b.promulgated.localeCompare(a.promulgated));
  stale.sort((a, b) => b.laws[0]!.promulgated.localeCompare(a.laws[0]!.promulgated));
  return { stale, unmatched: unmatchedSet.size };
}

/** 한 자치단체의 연계 목록과 자치법규 목록을 함께 받는다 */
export async function loadLinks(law: LawClient, provinceOrg: string, ownOrg: string) {
  const [links, ords] = await Promise.all([
    allPages((page) => law.linkedLaws({ org: ownOrg, page })),
    allPages((page) => law.searchOrdinance({ org: provinceOrg, sborg: ownOrg, page })),
  ]);
  return { links, ords };
}

const MAX_LOOKUPS = 150;

/**
 * 후보의 상위 법령마다 최신 개정 구분(일부개정·타법개정 등)을 붙이고, 타법개정만 남은 후보는 뺀다(includeOther면 둔다).
 * 타법개정은 다른 법이 바뀌며 이름·자구만 고친 경우가 많다(예: 정부조직 개편으로 부처 이름 변경).
 */
export async function withRevisions(
  law: LawClient,
  stale: StaleOrdinance[],
  includeOther: boolean,
): Promise<{ stale: StaleOrdinance[]; otherOnly: number; unknown: number }> {
  const names = [...new Set(stale.flatMap((s) => s.laws.map((l) => l.name)))].slice(0, MAX_LOOKUPS);
  const found = await Promise.all(names.map((n) => law.searchLaw({ query: n, display: 5 })));
  const rev = new Map<string, string>();
  names.forEach((n, i) => {
    const f = found[i]!;
    const it = f.kind === "ok" ? f.value.items.find((x) => x.name === n) : undefined;
    if (it?.revision) rev.set(n, it.revision);
  });
  let otherOnly = 0;
  let unknown = 0;
  const out: StaleOrdinance[] = [];
  for (const s of stale) {
    const laws = s.laws.map((l) => ({ ...l, revision: rev.get(l.name) }));
    if (laws.some((l) => !l.revision)) unknown++;
    const kept = includeOther ? laws : laws.filter((l) => l.revision !== "타법개정");
    if (!kept.length) {
      otherOnly++;
      continue;
    }
    out.push({ ...s, laws: kept });
  }
  return { stale: out, otherOnly, unknown };
}
