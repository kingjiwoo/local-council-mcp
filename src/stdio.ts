import "dotenv/config";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, defaultDeps } from "./mcp-server.js";

// 로컬(Claude Desktop, Claude Code)용. stdout은 프로토콜 전용이므로 로그는 stderr로만 쓴다.
const deps = defaultDeps();
if (!deps.lofin.hasKey) console.error("[경고] LOFIN365_API_KEY가 없어 지방재정365 표본 5건만 받을 수 있습니다.");
await createServer(deps).connect(new StdioServerTransport());
