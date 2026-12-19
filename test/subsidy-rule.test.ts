import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseOrdinanceJson } from "../src/law/client.js";
import { matchRates, parseRateTable, rateAnnexes } from "../src/law/subsidy.js";

const body = readFileSync(new URL("./fixtures/law/ordin_2130717.json", import.meta.url), "utf8");

describe("보조금 조례 시행규칙 별표", () => {
  const t = parseOrdinanceJson("2130717", body);
  if (t.kind !== "ok") throw new Error("parse");

  it("최상위 별표단위와 별표 본문 줄을 읽는다", () => {
    expect(t.value.annexes!.map((a) => a.title)).toEqual(["보조금 지급대상사업의 범위와 시비보조율(제2조 관련)", "차등보조율의 적용기준(제3조 관련)"]);
    expect(t.value.annexes![0]!.content!.length).toBeGreaterThan(200);
  });

  it("보조율 별표만 고른다(차등보조율 표는 뺌)", () => {
    expect(rateAnnexes(t.value.annexes).map((a) => a.label)).toEqual(["별표 1"]);
  });

  it("여러 줄에 걸친 행을 한 사업으로 묶는다", () => {
    const rows = parseRateTable(rateAnnexes(t.value.annexes)[0]!.content!);
    expect(rows).toHaveLength(91);
    expect(rows.map((r) => r.no)).toEqual(Array.from({ length: 91 }, (_, i) => i + 1));
    expect(rows[0]).toEqual({ no: 1, name: "어린이집 운영", rate: "50%", note: "·어린이집 공기 청정기 지원 70% ·차액보육료(일반)70%" });
    expect(rows[90]!.name).toBe("그 밖에 서울특별시와 자치구 상호간에 이해관계가 있고 보조금의 교부가 필요한 사업");
    expect(rows[90]!.rate).toBe("사업의 수행근거, 법령, 성격에 따라 정률, 정액 또는 차등보조");
  });

  it("낱말이 든 사업과 포괄 항목을 돌려준다", () => {
    const rows = parseRateTable(rateAnnexes(t.value.annexes)[0]!.content!);
    const m = matchRates(rows, ["노인 맞춤돌봄"]);
    expect(m.hits.map((r) => r.no)).toEqual([33]);
    expect(m.catchAll.map((r) => r.no)).toEqual([91]);
    expect(matchRates(rows, ["고립"]).hits).toEqual([]);
  });

  it("표가 아닌 줄과 열 수가 다른 줄은 건너뛴다", () => {
    expect(parseRateTable(["[별표 1]", "│가. 사업명 │나. 보조율 │다. 비고 │", "본문", "│1. 가 │50% │"])).toEqual([]);
  });
});
