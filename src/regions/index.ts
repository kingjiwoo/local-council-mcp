import { existsSync, readFileSync } from "node:fs";
import { PROVINCES } from "./provinces.js";
import type { Region, RegionChanges, RegionTable } from "./types.js";

/** 행정체제 개편(통합·분리·이름 변경)을 자동 생성 목록에 덧씌운다 */
export function applyChanges(table: RegionTable, changes?: RegionChanges): RegionTable {
  if (!changes) return table;
  const regions = table.regions.map((r) => ({ ...r }));
  const byCode = new Map(regions.map((r) => [r.lafCd, r]));
  for (const u of changes.update) {
    const r = byCode.get(u.lafCd);
    if (r) Object.assign(r, u);
  }
  for (const a of changes.add) {
    const r = { ...a };
    if (r.population == null && r.populationFrom?.length) {
      const parts = r.populationFrom.map((c) => byCode.get(c)?.population);
      r.population = parts.every((p) => typeof p === "number") ? (parts as number[]).reduce((x, y) => x + y, 0) : null;
    }
    regions.push(r);
    byCode.set(r.lafCd, r);
  }
  return { ...table, regions };
}

const addDay = (ymd: string) => {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8) + 1));
  return d.toISOString().slice(0, 10).replaceAll("-", "");
};
const fmtDay = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;

export type ResolveResult =
  | { kind: "found"; region: Region }
  | { kind: "ambiguous"; candidates: Region[] }
  | { kind: "not_found"; suggestions: Region[] };

export interface Peer {
  region: Region;
  /** 인구 비율(peer / 기준) */
  populationRatio: number;
}

export interface PeerGroup {
  basis: string;
  peers: Peer[];
  caution?: string;
}

/**
 * 자치단체 이름 해석기.
 * "도봉구", "도봉", "서울 도봉구", "서울시 도봉구", "서울특별시도봉구", "1120000"을 모두 같은 곳으로 본다.
 * 같은 이름이 여러 곳이면(중구, 고성군, 광주 등) 후보를 돌려주고 되묻게 한다.
 */
export class RegionIndex {
  readonly table: RegionTable;
  private readonly byCode = new Map<string, Region>();
  /** 정규화한 광역 이름 → 광역 코드 */
  private readonly provinceNames = new Map<string, string>();

  constructor(table: RegionTable, changes?: RegionChanges) {
    table = applyChanges(table, changes);
    this.table = table;
    for (const r of table.regions) this.byCode.set(r.lafCd, r);
    for (const [short, p] of Object.entries(PROVINCES)) {
      const prov = table.regions.find((r) => r.level === "광역" && r.shortName === short);
      if (!prov) continue;
      for (const n of [short, p.name, ...p.aliases]) this.provinceNames.set(norm(n), prov.lafCd);
    }
  }

  static fromFile(path: string, changesPath?: string): RegionIndex {
    const changes = changesPath && existsSync(changesPath) ? (JSON.parse(readFileSync(changesPath, "utf8")) as RegionChanges) : undefined;
    return new RegionIndex(JSON.parse(readFileSync(path, "utf8")) as RegionTable, changes);
  }

  /** 폐지·통합된 곳 */
  isRetired(r: Region): boolean {
    return !!r.until;
  }

  /** 이름들. 예: "인천광역시 제물포구, 인천광역시 영종구" */
  private names(codes?: string[]): string {
    return (codes ?? []).map((c) => this.byCode.get(c)?.name ?? c).join(", ");
  }

  /** 앞선 자치단체(이 곳으로 통합·분리되기 전) */
  predecessors(r: Region): Region[] {
    return this.all.filter((x) => x.successors?.includes(r.lafCd) || r.splitFrom?.includes(x.lafCd));
  }

  /**
   * 그 회계연도 자료를 볼 때의 개편 사정.
   * capAt: 그 해 자료를 이 날 기준으로 본다(폐지 전 마지막 날). empty: 그 해 자료가 없는 이유. note: 답에 붙일 안내.
   */
  lifecycle(lafCd: string, fyr: number): { capAt?: string; empty?: string; note?: string } {
    const r = this.byCode.get(lafCd);
    if (!r) return {};
    if (r.until) {
      const y = Number(r.until.slice(0, 4));
      const to = this.names(r.successors);
      if (fyr > y) return { empty: `${r.name}는 ${fmtDay(r.until)}까지 있었고 ${to ? `${to}(으)로 개편됐습니다` : "폐지됐습니다"}. ${fyr}년 자료는 ${to || "새 자치단체"}로 조회하세요` };
      if (fyr === y)
        return { capAt: r.until, note: `${r.name}는 ${fmtDay(r.until)}까지 있었고 ${to ? `${to}(으)로 개편됐습니다` : "폐지됐습니다"}. ${fyr}년 금액은 폐지 전 마지막 날(${fmtDay(r.until)}) 기준이며, 그 뒤는 ${to || "새 자치단체"} 자료에 있습니다.` };
    }
    if (r.since) {
      const y = Number(r.since.slice(0, 4));
      const from = this.names(this.predecessors(r).map((x) => x.lafCd));
      if (fyr < y) return { empty: `${r.name}는 ${fmtDay(r.since)}에 출범해 ${fyr}년 자료가 없습니다${from ? `. 그 전 자료는 ${from}에서 보세요` : ""}` };
      if (fyr === y) return { note: `${r.name}는 ${fmtDay(r.since)}에 출범했습니다. ${fyr}년 금액은 출범 뒤 편성분이며 그 전 반년은 ${from || "앞선 자치단체"} 자료에 있습니다.` };
    }
    const prov = r.level === "기초" ? this.byCode.get(r.provinceCd) : undefined;
    if (prov?.until && fyr >= Number(prov.until.slice(0, 4)))
      return { note: `소속 광역 ${prov.name}가 ${fmtDay(addDay(prov.until))}부터 ${this.names(prov.successors)}(으)로 통합됐습니다. 자치단체 코드는 그대로라 이어 봅니다.` };
    if (r.renamedOn && r.changeNote && fyr === Number(r.renamedOn.slice(0, 4))) return { note: r.changeNote };
    if (r.renamedOn && fyr <= Number(r.renamedOn.slice(0, 4)))
      return { note: `${r.name}는 ${fmtDay(r.renamedOn)}에 이름이 바뀌었습니다(옛 이름 ${r.formerNames?.join(", ")}). 같은 자치단체 코드로 이어 봅니다.` };
    return {};
  }

  get(lafCd: string): Region | undefined {
    return this.byCode.get(lafCd);
  }

  get all(): Region[] {
    return this.table.regions;
  }

  resolve(query: string): ResolveResult {
    const q = norm(query);
    if (!q) return { kind: "not_found", suggestions: [] };

    const byCode = this.byCode.get(q);
    if (byCode) return { kind: "found", region: byCode };

    // 1) 광역 이름만 들어온 경우: "서울", "서울시", "경기도"
    //    단, "광주"는 광주광역시와 경기 광주시가 겹치므로 기초 후보도 함께 본다.
    const provinceOnly = this.provinceNames.get(q);

    // 2) "광역 + 기초" 형태: 앞부분이 광역 이름이면 떼고 그 광역 안에서 찾는다.
    const split = this.splitProvince(q);
    if (split) {
      const inProv = this.matchLocal(split.rest, split.provinceCd);
      if (inProv.length === 1) return { kind: "found", region: inProv[0]! };
      if (inProv.length > 1) return { kind: "ambiguous", candidates: inProv };
    }

    // 3) 기초 이름만: 전국에서 찾는다.
    const local = this.matchLocal(q);
    const candidates = provinceOnly ? uniq([this.byCode.get(provinceOnly)!, ...local]) : local;
    if (candidates.length === 1) return { kind: "found", region: candidates[0]! };
    if (candidates.length > 1) return { kind: "ambiguous", candidates };

    return { kind: "not_found", suggestions: this.suggest(q) };
  }

  /** 유사 지자체 묶음. 기초는 같은 광역 안의 같은 유형(구/시/군), 광역은 다른 시도. 인구가 가까운 순. */
  peers(region: Region, count = 5): PeerGroup {
    if (region.population == null)
      return { basis: "인구가 확인되지 않아 인구 기준 비교 그룹을 만들지 않았습니다", peers: [], caution: `${region.name}의 공식 인구가 아직 지방재정365에 없습니다.` };
    const base = region.population;
    const size = (r: Region) => Math.abs(Math.log((r.population as number) / base));
    const usable = (r: Region) => !r.until && r.population != null;
    if (region.level === "광역") {
      const peers = this.all
        .filter((r) => r.level === "광역" && r.lafCd !== region.lafCd && usable(r))
        .sort((a, b) => size(a) - size(b))
        .slice(0, count);
      return {
        basis: "다른 광역자치단체 중 인구가 비슷한 순",
        peers: peers.map((r) => ({ region: r, populationRatio: (r.population as number) / base })),
        caution:
          "특별시·광역시는 자치구를, 도는 시·군을 두고 있고 세종·제주에는 기초자치단체가 없어 광역이 직접 맡는 사무 범위가 다릅니다. 예산 규모와 비중을 그대로 비교하면 오해가 생길 수 있습니다.",
      };
    }
    const sameProvince = this.localsOf(region.provinceCd).filter((r) => r.lafCd !== region.lafCd && usable(r));
    const sameKind = sameProvince.filter((r) => r.kind === region.kind);
    const pool = sameKind.length >= count ? sameKind : sameProvince;
    const peers = [...pool].sort((a, b) => size(a) - size(b)).slice(0, count);
    const prov = this.byCode.get(region.provinceCd);
    return {
      basis:
        pool === sameKind
          ? `${prov?.name ?? "같은 광역"}의 다른 ${region.kind} 중 인구가 비슷한 순`
          : `${prov?.name ?? "같은 광역"}의 다른 기초자치단체 중 인구가 비슷한 순`,
      peers: peers.map((r) => ({ region: r, populationRatio: (r.population as number) / base })),
      caution: pool === sameKind ? undefined : "시·군·구가 섞여 있어 사무와 재정 구조가 다를 수 있습니다.",
    };
  }

  /** 같은 광역의 모든 기초(예: 서울 25개 구). compare_regions의 "전체 비교"에 쓴다. */
  localsOf(provinceCd: string, opts: { includeRetired?: boolean } = {}): Region[] {
    const provs = this.provinceSet(provinceCd);
    return this.all.filter((r) => r.level === "기초" && provs.has(r.provinceCd) && (opts.includeRetired || !r.until));
  }

  /** 이 광역과, 이 광역으로 통합된 옛 광역들 */
  private provinceSet(provinceCd: string): Set<string> {
    const s = new Set([provinceCd]);
    const p = this.byCode.get(provinceCd);
    if (p) for (const x of this.predecessors(p)) if (x.level === "광역") s.add(x.lafCd);
    return s;
  }

  private splitProvince(q: string): { provinceCd: string; rest: string } | undefined {
    // 긴 이름부터 맞춰 "서울특별시도봉구"가 "서울"로 잘리지 않게 한다.
    const names = [...this.provinceNames.keys()].sort((a, b) => b.length - a.length);
    for (const n of names) {
      if (q.startsWith(n) && q.length > n.length) {
        return { provinceCd: this.provinceNames.get(n)!, rest: q.slice(n.length) };
      }
    }
    return undefined;
  }

  private matchLocal(q: string, provinceCd?: string): Region[] {
    const provs = provinceCd ? this.provinceSet(provinceCd) : undefined;
    const locals = this.all.filter((r) => r.level === "기초" && (!provs || provs.has(r.provinceCd)));
    // 광역을 붙이지 않았으면 폐지된 곳은 다른 후보가 없을 때만 낸다("중구" → 지금 있는 중구들)
    const live = (rs: Region[]) => (provinceCd ? rs : rs.some((r) => !r.until) ? rs.filter((r) => !r.until) : rs);
    const former = locals.filter((r) => r.formerNames?.some((n) => norm(n) === q));
    const exact = locals.filter((r) => norm(r.shortName) === q);
    if (exact.length || former.length) return live(uniq([...exact, ...former]));
    // "도봉" → "도봉구". 한 글자 어간("중", "동")은 오해가 커서 쓰지 않는다.
    if (q.length >= 2) {
      const stem = locals.filter((r) => stemOf(r.shortName) === q || r.formerNames?.some((n) => stemOf(n) === q));
      if (stem.length) return live(stem);
    }
    return [];
  }

  private suggest(q: string): Region[] {
    return this.all
      .filter((r) => norm(r.name).includes(q) || q.includes(stemOf(r.shortName)))
      .slice(0, 5);
  }
}

function stemOf(shortName: string): string {
  const n = norm(shortName);
  return /[시군구]$/.test(n) && n.length > 2 ? n.slice(0, -1) : n;
}

export function norm(s: string): string {
  return s.normalize("NFC").replace(/[\s·.,()]/g, "").trim();
}

function uniq(rs: Region[]): Region[] {
  return [...new Map(rs.map((r) => [r.lafCd, r])).values()];
}
