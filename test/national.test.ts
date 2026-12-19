import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseLawJson, parseLawSearchXml } from "../src/law/client.js";
import { isLocalGrant, nationalSupportArticles, nationalTiming } from "../src/law/national.js";
import { matchRates, parseRateTable, rateAnnexes } from "../src/law/subsidy.js";

const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");

describe("국가 법령 읽기", () => {
  it("법령 목록에서 현행 법령의 일련번호·종류·소관부처", () => {
    const r = parseLawSearchXml(fx("search_law_bojogeum.xml"));
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.value.items[0]).toMatchObject({ seq: "286449", name: "보조금 관리에 관한 법률", kind: "법률" });
    expect(r.value.items.find((i) => i.name === "보조금 관리에 관한 법률 시행령")?.seq).toBe("292123");
  });

  it("조문은 제목 줄 + 항·호를 줄로 잇고, 소관부처·담당부서를 읽는다", () => {
    const r = parseLawJson("254853", fx("law_254853.json"));
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.value).toMatchObject({ name: "고독사 예방 및 관리에 관한 법률", org: "보건복지부", department: "지역복지과", phone: "044-202-3124" });
    const a19 = r.value.articles.find((a) => a.title === "비용의 지원 등")!;
    expect(a19.text.split("\n")[0]).toBe("제19조(비용의 지원 등)");
    expect(a19.text).toContain("① 국가는 고독사 예방 사업에 소요되는 비용의 전부 또는 일부를 예산의 범위에서 지방자치단체에 보조할 수 있다.");
    const a16 = r.value.articles.find((a) => a.title.startsWith("고독사 예방을 위한"))!;
    expect(a16.text).toContain("1. 「노인복지법」에 따른 노인복지시설");
  });

  it("국가가 지방자치단체에 보조하는 조항을 가린다", () => {
    const r = parseLawJson("254853", fx("law_254853.json"));
    if (r.kind !== "ok") throw new Error();
    const arts = nationalSupportArticles(r.value);
    expect(arts.map((a) => [a.article.title, a.local])).toEqual([
      ["고독사 예방을 위한 상담ㆍ교육", false],
      ["비용의 지원 등", true],
    ]);
    expect(isLocalGrant("① 국가는 사업 비용의 일부를 지방자치단체에 보조할 수 있다.")).toBe(true);
    expect(isLocalGrant("② 국가 및 지방자치단체는 단체에 업무수행에 필요한 지원을 할 수 있다.")).toBe(false);
  });

  it("시행령 별표 1(굵은 테두리 표)을 기준보조율 표로 읽는다", () => {
    const r = parseLawJson("292123", fx("law_292123.json"));
    if (r.kind !== "ok") throw new Error();
    const [a] = rateAnnexes(r.value.annexes);
    expect(a!.title).toBe("보조금 지급 대상 사업의 범위와 기준보조율(제4조제1항 본문 관련)");
    const rows = parseRateTable(a!.content!);
    expect(rows).toHaveLength(122);
    expect(rows[0]).toEqual({ no: 1, name: "일반여권 발급", rate: "100", note: "" });
    expect(rows.find((x) => x.no === 79)).toMatchObject({ name: "방과 후 돌봄서비스", rate: "서울: 30 지방: 50" });
    const m = matchRates(rows, ["돌봄"]);
    expect(m.hits.map((h) => h.no)).toEqual([79, 95]);
    expect(m.catchAll.map((h) => h.no)).toEqual([122]);
  });

  it("국고보조 신청 시기: 4월 30일 전이면 다음 해, 지나면 그다음 해 예산", () => {
    expect(nationalTiming("20261220")).toContain("2028년 국가 예산(2027-04-30 이전 신청)");
    expect(nationalTiming("20270301")).toContain("2028년 국가 예산(2027-04-30 이전 신청)");
    expect(nationalTiming("20270501")).toContain("2029년 국가 예산");
  });
});
