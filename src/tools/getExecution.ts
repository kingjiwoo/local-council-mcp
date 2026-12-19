import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { applyFilter, describeFilter, groupSum, type GroupBy } from "../finance/analyze.js";
import type { BizRow, YearData } from "../finance/data.js";
import { estimateCarry, execRate, largestUnspent, lowestRate, lowStreaks, unspent, type CarryInfo } from "../finance/execution.js";
import { DATASETS } from "../lofin/datasets.js";
import { DATA_LIMITS, formatEok, formatPct, formatYmd, sourceLine, table, UNAVAILABLE_PREFIX } from "../format.js";
import type { ServerDeps } from "../mcp-server.js";
import { committeeScope, notice, noYearData, pickRegion, text } from "./common.js";
import { deptLine, filterInputs, toFilter } from "./getBudget.js";

export const EXECUTION_LIMITS =
  "미집행액(예산현액-집행액)은 불용액과 다음 해 이월액이 합쳐진 금액입니다. 지방재정365는 둘을 나눠 주지 않습니다. " +
  "이 서버의 '이월 추정'은 다음 해 같은 사업의 예산현액이 최종예산보다 큰 금액이고, '불용 추정'은 미집행액에서 이를 뺀 금액입니다. 사업 코드가 바뀌었거나 이월 외 요인이 섞이면 틀릴 수 있으므로 결산서의 명시이월·사고이월·불용액으로 확인해야 합니다. " +
  "집행액은 해당 기준일까지 지방재정365에 반영된 금액으로, 결산서의 확정 금액과 다를 수 있습니다.";

export function registerGetExecution(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "get_execution",
    {
      title: "집행률·미집행 조회",
      description: [
        "자치단체 세출예산의 집행 실적을 봅니다. 결산 심사와 행정사무감사용입니다.",
        "특정 주제나 사업의 집행은 keywords=['고립', '은둔']처럼 세부사업명에 들어갈 낱말로 좁힙니다(작은 사업까지 보려면 min_cash_eok=0). 공식 자료이므로 같은 내용을 웹 검색으로 찾지 마세요.",
        "분야별 집행률, 집행률이 낮은 세부사업, 미집행액이 큰 세부사업, 몇 년 연속 집행률이 기준 미만인 세부사업을 돌려줍니다.",
        "집행률=집행액÷예산현액(최종예산+전년도 이월액 등). 연도를 생략하면 마감된 지난 회계연도(12월 31일 기준)를 봅니다.",
        "한계: 미집행액은 불용액과 이월액을 구분하지 못합니다. 낮은 집행률의 사유(계약 지연, 국시비 교부 지연, 사업 취소 등)는 데이터로 알 수 없으니 '자료요구로 확인할 지점'으로만 제시하세요.",
      ].join(" "),
      inputSchema: {
        region: z.string().describe("자치단체 이름 또는 코드"),
        year: z.number().int().min(2016).optional().describe("회계연도. 생략하면 지난 회계연도"),
        lookback_years: z.number().int().min(2).max(5).default(3).describe("연속 저집행을 볼 햇수(올해 포함)"),
        threshold: z.number().min(0.05).max(1).default(0.5).describe("저집행 기준 집행률(0~1). 기본 0.5 = 50% 미만"),
        min_cash_eok: z.number().min(0).default(1).describe("예산현액 이 금액(억원) 이상인 사업만 목록에 넣음"),
        group_by: z.enum(["분야", "부문", "부서", "회계"]).default("분야"),
        committee: z.string().optional().describe("상임위 이름. 주면 그 위원회 소관 부서의 사업만"),
        ...filterInputs,
        limit: z.number().int().min(3).max(30).default(10),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const picked = pickRegion(deps.regions, args.region);
      if ("message" in picked) return notice(picked);
      const region = picked.region;
      const current = deps.finance.currentYear();
      const year = args.year ?? current - 1;
      const filter = toFilter(args);
      const minCash = args.min_cash_eok * 1e8;
      let committeeNote: string | undefined;
      if (args.committee) {
        const cs = committeeScope(deps.councils, region, args.committee, deps.law.hasKey);
        if ("message" in cs) return notice(cs);
        filter.departments = cs.departments;
        filter.fieldCodes = cs.fieldCodes;
        filter.label = cs.label;
        committeeNote = cs.note;
      }

      const yearList = Array.from({ length: args.lookback_years }, (_, i) => year - args.lookback_years + 1 + i).filter((y) => y >= 2016);
      const [datas, nextData] = await Promise.all([
        Promise.all(yearList.map((y) => deps.finance.year(region.lafCd, y))) as Promise<YearData[]>,
        year + 1 <= current ? deps.finance.year(region.lafCd, year + 1) : Promise.resolve(undefined),
      ]);
      const cur = datas.at(-1)!;
      if (cur.kind !== "ok") return noYearData(`${region.name} ${year}년 집행 실적`, cur);
      const rows = applyFilter(cur.rows, filter);
      const dl = deptLine(filter, rows);
      const out: string[] = [];
      out.push(`## ${region.name} ${year}년 세출 집행 실적`);
      const life = deps.regions.lifecycle(region.lafCd, year);
      out.push("", `- 범위: ${describeFilter(filter)}`, `- 기준일: ${formatYmd(cur.asOf)}${life.capAt ? " (폐지 전 마지막 날)" : year >= current ? " (회계연도 진행 중이라 집행률이 낮게 나오는 것이 정상)" : ""}`);
      if (life.note) out.push(`- 행정체제 개편: ${life.note}`);
      if (!rows.length) {
        out.push("", "조건에 맞는 세부사업이 없습니다.", "", sourceLine(DATASETS.QWGJK.name, cur.asOf));
        return text(out.join("\n"));
      }

      // 1) 묶음별 집행률
      const groups = [...groupSum(rows, args.group_by as GroupBy)].sort((a, b) => b[1].cash - a[1].cash);
      const tot = groups.reduce(
        (s, [, t]) => ({ cash: s.cash + t.cash, spent: s.spent + t.spent, count: s.count + t.count }),
        { cash: 0, spent: 0, count: 0 },
      );
      out.push(
        "",
        table(
          [args.group_by, "예산현액", "집행액", "집행률", "미집행액", "사업 수"],
          [
            ...groups.map(([k, t]) => [k, formatEok(t.cash), formatEok(t.spent), formatPct(execRate(t)), formatEok(unspent(t)), String(t.count)]),
            ["**합계**", formatEok(tot.cash), formatEok(tot.spent), formatPct(execRate(tot)), formatEok(unspent(tot)), String(tot.count)],
          ],
        ),
      );

      // 이월·불용 추정: 다음 해 자료가 있을 때만
      const carry: Map<BizRow, CarryInfo> | undefined = nextData?.kind === "ok" ? estimateCarry(rows, nextData.rows) : undefined;
      if (carry) {
        let c = 0;
        for (const r of rows) c += carry.get(r)?.carry ?? 0;
        const u = unspent(tot);
        out.push(
          "",
          `미집행액 ${formatEok(u)} 중 ${year + 1}년으로 넘어간 것으로 보이는 금액(이월 추정)은 ${formatEok(c)}, 나머지 ${formatEok(Math.max(0, u - c))}은 불용 추정입니다. ` +
            `(${year + 1}년 ${formatYmd(nextData!.kind === "ok" ? nextData!.asOf : "")} 기준 자료로 추정, 결산서로 확인 필요)`,
        );
      } else if (nextData && nextData.kind !== "ok") {
        out.push("", `이월·불용 추정: ${year + 1}년 자료 ${nextData.kind === "unavailable" ? UNAVAILABLE_PREFIX : "없음"}이라 추정하지 않았습니다.`);
      }

      const bizTable = (list: BizRow[]) => {
        const head = ["세부사업", "부서", "예산현액", "집행액", "집행률", "미집행액"];
        if (carry) head.push("이월 추정", "불용 추정", `${year + 1} 집행`);
        return table(
          head,
          list.map((r) => {
            const row = [r.bizName, r.deptName, formatEok(r.cash), formatEok(r.spent), formatPct(execRate(r)), formatEok(unspent(r))];
            if (carry) {
              const ci = carry.get(r);
              row.push(ci ? formatEok(ci.carry) : "확인 못함", ci ? formatEok(ci.lapse) : "확인 못함", ci ? formatEok(ci.next.spent) : "-");
            }
            return row;
          }),
        );
      };
      const opts = { minCash, limit: args.limit };

      // 2) 집행률 낮은 사업
      const low = lowestRate(rows, opts);
      out.push("", `### 집행률이 낮은 세부사업 (예산현액 ${args.min_cash_eok}억원 이상)`, "");
      out.push(low.length ? bizTable(low) : "해당 사업이 없습니다.");

      // 3) 미집행액 큰 사업
      const big = largestUnspent(rows, opts);
      out.push("", "### 미집행액이 큰 세부사업", "");
      out.push(big.length ? bizTable(big) : "해당 사업이 없습니다.");

      // 4) 연속 저집행
      const okYears = yearList
        .map((y, i) => [y, datas[i]!] as const)
        .filter((x): x is readonly [number, Extract<YearData, { kind: "ok" }>] => x[1].kind === "ok");
      const missing = yearList.filter((_, i) => datas[i]!.kind !== "ok");
      out.push("", `### ${okYears.length}년 연속 집행률 ${formatPct(args.threshold, 0)} 미만인 세부사업`);
      if (missing.length) {
        const reasons = missing.map((y) => {
          const d = datas[yearList.indexOf(y)]!;
          return `${y}년 ${d.kind === "unavailable" ? UNAVAILABLE_PREFIX : "자료 없음"}`;
        });
        out.push("", `일부 연도 자료를 받지 못해 받은 해만으로 봤습니다: ${reasons.join(", ")}`);
      }
      if (okYears.length < 2) {
        out.push("", "비교할 수 있는 해가 2년 미만이라 연속 저집행을 볼 수 없습니다.");
      } else {
        const streaks = lowStreaks(
          // 상임위(부서) 필터는 최근 해에만 건다. 과거 해는 조직 개편으로 부서명이 달라 사업이 빠질 수 있어,
          // 회계 범위·분야·키워드만 걸고 사업 코드·이름으로 이어 붙인다.
          okYears.map(([y, d], i) => [y, applyFilter(d.rows, i === okYears.length - 1 ? filter : { ...filter, departments: undefined, fieldCodes: undefined, deptMatch: undefined })] as [number, BizRow[]]),
          args.threshold,
          minCash,
        ).slice(0, args.limit);
        if (!streaks.length) out.push("", "해당 사업이 없습니다.");
        else {
          const ys = okYears.map(([y]) => y);
          out.push(
            "",
            table(
              ["세부사업", "부서", ...ys.map((y) => `${y} 집행률`), `${ys.at(-1)} 미집행액`],
              streaks.map((s) => [
                s.latest.bizName,
                s.latest.deptName,
                ...s.history.map(([, r]) => `${formatPct(execRate(r))} (${formatEok(r.cash)})`),
                formatEok(unspent(s.latest)),
              ]),
            ),
            "",
            "괄호 안은 그해 예산현액입니다. 사업 코드나 이름이 바뀐 해가 있으면 연속 여부를 놓칠 수 있습니다.",
          );
        }
      }

      out.push("", "예비비는 쓰지 않고 남기는 것이 정상이라 사업 목록에서 뺐습니다(분야별 표에는 포함).");
      out.push("", "위 목록은 평가가 아니라 자료요구로 사유를 확인해 볼 만한 지점입니다.");
      out.push("", `${sourceLine(DATASETS.QWGJK.name, cur.asOf)}. 과거 연도는 각 해 12월 31일 기준.`);
      if (dl) out.push(dl);
      if (committeeNote) out.push(`대응표 근거: ${committeeNote}`);
      out.push(`금액: 억원. ${EXECUTION_LIMITS} ${DATA_LIMITS}`);
      return text(out.join("\n"));
    },
  );
}
