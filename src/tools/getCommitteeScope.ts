import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { unavailable } from "../outcome.js";
import { z } from "zod";
import { UNAVAILABLE_PREFIX } from "../format.js";
import {
  articleNo,
  bureauArticles,
  councilName,
  findJurisdiction,
  findOrgRule,
  formatYmd8,
} from "../law/committee.js";
import type { ServerDeps } from "../mcp-server.js";
import type { Region } from "../regions/types.js";
import { failed, noMatchLine, notice, pickRegion, text, unconfirmed, withMeta } from "./common.js";

const LAW_SOURCE = "국가법령정보센터 자치법규";
const MAX_ARTICLE = 4000;

const quote = (s: string) =>
  (s.length > MAX_ARTICLE ? `${s.slice(0, MAX_ARTICLE)} …(이하 생략)` : s)
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");

const FALLBACK =
  "소관을 확인하지 못한 상태에서는 분야(field)로 조회하거나, 사용자에게 소관 실국을 물어 departments로 조회하세요. " +
  "법제처 공식 MCP(https://www.law.go.kr/lawmcp)나 korean-law 커넥터가 있으면 그 의회의 기본 조례·위원회 조례를 직접 찾아볼 수 있습니다.";

/** 지방재정365에 실제로 쓰인 부서 이름(departments 입력에 그대로 쓰도록) */
async function budgetDepartments(deps: ServerDeps, region: Region): Promise<string> {
  const year = deps.finance.currentYear();
  for (const y of [year, year - 1]) {
    const r = await deps.finance.year(region.lafCd, y);
    if (r.kind === "ok") {
      const names = [...new Set(r.rows.map((x) => x.deptName))].sort();
      return `지방재정365 ${y}년 예산의 부서 이름(${names.length}곳): ${names.join(", ")}`;
    }
  }
  return `지방재정365 부서 이름: ${UNAVAILABLE_PREFIX}`;
}

export function registerGetCommitteeScope(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "get_committee_scope",
    {
      title: "상임위 소관 찾기",
      description: [
        "의회의 상임위원회가 어느 실국·부서를 맡는지 근거 조문을 찾아 원문 그대로 돌려줍니다. 해석은 당신(LLM)이 합니다.",
        "1단계: region만 주면 그 의회의 위원회 조례·기본 조례·회의규칙에서 상임위 소관 조문을 찾습니다.",
        "2단계: 소관이 '○○국 소관'처럼 국 단위면 bureaus=['복지가족국', …]로 다시 부르세요. 집행기관 행정기구 설치 조례 시행규칙에서 그 국의 조문(소속 과 이름이 들어 있음)과 지방재정365 부서 이름을 함께 돌려줍니다.",
        "그 다음 get_budget·get_execution에 departments=[과 이름들]로 조회하고, 어떤 부서를 소관으로 봤는지 사용자에게 밝히세요.",
        "의회 설정(councils/*.json)에 대응표가 있으면 그것을 먼저 돌려줍니다.",
      ].join(" "),
      inputSchema: {
        region: z.string().min(1).describe("자치단체 이름. 예: '도봉구', '서울특별시'"),
        committee: z.string().optional().describe("관심 있는 위원회 이름(선택). 응답에서 해당 위원회를 찾을 때 참고"),
        bureaus: z
          .array(z.string())
          .optional()
          .describe("2단계: 소관 조문에 나온 국·실·본부·직속기관 이름. 예: ['복지가족국', '보건소']"),
        source: z
          .enum(["auto", "ordinance"])
          .default("auto")
          .describe("auto: 의회 설정 대응표가 있으면 그것, 없으면 조례. ordinance: 대응표가 있어도 조례 원문을 읽음"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const pr = pickRegion(deps.regions, args.region);
      if ("message" in pr) return notice(pr);
      const region = pr.region;
      const council = councilName(region);
      const out: string[] = [];

      // 덮어쓰기: 의회 설정 대응표
      const conf = [...deps.councils.values()].find((c) => c.lafCd === region.lafCd && c.committees.length);
      if (conf && args.source === "auto" && !args.bureaus?.length) {
        out.push(`## ${conf.name} 상임위원회 소관 (의회 설정 대응표)`, "");
        for (const c of conf.committees) {
          out.push(`- **${c.name}**${c.scope ? `: ${c.scope}` : ""}`, `  - 부서: ${c.departments.join(", ") || "-"}`);
        }
        out.push(
          "",
          `근거: ${conf.mappingNote ?? "의회 설정 파일"}`,
          "",
          "이 대응표가 있으므로 get_budget·get_execution에 committee='위원회 이름'으로 바로 조회할 수 있습니다.",
        );
        return text(out.join("\n"));
      }

      if (!deps.law.hasKey) {
        return failed(`${council} 상임위 소관`, unavailable("law", "NO_KEY", "이 서버에 법령정보센터 인증키(LAW_OC)가 설정되지 않아 조례를 읽지 못했습니다"), [
          "재정 도구는 그대로 쓸 수 있습니다.",
          FALLBACK,
        ]);
      }

      // 2단계: 국 → 소속 과
      if (args.bureaus?.length) {
        const rule = await findOrgRule(deps.law, region);
        if (rule.kind !== "ok") {
          out.push(
            rule.kind === "unavailable"
              ? unconfirmed(`${region.name} 국별 소속 부서`, rule)
              : noMatchLine(`${region.name} 국별 소속 부서`, `'${region.name} 행정기구 설치 조례 시행규칙'을 검색에서 찾지 못했습니다.`),
            FALLBACK,
          );
        } else {
          const t = rule.value;
          out.push(
            `## ${region.name} 국별 소속 부서`,
            "",
            `출처: 「${t.name}」, 시행 ${formatYmd8(t.effective)} (${LAW_SOURCE} 일련번호 ${t.seq})`,
          );
          for (const b of args.bureaus) {
            const arts = bureauArticles(t, b);
            out.push("", `### ${b}`);
            if (!arts.length) out.push(`이 시행규칙에서 '${b}' 조문을 찾지 못했습니다. 직속기관·사업소는 다른 규칙에 있을 수 있습니다.`);
            for (const a of arts) out.push(`${articleNo(a)}(${a.title})`, quote(a.text));
          }
        }
        out.push(
          "",
          await budgetDepartments(deps, region),
          "",
          "위 조문의 과 이름과 지방재정365 부서 이름을 맞춰 get_budget·get_execution의 departments에 넣으세요. 이름이 다르면 비슷한 부서를 임의로 넣지 말고 사용자에게 확인하세요.",
          `출처: ${LAW_SOURCE}(법제처 국가법령정보센터), 지방재정365(행정안전부).`,
        );
        return text(out.join("\n"));
      }

      // 1단계: 의회 자치법규에서 소관 조문
      const r = await findJurisdiction(deps.law, region);
      if (r.kind === "unavailable") {
        return failed(`${council} 상임위 소관`, r, [FALLBACK]);
      }
      if (r.kind === "not_found") {
        const checked = r.checked.map((c) => `「${c.name}」`).join(", ");
        return withMeta(
          text(
            [
              noMatchLine(
                `${council} 상임위 소관 조문`,
                `${r.query} 검색에서 위원회 조례·기본 조례·상임위원회 조례·회의규칙 중 소관 조문이 있는 것을 찾지 못했습니다${checked ? ` (읽어 본 것: ${checked})` : ""}.`,
              ),
              "조례 이름이 다르거나 검색에 잡히지 않는 것일 수 있으니 '소관 규정이 없다'고 단정하지 마세요.",
              FALLBACK,
            ].join("\n"),
          ),
          { category: "data" },
        );
      }

      const { ordinance: t, articles, checked } = r.value;
      out.push(
        `## ${council} 상임위원회 소관 (조례 원문)`,
        "",
        `출처: 「${t.name}」 ${articles.map((a) => articleNo(a)).filter(Boolean).join("·")}, 시행 ${formatYmd8(t.effective)} (${LAW_SOURCE} 일련번호 ${t.seq})`,
      );
      for (const a of articles) out.push("", `${articleNo(a)}(${a.title})`, quote(a.text));
      out.push("");
      if (args.committee) out.push(`요청한 위원회: '${args.committee}'. 위 원문에서 해당 위원회 항목을 찾아 쓰세요.`);
      out.push(
        "다음 단계: 소관이 국·실 단위로 적혀 있으면 get_committee_scope(region, bureaus=[해당 국 이름들])로 소속 과를 확인하고, " +
          "get_budget·get_execution에 departments로 조회하세요. 서울시처럼 예산 부서 이름에 실국이 붙어 있으면(예: '복지실 어르신복지과') departments=['복지실']로 바로 조회할 수 있습니다.",
        "출자·출연기관(공단·재단)은 지방재정365 세출에 부서로 나오지 않고 자치단체의 출연금·위탁 사업으로만 잡힙니다.",
      );
      if (checked.length > 1) out.push(`읽어 본 후보: ${checked.map((c) => `「${c.name}」`).join(", ")}`);
      return text(out.join("\n"));
    },
  );
}
