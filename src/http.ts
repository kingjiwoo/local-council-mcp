import "dotenv/config";
import { createServer as createHttpServer } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { config } from "./config.js";
import { readOwnKeys, withOwnKeys } from "./keys.js";
import { createServer, defaultDeps } from "./mcp-server.js";

/**
 * 원격 MCP(Streamable HTTP, 상태 없음). 의원은 이 주소를 Claude 커넥터로 붙인다.
 * 공용 인증키는 서버 환경변수로 갖고 있다. 의원이 본인 키를 헤더·주소 값으로 넣으면 그 요청만 본인 키로 부른다(src/keys.ts).
 */
const deps = defaultDeps();
if (!deps.lofin.hasKey) console.error("[경고] LOFIN365_API_KEY가 없어 지방재정365 표본 5건만 받을 수 있습니다.");

const MAX_BODY = 1_000_000;

const httpServer = createHttpServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    return;
  }
  if (url.pathname !== "/mcp") {
    res.writeHead(404).end();
    return;
  }
  if (req.method !== "POST") {
    // 상태 없는 모드에서는 GET(SSE 스트림)과 DELETE(세션 종료)를 지원하지 않는다.
    res.writeHead(405, { allow: "POST" }).end();
    return;
  }

  let body: unknown;
  try {
    body = await readJson(req);
  } catch {
    res.writeHead(400, { "content-type": "application/json" }).end(
      JSON.stringify({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" }, id: null }),
    );
    return;
  }

  const headers = { get: (n: string) => { const v = req.headers[n]; return Array.isArray(v) ? (v[0] ?? null) : (v ?? null); } };
  const server = createServer(withOwnKeys(deps, readOwnKeys(headers, url)));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) {
      res.writeHead(500, { "content-type": "application/json" }).end(
        JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null }),
      );
    }
  }
});

function readJson(req: import("node:http").IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

httpServer.listen(config.port, () => {
  console.error(`지방의회 MCP: http://localhost:${config.port}/mcp`);
});
