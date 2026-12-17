import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dedup, LofinClient, parseHubResponse, type Row } from "../src/lofin/client.js";

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

describe("parseHubResponse (실제 지방재정365 응답)", () => {
  it("정상 응답에서 행과 전체 건수를 읽는다", () => {
    const out = parseHubResponse("QWGJK", fixture("qwgjk_dobong_2025.json"));
    expect(out.kind).toBe("ok");
    if (out.kind !== "ok") return;
    expect(out.total).toBe(1185);
    expect(out.rows).toHaveLength(5);
    expect(out.rows[0]?.laf_hg_nm).toBe("서울도봉구");
  });

  it("INFO-200은 '없음'(empty)이다", () => {
    expect(parseHubResponse("QWGJK", fixture("no_data.json"))).toEqual({ kind: "empty" });
  });

  it("인증키 오류는 '확인하지 못함'(unavailable)이다", () => {
    const out = parseHubResponse("QWGJK", fixture("bad_key.json"));
    expect(out.kind).toBe("unavailable");
    if (out.kind === "unavailable") {
      expect(out.code).toBe("ERROR-290");
      expect(out.reason).toContain("LOFIN365_API_KEY");
    }
  });

  it("필수 값 누락(ERROR-300)은 인증키 오류로 안내하지 않는다", () => {
    const out = parseHubResponse("QWGJK", fixture("missing_param.json"));
    expect(out.kind === "unavailable" && out.reason).toContain("필수 값");
    expect(out.kind === "unavailable" && out.reason).not.toContain("인증키");
  });

  it("형식이 다른 응답은 '확인하지 못함'이다", () => {
    expect(parseHubResponse("QWGJK", { foo: 1 }).kind).toBe("unavailable");
    expect(parseHubResponse("QWGJK", "html").kind).toBe("unavailable");
  });
});

function hubPage(rows: Row[], total: number): unknown {
  return {
    T: [
      { head: [{ list_total_count: total }, { RESULT: { CODE: "INFO-000", MESSAGE: "정상" } }] },
      { row: rows },
    ],
  };
}

function fakeFetch(pages: unknown[]): { fetchImpl: typeof fetch; calls: URL[] } {
  const calls: URL[] = [];
  const fetchImpl = (async (input: URL | string) => {
    const url = new URL(String(input));
    calls.push(url);
    const page = Number(url.searchParams.get("pIndex"));
    return new Response(JSON.stringify(pages[page - 1] ?? hubPage([], 0)), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

describe("LofinClient.fetchAll", () => {
  it("모든 페이지를 받아 합치고, 인증키와 필터를 붙인다", async () => {
    const p1 = Array.from({ length: 2 }, (_, i) => ({ id: `a${i}` }));
    const p2 = [{ id: "b0" }];
    const { fetchImpl, calls } = fakeFetch([hubPage(p1, 3), hubPage(p2, 3)]);
    const c = new LofinClient({ apiKey: "k", fetchImpl, backoffMs: 0 });
    const out = await c.fetchAll("T", { fyr: 2025, laf_cd: "1120000" }, { pageSize: 2 });
    expect(out).toEqual({ kind: "ok", rows: [...p1, ...p2], total: 3 });
    expect(calls).toHaveLength(2);
    expect(calls[0]?.searchParams.get("Key")).toBe("k");
    expect(calls[0]?.searchParams.get("laf_cd")).toBe("1120000");
  });

  it("페이지 사이로 밀려 생긴 중복 행은 뒤 페이지 값만 남긴다", async () => {
    const { fetchImpl } = fakeFetch([
      hubPage([{ k: "1", v: 1 }, { k: "2", v: 2 }], 3),
      hubPage([{ k: "2", v: 20 }], 3),
    ]);
    const c = new LofinClient({ apiKey: "k", fetchImpl, backoffMs: 0 });
    const out = await c.fetchAll("T", {}, { pageSize: 2, dedupKeys: ["k"] });
    expect(out.kind === "ok" && out.rows).toEqual([{ k: "1", v: 1 }, { k: "2", v: 20 }]);
  });

  it("인증키 없이 표본만 받으면 전체를 받은 척하지 않는다", async () => {
    const { fetchImpl } = fakeFetch([hubPage([{ k: "1" }], 1185)]);
    const c = new LofinClient({ fetchImpl, backoffMs: 0 });
    const out = await c.fetchAll("T", {});
    expect(out.kind).toBe("unavailable");
    if (out.kind === "unavailable") expect(out.code).toBe("NO_KEY");
  });

  it("네트워크 오류는 재시도 후 '확인하지 못함'", async () => {
    let n = 0;
    const fetchImpl = (async () => {
      n++;
      throw new Error("ECONNRESET");
    }) as typeof fetch;
    const c = new LofinClient({ apiKey: "k", fetchImpl, retries: 3, backoffMs: 0 });
    const out = await c.fetchAll("T", {});
    expect(n).toBe(3);
    expect(out.kind).toBe("unavailable");
  });

  it("첫 페이지가 INFO-200이면 '없음'", async () => {
    const { fetchImpl } = fakeFetch([fixture("no_data.json")]);
    const c = new LofinClient({ apiKey: "k", fetchImpl, backoffMs: 0 });
    expect(await c.fetchAll("QWGJK", {})).toEqual({ kind: "empty" });
  });
});

describe("dedup", () => {
  it("복합 키로 중복을 없앤다", () => {
    expect(dedup([{ a: 1, b: 1 }, { a: 1, b: 2 }, { a: 1, b: 1 }], ["a", "b"])).toHaveLength(2);
  });
});
