/**
 * 국가법령정보센터 기초자치단체 기관코드(행정표준코드)를 찾아 data/law-orgs.json을 만든다.
 * 사용: node --env-file=.env --import tsx scripts/gen-law-orgs.ts
 *
 * 법령-자치법규 연계 목록(lawSearch.do?target=lnkOrg&org=기관코드)은 기초 기관코드를 받아야 하는데,
 * 기관코드표가 따로 없어 3000000~5999999를 10000 간격으로 불러 보고 나온 조례 이름의 앞머리로 자치단체를 맞춘다.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { RegionTable } from "../src/regions/types.js";

const oc = process.env.LAW_OC;
if (!oc) throw new Error("LAW_OC가 필요합니다.");
const table = JSON.parse(readFileSync(new URL("../data/regions.json", import.meta.url), "utf8")) as RegionTable;
const squash = (s: string) => s.replace(/\s+/g, "");
const locals = table.regions.filter((r) => r.level === "기초");

async function names(org: string): Promise<string[]> {
  const url = `https://www.law.go.kr/DRF/lawSearch.do?OC=${oc}&target=lnkOrg&type=XML&display=20&org=${org}`;
  for (let i = 0; i < 3; i++) {
    try {
      const t = await (await fetch(url, { signal: AbortSignal.timeout(20_000) })).text();
      return [...t.matchAll(/<자치법규명><!\[CDATA\[(.*?)\]\]>/g)].map((m) => squash(m[1]!));
    } catch {
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
  return [];
}

const codes = Array.from({ length: 300 }, (_, i) => String(3_000_000 + i * 10_000));
const map: Record<string, string> = {};
let next = 0;
await Promise.all(
  Array.from({ length: 6 }, async () => {
    while (next < codes.length) {
      const org = codes[next++]!;
      const ns = await names(org);
      if (!ns.length) continue;
      // 조례 이름의 앞머리: '서울특별시 도봉구 …', '도봉구 …', '여주시 …', '경기여주 …', '청주 …'
      const votes = new Map<string, number>();
      for (const n of ns) {
        let pick: { cd: string; len: number }[] = [];
        for (const r of locals) {
          const local = r.name.split(" ").slice(1).join("");
          const stem = local.replace(/(시|군|구)$/, "");
          const prov = r.name.split(" ")[0]!;
          const provShort = prov.slice(0, 2);
          const cands = [squash(r.name), squash(`전남광주통합특별시${local}`), squash(`${provShort}${stem}`), local];
          if (stem.length >= 2) cands.push(stem);
          const len = Math.max(0, ...cands.filter((c) => n.startsWith(c)).map((c) => c.length));
          if (len) pick.push({ cd: r.lafCd, len });
        }
        const top = Math.max(0, ...pick.map((p) => p.len));
        pick = pick.filter((p) => p.len === top);
        if (pick.length === 1) votes.set(pick[0]!.cd, (votes.get(pick[0]!.cd) ?? 0) + 1);
      }
      const best = [...votes].sort((a, b) => b[1] - a[1])[0];
      if (best && best[1] >= Math.ceil(ns.length / 2)) {
        if (map[best[0]]) console.error(`겹침: ${best[0]} ${map[best[0]]} / ${org}`);
        else map[best[0]] = org;
      } else console.error(`맞추지 못함: ${org} ${ns[0]}`);
    }
  }),
);
const missing = locals.filter((r) => !map[r.lafCd]).map((r) => r.name);
writeFileSync(
  new URL("../data/law-orgs.json", import.meta.url),
  JSON.stringify(
    { generatedAt: new Date().toISOString().slice(0, 10), source: "국가법령정보센터 lawSearch.do target=lnkOrg", locals: Object.fromEntries(Object.entries(map).sort()), missing },
    null,
    1,
  ) + "\n",
);
console.log(`기초 ${locals.length}곳 중 ${Object.keys(map).length}곳, 못 찾음 ${missing.length}: ${missing.join(", ")}`);
