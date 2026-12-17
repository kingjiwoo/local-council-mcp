import { describe, expect, it } from "vitest";
import { execRate, largestUnspent, lowestRate, lowStreaks, unspent } from "../src/finance/execution.js";
import { biz } from "./helpers.js";

describe("집행률", () => {
  it("집행액 ÷ 예산현액, 현액 0이면 계산 불가", () => {
    expect(execRate({ cash: 10, spent: 4 })).toBe(0.4);
    expect(execRate({ cash: 0, spent: 0 })).toBeNaN();
    expect(unspent({ cash: 10, spent: 12 })).toBe(0);
  });

  const rows = [
    biz({ bizName: "A", budget: 10e8, cash: 10e8, spent: 1e8 }),
    biz({ bizName: "B", budget: 100e8, cash: 100e8, spent: 80e8 }),
    biz({ bizName: "작은", budget: 0.5e8, cash: 0.5e8, spent: 0 }),
    biz({ bizName: "예비비", budget: 50e8, cash: 50e8, spent: 0, fieldCd: "160", fieldName: "예비비" }),
  ];

  it("낮은 집행률 목록: 최소 금액 미만과 예비비는 뺀다", () => {
    expect(lowestRate(rows, { minCash: 1e8, limit: 5 }).map((r) => r.bizName)).toEqual(["A", "B"]);
  });

  it("미집행액 큰 순", () => {
    expect(largestUnspent(rows, { minCash: 1e8, limit: 5 }).map((r) => r.bizName)).toEqual(["B", "A"]);
  });
});

describe("연속 저집행", () => {
  const y = (bizCd: string, cash: number, spent: number, name = bizCd) => biz({ bizName: name, bizCd, budget: cash, cash, spent });

  it("모든 해에 기준 미만이어야 한다", () => {
    const years: [number, ReturnType<typeof y>[]][] = [
      [2023, [y("A", 10e8, 1e8), y("B", 10e8, 1e8), y("C", 10e8, 9e8)]],
      [2024, [y("A", 10e8, 2e8), y("B", 10e8, 9e8), y("C", 10e8, 1e8)]],
      [2025, [y("A", 10e8, 3e8), y("B", 10e8, 1e8), y("C", 10e8, 1e8)]],
    ];
    const s = lowStreaks(years, 0.5, 1e8);
    expect(s.map((x) => x.latest.bizName)).toEqual(["A"]);
    expect(s[0]!.history.map(([yr]) => yr)).toEqual([2023, 2024, 2025]);
  });

  it("코드가 바뀌어도 회계·부서·이름이 같으면 이어 본다", () => {
    const years: [number, ReturnType<typeof y>[]][] = [
      [2024, [y("OLD", 10e8, 0, "문화회관 건립")]],
      [2025, [y("NEW", 10e8, 0, "문화회관 건립")]],
    ];
    expect(lowStreaks(years, 0.5, 1e8)).toHaveLength(1);
  });

  it("중간에 빠진 해가 있으면 연속이 아니다", () => {
    const years: [number, ReturnType<typeof y>[]][] = [
      [2023, [y("A", 10e8, 0)]],
      [2024, []],
      [2025, [y("A", 10e8, 0)]],
    ];
    expect(lowStreaks(years, 0.5, 1e8)).toHaveLength(0);
  });
});
