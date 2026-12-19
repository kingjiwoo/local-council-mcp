/**
 * 세부사업 행을 거르고, 묶고, 전년과 맞춰 본다. 순수 함수만 둔다(테스트 쉬움).
 */
import type { AcctType, BizRow } from "./data.js";

export type Scope = "일반+특별" | "일반회계" | "전체";

export const SCOPE_NOTE: Record<Scope, string> = {
  "일반+특별": "일반회계와 특별회계(기금 제외)",
  일반회계: "일반회계만",
  전체: "일반회계, 특별회계, 기금 모두(기금 간 전출입이 겹쳐 합계가 부풀 수 있음)",
};

export interface Filter {
  scope: Scope;
  /** 분야 이름 일부 또는 코드. 예: "사회복지", "080" */
  field?: string;
  /** 부문 이름 일부. 예: "노인", "보육" */
  part?: string;
  /** 부서 이름(정확히 일치). 예: "복지정책과" */
  departments?: string[];
  /** 부서 이름 일부(하나라도 포함). 띄어쓰기 무시. 예: "복지실", "어르신" */
  deptMatch?: string[];
  /** 분야 코드 목록(상임위 대응표에서 옴) */
  fieldCodes?: string[];
  /** 세부사업명에 들어갈 단어(하나라도). 띄어쓰기 무시 */
  keywords?: string[];
  /** 세부사업명에서 뺄 단어 */
  exclude?: string[];
  /** 설명에 쓸 이름(예: 상임위 소관) */
  label?: string;
  /** 재원으로 거르기(기초자치단체 기준). 시도비 포함: 시·도 보조가 들어간 사업, 자체만: 국비·시도비 없이 자체 재원만 */
  funding?: Funding;
}

export type Funding = "전체" | "국비 포함" | "시도비 포함" | "자체만";

export function fundingMatches(r: Pick<BizRow, "natl" | "prov" | "local" | "etc">, f?: Funding): boolean {
  switch (f) {
    case "국비 포함":
      return r.natl > 0;
    case "시도비 포함":
      return r.prov > 0;
    case "자체만":
      return r.natl <= 0 && r.prov <= 0 && r.local + r.etc > 0;
    default:
      return true;
  }
}

/**
 * 재원 구성 한 줄. 예: "국 42%·시도 18%·구 40%". 비율은 재원 합계 기준(최종예산과 다를 수 있음).
 * 광역은 시도비가 자체 재원이므로 시도비와 시군구비를 '자체'로 합친다.
 */
export function fundingMix(t: { natl: number; prov: number; local: number; etc: number }, level: "광역" | "기초"): string {
  const parts: [string, number][] =
    level === "기초"
      ? [
          ["국", t.natl],
          ["시도", t.prov],
          ["자체", t.local],
          ["기타", t.etc],
        ]
      : [
          ["국", t.natl],
          ["자체", t.prov + t.local],
          ["기타", t.etc],
        ];
  const total = parts.reduce((s, [, v]) => s + Math.max(v, 0), 0);
  if (total <= 0) return "-";
  return parts
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${k} ${Math.round((v / total) * 100)}%`)
    .join("·");
}

const squash = (s: string) => s.replace(/\s+/g, "");

export function inScope(acct: AcctType, scope: Scope): boolean {
  if (scope === "전체") return true;
  if (scope === "일반회계") return acct === "일반회계";
  return acct !== "기금";
}

export function applyFilter(rows: BizRow[], f: Filter): BizRow[] {
  const kws = (f.keywords ?? []).map(squash).filter(Boolean);
  const exs = (f.exclude ?? []).map(squash).filter(Boolean);
  const field = f.field?.trim();
  const dms = (f.deptMatch ?? []).map(squash).filter(Boolean);
  return rows.filter((r) => {
    if (!inScope(r.acctType, f.scope)) return false;
    if (field && !(r.fieldCd === field || squash(r.fieldName).includes(squash(field)))) return false;
    if (f.part && !squash(r.partName).includes(squash(f.part))) return false;
    if (dms.length && !dms.some((d) => squash(r.deptName).includes(d))) return false;
    if (f.fieldCodes?.length || f.departments?.length) {
      const byField = f.fieldCodes?.includes(r.fieldCd) ?? false;
      const byDept = f.departments?.includes(r.deptName) ?? false;
      if (!byField && !byDept) return false;
    }
    const name = squash(r.bizName);
    if (kws.length && !kws.some((k) => name.includes(k))) return false;
    if (exs.some((k) => name.includes(k))) return false;
    if (!fundingMatches(r, f.funding)) return false;
    return true;
  });
}

export type GroupBy = "분야" | "부문" | "부서" | "회계" | "세부사업";

export function groupKey(r: BizRow, by: GroupBy): string {
  switch (by) {
    case "분야":
      return r.fieldName;
    case "부문":
      return `${r.fieldName} > ${r.partName}`;
    case "부서":
      return r.deptName;
    case "회계":
      return r.acctName;
    case "세부사업":
      return `${r.bizName} (${r.deptName})`;
  }
}

export interface Totals {
  budget: number;
  cash: number;
  spent: number;
  natl: number;
  prov: number;
  local: number;
  etc: number;
  count: number;
}

export function sum(rows: BizRow[]): Totals {
  const t: Totals = { budget: 0, cash: 0, spent: 0, natl: 0, prov: 0, local: 0, etc: 0, count: rows.length };
  for (const r of rows) {
    t.budget += r.budget;
    t.cash += r.cash;
    t.spent += r.spent;
    t.natl += r.natl;
    t.prov += r.prov;
    t.local += r.local;
    t.etc += r.etc;
  }
  return t;
}

export function addTotals(list: Totals[]): Totals {
  const t: Totals = { budget: 0, cash: 0, spent: 0, natl: 0, prov: 0, local: 0, etc: 0, count: 0 };
  for (const x of list) for (const k of Object.keys(t) as (keyof Totals)[]) t[k] += x[k];
  return t;
}

export function groupSum(rows: BizRow[], by: GroupBy): Map<string, Totals> {
  const groups = new Map<string, BizRow[]>();
  for (const r of rows) {
    const k = groupKey(r, by);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  return new Map([...groups].map(([k, g]) => [k, sum(g)]));
}

export interface BizChange {
  cur?: BizRow;
  prev?: BizRow;
  /** 어떻게 맞췄는지 */
  match: "코드" | "이름" | "신규" | "전년만";
  diff: number;
  /** 증감률. 전년이 0이면 Infinity */
  rate: number;
}

/**
 * 올해와 전년 세부사업을 짝짓는다.
 * 1) 같은 회계·같은 세부사업 코드, 2) 남은 것 중 같은 회계·같은 사업명·같은 부서가 하나뿐이면 이름으로.
 * 코드는 해마다 약 12%가 바뀌므로 이름 매칭을 보조로 쓴다. 그래도 못 맞춘 것은 '신규'/'전년만'으로 둔다.
 */
export function matchYears(cur: BizRow[], prev: BizRow[]): BizChange[] {
  const out: BizChange[] = [];
  const prevByCode = new Map(prev.map((r) => [`${r.acctName}|${r.bizCd}`, r]));
  const used = new Set<BizRow>();
  const unmatched: BizRow[] = [];
  for (const c of cur) {
    const p = prevByCode.get(`${c.acctName}|${c.bizCd}`);
    if (p && !used.has(p)) {
      used.add(p);
      out.push(change(c, p, "코드"));
    } else unmatched.push(c);
  }
  const nameKey = (r: BizRow) => `${r.acctName}|${squash(r.bizName)}|${r.deptName}`;
  const prevLeft = prev.filter((r) => !used.has(r));
  const prevByName = new Map<string, BizRow[]>();
  for (const r of prevLeft) prevByName.set(nameKey(r), [...(prevByName.get(nameKey(r)) ?? []), r]);
  const curNameCount = new Map<string, number>();
  for (const c of unmatched) curNameCount.set(nameKey(c), (curNameCount.get(nameKey(c)) ?? 0) + 1);
  for (const c of unmatched) {
    const cands = prevByName.get(nameKey(c));
    if (cands?.length === 1 && curNameCount.get(nameKey(c)) === 1 && !used.has(cands[0]!)) {
      used.add(cands[0]!);
      out.push(change(c, cands[0]!, "이름"));
    } else out.push(change(c, undefined, "신규"));
  }
  for (const p of prev) if (!used.has(p)) out.push(change(undefined, p, "전년만"));
  return out;
}

function change(cur: BizRow | undefined, prev: BizRow | undefined, match: BizChange["match"]): BizChange {
  const a = cur?.budget ?? 0;
  const b = prev?.budget ?? 0;
  return { cur, prev, match, diff: a - b, rate: b === 0 ? (a === 0 ? 0 : Infinity) : a / b - 1 };
}

export interface NotableChanges {
  newBiz: BizChange[];
  surged: BizChange[];
  cut: BizChange[];
  dropped: BizChange[];
}

/**
 * 눈에 띄는 변동. 금액이 작은 사업의 큰 비율 변동은 잡음이므로 최소 금액(minWon)을 둔다.
 * 급증: +50% 이상, 급감: -30% 이하. 각 목록은 변동액 큰 순으로 limit개.
 */
export function notableChanges(changes: BizChange[], opts: { minWon?: number; limit?: number } = {}): NotableChanges {
  const min = opts.minWon ?? 1e8;
  const limit = opts.limit ?? 5;
  const byAbs = (a: BizChange, b: BizChange) => Math.abs(b.diff) - Math.abs(a.diff);
  const big = (c: BizChange) => Math.max(c.cur?.budget ?? 0, c.prev?.budget ?? 0) >= min;
  return {
    newBiz: changes.filter((c) => c.match === "신규" && big(c)).sort(byAbs).slice(0, limit),
    surged: changes.filter((c) => c.cur && c.prev && c.rate >= 0.5 && big(c)).sort(byAbs).slice(0, limit),
    cut: changes.filter((c) => c.cur && c.prev && c.rate <= -0.3 && big(c)).sort(byAbs).slice(0, limit),
    dropped: changes.filter((c) => c.match === "전년만" && big(c)).sort(byAbs).slice(0, limit),
  };
}

export function describeFilter(f: Filter): string {
  const parts = [SCOPE_NOTE[f.scope]];
  if (f.field) parts.push(`분야 '${f.field}'`);
  if (f.part) parts.push(`부문 '${f.part}'`);
  if (f.deptMatch?.length) parts.push(`부서 '${f.deptMatch.join("', '")}'`);
  if (f.label) parts.push(f.label);
  else if (f.fieldCodes?.length || f.departments?.length) parts.push("지정한 부서·분야");
  if (f.keywords?.length) parts.push(`사업명에 '${f.keywords.join("', '")}' 포함`);
  if (f.exclude?.length) parts.push(`'${f.exclude.join("', '")}' 제외`);
  if (f.funding && f.funding !== "전체") parts.push(`재원: ${f.funding}`);
  return parts.join(", ");
}

/**
 * 보조사업 매칭 부담. 보조사업(기초: 국비나 시도비가 든 사업, 광역: 국비가 든 사업)에 들어간 자체 재원이
 * 전체 자체 재원에서 차지하는 몫. 자체 재원은 기초는 시군구비, 광역은 시도비(+시군구비 칸).
 */
export interface Matching {
  /** 보조사업 수와 그 예산 */
  subsidyCount: number;
  subsidyBudget: number;
  /** 보조사업에 들어간 자체 재원 */
  matchOwn: number;
  /** 전체 자체 재원 */
  ownTotal: number;
  /** matchOwn ÷ ownTotal */
  share: number;
}

export function ownOf(r: Pick<Totals, "prov" | "local">, level: "광역" | "기초"): number {
  return level === "기초" ? r.local : r.prov + r.local;
}

export function isSubsidy(r: Pick<BizRow, "natl" | "prov">, level: "광역" | "기초"): boolean {
  return level === "기초" ? r.natl > 0 || r.prov > 0 : r.natl > 0;
}

export function matchingOf(rows: BizRow[], level: "광역" | "기초"): Matching {
  let subsidyCount = 0;
  let subsidyBudget = 0;
  let matchOwn = 0;
  let ownTotal = 0;
  for (const r of rows) {
    const own = Math.max(ownOf(r, level), 0);
    ownTotal += own;
    if (isSubsidy(r, level)) {
      subsidyCount++;
      subsidyBudget += r.budget;
      matchOwn += own;
    }
  }
  return { subsidyCount, subsidyBudget, matchOwn, ownTotal, share: ownTotal > 0 ? matchOwn / ownTotal : NaN };
}
