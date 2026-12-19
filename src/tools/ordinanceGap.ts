import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { describeFilter } from "../finance/analyze.js";
import { DATA_LIMITS, formatPct, formatYmd, SOURCE_NAME, table, UNAVAILABLE_PREFIX } from "../format.js";
import { formatYmd8 } from "../law/committee.js";
import { ordinanceGap } from "../law/gap.js";
import { DATASETS } from "../lofin/datasets.js";
import type { ServerDeps } from "../mcp-server.js";
import { mapLimit, text } from "./common.js";
import { type RegionStat, selectTargets, statOf } from "./compareRegions.js";
import { filterInputs, toFilter } from "./getBudget.js";

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

export function registerOrdinanceGap(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "ordinance_gap",
    {
      title: "조례 유무 비교",
      description: [
        "비교 대상 자치단체 중 같은 취지의 조례(이름 기준)가 있는 곳과 없는 곳을 나누고, 원하면 관련 예산 비중을 조례 유무별로 함께 보여 줍니다.",
        "query는 조례 이름에 들어갈 말입니다(예: '청년 기본 조례', '1인가구', '고독사'). 띄어쓰기와 상관없이 낱말이 모두 들어간 이름을 찾습니다.",
        "같은 취지라도 자치단체마다 이름이 달라(예: '고립ㆍ은둔청년 지원', '은둔형 외톨이 지원', '사회적 고립청년 지원') 한 검색어로는 많이 놓칩니다. alt_queries에 다른 이름을 2~4개 넣어 함께 찾으세요(짧은 핵심 낱말이 잘 걸림). 결과의 조례명을 보고 취지가 다른 것은 빼고 전하세요.",
        "이름 검색이라 '찾지 못함'은 '조례가 없다'가 아닙니다. '이름 검색에서 찾지 못함'으로 전하세요.",
        "예산은 keywords·field·part·departments를 주면 compare_regions와 같은 방식으로 계산합니다. 조례 유무와 예산의 차이는 상관관계일 뿐 조례 때문이라고 말하지 마세요.",
        "비교 대상은 compare_regions와 같습니다(base+group 또는 regions). 한 자치단체의 조례를 찾거나 본문 낱말로 찾을 때는 search_ordinance를 씁니다.",
      ].join(" "),
      inputSchema: {
        query: z.string().min(1).describe("조례 이름 검색어. 예: '고립 은둔 청년', '고독사 예방'"),
        alt_queries: z
          .array(z.string().min(1))
          .max(4)
          .optional()
          .describe("같은 취지 조례의 다른 이름 검색어(합쳐서 봄). 예: ['은둔형 외톨이', '고립 청년']"),
        kind: z.enum(["조례", "규칙"]).default("조례"),
        base: z.string().optional().describe("기준 자치단체. 예: '도봉구'"),
        regions: z.array(z.string()).max(30).optional(),
        group: z.enum(["peers", "province_all"]).default("province_all").describe("base 기준 비교 묶음. 기본은 같은 광역의 모든 기초(예: 서울 25개 구)"),
        peer_count: z.number().int().min(1).max(16).default(5),
        year: z.number().int().min(2016).optional().describe("예산 회계연도. 생략하면 올해"),
        ...filterInputs,
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const sel = selectTargets(deps, args);
      if ("message" in sel) return text(sel.message, true);
      const { base, targets, basis, caution } = sel;

      if (!deps.law.hasKey) {
        return text(
          [
            `${UNAVAILABLE_PREFIX} [UNCONFIRMED]: '${args.query}' 조례 유무.`,
            "이 서버에 법령정보센터 인증키(LAW_OC)가 설정되지 않아 조례를 검색하지 못했습니다. 예산 비교는 compare_regions로 할 수 있습니다.",
            "법제처 공식 MCP(https://www.law.go.kr/lawmcp)나 korean-law 커넥터가 있으면 자치단체별 조례를 직접 찾아볼 수 있습니다.",
          ].join("\n"),
        );
      }

      const queries = [...new Set([args.query, ...(args.alt_queries ?? [])].map((q) => q.trim()).filter(Boolean))];
      const qLabel = queries.map((q) => `'${q}'`).join(", ");
      const g = await ordinanceGap(deps.law, queries, targets, args.kind);
      if (g.kind === "unavailable") {
        return text(`${UNAVAILABLE_PREFIX} [UNCONFIRMED]: ${qLabel} 조례 유무. ${g.reason}.`);
      }
      const gap = g.value;

      const filter = toFilter(args);
      const wantBudget = Boolean(filter.keywords?.length || filter.field || filter.part || filter.deptMatch?.length);
      const year = args.year ?? deps.finance.currentYear();
      const stats = new Map<string, RegionStat>();
      if (wantBudget) {
        const list = await mapLimit(targets, 6, async (region) => {
          const [cur, prev] = await Promise.all([deps.finance.year(region.lafCd, year), deps.finance.year(region.lafCd, year - 1)]);
          return statOf(region, cur, prev, filter);
        });
        for (const s of list) stats.set(s.region.lafCd, s);
      }

      const order = { 있음: 0, "찾지 못함": 1, "확인하지 못함": 2 } as const;
      const rows = [...targets].sort((a, b) => {
        const d = order[gap.byRegion.get(a.lafCd)!.kind] - order[gap.byRegion.get(b.lafCd)!.kind];
        return d || a.name.localeCompare(b.name, "ko");
      });

      const out: string[] = [`## ${qLabel} ${args.kind} 유무: ${basis}`, ""];
      const head = ["자치단체", "조례", "시행일"];
      if (wantBudget) head.push("관련 예산 비중", "주민 1인당");
      out.push(
        table(
          head,
          rows.map((r) => {
            const st = gap.byRegion.get(r.lafCd)!;
            const name = base && r.lafCd === base.lafCd ? `**${r.name}**` : r.name;
            const cells =
              st.kind === "있음"
                ? [name, st.items.map((i) => `「${i.name}」`).join("<br>"), st.items.map((i) => formatYmd8(i.effective)).join("<br>")]
                : [name, st.kind === "찾지 못함" ? "이름 검색에서 찾지 못함" : UNAVAILABLE_PREFIX, "-"];
            if (wantBudget) {
              const s = stats.get(r.lafCd);
              cells.push(
                s?.status === "ok" ? formatPct(s.share) : UNAVAILABLE_PREFIX,
                s?.status === "ok" ? `${Math.round(s.perCapita).toLocaleString("ko-KR")}원` : "-",
              );
            }
            return cells;
          }),
        ),
      );

      const has = targets.filter((r) => gap.byRegion.get(r.lafCd)!.kind === "있음");
      const not = targets.filter((r) => gap.byRegion.get(r.lafCd)!.kind === "찾지 못함");
      const unk = targets.length - has.length - not.length;
      const summary = [`${targets.length}곳 중 조례 이름 검색에서 찾은 곳 ${has.length}곳, 찾지 못한 곳 ${not.length}곳${unk ? `, 확인하지 못한 곳 ${unk}곳` : ""}입니다.`];
      if (wantBudget) {
        const share = (rs: typeof targets) =>
          rs.map((r) => stats.get(r.lafCd)).filter((s): s is RegionStat => s?.status === "ok").map((s) => s.share);
        const a = share(has);
        const b = share(not);
        if (a.length && b.length) {
          summary.push(`관련 예산 비중 중앙값은 조례가 있는 곳 ${formatPct(median(a))}, 찾지 못한 곳 ${formatPct(median(b))}입니다(상관관계이며 조례의 효과로 해석할 수 없음).`);
        }
      }
      out.push("", summary.join(" "));

      out.push(
        "",
        `검색: ${gap.searches.map((s) => `'${s.query}' ${s.total}건`).join(", ")} (${args.kind}, 현행${gap.org ? ", 비교 대상 광역 안에서" : ", 전국"}).`,
        `주의: 국가법령정보센터 자치법규 **이름** 검색입니다. 같은 취지라도 이름이 다르거나 다른 조례의 일부 조항으로 들어 있으면 '찾지 못함'에 들어갑니다. 반대로 낱말만 겹치고 취지가 다른 조례가 '있음'에 섞일 수 있으니 조례명을 확인하세요. 의회 운영 관련 자치법규는 뺐습니다.`,
      );
      for (const s of gap.searches.filter((x) => x.fetched < x.total))
        out.push(`주의: '${s.query}' 검색 결과 ${s.total}건 중 ${s.fetched}건만 받았습니다. 검색어를 좁히면 정확해집니다.`);
      if (wantBudget) {
        out.push(`예산 범위: ${describeFilter(filter)}. 세부사업명·분야 기준이라 조례 사업과 정확히 같지 않습니다.`);
        if (caution) out.push(`주의: ${caution}`);
      }
      const asOfs = [...stats.values()].filter((s) => s.status === "ok").map((s) => s.asOf!).sort();
      out.push(
        "",
        `출처: 국가법령정보센터(법제처) 자치법규 검색${wantBudget ? `, ${SOURCE_NAME} 「${DATASETS.QWGJK.name}」 ${year}년${asOfs.length ? ` ${formatYmd(asOfs.at(-1)!)} 기준` : ""}` : ""}.`,
      );
      if (wantBudget) out.push(`금액: 최종예산(당초예산에 추경 반영). ${DATA_LIMITS}`);
      return text(out.join("\n"));
    },
  );
}
