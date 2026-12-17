import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";
import { RegionIndex } from "../src/regions/index.js";

const idx = RegionIndex.fromFile(config.regionsPath);
const code = (q: string) => {
  const r = idx.resolve(q);
  return r.kind === "found" ? r.region.lafCd : r.kind;
};

describe("코드표", () => {
  it("광역 17, 기초 226", () => {
    expect(idx.all.filter((r) => r.level === "광역")).toHaveLength(17);
    expect(idx.all.filter((r) => r.level === "기초")).toHaveLength(226);
    expect(idx.localsOf("1100000")).toHaveLength(25);
  });
  it("의회 설정의 자치단체 코드가 코드표에 있다", () => {
    for (const c of loadCouncils(config.councilsDir).values()) expect(idx.get(c.lafCd)?.level).toBe(c.type);
  });
});

describe("resolve", () => {
  it.each(["도봉구", "도봉", "서울 도봉구", "서울시 도봉구", "서울특별시 도봉구", "서울특별시도봉구", " 도봉구 ", "1120000"])(
    "%s → 도봉구",
    (q) => expect(code(q)).toBe("1120000"),
  );

  it.each([["서울", "1100000"], ["서울시", "1100000"], ["서울특별시", "1100000"], ["경기도", "4100000"], ["강원도", "4200000"], ["세종시", "3200000"]])(
    "광역 %s",
    (q, c) => expect(code(q)).toBe(c),
  );

  it("같은 이름이 여러 곳이면 후보를 돌려준다", () => {
    for (const q of ["중구", "동구", "고성군", "고성", "강서구"]) expect(code(q)).toBe("ambiguous");
    const r = idx.resolve("중구");
    expect(r.kind === "ambiguous" && r.candidates.length).toBeGreaterThanOrEqual(6);
  });

  it("광역을 붙이면 하나로 정해진다", () => {
    expect(idx.get(code("서울 중구"))?.name).toBe("서울특별시 중구");
    expect(idx.get(code("부산 중구"))?.name).toBe("부산광역시 중구");
    expect(idx.get(code("경기 광주"))?.name).toBe("경기도 광주시");
    expect(idx.get(code("강원 고성군"))?.name).toBe("강원특별자치도 고성군");
  });

  it("광주광역시와 경기 광주시가 겹치면 되묻는다", () => {
    const r = idx.resolve("광주");
    expect(r.kind).toBe("ambiguous");
    if (r.kind === "ambiguous") expect(r.candidates.map((c) => c.lafCd).sort()).toEqual(["2900000", idx.get(code("경기 광주"))!.lafCd].sort());
    expect(code("광주광역시")).toBe("2900000");
  });

  it("한 글자 어간으로는 맞추지 않는다", () => {
    expect(code("중")).toBe("not_found");
  });

  it("없는 이름", () => {
    expect(code("아틀란티스구")).toBe("not_found");
  });
});

describe("peers", () => {
  it("기초: 같은 광역의 같은 유형, 인구 비슷한 순", () => {
    const dobong = idx.get("1120000")!;
    const g = idx.peers(dobong, 5);
    expect(g.peers).toHaveLength(5);
    for (const p of g.peers) {
      expect(p.region.provinceCd).toBe("1100000");
      expect(p.region.kind).toBe("구");
      expect(p.region.lafCd).not.toBe("1120000");
    }
    const diffs = g.peers.map((p) => Math.abs(Math.log(p.populationRatio)));
    expect([...diffs].sort((a, b) => a - b)).toEqual(diffs);
  });

  it("광역: 다른 시도와 비교하고 구조 차이 주의 문구를 붙인다", () => {
    const g = idx.peers(idx.get("1100000")!, 3);
    expect(g.peers.every((p) => p.region.level === "광역")).toBe(true);
    expect(g.caution).toContain("특별시");
  });
});
