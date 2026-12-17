import { describe, expect, it } from "vitest";
import { acctTypeOf } from "../src/finance/data.js";
import { applyFilter, groupSum, matchYears, notableChanges, sum } from "../src/finance/analyze.js";
import { biz } from "./helpers.js";

describe("회계 구분", () => {
  it.each([
    ["일반회계", "일반회계"],
    ["주차장특별회계", "특별회계"],
    ["통합재정안정화기금(통합계정)", "기금"],
    ["의료급여기금특별회계", "기금"],
  ])("%s → %s", (n, t) => expect(acctTypeOf(n)).toBe(t));
});

describe("applyFilter", () => {
  const rows = [
    biz({ bizName: "청년 월세 지원", budget: 10e8, fieldCd: "080", fieldName: "사회복지" }),
    biz({ bizName: "청년일자리 사업", budget: 5e8, fieldCd: "110", fieldName: "산업ㆍ중소기업및에너지", deptName: "일자리경제과" }),
    biz({ bizName: "공영주차장 조성", budget: 30e8, fieldCd: "120", fieldName: "교통및물류", acctName: "주차장특별회계", acctType: "특별회계" }),
    biz({ bizName: "재정안정화기금 적립", budget: 100e8, fieldCd: "900", fieldName: "기타", acctName: "통합재정안정화기금", acctType: "기금" }),
  ];
  it("기본 범위는 기금을 뺀다", () => {
    expect(sum(applyFilter(rows, { scope: "일반+특별" })).budget).toBe(45e8);
    expect(sum(applyFilter(rows, { scope: "전체" })).budget).toBe(145e8);
    expect(sum(applyFilter(rows, { scope: "일반회계" })).budget).toBe(15e8);
  });
  it("키워드는 띄어쓰기를 무시하고 하나라도 맞으면 포함", () => {
    expect(applyFilter(rows, { scope: "전체", keywords: ["청년 일자리"] }).map((r) => r.bizName)).toEqual(["청년일자리 사업"]);
    expect(applyFilter(rows, { scope: "전체", keywords: ["청년", "주차"] })).toHaveLength(3);
    expect(applyFilter(rows, { scope: "전체", keywords: ["청년"], exclude: ["월세"] })).toHaveLength(1);
  });
  it("분야는 이름 일부나 코드로", () => {
    expect(applyFilter(rows, { scope: "전체", field: "080" })).toHaveLength(1);
    expect(applyFilter(rows, { scope: "전체", field: "교통" })).toHaveLength(1);
  });
  it("상임위 소관: 분야 코드 또는 부서", () => {
    expect(applyFilter(rows, { scope: "전체", fieldCodes: ["120"], departments: ["일자리경제과"] })).toHaveLength(2);
  });
  it("분야별 합계", () => {
    const g = groupSum(rows, "분야");
    expect(g.get("사회복지")?.budget).toBe(10e8);
    expect(g.size).toBe(4);
  });
});

describe("matchYears", () => {
  it("코드 → 이름 순으로 맞추고, 못 맞추면 신규/전년만", () => {
    const prev = [
      biz({ bizName: "경로당 운영", budget: 10e8, bizCd: "A" }),
      biz({ bizName: "부서 인력운영비", budget: 2e8, bizCd: "OLD" }),
      biz({ bizName: "폐지된 사업", budget: 3e8, bizCd: "X" }),
    ];
    const cur = [
      biz({ bizName: "경로당 운영", budget: 20e8, bizCd: "A" }),
      biz({ bizName: "부서 인력운영비", budget: 2e8, bizCd: "NEW" }),
      biz({ bizName: "새 사업", budget: 5e8, bizCd: "N" }),
    ];
    const ch = matchYears(cur, prev);
    const by = (n: string) => ch.find((c) => (c.cur ?? c.prev)!.bizName === n)!;
    expect(by("경로당 운영")).toMatchObject({ match: "코드", diff: 10e8, rate: 1 });
    expect(by("부서 인력운영비").match).toBe("이름");
    expect(by("새 사업")).toMatchObject({ match: "신규", rate: Infinity });
    expect(by("폐지된 사업").match).toBe("전년만");
  });

  it("같은 이름이 여러 개면 이름으로 맞추지 않는다", () => {
    const prev = [biz({ bizName: "인력운영비", budget: 1e8, bizCd: "P1" }), biz({ bizName: "인력운영비", budget: 2e8, bizCd: "P2" })];
    const cur = [biz({ bizName: "인력운영비", budget: 1e8, bizCd: "C1" })];
    expect(matchYears(cur, prev).filter((c) => c.match === "이름")).toHaveLength(0);
  });

  it("눈에 띄는 변동: 1억원 미만은 뺀다", () => {
    const prev = [biz({ bizName: "큰", budget: 10e8, bizCd: "A" }), biz({ bizName: "작은", budget: 0.1e8, bizCd: "B" })];
    const cur = [biz({ bizName: "큰", budget: 20e8, bizCd: "A" }), biz({ bizName: "작은", budget: 0.5e8, bizCd: "B" })];
    const n = notableChanges(matchYears(cur, prev));
    expect(n.surged.map((c) => c.cur!.bizName)).toEqual(["큰"]);
  });
});
