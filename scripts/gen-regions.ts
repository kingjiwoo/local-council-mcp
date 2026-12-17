/**
 * 지방재정365에서 전국 자치단체 코드표와 인구를 받아 data/regions.json을 만든다.
 * 사용: node --env-file=.env --import tsx scripts/gen-regions.ts [인구기준연도]
 * 출처: BJHJB(주민1인당지방세부담액)의 자치단체 목록과 인구(pptn_num).
 */
import { writeFileSync } from "node:fs";
import { LofinClient } from "../src/lofin/client.js";
import { PROVINCES } from "../src/regions/provinces.js";
import type { Kind, Region, RegionTable } from "../src/regions/types.js";

const client = new LofinClient({ apiKey: process.env.LOFIN365_API_KEY });
if (!client.hasKey) throw new Error("LOFIN365_API_KEY가 필요합니다.");

const requested = process.argv[2] ? Number(process.argv[2]) : undefined;
const thisYear = new Date().getFullYear();
const years = requested ? [requested] : [thisYear, thisYear - 1, thisYear - 2];

let rows: Awaited<ReturnType<LofinClient["fetchAll"]>> | undefined;
let year = 0;
for (const y of years) {
  rows = await client.fetchAll("BJHJB", { fyr: y });
  if (rows.kind === "ok") {
    year = y;
    break;
  }
  console.error(`${y}년 BJHJB: ${rows.kind === "empty" ? "데이터 없음" : rows.reason}`);
}
if (!rows || rows.kind !== "ok") throw new Error("인구 데이터를 받지 못했습니다.");

const regions: Region[] = rows.rows.map((r) => {
  const waShort = String(r.wa_laf_hg_nm);
  const full = String(r.laf_hg_nm);
  const prov = PROVINCES[waShort];
  if (!prov) throw new Error(`모르는 광역 약칭: ${waShort}`);
  if (!full.startsWith(waShort)) throw new Error(`이름 형식이 다름: ${full}`);
  const local = full.slice(waShort.length);
  const isProvince = local === "본청";
  const kind: Kind = isProvince ? prov.kind : (local.at(-1) as Kind);
  if (!["특별시", "광역시", "특별자치시", "도", "특별자치도", "시", "군", "구"].includes(kind)) {
    throw new Error(`유형을 알 수 없음: ${full}`);
  }
  const population = Number(r.pptn_num);
  if (!Number.isFinite(population) || population <= 0) throw new Error(`인구 없음: ${full}`);
  return {
    lafCd: String(r.laf_cd),
    name: isProvince ? prov.name : `${prov.name} ${local}`,
    shortName: isProvince ? waShort : local,
    level: isProvince ? "광역" : "기초",
    kind,
    provinceCd: String(r.wa_laf_cd),
    population,
  };
});
regions.sort((a, b) => a.lafCd.localeCompare(b.lafCd));

const provinces = regions.filter((r) => r.level === "광역").length;
if (provinces !== 17) throw new Error(`광역이 17곳이 아님: ${provinces}`);

const table: RegionTable = {
  generatedAt: new Date().toISOString().slice(0, 10),
  source: `지방재정365(행정안전부) 「주민1인당지방세부담액」(BJHJB) ${year}회계연도 자치단체 목록과 인구`,
  populationYear: year,
  regions,
};
writeFileSync(new URL("../data/regions.json", import.meta.url), JSON.stringify(table, null, 1) + "\n");
console.error(`data/regions.json: 광역 ${provinces}, 기초 ${regions.length - provinces}, 인구 기준 ${year}년`);
