/**
 * 세부사업별 세출현황(QWGJK)을 받아 정규화하고 캐시한다.
 * 금액 단위는 원.
 */
import type { FetchOutcome, LofinClient, Row } from "../lofin/client.js";
import { DATASETS } from "../lofin/datasets.js";
import type { Unavailable } from "../outcome.js";

export type AcctType = "일반회계" | "특별회계" | "기금";

export interface BizRow {
  lafCd: string;
  acctName: string;
  acctType: AcctType;
  deptCd: string;
  deptName: string;
  fieldCd: string;
  fieldName: string;
  partName: string;
  bizCd: string;
  bizName: string;
  /** 최종예산(cpl_amt): 당초예산에 추경을 반영한 금액 */
  budget: number;
  /** 예산현액(bdg_cash_amt): 최종예산에 전년도 이월액 등을 더한 금액. 집행률의 분모 */
  cash: number;
  /** 집행액(ep_amt) */
  spent: number;
  /** 재원: 국비, 시도비, 시군구비, 기타 */
  natl: number;
  prov: number;
  local: number;
  etc: number;
}

export type YearData =
  | { kind: "ok"; fyr: number; asOf: string; rows: BizRow[] }
  | { kind: "empty"; fyr: number; reason: string }
  | (Unavailable & { fyr: number });

export function acctTypeOf(name: string): AcctType {
  if (name.includes("기금")) return "기금";
  if (name.includes("특별회계")) return "특별회계";
  return "일반회계";
}

export function normalize(r: Row): BizRow {
  const s = (k: string) => String(r[k] ?? "").trim();
  const n = (k: string) => {
    const v = Number(r[k] ?? 0);
    return Number.isFinite(v) ? v : 0;
  };
  const acctName = s("acnt_dv_nm");
  return {
    lafCd: s("laf_cd"),
    acctName,
    acctType: acctTypeOf(acctName),
    deptCd: s("dept_cd"),
    deptName: s("dept_nm"),
    fieldCd: s("fld_cd"),
    fieldName: s("fld_nm"),
    partName: s("part_nm"),
    bizCd: s("dbiz_cd"),
    bizName: s("dbiz_nm"),
    budget: n("cpl_amt"),
    cash: n("bdg_cash_amt"),
    spent: n("ep_amt"),
    natl: n("bdg_ntep"),
    prov: n("capep"),
    local: n("sggep"),
    etc: n("etc_amt"),
  };
}

/** 한국 시간 기준 오늘(YYYYMMDD) */
export function todayKst(now = new Date()): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(now)
    .replace(/-/g, "");
  return p;
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

interface CacheEntry {
  at: number;
  value: Promise<YearData>;
}

export interface FinanceDataOptions {
  now?: () => Date;
  /** 지난 회계연도 캐시 유지 시간 */
  pastTtlMs?: number;
  /** 올해 캐시 유지 시간 */
  currentTtlMs?: number;
  /** 행정체제 개편 사정(폐지 전 마지막 날, 출범 전 등). RegionIndex.lifecycle */
  lifecycle?: (lafCd: string, fyr: number) => { capAt?: string; empty?: string };
}

export class FinanceData {
  private cache = new Map<string, CacheEntry>();
  private readonly now: () => Date;
  private readonly pastTtl: number;
  private readonly currentTtl: number;

  constructor(
    private readonly client: LofinClient,
    opts: FinanceDataOptions = {},
  ) {
    this.now = opts.now ?? (() => new Date());
    this.pastTtl = opts.pastTtlMs ?? 24 * 3600_000;
    this.currentTtl = opts.currentTtlMs ?? 3600_000;
    this.lifecycle = opts.lifecycle;
  }

  private readonly lifecycle?: FinanceDataOptions["lifecycle"];

  /** 같은 캐시를 쓰되 다른 지방재정365 클라이언트(본인 키)로 부르는 복사본 */
  withClient(client: LofinClient): FinanceData {
    const copy = new FinanceData(client, { now: this.now, pastTtlMs: this.pastTtl, currentTtlMs: this.currentTtl, lifecycle: this.lifecycle });
    copy.cache = this.cache;
    return copy;
  }

  /** 오늘(한국 시간) YYYYMMDD */
  today(): string {
    return todayKst(this.now());
  }

  /** 가장 최근에 확정된 회계연도(올해 데이터가 있으면 올해) */
  currentYear(): number {
    return Number(todayKst(this.now()).slice(0, 4));
  }

  /**
   * 한 자치단체의 한 해 세부사업 전체.
   * 지난 해는 12월 31일 기준, 올해는 가장 최근 기준일(보통 어제)을 쓴다.
   */
  year(lafCd: string, fyr: number): Promise<YearData> {
    const key = `${lafCd}:${fyr}`;
    const hit = this.cache.get(key);
    const ttl = fyr < this.currentYear() ? this.pastTtl : this.currentTtl;
    if (hit && this.now().getTime() - hit.at < ttl) return hit.value;
    const value = this.load(lafCd, fyr);
    this.cache.set(key, { at: this.now().getTime(), value });
    // 실패 결과는 캐시에 오래 두지 않는다.
    void value.then((v) => {
      if (v.kind === "unavailable") this.cache.delete(key);
    });
    return value;
  }

  private async load(lafCd: string, fyr: number): Promise<YearData> {
    const asOf = await this.findAsOf(lafCd, fyr);
    if (asOf.kind !== "ok") return { ...asOf, fyr };
    const out = await this.client.fetchAll(
      DATASETS.QWGJK.code,
      { fyr, exe_ymd: asOf.ymd, laf_cd: lafCd },
      { dedupKeys: [...DATASETS.QWGJK.rowKey] },
    );
    if (out.kind === "unavailable") return { ...out, fyr };
    if (out.kind === "empty") return { kind: "empty", fyr, reason: `${fyr}년 세부사업 자료가 없습니다.` };
    return { kind: "ok", fyr, asOf: asOf.ymd, rows: out.rows.map(normalize) };
  }

  private async findAsOf(
    lafCd: string,
    fyr: number,
  ): Promise<{ kind: "ok"; ymd: string } | { kind: "empty"; reason: string } | Unavailable> {
    const today = todayKst(this.now());
    const thisYear = Number(today.slice(0, 4));
    if (fyr > thisYear)
      return {
        kind: "empty",
        reason: `${fyr}회계연도는 아직 시작되지 않아 자료가 없습니다. 의회가 심사 중인 예산안이나 의결된 ${fyr}년 본예산은 지방재정365 세부사업 자료에 회계연도가 시작된 뒤에 나옵니다. 그 전에는 집행부 예산서(예산안 책자)로 확인하세요`,
      };

    const life = this.lifecycle?.(lafCd, fyr) ?? {};
    if (life.empty) return { kind: "empty", reason: life.empty };

    // 지난 해: 12월 31일. 올해: 어제부터 최대 10일 전까지 거슬러 올라간다. 폐지된 곳은 마지막 날부터.
    const end = life.capAt && life.capAt < today ? addDays(life.capAt, 1) : undefined;
    const candidates = end
      ? Array.from({ length: 10 }, (_, i) => addDays(end, -(i + 1)))
      : fyr < thisYear
        ? [`${fyr}1231`]
        : Array.from({ length: 10 }, (_, i) => addDays(today, -(i + 1))).filter((d) => d.startsWith(String(fyr)));
    let lastReason = "";
    for (const ymd of candidates) {
      const c: FetchOutcome = await this.client.count(DATASETS.QWGJK.code, { fyr, exe_ymd: ymd, laf_cd: lafCd });
      if (c.kind === "ok") return { kind: "ok", ymd };
      if (c.kind === "unavailable") return c;
      lastReason = `${ymd} 기준 자료 없음`;
    }
    return {
      kind: "empty",
      reason: fyr < 2016 ? "세부사업별 세출현황은 2016회계연도부터 제공됩니다." : `${fyr}년 세부사업 자료를 찾지 못했습니다(${lastReason}).`,
    };
  }
}
