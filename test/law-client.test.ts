import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LawClient, parseSearchXml } from "../src/law/client.js";
import { fakeLaw } from "./helpers.js";

const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");
const SEARCH = fx("search_dobong_council.xml");
const TEXT = fx("ordin_2160349.json");

describe("LawClient", () => {
  it("인증키가 없으면 호출하지 않고 '확인하지 못함'", async () => {
    const calls: URL[] = [];
    const c = new LawClient({ fetchImpl: fakeLaw({}, {}, calls) });
    const r = await c.searchOrdinance({ query: "x" });
    expect(r).toMatchObject({ kind: "unavailable", code: "NO_KEY" });
    expect(calls).toHaveLength(0);
  });

  it("목록 XML을 읽고 OC·target·type을 붙인다", async () => {
    const calls: URL[] = [];
    const c = new LawClient({ oc: "test", fetchImpl: fakeLaw({ "도봉구의회 기본 조례": SEARCH }, {}, calls), backoffMs: 0 });
    const r = await c.searchOrdinance({ query: "도봉구의회 기본 조례", knd: "30001" });
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.value.total).toBe(2);
    expect(r.value.items[0]).toMatchObject({ seq: "2160349", name: "서울특별시 도봉구의회 기본 조례", org: "서울특별시 도봉구", effective: "20260813" });
    const q = calls[0]!.searchParams;
    expect([q.get("OC"), q.get("target"), q.get("type"), q.get("knd")]).toEqual(["test", "ordin", "XML", "30001"]);
  });

  it("결과 0건은 '없음', 다른 형식은 '확인하지 못함'", () => {
    expect(parseSearchXml("<OrdinSearch><totalCnt>0</totalCnt></OrdinSearch>").kind).toBe("empty");
    expect(parseSearchXml("<Error>bad</Error>").kind).toBe("unavailable");
  });

  it("본문 JSON에서 조문 제목과 내용을 꺼내 태그를 정리한다", async () => {
    const c = new LawClient({ oc: "test", fetchImpl: fakeLaw({}, { "2160349": TEXT }), backoffMs: 0 });
    const r = await c.getOrdinance("2160349");
    expect(r.kind).toBe("ok");
    if (r.kind !== "ok") return;
    expect(r.value.effective).toBe("20260813");
    const a35 = r.value.articles.find((a) => a.title.includes("소관"))!;
    expect(a35.text).toContain("3. 복지건설위원회\n가. 복지가족국 소관에 속하는 사항");
    expect(a35.text).toContain("<개정 2023. 2. 23., 2024. 10. 31.>");
  });

  it("HTML 안내 페이지(인증키·IP 미등록 등)는 '확인하지 못함'", async () => {
    const f = (async () => new Response("<!DOCTYPE html><html>미신청된 목록/본문에 대한 접근입니다.</html>")) as typeof fetch;
    const r = await new LawClient({ oc: "test", fetchImpl: f, backoffMs: 0 }).getOrdinance("1");
    expect(r).toMatchObject({ kind: "unavailable", code: "HTML" });
  });

  it("같은 일련번호 본문은 캐시, 실패는 캐시하지 않음", async () => {
    const calls: URL[] = [];
    const c = new LawClient({ oc: "test", fetchImpl: fakeLaw({}, { "2160349": TEXT }, calls), backoffMs: 0 });
    await c.getOrdinance("2160349");
    await c.getOrdinance("2160349");
    expect(calls).toHaveLength(1);
    await c.getOrdinance("999");
    await c.getOrdinance("999");
    expect(calls).toHaveLength(3);
  });
});
