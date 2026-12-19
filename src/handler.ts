/**
 * 웹 표준(Request → Response) MCP 핸들러. Vercel 함수와 테스트에서 쓴다.
 * 상태 없는 Streamable HTTP: 요청마다 서버와 전송 계층을 새로 만들고, 데이터 캐시(deps)는 인스턴스 안에서 공유한다.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { readOwnKeys, withOwnKeys } from "./keys.js";
import { createServer, defaultDeps, type ServerDeps } from "./mcp-server.js";

let shared: ServerDeps | undefined;
function deps(): ServerDeps {
  shared ??= defaultDeps();
  return shared;
}

/** 아주 단순한 IP별 분당 호출 제한. 공개 주소에서 서버 인증키가 과도하게 쓰이지 않게 한다. */
const WINDOW_MS = 60_000;
const hits = new Map<string, { start: number; count: number }>();
export function allow(ip: string, limit: number, now = Date.now()): boolean {
  const h = hits.get(ip);
  if (!h || now - h.start >= WINDOW_MS) {
    hits.set(ip, { start: now, count: 1 });
    if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.start >= WINDOW_MS) hits.delete(k);
    return true;
  }
  h.count++;
  return h.count <= limit;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export async function handleMcp(request: Request, opts: { deps?: ServerDeps; rateLimit?: number } = {}): Promise<Response> {
  if (request.method !== "POST") {
    return json(405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed. Use POST." }, id: null }, { allow: "POST" });
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const limit = opts.rateLimit ?? Number(process.env.RATE_LIMIT_PER_MIN ?? 60);
  if (!allow(ip, limit)) {
    return json(429, { jsonrpc: "2.0", error: { code: -32000, message: "요청이 너무 많습니다. 1분 뒤 다시 시도하세요." }, id: null }, { "retry-after": "60" });
  }
  // 본인 키(헤더 또는 주소 값)가 있으면 이 요청만 그 키로 부른다. 키는 저장하거나 로그에 남기지 않는다
  const server = createServer(withOwnKeys(opts.deps ?? deps(), readOwnKeys(request.headers, new URL(request.url))));
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch (e) {
    console.error(e);
    return json(500, { jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
  }
}
