/**
 * 지방재정365 세부사업 자료(QWGJK)의 최근 기준일에 실제로 나오는 자치단체 코드와
 * data/regions.json을 맞춰 본다. 행정체제 개편(통합·분리·이름 변경)을 찾는 데 쓴다.
 *
 *   node --env-file=.env --import tsx scripts/check-regions.ts [YYYYMMDD]
 *
 * 광역마다 모든 쪽을 받으니 호출이 많다(전국 약 480쪽). 개편이 있을 때만 돌린다.
 */
import { readFileSync } from "node:fs";
import { LofinClient } from "../src/lofin/client.js";
import { applyChanges } from "../src/regions/index.js";
import type { RegionChanges, RegionTable } from "../src/regions/types.js";

const ymd = process.argv[2] ?? new Date(Date.now() - 2 * 86400_000).toISOString().slice(0, 10).replaceAll("-", "");
const client = new LofinClient({ apiKey: process.env.LOFIN365_API_KEY });
if (!client.hasKey) throw new Error("LOFIN365_API_KEY가 필요합니다.");
const read = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url), "utf8"));
// 개편 내역(data/region-changes.json)을 덧씌운 목록과 맞춘다. 그 날 이미 없어진 곳은 빼고 본다.
const table = applyChanges(read("regions.json") as RegionTable, read("region-changes.json") as RegionChanges);
const alive = table.regions.filter((r) => (!r.until || r.until >= ymd) && (!r.since || r.since <= ymd));
const provinces = alive.filter((r) => r.level === "광역");

let diffs = 0;
for (const p of provinces) {
  const wa = p.waLafCd ?? p.lafCd;
  const r = await client.fetchAll("QWGJK", { fyr: ymd.slice(0, 4), exe_ymd: ymd, wa_laf_cd: wa }, { maxPages: 120 });
  if (r.kind !== "ok") {
    console.log(`${p.name}: 받지 못함 (${r.kind})`);
    continue;
  }
  const seen = new Map<string, string>();
  for (const row of r.rows) seen.set(String(row.laf_cd), String(row.laf_hg_nm));
  // 통합된 광역은 옛 광역 소속 기초도 함께 본다
  const provs = new Set([p.lafCd, ...table.regions.filter((x) => x.successors?.includes(p.lafCd)).map((x) => x.lafCd)]);
  const ours = alive.filter((x) => provs.has(x.provinceCd));
  const oursCd = new Set(ours.map((x) => x.lafCd));
  for (const [cd, nm] of seen) if (!oursCd.has(cd)) (diffs++, console.log(`+ ${cd} ${nm} (자료에 있고 목록에 없음)`));
  for (const x of ours) {
    if (!seen.has(x.lafCd)) (diffs++, console.log(`- ${x.lafCd} ${x.name} (목록에 있고 ${ymd} 자료에 없음)`));
    else {
      const nm = seen.get(x.lafCd)!;
      const local = nm.replace(/^(전남광주|\S{2})/, "");
      if (local !== "본청" && !x.name.endsWith(local)) (diffs++, console.log(`~ ${x.lafCd} ${x.name} → 자료 이름 ${nm}`));
    }
  }
}
console.log(diffs ? `차이 ${diffs}건 (${ymd} 기준)` : `차이 없음 (${ymd} 기준)`);
