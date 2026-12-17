export function GET() {
  return new Response(
    JSON.stringify({ name: "지방의회 MCP", status: "ok", mcp: "/mcp", keyConfigured: Boolean(process.env.LOFIN365_API_KEY) }),
    { headers: { "content-type": "application/json; charset=utf-8" } },
  );
}
