import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  applyFilter,
  describeFilter,
  addTotals,
  groupSum,
  matchYears,
  notableChanges,
  sum,
  type BizChange,
  type Filter,
  type Funding,
  fundingMix,
  matchingOf,
  type GroupBy,
  type Scope,
  type Totals,
} from "../finance/analyze.js";
import { DATASETS } from "../lofin/datasets.js";
import { DATA_LIMITS, formatDiffEok, formatEok, formatPct, formatRate, formatYmd, sourceLine, table, UNAVAILABLE_PREFIX } from "../format.js";
import type { BizRow } from "../finance/data.js";
import type { ServerDeps } from "../mcp-server.js";
import { committeeScope, notice, noYearData, pickRegion, text } from "./common.js";

export const filterInputs = {
  scope: z
    .enum(["일반+특별", "일반회계", "전체"])
    .default("일반+특별")
    .describe("회계 범위. 기본은 일반회계+특별회계(기금 제외). '전체'는 기금까지 포함해 합계가 부풀 수 있음"),
  field: z.string().optional().describe("분야 이름 일부 또는 코드. 예: '사회복지', '080', '문화및관광'"),
  part: z.string().optional().describe("부문 이름 일부. 예: '노인', '보육', '주택'"),
  keywords: z
    .array(z.string())
    .optional()
    .describe("세부사업명에 들어간 단어(하나라도 포함). 띄어쓰기 무시. 예: ['청년'], ['주차', '공영주차']"),
  exclude: z.array(z.string()).optional().describe("세부사업명에서 제외할 단어"),
  departments: z
    .array(z.string())
    .optional()
    .describe(
      "부서 이름 일부(하나라도 포함). 상임위 소관을 부서로 지정할 때 씀. 서울시처럼 부서명이 '실국 과' 형태면 실국 이름('복지실', '시민건강국')으로 그 아래 과를 모두 잡음",
    ),
  funding: z
    .enum(["전체", "국비 포함", "시도비 포함", "자체만"])
    .default("전체")
    .describe("재원으로 거르기(기초자치단체 기준). '시도비 포함'은 시·도 보조가 들어간 사업, '자체만'은 국비·시도비 없이 구·시·군 재원만으로 하는 사업"),
};

export function toFilter(a: {
  scope: Scope;
  field?: string;
  part?: string;
  keywords?: string[];
  exclude?: string[];
  departments?: string[];
  funding?: Funding;
}): Filter {
  return { scope: a.scope, field: a.field, part: a.part, keywords: a.keywords, exclude: a.exclude, deptMatch: a.departments, funding: a.funding };
}

/** 회계 범위 밖(기금 등)에 조건에 맞는 사업이 있으면 알려 준다. 기금 사업을 놓치지 않게 */
export function outOfScopeLine(all: BizRow[], f: Filter, shown: BizRow[]): string | undefined {
  if (f.scope === "전체") return undefined;
  // 사업명·부서·분야로 좁혔을 때만 알린다(전체 조회에서 기금을 모두 늘어놓지 않게)
  if (!f.keywords?.length && !f.deptMatch?.length && !f.departments?.length && !f.field && !f.part) return undefined;
  const seen = new Set(shown);
  const extra = applyFilter(all, { ...f, scope: "전체" }).filter((r) => !seen.has(r));
  if (!extra.length) return undefined;
  const names = extra
    .slice(0, 5)
    .map((r) => `${r.bizName}(${r.acctName}, ${formatEok(r.budget)})`)
    .join(", ");
  return `참고: 회계 범위(${f.scope}) 밖에 조건에 맞는 사업이 ${extra.length}개 더 있습니다: ${names}${extra.length > 5 ? " 외" : ""}. 포함하려면 scope='전체'로 다시 조회하세요.`;
}

/** 재원 비율의 뜻과 한계 */
export function fundingNote(level: "광역" | "기초"): string {
  const kinds = level === "기초" ? "국비, 시도비, 자체(시군구비), 기타" : "국비, 자체(시도비), 기타";
  return `재원 열: 지방재정365 재원별 금액(${kinds})의 비율입니다. 재원 합계 기준이며, 일부 사업은 재원 합계가 최종예산과 다릅니다(재원 집계 기준 차이).`;
}

/** 부서로 범위를 좁혔을 때 실제로 잡힌 부서를 보여 준다. 의원이 소관 범위를 바로 고칠 수 있게. */
export function deptLine(f: Filter, rows: { deptName: string }[]): string | undefined {
  if (!f.deptMatch?.length && !f.departments?.length) return undefined;
  const names = [...new Set(rows.map((r) => r.deptName))].sort();
  if (!names.length) return "조회된 부서: 없음. 부서 이름을 확인하세요.";
  const shown = names.slice(0, 40).join(", ");
  return `조회된 부서(${names.length}곳): ${shown}${names.length > 40 ? " 외" : ""}. 소관과 다르면 departments를 고쳐 다시 조회하세요.`;
}

const MAX_TREND_YEARS = 10;

/** 연도별 추이. 조건(filter)에 맞는 사업의 해마다 합계 */
async function trendSection(deps: ServerDeps, region: { lafCd: string; name: string; level: "광역" | "기초" }, filter: Filter, from: number, to: number, mark?: number): Promise<string[]> {
  const start = Math.max(from, to - MAX_TREND_YEARS + 1);
  if (start > to) return ["", `추이: trend_from(${from})이 회계연도(${to})보다 늦습니다.`];
  const years = Array.from({ length: to - start + 1 }, (_, i) => start + i);
  const data = await Promise.all(years.map((y) => deps.finance.year(region.lafCd, y)));
  const out = ["", `### 연도별 추이 (${start}~${to})`];
  if (start > from) out.push("", `최대 ${MAX_TREND_YEARS}년만 보여 ${start}년부터 시작합니다.`);
  const rowsOut: string[][] = [];
  const points: { year: number; budget: number }[] = [];
  const missing: string[] = [];
  let prev: number | undefined;
  for (const [i, y] of years.entries()) {
    const d = data[i]!;
    if (d.kind !== "ok") {
      missing.push(`${y}년 ${d.kind === "unavailable" ? `${UNAVAILABLE_PREFIX} [UNCONFIRMED]` : "자료 없음 [NO_DATA]"} (${d.reason})`);
      rowsOut.push([String(y), "-", "-", "-", "-", "-"]);
      prev = undefined;
      continue;
    }
    const t = sum(applyFilter(d.rows, filter));
    points.push({ year: y, budget: t.budget });
    rowsOut.push([
      mark === y ? `**${y}** (기준)` : String(y),
      formatEok(t.budget),
      prev === undefined || (prev === 0 && t.budget === 0) ? "-" : formatRate(prev ? t.budget / prev - 1 : Infinity),
      String(t.count),
      fundingMix(t, region.level),
      formatYmd(d.asOf),
    ]);
    prev = t.budget;
  }
  out.push("", table(["연도", "대상 예산", "전년 대비", "사업 수", "재원", "기준일"], rowsOut));
  if (missing.length) out.push("", "**받지 못한 연도**", ...missing.map((m) => `- ${m}`));
  if (mark !== undefined) {
    const before = points.filter((p) => p.year < mark);
    const after = points.filter((p) => p.year >= mark);
    const avg = (ps: typeof points) => ps.reduce((s, p) => s + p.budget, 0) / ps.length;
    if (!before.length || !after.length) {
      out.push("", `${mark}년 전후를 비교하려면 그 전과 그 뒤 연도가 모두 있어야 합니다. trend_from을 ${mark - 3}처럼 더 이르게 주세요.`);
    } else {
      const a = avg(before);
      const b = avg(after);
      out.push(
        "",
        `${mark}년 전(${before.length}년) 연평균 ${formatEok(a)} → ${mark}년부터(${after.length}년) 연평균 ${formatEok(b)}` +
          (a > 0 ? ` (${formatRate(b / a - 1)})` : "") +
          ". 조례 때문에 늘었다고 단정할 수는 없습니다(같은 시기의 국·시비 사업, 사업명 변경, 물가 등이 섞임).",
      );
    }
  }
  out.push("", "추이는 해마다 같은 조건(사업명 낱말·부서·분야)으로 다시 거른 합계입니다. 사업명이나 부서 이름이 해마다 바뀌면 빠지거나 섞일 수 있습니다.");
  return out;
}

export function registerGetBudget(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "get_budget",
    {
      title: "세출예산 조회",
      description: [
        "자치단체의 한 해 세출예산을 분야·부문·부서·회계·세부사업별로 묶어 전년과 비교합니다.",
        "특정 주제나 사업(예: 고립·은둔 청년, 청년 월세)의 예산은 keywords=['고립', '은둔']처럼 세부사업명에 들어갈 낱말로 찾고 group_by='세부사업'으로 봅니다. 공식 자료이므로 같은 내용을 웹 검색으로 찾지 마세요.",
        "전년 대비 신규·급증(+50% 이상)·급감(-30% 이하)·전년에만 있던 세부사업(1억원 이상)도 함께 뽑습니다.",
        "금액은 최종예산(당초+추경 반영)이며 억원으로 표기합니다. 올해는 가장 최근 기준일(보통 어제) 자료입니다. 의회에 낸 예산안과 다음 회계연도 예산은 회계연도가 시작되기 전에는 나오지 않습니다.",
        "항목마다 재원 구성(국비·시도비·자체 비율)을 보여 주고, funding='시도비 포함'이나 '자체만'으로 거를 수 있습니다. 구 예산이 막힌 사업을 시·도비로 추진할 수 있는지 볼 때 씁니다.",
        "보조사업(국비·시도비가 든 사업)에 묶인 자체 재원(매칭 부담)도 함께 보여 줍니다.",
        "trend_from을 주면 연도별 추이를, mark_year(조례 시행 연도 등)를 더 주면 그 전후 연평균을 비교합니다. 조례가 예산으로 이어졌는지 볼 때 씁니다.",
        "한계: 확정된 금액만 있습니다. 집행부 원안 대비 의회의 삭감·증액, 당초예산과 추경의 구분, 동(洞) 단위 배분은 알 수 없습니다. 교육청 예산은 범위 밖입니다.",
        "변동은 '확인해 볼 만한 지점'으로만 제시하고 평가하지 마세요. 사업 코드가 바뀐 경우 신규/전년만으로 잘못 잡힐 수 있으니 단정하지 마세요.",
      ].join(" "),
      inputSchema: {
        region: z.string().describe("자치단체 이름 또는 코드. 예: '도봉구', '서울특별시'"),
        year: z.number().int().min(2016).optional().describe("회계연도. 생략하면 올해"),
        group_by: z.enum(["분야", "부문", "부서", "회계", "세부사업"]).default("분야"),
        committee: z.string().optional().describe("상임위 이름. 주면 그 위원회 소관 부서의 사업만. 예: '복지건설위원회', '행정기획'"),
        ...filterInputs,
        top: z.number().int().min(3).max(100).default(15).describe("표에 보일 최대 행 수. 나머지는 '그 밖'으로 합칩니다"),
        compare_prev: z.boolean().default(true).describe("전년과 비교할지"),
        trend_from: z
          .number()
          .int()
          .min(2016)
          .optional()
          .describe("이 연도부터 year까지 연도별 추이(최대 10년). 조례 시행 전후 예산 변화를 볼 때 시행 2~3년 전 연도를 줌"),
        mark_year: z
          .number()
          .int()
          .min(2016)
          .optional()
          .describe("추이에서 기준으로 삼을 연도(예: 조례 제정·시행 연도). 주면 그 전과 그 뒤(그해 포함)의 연평균을 비교"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const picked = pickRegion(deps.regions, args.region);
      if ("message" in picked) return notice(picked);
      const region = picked.region;
      const year = args.year ?? deps.finance.currentYear();
      const filter = toFilter(args);
      let committeeNote: string | undefined;
      if (args.committee) {
        const cs = committeeScope(deps.councils, region, args.committee, deps.law.hasKey);
        if ("message" in cs) return notice(cs);
        filter.departments = cs.departments;
        filter.fieldCodes = cs.fieldCodes;
        filter.label = cs.label;
        committeeNote = cs.note;
      }

      const [cur, prev] = await Promise.all([
        deps.finance.year(region.lafCd, year),
        args.compare_prev ? deps.finance.year(region.lafCd, year - 1) : Promise.resolve(undefined),
      ]);
      if (cur.kind !== "ok") return noYearData(`${region.name} ${year}년 세출예산`, cur);

      const rows = applyFilter(cur.rows, filter);
      const dl = deptLine(filter, rows);
      const oos = outOfScopeLine(cur.rows, filter, rows);
      const prevRows = prev?.kind === "ok" ? applyFilter(prev.rows, filter) : undefined;
      const out: string[] = [];
      out.push(`## ${region.name} ${year}년 세출예산 (${args.group_by}별)`);
      const life = deps.regions.lifecycle(region.lafCd, year);
      out.push("", `- 범위: ${describeFilter(filter)}`, `- 기준일: ${formatYmd(cur.asOf)}${life.capAt ? " (폐지 전 마지막 날)" : year === deps.finance.currentYear() ? " (회계연도 진행 중, 추경에 따라 바뀜)" : ""}`);
      if (life.note) out.push(`- 행정체제 개편: ${life.note}`);
      if (prev && prev.kind !== "ok") out.push(`- 전년(${year - 1}) 자료: ${prev.kind === "unavailable" ? UNAVAILABLE_PREFIX : "없음"} (${prev.reason})`);
      if (prev?.kind === "ok") out.push(`- 전년 기준일: ${formatYmd(prev.asOf)}`);

      if (rows.length === 0) {
        out.push("", "조건에 맞는 세부사업이 없습니다. 분야·키워드 표기를 바꿔 다시 조회해 보세요(사업명 기준 검색이라 표현이 다르면 빠질 수 있음).");
        if (oos) out.push(oos);
        if (dl) out.push(dl);
        out.push("", sourceLine(DATASETS.QWGJK.name, cur.asOf));
        return text(out.join("\n"));
      }

      const total = sum(rows);
      const groups = groupSum(rows, args.group_by as GroupBy);
      const prevGroups = prevRows ? groupSum(prevRows, args.group_by as GroupBy) : undefined;
      const sorted = [...groups].sort((a, b) => b[1].budget - a[1].budget);
      const shown = sorted.slice(0, args.top);
      const rest = sorted.slice(args.top);

      const header = ["항목", "예산", "구성비"];
      if (prevGroups) header.push("전년", "증감", "증감률");
      header.push("재원", "사업 수");
      const line = (name: string, t: Totals, p?: number) => {
        const b = t.budget;
        const r = [name, formatEok(b), formatPct(total.budget ? b / total.budget : NaN)];
        if (prevGroups) r.push(p === undefined ? "-" : formatEok(p), p === undefined ? "-" : formatDiffEok(b - p), p === undefined ? "신규" : formatRate(p ? b / p - 1 : b ? Infinity : 0));
        r.push(fundingMix(t, region.level), String(t.count));
        return r;
      };
      const body = shown.map(([k, t]) => line(k, t, prevGroups?.get(k)?.budget));
      if (rest.length) {
        const rp = prevGroups ? rest.reduce((s, [k]) => s + (prevGroups.get(k)?.budget ?? 0), 0) : undefined;
        body.push(line(`그 밖 ${rest.length}개`, addTotals(rest.map(([, t]) => t)), rp));
      }
      const prevTotal = prevRows ? sum(prevRows).budget : undefined;
      body.push(line("**합계**", total, prevTotal));
      out.push("", table(header, body));
      if (oos) out.push("", oos);

      // 재원 구성
      out.push(
        "",
        region.level === "기초"
          ? `재원: 국비 ${formatEok(total.natl)}, 시도비 ${formatEok(total.prov)}, 자체(시군구비) ${formatEok(total.local)}, 기타 ${formatEok(total.etc)}`
          : `재원: 국비 ${formatEok(total.natl)}, 자체(시도비) ${formatEok(total.prov + total.local)}, 기타 ${formatEok(total.etc)}`,
        fundingNote(region.level),
      );
      const m = matchingOf(rows, region.level);
      if (m.subsidyCount) {
        const ownName = region.level === "기초" ? "자체(시군구비)" : "자체(시도비)";
        const subName = region.level === "기초" ? "국비나 시도비가 든 보조사업" : "국비가 든 보조사업";
        out.push(
          `매칭 부담: ${subName} ${m.subsidyCount}개(예산 ${formatEok(m.subsidyBudget)})에 ${ownName} ${formatEok(m.matchOwn)}이 들어갑니다. 이 범위 ${ownName} ${formatEok(m.ownTotal)}의 ${formatPct(m.share)}입니다.`,
        );
      }

      if (args.trend_from !== undefined) out.push(...(await trendSection(deps, region, filter, args.trend_from, year, args.mark_year)));

      if (prevRows) {
        const changes = matchYears(rows, prevRows);
        const n = notableChanges(changes);
        const section = (title: string, list: BizChange[]) => {
          if (!list.length) return;
          out.push("", `**${title}**`, "");
          out.push(
            table(
              ["세부사업", "부서", `${year}`, `${year - 1}`, "증감률"],
              list.map((c) => [
                (c.cur ?? c.prev)!.bizName,
                (c.cur ?? c.prev)!.deptName,
                c.cur ? formatEok(c.cur.budget) : "-",
                c.prev ? formatEok(c.prev.budget) : "-",
                c.cur && c.prev ? formatRate(c.rate) : c.cur ? "신규" : "전년만",
              ]),
            ),
          );
        };
        out.push("", `### 전년 대비 눈에 띄는 세부사업 (1억원 이상, 확인해 볼 만한 지점)`);
        section("신규 편성", n.newBiz);
        section("급증 (+50% 이상)", n.surged);
        section("급감 (-30% 이하)", n.cut);
        section("전년에만 있던 사업", n.dropped);
        if (!n.newBiz.length && !n.surged.length && !n.cut.length && !n.dropped.length) out.push("", "기준에 해당하는 사업이 없습니다.");
        const byName = changes.filter((c) => c.match === "이름").length;
        out.push(
          "",
          `사업 매칭: 세부사업 코드가 같은 사업끼리 비교하고, 코드가 바뀐 사업 ${byName}개는 회계·부서·사업명이 같으면 같은 사업으로 봤습니다. ` +
            "그래도 '신규'나 '전년만'으로 잡힌 사업은 명칭·부서 변경일 수 있으니 집행부에 확인이 필요합니다.",
        );
      }

      out.push("", sourceLine(DATASETS.QWGJK.name, cur.asOf) + (prev?.kind === "ok" ? `, 전년 ${formatYmd(prev.asOf)} 기준` : ""));
      if (dl) out.push(dl);
      if (committeeNote) out.push(`대응표 근거: ${committeeNote}`);
      out.push(`금액: 최종예산(당초예산에 추경 반영), 억원. ${DATA_LIMITS}`);
      return text(out.join("\n"));
    },
  );
}
