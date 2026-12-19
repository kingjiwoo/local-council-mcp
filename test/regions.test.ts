import { readFileSync } from "node:fs";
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

describe("2026년 행정체제 개편(인천, 전남광주)", () => {
  const changes = JSON.parse(readFileSync(new URL("../data/region-changes.json", import.meta.url), "utf8"));
  const ri = new RegionIndex(JSON.parse(readFileSync(new URL("../data/regions.json", import.meta.url), "utf8")), changes);
  const find = (q: string) => {
    const r = ri.resolve(q);
    return r.kind === "found" ? r.region.lafCd : r.kind;
  };

  it("새 구와 옛 이름을 찾는다", () => {
    expect(find("영종구")).toBe("2811500");
    expect(find("제물포구")).toBe("2812500");
    expect(find("인천 검단구")).toBe("2818500");
    expect(find("서해구")).toBe("2818000");
    expect(find("인천 서구")).toBe("2818000");
    expect(find("전남광주통합특별시")).toBe("6100000");
    expect(find("광주 동구")).toBe("2911000");
  });

  it("광역을 안 붙인 '중구'는 지금 있는 곳만 되묻고, '인천 중구'는 폐지된 구로 찾는다", () => {
    const r = ri.resolve("중구");
    expect(r.kind).toBe("ambiguous");
    if (r.kind === "ambiguous") expect(r.candidates.map((c) => c.lafCd)).not.toContain("2811000");
    expect(find("인천 중구")).toBe("2811000");
  });

  it("폐지된 곳: 그해는 마지막 날 기준, 다음 해는 없음과 승계 안내", () => {
    expect(ri.lifecycle("2811000", 2026)).toMatchObject({ capAt: "20260630" });
    expect(ri.lifecycle("2811000", 2026).note).toContain("인천광역시 제물포구, 인천광역시 영종구");
    expect(ri.lifecycle("2811000", 2027).empty).toContain("2027년 자료는 인천광역시 제물포구, 인천광역시 영종구로 조회하세요");
    expect(ri.lifecycle("2811000", 2025)).toEqual({});
  });

  it("새로 생긴 곳: 출범 전 해는 없음, 앞선 자치단체 안내", () => {
    expect(ri.lifecycle("2811500", 2025).empty).toContain("그 전 자료는 인천광역시 중구에서 보세요");
    expect(ri.lifecycle("2818500", 2025).empty).toContain("인천광역시 서해구");
    expect(ri.lifecycle("6100000", 2026).note).toContain("광주광역시, 전라남도");
    expect(ri.lifecycle("2911000", 2026).note).toContain("전남광주통합특별시(으)로 통합");
  });

  it("인천 전체 비교는 지금 있는 11곳, 인구를 모르는 곳은 비교 그룹에서 뺀다", () => {
    const incheon = ri.localsOf("2800000").map((r) => r.shortName).sort();
    expect(incheon).toEqual(["강화군", "검단구", "계양구", "남동구", "미추홀구", "부평구", "서해구", "연수구", "영종구", "옹진군", "제물포구"].sort());
    expect(ri.peers(ri.get("2814000")!).peers.map((p) => p.region.population).every((p) => typeof p === "number")).toBe(true);
    expect(ri.peers(ri.get("2818500")!).peers).toEqual([]);
    expect(ri.get("6100000")!.population).toBe(ri.get("2900000")!.population! + ri.get("4600000")!.population!);
    expect(ri.localsOf("6100000")).toHaveLength(27);
  });
});
