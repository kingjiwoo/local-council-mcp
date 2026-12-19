import { describe, expect, it } from "vitest";
import { addDays, FinanceData, todayKst } from "../src/finance/data.js";
import { LofinClient } from "../src/lofin/client.js";
import { fakeHub, rawRow } from "./helpers.js";

// 2026-12-17 10:00 KST
const NOW = new Date("2026-12-17T01:00:00Z");

describe("날짜", () => {
  it("한국 시간 기준 오늘", () => {
    expect(todayKst(new Date("2026-12-16T16:00:00Z"))).toBe("20261217");
    expect(addDays("20260301", -1)).toBe("20260228");
  });
});

describe("FinanceData", () => {
  it("지난 해는 12월 31일 기준", async () => {
    const calls: URL[] = [];
    const client = new LofinClient({ apiKey: "k", fetchImpl: fakeHub({ "1120000:2025:20251231": [rawRow({ dbiz_nm: "a", cpl_amt: 1 })] }, calls), backoffMs: 0 });
    const d = await new FinanceData(client, { now: () => NOW }).year("1120000", 2025);
    expect(d).toMatchObject({ kind: "ok", asOf: "20251231" });
  });

  it("올해는 어제부터 거슬러 올라가 가장 최근 기준일을 찾는다", async () => {
    const client = new LofinClient({ apiKey: "k", fetchImpl: fakeHub({ "1120000:2026:20261215": [rawRow({ dbiz_nm: "a", cpl_amt: 1, fyr: "2026" })] }), backoffMs: 0 });
    const d = await new FinanceData(client, { now: () => NOW }).year("1120000", 2026);
    expect(d).toMatchObject({ kind: "ok", asOf: "20261215" });
  });

  it("아직 시작 안 한 해와 2016년 이전은 '없음'", async () => {
    const client = new LofinClient({ apiKey: "k", fetchImpl: fakeHub({}), backoffMs: 0 });
    const f = new FinanceData(client, { now: () => NOW });
    const next = await f.year("1120000", 2027);
    expect(next.kind === "empty" && next.reason).toContain("예산안 책자");
    const old = await f.year("1120000", 2015);
    expect(old.kind === "empty" && old.reason).toContain("2016");
  });

  it("같은 해는 캐시에서 준다", async () => {
    const calls: URL[] = [];
    const client = new LofinClient({ apiKey: "k", fetchImpl: fakeHub({ "1120000:2025:20251231": [rawRow({ dbiz_nm: "a", cpl_amt: 1 })] }, calls), backoffMs: 0 });
    const f = new FinanceData(client, { now: () => NOW });
    await f.year("1120000", 2025);
    const n = calls.length;
    await f.year("1120000", 2025);
    expect(calls.length).toBe(n);
  });

  it("행을 정규화한다", async () => {
    const client = new LofinClient({
      apiKey: "k",
      fetchImpl: fakeHub({ "1120000:2025:20251231": [rawRow({ dbiz_nm: "청년 월세", cpl_amt: 5e8, ep_amt: 3e8, acnt_dv_nm: "청년기금" })] }),
      backoffMs: 0,
    });
    const d = await new FinanceData(client, { now: () => NOW }).year("1120000", 2025);
    expect(d.kind === "ok" && d.rows[0]).toMatchObject({ bizName: "청년 월세", budget: 5e8, spent: 3e8, acctType: "기금" });
  });
});
