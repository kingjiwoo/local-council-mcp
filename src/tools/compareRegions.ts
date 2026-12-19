import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { applyFilter, describeFilter, fundingMix, inScope, matchingOf, ownOf, sum } from "../finance/analyze.js";
import type { YearData } from "../finance/data.js";
import { DATASETS } from "../lofin/datasets.js";
import type { Region } from "../regions/types.js";
import { DATA_LIMITS, EMPTY_PREFIX, formatEok, josa, formatPct, formatRate, formatYmd, SOURCE_NAME, table, UNAVAILABLE_PREFIX } from "../format.js";
import type { ServerDeps } from "../mcp-server.js";
import { mapLimit, notice, pickRegion, text } from "./common.js";
import { filterInputs, toFilter } from "./getBudget.js";

export interface RegionStat {
  region: Region;
  status: "ok" | "empty" | "unavailable";
  reason?: string;
  asOf?: string;
  target: number;
  total: number;
  share: number;
  perCapita: number;
  prevTarget?: number;
  rate?: number;
  count: number;
  /** 대상 사업의 시도비 합계와 재원 합계 */
  prov: number;
  fundTotal: number;
  /** 재원 구성 한 줄 */
  mix: string;
  /** 시도비가 들어간 대상 사업(시도비 많은 순) */
  provBiz: { name: string; dept: string; budget: number; prov: number; mix: string }[];
  /** 대상 사업의 국비 합계, 자체 재원 합계 */
  natl: number;
  own: number;
  /** 보조사업에 들어간 자체 재원(매칭)과 그 비중 */
  matchOwn: number;
  matchShare: number;
  /** 국비가 들어간 대상 사업(국비 많은 순) */
  natlBiz: { name: string; dept: string; budget: number; natl: number; mix: string }[];
}

const SORT_KEYS = ["비중", "금액", "1인당", "증감률", "시도비 비율", "국비 비율", "시도비 1인당", "매칭 비중"] as const;

/** 재원 합계 중 시도비 비율 */
export function provShare(s: Pick<RegionStat, "prov" | "fundTotal">): number {
  return s.fundTotal > 0 ? s.prov / s.fundTotal : NaN;
}

/** 재원 합계 중 국비 비율 */
export function natlShare(s: Pick<RegionStat, "natl" | "fundTotal">): number {
  return s.fundTotal > 0 ? s.natl / s.fundTotal : NaN;
}

const won = (n: number) => (Number.isFinite(n) ? `${Math.round(n).toLocaleString("ko-KR")}원` : "인구 미확인");
/** 인구가 없으면(새로 생긴 자치단체) NaN */
const perPerson = (amount: number, population: number | null) => (population ? amount / population : NaN);

export function registerCompareRegions(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "compare_regions",
    {
      title: "자치단체 비교",
      description: [
        "여러 자치단체의 같은 분야·부문·사업 예산을 나란히 비교합니다. 금액, 전체 예산 중 비중, 주민 1인당 금액, 전년 대비 증감률과 순위를 표로 돌려줍니다.",
        "비교 대상은 regions로 직접 주거나, base를 주고 group으로 고릅니다: 'peers'(인구가 비슷한 유사 자치단체, 기본), 'province_all'(같은 광역의 모든 기초, 예: 서울 25개 구).",
        "주제(청년, 돌봄, 주차 등)는 keywords로 세부사업명을 검색합니다. 사업명 기준이라 이름이 다른 사업은 빠지거나 섞일 수 있으니 결과에 그 한계를 밝히세요.",
        "기초자치단체끼리 비교하면 시도비 금액·비율과, 같은 주제 사업에 시도비를 받은 곳의 사업 목록(선례)도 보여 줍니다. 구 예산이 막힌 사업을 시·도비로 요청할 근거를 찾을 때 keywords와 함께 씁니다. precedent='국비'면 국비를 받은 사업 목록을 보여 줍니다.",
        "view='재원'은 국비·시도비·주민 1인당 시도비·자체 재원과 매칭 부담(국비·시도비 보조사업에 묶인 자체 재원의 비중)을 나란히 봅니다. 시의원이 자치구별 시비 배분을 비교하거나, 구의원이 보조사업 매칭 때문에 자체 사업 여력이 얼마나 줄었는지 볼 때 씁니다.",
        "광역과 기초를 섞어 비교하지 마세요. 순위는 사실로만 전하고 우열을 평가하지 마세요.",
        DATA_LIMITS,
      ].join(" "),
      inputSchema: {
        base: z.string().optional().describe("기준 자치단체. 예: '도봉구'. 표에서 굵게 표시"),
        regions: z.array(z.string()).max(30).optional().describe("비교할 자치단체를 직접 지정. 주면 group은 무시"),
        group: z.enum(["peers", "province_all"]).default("peers").describe("base 기준 비교 묶음"),
        peer_count: z.number().int().min(1).max(16).default(5),
        year: z.number().int().min(2016).optional().describe("회계연도. 생략하면 올해"),
        ...filterInputs,
        sort_by: z.enum(SORT_KEYS).default("비중"),
        view: z.enum(["기본", "재원"]).default("기본").describe("표 모양. '재원'은 국비·시도비·1인당 시도비·자체·매칭 부담 열"),
        precedent: z.enum(["시도비", "국비"]).default("시도비").describe("선례 목록에 보일 재원"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      // 1) 비교 대상 정하기
      const sel = selectTargets(deps, args);
      if ("message" in sel) return notice(sel);
      const { base, targets, basis, caution } = sel;

      // 2) 자료 받기
      const year = args.year ?? deps.finance.currentYear();
      const filter = toFilter(args);
      const stats = await mapLimit(targets, 6, async (region): Promise<RegionStat> => {
        const [cur, prev] = await Promise.all([deps.finance.year(region.lafCd, year), deps.finance.year(region.lafCd, year - 1)]);
        return statOf(region, cur, prev, filter);
      });

      // 3) 표
      const ok = stats.filter((s) => s.status === "ok");
      const failed = stats.filter((s) => s.status !== "ok");
      const key = (s: RegionStat): number => {
        const v =
          args.sort_by === "금액"
            ? s.target
            : args.sort_by === "1인당"
              ? s.perCapita
              : args.sort_by === "증감률"
                ? s.rate
                : args.sort_by === "시도비 비율"
                  ? provShare(s)
                  : args.sort_by === "국비 비율"
                    ? natlShare(s)
                    : args.sort_by === "시도비 1인당"
                      ? perPerson(s.prov, s.region.population)
                      : args.sort_by === "매칭 비중"
                        ? s.matchShare
                        : s.share;
        return v === undefined || Number.isNaN(v) ? -Infinity : v;
      };
      const locals = ok.length > 0 && ok.every((s) => s.region.level === "기초");
      ok.sort((a, b) => key(b) - key(a));

      const out: string[] = [];
      const title = describeFilter(filter);
      out.push(`## ${year}년 자치단체 비교: ${title}`);
      out.push("", `- 비교 대상: ${basis}`, `- 정렬: ${args.sort_by} 높은 순`);
      const asOfs = [...new Set(ok.map((s) => s.asOf!))].sort();
      if (asOfs.length) out.push(`- 기준일: ${asOfs.length === 1 ? formatYmd(asOfs[0]!) : `${formatYmd(asOfs[0]!)} ~ ${formatYmd(asOfs.at(-1)!)}`}`);
      const reorg = ok.map((s) => deps.regions.lifecycle(s.region.lafCd, year).note).filter((n): n is string => !!n);
      if (reorg.length) out.push(`- 행정체제 개편: ${[...new Set(reorg)].join(" ")} 개편된 곳은 그해 금액이 반년분이거나 전년과 범위가 달라 비중·증감을 그대로 견주기 어렵습니다.`);

      if (ok.length && args.view === "재원") {
        const ownName = locals ? "자체(시군구비)" : "자체";
        out.push(
          "",
          table(
            ["순위", "자치단체", "대상 예산", "국비", ...(locals ? ["시도비", "주민 1인당 시도비"] : []), ownName, "보조사업 매칭", "매칭 비중", "재원"],
            ok.map((s, i) => [
              String(i + 1),
              base && s.region.lafCd === base.lafCd ? `**${s.region.name}**` : s.region.name,
              formatEok(s.target),
              formatEok(s.natl),
              ...(locals ? [formatEok(s.prov), won(perPerson(s.prov, s.region.population))] : []),
              formatEok(s.own),
              formatEok(s.matchOwn),
              formatPct(s.matchShare),
              s.mix,
            ]),
          ),
        );
        const b = base ? ok.findIndex((s) => s.region.lafCd === base!.lafCd) : -1;
        if (b >= 0) out.push("", `${josa(base!.name, "은", "는")} ${args.sort_by} 기준 ${ok.length}곳 중 ${b + 1}위입니다.`);
        out.push(
          "",
          locals
            ? "매칭 비중 = 국비나 시도비가 든 보조사업에 들어간 자체(시군구비) ÷ 대상 사업의 자체 재원 전체. 높을수록 자체 재원이 보조사업 매칭에 묶여 있다는 뜻입니다(재원 합계 기준)."
            : "매칭 비중 = 국비가 든 보조사업에 들어간 자체 재원 ÷ 대상 사업의 자체 재원 전체(재원 합계 기준).",
        );
      } else if (ok.length) {
        out.push(
          "",
          table(
            ["순위", "자치단체", "대상 예산", "전체 예산", "비중", "주민 1인당", "전년 대비", ...(locals ? ["시도비", "재원"] : []), "사업 수"],
            ok.map((s, i) => {
              const name = base && s.region.lafCd === base.lafCd ? `**${s.region.name}**` : s.region.name;
              return [
                String(i + 1),
                name,
                formatEok(s.target),
                formatEok(s.total),
                formatPct(s.share),
                won(s.perCapita),
                s.rate === undefined ? "-" : formatRate(s.rate),
                ...(locals ? [formatEok(s.prov), s.mix] : []),
                String(s.count),
              ];
            }),
          ),
        );
        const shares = ok.map((s) => s.share).sort((a, b) => a - b);
        const median = shares.length % 2 ? shares[(shares.length - 1) / 2]! : (shares[shares.length / 2 - 1]! + shares[shares.length / 2]!) / 2;
        const b = base ? ok.findIndex((s) => s.region.lafCd === base!.lafCd) : -1;
        const summary = [`비교 대상 ${ok.length}곳의 비중 중앙값은 ${formatPct(median)}입니다.`];
        if (b >= 0) summary.push(`${josa(base!.name, "은", "는")} ${args.sort_by} 기준 ${ok.length}곳 중 ${b + 1}위입니다.`);
        out.push("", summary.join(" "));
      }
      if (args.precedent === "국비") {
        const withNatl = ok.filter((s) => s.natlBiz.length);
        const biz = withNatl.flatMap((s) => s.natlBiz.map((b) => ({ ...b, region: s.region }))).sort((a, b) => b.natl - a.natl);
        out.push("", "### 국비를 받은 대상 사업 (선례)", "");
        if (!biz.length) out.push("비교 대상 중 조건에 맞는 사업에 국비가 들어간 곳이 없습니다(사업명 기준 검색이라 이름이 다른 사업은 빠졌을 수 있음).");
        else {
          out.push(
            `비교 대상 ${ok.length}곳 중 ${withNatl.length}곳이 조건에 맞는 사업에 국비를 받았습니다.`,
            "",
            table(
              ["자치단체", "세부사업", "부서", "예산", "국비", "재원"],
              biz.slice(0, 20).map((b) => [b.region.name, b.name, b.dept, formatEok(b.budget), formatEok(b.natl), b.mix]),
            ),
          );
          if (biz.length > 20) out.push("", `${biz.length}건 중 국비 많은 20건만 보였습니다.`);
          if (base && !withNatl.some((s) => s.region.lafCd === base.lafCd)) out.push("", `${josa(base.name, "은", "는")} 조건에 맞는 사업에 국비가 들어간 것이 없습니다.`);
          out.push(
            "",
            "국비는 중앙부처의 국고보조사업(공모, 지정 등)으로 들어옵니다. 어떤 부처 사업인지와 기준보조율은 find_funding_basis(국고보조 기준보조율)와 해당 부처 공모 안내로 확인하세요.",
          );
        }
      } else if (locals) {
        const withProv = ok.filter((s) => s.provBiz.length);
        const biz = withProv
          .flatMap((s) => s.provBiz.map((b) => ({ ...b, region: s.region })))
          .sort((a, b) => b.prov - a.prov);
        out.push("", "### 시도비를 받은 대상 사업 (선례)", "");
        if (!biz.length) {
          out.push("비교 대상 중 조건에 맞는 사업에 시도비가 들어간 곳이 없습니다(사업명 기준 검색이라 이름이 다른 사업은 빠졌을 수 있음).");
        } else {
          out.push(
            `비교 대상 ${ok.length}곳 중 ${withProv.length}곳이 조건에 맞는 사업에 시도비를 받았습니다.`,
            "",
            table(
              ["자치단체", "세부사업", "부서", "예산", "시도비", "재원"],
              biz.slice(0, 20).map((b) => [b.region.name, b.name, b.dept, formatEok(b.budget), formatEok(b.prov), b.mix]),
            ),
          );
          if (biz.length > 20) out.push("", `${biz.length}건 중 시도비 많은 20건만 보였습니다.`);
          if (base && !withProv.some((s) => s.region.lafCd === base.lafCd)) {
            out.push("", `${josa(base.name, "은", "는")} 조건에 맞는 사업에 시도비가 들어간 것이 없습니다.`);
          }
          out.push(
            "",
            "같은 이름의 사업이라도 시도비는 광역의 보조사업(공모, 시범, 전체 자치구 대상 등)에 따라 들어가므로, 어떤 광역 사업·조례로 받았는지는 광역 예산(get_budget(region=광역, keywords=…))과 광역 조례로 확인하세요.",
          );
        }
      }

      if (failed.length) {
        out.push(
          "",
          "**자료를 받지 못한 곳**",
          ...failed.map((s) => `- ${s.region.name}: ${s.status === "unavailable" ? `${UNAVAILABLE_PREFIX} [UNCONFIRMED]` : `${EMPTY_PREFIX} [NO_DATA]`} (${s.reason})`),
        );
      }

      out.push("", "용어: 대상 예산=조건에 맞는 세부사업의 최종예산 합계, 전체 예산=같은 회계 범위의 전체 세출, 비중=대상÷전체, 주민 1인당=대상÷인구.");
      if (filter.keywords?.length) out.push("주의: 주제는 세부사업명 검색으로 모았습니다. 같은 성격이라도 사업명에 검색어가 없으면 빠지고, 검색어가 들어간 다른 성격의 사업이 섞일 수 있습니다.");
      if (caution) out.push(`주의: ${caution}`);
      out.push(
        "",
        `출처: ${SOURCE_NAME} 「${DATASETS.QWGJK.name}」${asOfs.length ? `, ${formatYmd(asOfs.at(-1)!)} 기준` : ""}. 인구: ${deps.regions.table.source}.`,
        `금액: 최종예산(당초예산에 추경 반영), 억원. ${DATA_LIMITS}`,
      );
      return text(out.join("\n"));
    },
  );
}

export function statOf(region: Region, cur: YearData, prev: YearData, filter: ReturnType<typeof toFilter>): RegionStat {
  const base = { region, target: 0, total: 0, share: NaN, perCapita: NaN, count: 0, prov: 0, fundTotal: 0, mix: "-", provBiz: [], natl: 0, own: 0, matchOwn: 0, matchShare: NaN, natlBiz: [] };
  if (cur.kind !== "ok") return { ...base, status: cur.kind, reason: cur.reason };
  const rows = applyFilter(cur.rows, filter);
  const t = sum(rows);
  const target = t.budget;
  const total = sum(cur.rows.filter((r) => inScope(r.acctType, filter.scope))).budget;
  const prevTarget = prev.kind === "ok" ? sum(applyFilter(prev.rows, filter)).budget : undefined;
  const m = matchingOf(rows, region.level);
  return {
    region,
    status: "ok",
    asOf: cur.asOf,
    target,
    total,
    share: total ? target / total : NaN,
    perCapita: perPerson(target, region.population),
    prevTarget,
    rate: prevTarget === undefined ? undefined : prevTarget === 0 ? (target === 0 ? 0 : Infinity) : target / prevTarget - 1,
    count: rows.length,
    prov: t.prov,
    fundTotal: t.natl + t.prov + t.local + t.etc,
    mix: fundingMix(t, region.level),
    provBiz: rows
      .filter((r) => r.prov > 0)
      .sort((a, b) => b.prov - a.prov)
      .map((r) => ({ name: r.bizName, dept: r.deptName, budget: r.budget, prov: r.prov, mix: fundingMix(r, region.level) })),
    natl: t.natl,
    own: ownOf(t, region.level),
    matchOwn: m.matchOwn,
    matchShare: m.share,
    natlBiz: rows
      .filter((r) => r.natl > 0)
      .sort((a, b) => b.natl - a.natl)
      .map((r) => ({ name: r.bizName, dept: r.deptName, budget: r.budget, natl: r.natl, mix: fundingMix(r, region.level) })),
  };
}

/** base·regions·group으로 비교 대상을 정한다(compare_regions, ordinance_gap 공용) */
export function selectTargets(
  deps: ServerDeps,
  args: { base?: string; regions?: string[]; group: "peers" | "province_all"; peer_count: number },
): { base?: Region; targets: Region[]; basis: string; caution?: string } | { message: string } {
  let base: Region | undefined;
  if (args.base) {
    const p = pickRegion(deps.regions, args.base);
    if ("message" in p) return p;
    base = p.region;
  }
  let targets: Region[];
  let basis: string;
  let caution: string | undefined;
  if (args.regions?.length) {
    targets = [];
    for (const q of args.regions) {
      const p = pickRegion(deps.regions, q);
      if ("message" in p) return p;
      targets.push(p.region);
    }
    if (base && !targets.some((t) => t.lafCd === base!.lafCd)) targets.unshift(base);
    basis = "지정한 자치단체";
  } else if (base) {
    if (args.group === "province_all") {
      if (base.level === "광역") {
        targets = deps.regions.all.filter((r) => r.level === "광역");
        basis = "전국 광역자치단체 17곳";
      } else {
        targets = deps.regions.localsOf(base.provinceCd);
        basis = `${deps.regions.get(base.provinceCd)?.name ?? ""}의 모든 기초자치단체 ${targets.length}곳`;
      }
    } else {
      const g = deps.regions.peers(base, args.peer_count);
      targets = [base, ...g.peers.map((p) => p.region)];
      basis = g.basis;
      caution = g.caution;
    }
  } else {
    return { message: "base 또는 regions 중 하나는 있어야 합니다." };
  }
  targets = [...new Map(targets.map((t) => [t.lafCd, t])).values()];
  const levels = new Set(targets.map((t) => t.level));
  if (levels.size > 1) caution = (caution ? caution + " " : "") + "광역과 기초가 섞여 있어 규모와 비중을 그대로 비교하기 어렵습니다.";
  if (targets.some((t) => t.level === "광역") && !caution) caution = deps.regions.peers(targets[0]!, 1).caution;
  return { base, targets, basis, caution };
}
