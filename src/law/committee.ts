/**
 * 의회 상임위원회 소관을 자치법규에서 찾는다.
 *
 * 원칙: 서버는 조문 원문과 출처를 찾아 넘기고, 어떤 위원회가 어떤 실국을 맡는지 해석은 LLM이 한다.
 * 의회마다 조례 이름과 형식이 달라(「○○구의회 위원회 조례」, 「○○구의회 기본 조례」, 회의규칙 등)
 * 서버가 243개 형식을 파싱하지 않는다.
 */
import type { Region } from "../regions/types.js";
import type { LawClient, LawOutcome, OrdinArticle, OrdinItem, OrdinText } from "./client.js";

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

/** 이름에 검색어가 들어간 그 자치단체의 자치법규를 모두(최대 3쪽) 받는다 */
async function searchOrg(
  law: LawClient,
  region: Region,
  query: string,
  keep: (it: OrdinItem) => boolean,
): Promise<LawOutcome<{ items: OrdinItem[]; complete: boolean }>> {
  const out: OrdinItem[] = [];
  let total = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await law.searchOrdinance({ query, display: 100, page });
    if (r.kind === "unavailable") return r;
    if (r.kind === "empty") break;
    total = r.value.total;
    out.push(...r.value.items);
    if (page * 100 >= total) break;
  }
  const mine = out.filter((it) => squash(it.org) === squash(region.name) && keep(it));
  if (!mine.length) return { kind: "empty" };
  return { kind: "ok", value: { items: mine, complete: out.length >= total } };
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
  const council = squash(councilName(region));
  const query = `${shortOrgName(region)}의회`;
  const r = await searchOrg(law, region, query, (it) => squash(it.name).startsWith(council));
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
  | { kind: "unavailable"; reason: string; code?: string }
> {
  const found = await findCouncilOrdinances(law, region);
  if (found.kind === "unavailable") return found;
  if (found.kind === "empty") return { kind: "not_found", query: `${shortOrgName(region)}의회`, checked: [], complete: true };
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
  const query = `${shortOrgName(region)} 행정기구 설치 조례 시행규칙`;
  const r = await searchOrg(law, region, query, (it) => /행정기구.*시행규칙/.test(squash(it.name)) && !squash(it.name).includes("의회"));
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
