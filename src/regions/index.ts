import { readFileSync } from "node:fs";
import { PROVINCES } from "./provinces.js";
import type { Region, RegionTable } from "./types.js";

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

  constructor(table: RegionTable) {
    this.table = table;
    for (const r of table.regions) this.byCode.set(r.lafCd, r);
    for (const [short, p] of Object.entries(PROVINCES)) {
      const prov = table.regions.find((r) => r.level === "광역" && r.shortName === short);
      if (!prov) continue;
      for (const n of [short, p.name, ...p.aliases]) this.provinceNames.set(norm(n), prov.lafCd);
    }
  }

  static fromFile(path: string): RegionIndex {
    return new RegionIndex(JSON.parse(readFileSync(path, "utf8")) as RegionTable);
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
    const size = (r: Region) => Math.abs(Math.log(r.population / region.population));
    if (region.level === "광역") {
      const peers = this.all
        .filter((r) => r.level === "광역" && r.lafCd !== region.lafCd)
        .sort((a, b) => size(a) - size(b))
        .slice(0, count);
      return {
        basis: "다른 광역자치단체 중 인구가 비슷한 순",
        peers: peers.map((r) => ({ region: r, populationRatio: r.population / region.population })),
        caution:
          "특별시·광역시는 자치구를, 도는 시·군을 두고 있고 세종·제주에는 기초자치단체가 없어 광역이 직접 맡는 사무 범위가 다릅니다. 예산 규모와 비중을 그대로 비교하면 오해가 생길 수 있습니다.",
      };
    }
    const sameProvince = this.all.filter(
      (r) => r.level === "기초" && r.provinceCd === region.provinceCd && r.lafCd !== region.lafCd,
    );
    const sameKind = sameProvince.filter((r) => r.kind === region.kind);
    const pool = sameKind.length >= count ? sameKind : sameProvince;
    const peers = [...pool].sort((a, b) => size(a) - size(b)).slice(0, count);
    const prov = this.byCode.get(region.provinceCd);
    return {
      basis:
        pool === sameKind
          ? `${prov?.name ?? "같은 광역"}의 다른 ${region.kind} 중 인구가 비슷한 순`
          : `${prov?.name ?? "같은 광역"}의 다른 기초자치단체 중 인구가 비슷한 순`,
      peers: peers.map((r) => ({ region: r, populationRatio: r.population / region.population })),
      caution: pool === sameKind ? undefined : "시·군·구가 섞여 있어 사무와 재정 구조가 다를 수 있습니다.",
    };
  }

  /** 같은 광역의 모든 기초(예: 서울 25개 구). compare_regions의 "전체 비교"에 쓴다. */
  localsOf(provinceCd: string): Region[] {
    return this.all.filter((r) => r.level === "기초" && r.provinceCd === provinceCd);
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
    const locals = this.all.filter((r) => r.level === "기초" && (!provinceCd || r.provinceCd === provinceCd));
    const exact = locals.filter((r) => norm(r.shortName) === q);
    if (exact.length) return exact;
    // "도봉" → "도봉구". 한 글자 어간("중", "동")은 오해가 커서 쓰지 않는다.
    if (q.length >= 2) {
      const stem = locals.filter((r) => stemOf(r.shortName) === q);
      if (stem.length) return stem;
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
