/**
 * 금액 단위 확인: 세부사업별 세출현황(QWGJK)의 일반회계 집행액(ep_amt) 합계가
 * 회계별 세출결산(CDDFA)의 일반회계 결산액(gen_ane_stl_amt)과 같은지 본다.
 * 같으면 두 자료가 같은 단위(원)이고 QWGJK 집행액이 결산 지출액과 맞는다는 뜻이다.
 *
 *   node --env-file=.env --import tsx scripts/verify-units.ts 2024 1120000 1100000
 */
import { FinanceData } from "../src/finance/data.js";
import { LofinClient } from "../src/lofin/client.js";

const [yearArg, ...codes] = process.argv.slice(2);
const year = Number(yearArg ?? new Date().getFullYear() - 2);
const lofin = new LofinClient({ apiKey: process.env.LOFIN365_API_KEY });
const finance = new FinanceData(lofin);

for (const lafCd of codes.length ? codes : ["1120000", "1100000"]) {
  const d = await finance.year(lafCd, year);
  const s = await lofin.fetchAll("CDDFA", { fyr: String(year), laf_cd: lafCd });
  if (d.kind !== "ok" || s.kind !== "ok") {
    console.log(lafCd, year, "자료를 받지 못함", d.kind, s.kind);
    continue;
  }
  const gen = d.rows.filter((r) => r.acctType === "일반회계").reduce((a, r) => a + r.spent, 0);
  const stl = Number(s.rows[0]?.gen_ane_stl_amt ?? NaN);
  console.log(`${lafCd} ${year} QWGJK 일반회계 집행액 합계 ${gen.toLocaleString()} / CDDFA 일반회계 결산액 ${stl.toLocaleString()} → ${gen === stl ? "일치" : `차이 ${(gen - stl).toLocaleString()}`}`);
}
