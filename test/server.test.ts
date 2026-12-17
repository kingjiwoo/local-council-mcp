import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer, defaultDeps, SERVER_NAME } from "../src/mcp-server.js";

describe("MCP 서버", () => {
  it("클라이언트가 연결하면 서버 이름과 사용 지침을 받는다", async () => {
    const server = createServer(defaultDeps());
    const client = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    expect(client.getServerVersion()?.name).toBe(SERVER_NAME);
    expect(client.getInstructions()).toContain("확인하지 못함");
    expect(client.getInstructions()).toContain("교육청 예산");
    await client.close();
  });
});

describe("resolve_region 도구", () => {
  async function call(args: Record<string, unknown>) {
    const server = createServer(defaultDeps());
    const client = new Client({ name: "test", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const res = await client.callTool({ name: "resolve_region", arguments: args });
    await client.close();
    return res as { content: { type: string; text: string }[]; isError?: boolean };
  }

  it("도봉구와 유사 자치구를 표로 돌려준다", async () => {
    const res = await call({ query: "서울시 도봉구" });
    const t = res.content[0]!.text;
    expect(t).toContain("서울특별시 도봉구");
    expect(t).toContain("1120000");
    expect(t).toContain("유사 자치단체");
    expect(t).toContain("지방재정365");
  });

  it("동명 자치단체는 되물으라고 안내한다", async () => {
    const t = (await call({ query: "중구" })).content[0]!.text;
    expect(t).toContain("물어본 뒤");
  });

  it("못 찾으면 isError", async () => {
    expect((await call({ query: "아틀란티스구" })).isError).toBe(true);
  });
});
