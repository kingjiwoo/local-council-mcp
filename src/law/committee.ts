/**
 * 의회 상임위원회 소관을 자치법규에서 찾는다.
 *
 * 원칙: 서버는 조문 원문과 출처를 찾아 넘기고, 어떤 위원회가 어떤 실국을 맡는지 해석은 LLM이 한다.
 * 의회마다 조례 이름과 형식이 달라(「○○구의회 위원회 조례」, 「○○구의회 기본 조례」, 회의규칙 등)
 * 서버가 243개 형식을 파싱하지 않는다.
 */
import type { Region } from "../regions/types.js";
import type { LawClient, LawOutcome, OrdinArticle, OrdinItem, OrdinText } from "./client.js";
import type { Unavailable } from "../outcome.js";
import { isOrgOf, lawOrgCode, lawOrgNames } from "./orgs.js";

const squash = (s: string) => s.replace(/\s+/g, "");

/** 상임위 소관이 있을 만한 의회 자치법규. 앞에 있을수록 먼저 본다 */
export const COUNCIL_ORDIN_PRIORITY: { label: string; test: RegExp }[] = [
  { label: "위원회 조례", test: /의회위원회(조례|설치)/ },
  { label: "기본 조례", test: /의회기본조례/ },
  { label: "상임위원회 조례", test: /상임위원회/ },
  { label: "회의규칙", test: /의회회의규칙/ },
];

/** 검색어로 쓸 짧은 이름: 기초는 "도봉구", 광역은 "서울특별시" */
export function shortOrgName(region: Region): string {
  return region.level === "기초" ? region.name.split(/\s+/).at(-1)! : region.name;
}

export function councilName(region: Region): string {
  return `${region.name}의회`;
}

const MAX_PAGES = 3;

/**
 * 검색어들로 그 자치단체의 자치법규를 모은다(검색어마다 최대 3쪽, 광역 기관코드로 범위를 좁힘).
 * 검색은 낱말 AND라 '서울특별시의회'만으로는 전국 1,000건이 넘어 원하는 조례가 뒤로 밀린다.
 */
async function searchOrg(
  law: LawClient,
  region: Region,
  queries: string[],
  keep: (it: OrdinItem) => boolean,
): Promise<LawOutcome<{ items: OrdinItem[]; complete: boolean }>> {
  const org = lawOrgCode(region);
  const seen = new Map<string, OrdinItem>();
  let complete = true;
  for (const query of queries) {
    let got = 0;
    let total = 0;
    for (let page = 1; page <= MAX_PAGES; page++) {
      const r = await law.searchOrdinance({ query, display: 100, page, org });
      if (r.kind === "unavailable") return r;
      if (r.kind === "empty") break;
      total = r.value.total;
      got += r.value.items.length;
      for (const it of r.value.items) if (isOrgOf(region, it.org) && keep(it)) seen.set(it.seq, it);
      if (page * 100 >= total) break;
    }
    if (got < total) complete = false;
  }
  if (!seen.size) return { kind: "empty" };
  return { kind: "ok", value: { items: [...seen.values()], complete } };
}

/** 의회 자치법규 검색어: 위원회 조례·상임위원회 조례 / 기본 조례 / 회의규칙 */
export function councilQueries(region: Region): string[] {
  const c = `${shortOrgName(region)}의회`;
  return [`${c} 위원회`, `${c} 기본 조례`, `${c} 회의규칙`];
}

export interface CouncilCandidate extends OrdinItem {
  label: string;
  rank: number;
}

/** 의회의 상임위 소관 후보 자치법규를 우선순위대로 */
export async function findCouncilOrdinances(
  law: LawClient,
  region: Region,
): Promise<LawOutcome<{ query: string; candidates: CouncilCandidate[]; complete: boolean }>> {
  const councils = lawOrgNames(region).map((n) => `${n}의회`);
  const queries = councilQueries(region);
  const query = queries.map((q) => `'${q}'`).join(", ");
  const r = await searchOrg(law, region, queries, (it) => councils.some((c) => squash(it.name).startsWith(c)));
  if (r.kind !== "ok") return r;
  const candidates: CouncilCandidate[] = [];
  for (const it of r.value.items) {
    const name = squash(it.name);
    const rank = COUNCIL_ORDIN_PRIORITY.findIndex((p) => p.test.test(name));
    if (rank >= 0) candidates.push({ ...it, label: COUNCIL_ORDIN_PRIORITY[rank]!.label, rank });
  }
  if (!candidates.length) return { kind: "empty" };
  candidates.sort((a, b) => a.rank - b.rank || b.effective.localeCompare(a.effective));
  return { kind: "ok", value: { query, candidates, complete: r.value.complete } };
}

/** 상임위 소관을 정한 조문: 제목에 '소관'이 있거나, 위원회 조문 본문에 '소관'이 있는 것 */
export function jurisdictionArticles(t: OrdinText): OrdinArticle[] {
  const byTitle = t.articles.filter((a) => a.title.includes("소관") && a.title.includes("위원회"));
  if (byTitle.length) return byTitle;
  return t.articles.filter((a) => a.title.includes("위원회") && a.text.includes("소관"));
}

/** "제35조(…)" → "제35조" */
export function articleNo(a: OrdinArticle): string {
  return a.text.match(/^제\s*\d+\s*조(?:의\s*\d+)?/)?.[0]?.replace(/\s+/g, "") ?? "";
}

export type ScopeFound = {
  ordinance: OrdinText;
  candidate: CouncilCandidate;
  articles: OrdinArticle[];
  checked: CouncilCandidate[];
};

/** 후보를 차례로 읽어 소관 조문이 처음 나오는 자치법규를 돌려준다 */
export async function findJurisdiction(
  law: LawClient,
  region: Region,
): Promise<
  | { kind: "ok"; value: ScopeFound }
  | { kind: "not_found"; query: string; checked: CouncilCandidate[]; complete: boolean }
  | Unavailable
> {
  const found = await findCouncilOrdinances(law, region);
  if (found.kind === "unavailable") return found;
  if (found.kind === "empty")
    return { kind: "not_found", query: councilQueries(region).map((q) => `'${q}'`).join(", "), checked: [], complete: true };
  const checked: CouncilCandidate[] = [];
  for (const c of found.value.candidates.slice(0, 4)) {
    const t = await law.getOrdinance(c.seq);
    if (t.kind === "unavailable") return t;
    checked.push(c);
    if (t.kind !== "ok") continue;
    const articles = jurisdictionArticles(t.value);
    if (articles.length) return { kind: "ok", value: { ordinance: t.value, candidate: c, articles, checked } };
  }
  return { kind: "not_found", query: found.value.query, checked, complete: found.value.complete };
}

/** 집행기관 행정기구 설치 조례 시행규칙(국 아래 과 목록) */
export async function findOrgRule(law: LawClient, region: Region): Promise<LawOutcome<OrdinText>> {
  // 이름이 「○○ 행정기구 설치 조례 시행규칙」(서울·부산 등)이거나 「경기도 행정기구 및 정원 조례 시행규칙」
  const query = `${shortOrgName(region)} 행정기구 시행규칙`;
  const r = await searchOrg(law, region, [query], (it) => /행정기구.*시행규칙/.test(squash(it.name)) && !squash(it.name).includes("의회"));
  if (r.kind !== "ok") return r;
  const pick = [...r.value.items].sort((a, b) => b.effective.localeCompare(a.effective))[0]!;
  return law.getOrdinance(pick.seq);
}

/** 국(실·본부) 이름과 제목이 같은 조문. 없으면 제목에 들어간 조문 */
export function bureauArticles(t: OrdinText, bureau: string): OrdinArticle[] {
  const b = squash(bureau);
  const exact = t.articles.filter((a) => squash(a.title) === b);
  return exact.length ? exact : t.articles.filter((a) => squash(a.title).includes(b));
}

export function formatYmd8(s: string): string {
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : s;
}
