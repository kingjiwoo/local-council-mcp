/**
 * 집행 분석. 집행률 = 집행액 ÷ 예산현액.
 * 미집행액 = 예산현액 - 집행액. 지방재정365는 이를 불용액과 다음 해 이월액으로 나눠 주지 않는다.
 */
import { matchYears } from "./analyze.js";
import type { BizRow } from "./data.js";

export function execRate(r: { cash: number; spent: number }): number {
  return r.cash > 0 ? r.spent / r.cash : NaN;
}

export function unspent(r: { cash: number; spent: number }): number {
  return Math.max(0, r.cash - r.spent);
}

/** 예비비(분야 160)는 쓰지 않고 남기는 것이 정상이라 저집행 목록에서 뺀다. */
export const RESERVE_FIELD = "160";
const notReserve = (r: BizRow) => r.fieldCd !== RESERVE_FIELD;

export interface ExecOptions {
  /** 이 금액(예산현액, 원) 이상만 본다 */
  minCash: number;
  limit: number;
}

/** 집행률 낮은 순 */
export function lowestRate(rows: BizRow[], o: ExecOptions): BizRow[] {
  return rows
    .filter((r) => notReserve(r) && r.cash >= o.minCash)
    .sort((a, b) => execRate(a) - execRate(b) || unspent(b) - unspent(a))
    .slice(0, o.limit);
}

/** 미집행액 큰 순 */
export function largestUnspent(rows: BizRow[], o: ExecOptions): BizRow[] {
  return rows
    .filter((r) => notReserve(r) && r.cash >= o.minCash && unspent(r) > 0)
    .sort((a, b) => unspent(b) - unspent(a))
    .slice(0, o.limit);
}

export interface Streak {
  /** 가장 최근 해의 행 */
  latest: BizRow;
  /** 오래된 해부터: [연도, 행] */
  history: [number, BizRow][];
}

/**
 * 여러 해 연속 집행률이 기준 미만인 사업.
 * years: 오래된 해부터 최근 해까지의 [연도, 행 목록]. 해마다 matchYears로 이어 붙인다.
 * 모든 해에 존재하고, 모든 해 예산현액이 minCash 이상이며, 모든 해 집행률이 threshold 미만인 사업만.
 */
export function lowStreaks(years: [number, BizRow[]][], threshold: number, minCash: number): Streak[] {
  if (years.length < 2) return [];
  // chains: 최근 해 행 → 과거로 이어진 행들
  const latestYear = years.at(-1)!;
  let chains: Streak[] = latestYear[1].filter(notReserve).map((r) => ({ latest: r, history: [[latestYear[0], r]] }));
  for (let i = years.length - 2; i >= 0; i--) {
    const [y, prevRows] = years[i]!;
    const heads = chains.map((c) => c.history[0]![1]);
    const pairs = matchYears(heads, prevRows);
    const prevOf = new Map<BizRow, BizRow>();
    for (const p of pairs) if (p.cur && p.prev) prevOf.set(p.cur, p.prev);
    chains = chains
      .map((c) => {
        const p = prevOf.get(c.history[0]![1]);
        return p ? { ...c, history: [[y, p], ...c.history] as [number, BizRow][] } : undefined;
      })
      .filter((c): c is Streak => Boolean(c));
  }
  return chains
    .filter((c) => c.history.every(([, r]) => r.cash >= minCash && execRate(r) < threshold))
    .sort((a, b) => unspent(b.latest) - unspent(a.latest));
}
