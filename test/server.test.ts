import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer, defaultDeps, SERVER_NAME } from "../src/server.js";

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
