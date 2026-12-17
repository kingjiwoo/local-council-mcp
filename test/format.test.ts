import { describe, expect, it } from "vitest";
import { formatEok, formatPct, formatYmd, sourceLine } from "../src/format.js";

describe("format", () => {
  it("원을 억원으로 바꾼다", () => {
    expect(formatEok(908_868_937_878)).toBe("9,088.7억원");
    expect(formatEok(45_450_000)).toBe("0.5억원");
  });
  it("비율과 날짜", () => {
    expect(formatPct(0.6123)).toBe("61.2%");
    expect(formatPct(Number.NaN)).toBe("계산 불가");
    expect(formatYmd("20251231")).toBe("2025-12-31");
  });
  it("출처 문구", () => {
    expect(sourceLine("세부사업별 세출현황", "20251231")).toBe(
      "출처: 지방재정365(행정안전부) 「세부사업별 세출현황」, 2025-12-31 기준",
    );
  });
});
