import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LawClient, parseOrdinanceJson } from "../src/law/client.js";
import { createServer, defaultDeps } from "../src/mcp-server.js";
import { normArticleNo } from "../src/tools/getOrdinanceText.js";
import { fakeLaw } from "./helpers.js";

const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");
const TEXTS = { "1871109": fx("ordin_1871109.json"), "2160349": fx("ordin_2160349.json"), "2165313": fx("ordin_2165313.json") };

async function call(args: Record<string, unknown>, search: Record<string, string> = {}, calls: URL[] = []) {
  const server = createServer({ ...defaultDeps(), law: new LawClient({ oc: "x", fetchImpl: fakeLaw(search, TEXTS, calls), backoffMs: 0 }) });
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name: "get_ordinance_text", arguments: args })) as { content: { text: string }[] };
  await client.close();
  return r.content[0]!.text;
}

describe("본문 파싱: 담당부서·부칙·별표·제개정이유", () => {
  it("도봉구 고립·은둔청년 조례", () => {
    const r = parseOrdinanceJson("1871109", TEXTS["1871109"]);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.value.department).toBe("청년미래과");
    expect(r.value.revision).toBe("제정");
    expect(r.value.articles).toHaveLength(10);
    expect(r.value.addenda![0]).toContain("공포한 날부터 시행");
    expect(r.value.annexes).toEqual([]);
    expect(r.value.reason).toContain("고립ㆍ은둔청년");
  });
  it("도봉구의회 기본 조례: 서식 첨부(인증키 없는 내려받기 주소)", () => {
    const r = parseOrdinanceJson("2160349", TEXTS["2160349"]);
    if (r.kind !== "ok") throw new Error(r.kind);
    expect(r.value.annexes![0]!.title).toBe("별지 제1호서식 ~ 별지 제4호서식");
    expect(r.value.annexes![0]!.file).toMatch(/^http:\/\/www\.law\.go\.kr\/flDownload\.do\?/);
    expect(r.value.annexes![0]!.file).not.toContain("OC=");
  });
});

describe("get_ordinance_text", () => {
  it("짧은 조례는 전문, 담당부서와 예산 잇기 안내", async () => {
    const t = await call({ seq: "1871109" });
    expect(t).toContain("## 「서울특별시 도봉구 고립ㆍ은둔청년 지원에 관한 조례」");
    expect(t).toContain("- 담당부서: 청년미래과 (2091-3805)");
    expect(t).toContain("> 제10조(홍보)");
    expect(t).toContain("> 1. 고립·은둔청년의 사회성 향상 지원사업");
    expect(t).toContain("get_budget(region='서울특별시 도봉구', departments=['청년미래과']");
    expect(t).toContain("일련번호 1871109");
  });

  it("긴 조례는 목차와 앞 조문만", async () => {
    const t = await call({ seq: "2160349" });
    expect(t).toContain("### 목차");
    expect(t).toContain("- 제35조(상임위원회의 직무와 소관)");
    expect(t).toContain("앞 3개 조만");
    expect(t).not.toContain("> 제35조");
    // 의회사무국 담당 조례는 예산 잇기 안내를 붙이지 않음
    expect(t).not.toContain("예산으로 이어 보기");
  });

  it("articles·find로 조 고르기, 없는 조 알림, 별표", async () => {
    const t = await call({ seq: "2160349", articles: ["35", "제999조"], include: ["별표"] });
    expect(t).toContain("> 제35조(상임위원회의 직무와 소관)");
    expect(t).toContain(">   나. 의회사무국 소관에 속하는 사항");
    expect(t).toContain("이 조례에 없는 조: 제999조.");
    expect(t).toContain("### 별표·서식");
    expect(t).toContain("별지 제1호서식");
    const f = await call({ seq: "1871109", find: ["실태 조사"] });
    expect(f).toContain("> 제8조(실태조사 등)");
    expect(f).toContain("> 제5조(기본계획 수립)"); // '실태조사 및 통계'
    expect(f).not.toContain("> 제10조");
  });

  it("region+name으로 찾기", async () => {
    const calls: URL[] = [];
    const t = await call({ region: "도봉구", name: "고립 은둔" }, { "고립 은둔": fx("search_eundun_body.xml") }, calls);
    expect(calls[0]!.searchParams.get("org")).toBe("6110000");
    expect(t).toContain("## 「서울특별시 도봉구 고립ㆍ은둔청년 지원에 관한 조례」");
  });

  it("이름이 여러 건이면 목록으로 되묻기", async () => {
    const t = await call({ region: "서울특별시", name: "은둔" }, { 은둔: fx("search_eundun_body.xml") });
    expect(t).toContain("찾지 못했습니다"); // 서울특별시 자체 조례는 없음
    const u = await call({ region: "성북구", name: "고립" }, { 고립: fx("search_eundun_body.xml") });
    expect(u).toContain("2건");
    expect(u).toContain("seq로 다시 부르세요");
  });

  it("인증 실패는 확인하지 못함", async () => {
    const server = createServer({ ...defaultDeps(), law: new LawClient({ oc: "x", fetchImpl: fakeLaw({}, { "1": fx("auth_error.json") }), backoffMs: 0 }) });
    const client = new Client({ name: "t", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const r = (await client.callTool({ name: "get_ordinance_text", arguments: { seq: "1" } })) as { content: { text: string }[] };
    await client.close();
    expect(r.content[0]!.text).toContain("확인하지 못함 [UNCONFIRMED]");
  });

  it("normArticleNo", () => {
    expect(normArticleNo(3)).toBe("제3조");
    expect(normArticleNo("제35조의2")).toBe("제35조의2");
    expect(normArticleNo("35의2")).toBe("제35조의2");
    expect(normArticleNo("제 7 조")).toBe("제7조");
  });
});

describe("이어보기", () => {
  it("max_chars로 자르고, 안내한 start로 같은 판을 이어 본다", async () => {
    const first = await call({ seq: "2165313", max_chars: 2000 });
    const m = first.match(/아직 싣지 않은 조 (\d+)개\. 다음: get_ordinance_text\((\{.*?\})\)/);
    expect(m).not.toBeNull();
    const next = JSON.parse(m![2]!) as { seq: string; start: number; max_chars: number };
    expect(next).toMatchObject({ seq: "2165313", max_chars: 2000 });
    expect(next.start).toBeGreaterThan(0);
    const second = await call(next);
    expect(second).not.toContain("### 목차");
    const firstNos = [...first.matchAll(/^> (제\d+조)/gm)].map((x) => x[1]);
    const secondNos = [...second.matchAll(/^> (제\d+조)/gm)].map((x) => x[1]);
    expect(secondNos[0]).toBe(`제${next.start + 1}조`);
    expect(secondNos.some((n) => firstNos.includes(n))).toBe(false);
  });
});
