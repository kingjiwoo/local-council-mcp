import { describe, expect, it } from "vitest";
import { FinanceData } from "../src/finance/data.js";
import { LofinClient } from "../src/lofin/client.js";
import { LawClient } from "../src/law/client.js";
import { collectOrdinances } from "../src/law/gap.js";

const NOW = new Date("2026-12-17T01:00:00Z");
const fail = (async () => {
  throw new Error("ECONNRESET");
}) as typeof fetch;
const status = (code: number) => (async () => new Response("x", { status: code })) as typeof fetch;

describe("받지 못한 결과는 자료원과 코드를 끝까지 들고 간다", () => {
  it("지방재정365 네트워크 오류 → FinanceData까지 source·code 유지", async () => {
    const client = new LofinClient({ apiKey: "k", fetchImpl: fail, retries: 1, backoffMs: 0 });
    const d = await new FinanceData(client, { now: () => NOW }).year("1120000", 2025);
    expect(d).toMatchObject({ kind: "unavailable", source: "lofin", code: "NETWORK", fyr: 2025 });
  });

  it("지방재정365 HTTP 오류는 HTTP", async () => {
    const client = new LofinClient({ apiKey: "k", fetchImpl: status(503), retries: 2, backoffMs: 0 });
    expect(await client.fetchAll("T", {})).toMatchObject({ source: "lofin", code: "HTTP" });
    const c404 = new LofinClient({ apiKey: "k", fetchImpl: status(404), retries: 2, backoffMs: 0 });
    expect(await c404.fetchAll("T", {})).toMatchObject({ source: "lofin", code: "HTTP", reason: "HTTP 404" });
  });

  it("법령정보센터 오류 → collectOrdinances까지 source·code 유지", async () => {
    const law = new LawClient({ oc: "x", fetchImpl: status(500), retries: 1, backoffMs: 0 });
    expect(await collectOrdinances(law, ["은둔"], {})).toMatchObject({ kind: "unavailable", source: "law", code: "HTTP" });
    const nokey = new LawClient({});
    expect(await collectOrdinances(nokey, ["은둔"], {})).toMatchObject({ source: "law", code: "NO_KEY" });
  });
});
