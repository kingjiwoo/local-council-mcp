import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LawClient } from "../src/law/client.js";
import { createServer, defaultDeps } from "../src/mcp-server.js";
import { nameMatches } from "../src/tools/searchOrdinance.js";
import { fakeLaw } from "./helpers.js";

const fx = (f: string) => readFileSync(new URL(`./fixtures/law/${f}`, import.meta.url), "utf8");
// 실제 응답: org=6110000, knd=30001, search=2, query '은둔' (16건)
const BODY = fx("search_eundun_body.xml");

async function call(args: Record<string, unknown>, search: Record<string, string>, calls: URL[] = [], oc: string | undefined = "x") {
  const server = createServer({ ...defaultDeps(), law: new LawClient({ oc, fetchImpl: fakeLaw(search, {}, calls), backoffMs: 0 }) });
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const r = (await client.callTool({ name: "search_ordinance", arguments: args })) as { content: { text: string }[] };
  await client.close();
  return r.content[0]!.text;
}

describe("search_ordinance", () => {
  it("한 자치단체: 광역 범위로 좁혀 검색하고 그 자치단체 것만", async () => {
    const calls: URL[] = [];
    const t = await call({ query: "은둔", regions: ["도봉구"], search: "본문" }, { 은둔: BODY }, calls);
    expect(calls[0]!.searchParams.get("org")).toBe("6110000");
    expect(calls[0]!.searchParams.get("search")).toBe("2");
    expect(calls[0]!.searchParams.get("knd")).toBe("30001");
    expect(t).toContain("「서울특별시 도봉구 고립ㆍ은둔청년 지원에 관한 조례」");
    expect(t).toContain("1871109");
    expect(t).not.toContain("강북구");
    expect(t).toContain("1건.");
  });

  it("광역 + include_locals: 소속 구까지, 본문에만 걸린 것 표시", async () => {
    const t = await call({ query: "은둔", regions: ["서울특별시"], include_locals: true, search: "본문" }, { 은둔: BODY });
    expect(t).toContain("16건.");
    expect(t).toMatch(/성북구 고독사 예방 및 사회적 고립가구 안전망 확충을 위한 조례」 \| 조례 \| [\d-]+ \| \d+ \| 본문에만/);
    expect(t).toMatch(/강북구 은둔형 외톨이 지원에 관한 조례」 \| 조례 \| [\d-]+ \| \d+ \| 이름/);
  });

  it("광역만(include_locals 없음): 광역 자체 조례만이라 구 조례는 빠짐", async () => {
    const t = await call({ query: "은둔", regions: ["서울특별시"] }, { 은둔: BODY });
    expect(t).toContain("찾지 못했습니다");
    expect(t).toContain("단정할 수 없습니다");
  });

  it("지역 생략: 전국 검색(org 없음)", async () => {
    const calls: URL[] = [];
    await call({ query: "은둔" }, { 은둔: BODY }, calls);
    expect(calls[0]!.searchParams.get("org")).toBeNull();
    expect(calls[0]!.searchParams.get("search")).toBeNull();
  });

  it("인증 실패는 확인하지 못함", async () => {
    const t = await call({ query: "은둔", regions: ["도봉구"] }, { 은둔: fx("auth_error.xml") });
    expect(t).toContain("확인하지 못함 [UNCONFIRMED]");
    expect(t).toContain("인증을 거부");
  });

  it("nameMatches: 띄어쓰기 무시, 낱말 모두", () => {
    expect(nameMatches("서울특별시 도봉구 고립ㆍ은둔청년 지원에 관한 조례", "은둔 청년")).toBe(true);
    expect(nameMatches("서울특별시 성북구 고독사 예방 조례", "은둔")).toBe(false);
  });
});
