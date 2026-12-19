import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { LawClient } from "../src/law/client.js";
import { createServer, defaultDeps } from "../src/mcp-server.js";

/** 키가 없으면(현재 Vercel) 조례 도구가 생기기 전과 같은 도구·안내문·프롬프트 */
async function open(oc?: string) {
  const server = createServer({ ...defaultDeps(), law: new LawClient({ oc }) });
  const client = new Client({ name: "t", version: "0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}

async function snapshot(oc?: string) {
  const c = await open(oc);
  const tools = (await c.listTools()).tools.map((t) => t.name).sort();
  const instructions = c.getInstructions() ?? "";
  const prompts = (await c.listPrompts()).prompts;
  const desc = prompts.find((p) => p.name === "ordinance_cost_reference")!.description;
  const body = (await c.getPrompt({ name: "ordinance_cost_reference", arguments: { region: "도봉구", topic: "청년 월세" } })).messages
    .map((m) => (m.content as { text: string }).text)
    .join("\n");
  const rules = (await c.getPrompt({ name: "budget_questions", arguments: { region: "도봉구" } }).catch(() => null))?.messages
    .map((m) => (m.content as { text: string }).text)
    .join("\n");
  const check = prompts.some((p) => p.name === "ordinance_budget_check")
    ? (await c.getPrompt({ name: "ordinance_budget_check", arguments: { region: "도봉구", topic: "고립·은둔 청년", keywords: "고립, 은둔" } })).messages
        .map((m) => (m.content as { text: string }).text)
        .join("\n")
    : "";
  const audit = (await c.getPrompt({ name: "audit_briefing", arguments: { region: "도봉구", department: "청년미래과, 복지정책과", topic: "청년" } })).messages
    .map((m) => (m.content as { text: string }).text)
    .join("\n");
  const procedure = prompts.some((p) => p.name === "procedure_check")
    ? (await c.getPrompt({ name: "procedure_check", arguments: { region: "도봉구", situation: "예결위 심사를 거친 예산안을 본회의에서 수정하려 함" } })).messages
        .map((m) => (m.content as { text: string }).text)
        .join("\n")
    : "";
  const amend = prompts.some((p) => p.name === "ordinance_amendment_draft")
    ? (await c.getPrompt({ name: "ordinance_amendment_draft", arguments: { region: "도봉구", ordinance: "고립ㆍ은둔청년 지원", change: "지원 대상 나이를 39세까지", reference_seqs: "111, 222" } })).messages
        .map((m) => (m.content as { text: string }).text)
        .join("\n")
    : "";
  await c.close();
  return { tools, instructions, desc, body, rules: rules ?? "", prompts: prompts.map((p) => p.name), check, audit, procedure, amend };
}

describe("조례 도구는 법령정보센터 키가 있을 때만", () => {
  it("키 없음: 조례 도구·안내가 없다", async () => {
    const s = await snapshot();
    expect(s.tools).toEqual(["compare_regions", "get_budget", "get_execution", "resolve_region"]);
    expect(s.instructions).not.toMatch(/get_committee_scope|ordinance_gap/);
    expect(s.instructions).toContain("조례·규칙은 korean-law MCP");
    expect(s.desc).toBe("같은 취지의 조례를 시행 중인 다른 자치단체의 관련 예산 규모를 모아 비용추계 참고표를 만듭니다. korean-law MCP와 함께 씁니다.");
    expect(s.body).toContain("1. korean-law MCP로 같은 취지의 다른 자치단체 조례를 찾습니다");
    expect(s.body).not.toMatch(/get_committee_scope|ordinance_gap/);
    expect(s.instructions).toContain("웹 검색보다 이 서버의 도구를 먼저");
    expect(s.instructions).not.toContain("국가법령정보센터");
    expect(s.prompts).not.toContain("ordinance_budget_check");
    expect(s.prompts).not.toContain("upper_funding_request");
    expect(s.prompts).not.toContain("procedure_check");
    expect(s.prompts).not.toContain("ordinance_amendment_draft");
    expect(s.body).toContain("### 다년도 추계 틀 (참고)");
    expect(s.body).not.toContain("get_ordinance_text");
    expect(s.tools).not.toContain("find_funding_basis");
    expect(s.audit).toContain("departments=['청년미래과', '복지정책과']");
    expect(s.audit).not.toMatch(/check_ordinance_updates|search_ordinance|소관 조례 이행/);
  });

  it("키 있음: 조례 도구와 안내를 붙인다", async () => {
    const s = await snapshot("x");
    expect(s.tools).toEqual(["check_ordinance_updates", "compare_ordinances", "compare_regions", "find_funding_basis", "get_budget", "get_committee_scope", "get_execution", "get_ordinance_text", "ordinance_gap", "resolve_region", "search_ordinance"]);
    expect(s.instructions).toContain("get_committee_scope");
    expect(s.body).toContain("1. ordinance_gap(query=조례 이름에 들어갈 말, alt_queries=");
    expect(s.body).toContain("base='도봉구'");
    expect(s.body).toContain("get_committee_scope로 의회 조례의 소관 조문");
    expect(s.instructions).toContain("국가법령정보센터(법제처) 공식 자료");
    expect(s.instructions).toContain("search_ordinance로 찾고");
    expect(s.instructions).not.toContain("조례·규칙 검색은 korean-law");
    expect(s.rules).toContain("웹 검색으로 찾지 않습니다");
    expect(s.prompts).toContain("ordinance_budget_check");
    expect(s.prompts).toContain("upper_funding_request");
    expect(s.instructions).toContain("find_funding_basis");
    expect(s.check).toContain("1. search_ordinance(query=주제 핵심 낱말");
    expect(s.check).toContain("keywords=['고립', '은둔']");
    expect(s.check).toContain("get_ordinance_text(seq=찾은 일련번호)");
    expect(s.audit).toContain("get_execution(region='도봉구', departments=['청년미래과', '복지정책과']");
    expect(s.audit).toContain("check_ordinance_updates(region='도봉구', query=['청년'])");
    expect(s.audit).toContain("**소관 조례 이행·정비**");
    expect(s.prompts).toContain("procedure_check");
    expect(s.body).toContain("### 검산");
    expect(s.body).toContain("get_ordinance_text(seq=…, find=['지원', '예산', '보조'])");
    expect(s.amend).toContain("get_ordinance_text(region='도봉구', name='고립ㆍ은둔청년 지원')");
    expect(s.amend).toContain("compare_ordinances(seqs=['현행 일련번호', '111', '222']");
    expect(s.amend).toContain("'[확인 필요]'");
    expect(s.amend).toContain("| 현 행 | 개 정 안 |");
    expect(s.amend).toContain("검토용 초안");
    expect(s.procedure).toContain("판단하지 않고, 쓸 수 있는 절차를 모두 나열합니다");
    expect(s.procedure).toContain("search_ordinance(regions=['도봉구'], query='의회 회의규칙', kind='전체')");
    expect(s.procedure).toContain("find=['수정동의', '수정안', '표결', '토론', '공개'], find=['번안', '소관', '예산안']");
    expect(s.procedure).toContain("지방자치법 제142조 제3항");
    expect(s.procedure).toContain("조문 내용을 지어내지 마세요");
    expect(s.procedure).toContain("| 절차 | 요건(예: 재적 1/3 이상 찬성) | 누가 쓸 수 있는지 |");
  });
});
