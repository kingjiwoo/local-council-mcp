import { LawClient } from "../src/law/client.js";
import { describe, expect, it } from "vitest";
import { allow, handleMcp } from "../src/handler.js";
import { defaultDeps } from "../src/mcp-server.js";

const rpc = (body: unknown, ip = "1.1.1.1") =>
  new Request("http://localhost/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", "x-forwarded-for": ip },
    body: JSON.stringify(body),
  });

describe("웹 표준 MCP 핸들러 (Vercel)", () => {
  // 법령정보센터 키 유무와 상관없이 같게: 키 없는 배포(Vercel)와 같은 상태
  const deps = { ...defaultDeps(), law: new LawClient() };

  it("initialize와 tools/list", async () => {
    const init = await handleMcp(
      rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } }),
      { deps },
    );
    expect(init.status).toBe(200);
    const j = (await init.json()) as { result: { serverInfo: { name: string; icons?: { src: string }[] } } };
    expect(j.result.serverInfo.name).toBe("지방의회 MCP");
    expect(j.result.serverInfo.icons?.[0]?.src).toMatch(/\/icon\.png$/);

    const list = await handleMcp(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }), { deps });
    const tools = ((await list.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name).sort();
    expect(tools).toEqual(["compare_regions", "get_budget", "get_execution", "resolve_region"]);
  });

  it("GET은 405", async () => {
    const r = await handleMcp(new Request("http://localhost/mcp"), { deps });
    expect(r.status).toBe(405);
  });

  it("분당 호출 제한", async () => {
    const now = 1_000_000;
    expect(allow("9.9.9.9", 2, now)).toBe(true);
    expect(allow("9.9.9.9", 2, now)).toBe(true);
    expect(allow("9.9.9.9", 2, now)).toBe(false);
    expect(allow("9.9.9.9", 2, now + 60_000)).toBe(true);
    const first = await handleMcp(rpc({ jsonrpc: "2.0", id: 1, method: "tools/list" }, "8.8.8.8"), { deps, rateLimit: 1 });
    expect(first.status).toBe(200);
    const second = await handleMcp(rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, "8.8.8.8"), { deps, rateLimit: 1 });
    expect(second.status).toBe(429);
  });
});
