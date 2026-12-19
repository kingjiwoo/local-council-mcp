import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Region } from "../regions/types.js";
import type { ServerDeps } from "../mcp-server.js";
import { needInput, text } from "./common.js";

export function registerResolveRegion(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "resolve_region",
    {
      title: "자치단체 찾기",
      description: [
        "자치단체 이름을 지방재정365 자치단체 코드(laf_cd)로 바꾸고, 비교에 쓸 유사 자치단체 묶음을 돌려줍니다.",
        "다른 재정 도구를 부르기 전에 먼저 부르세요. '도봉', '서울 도봉구', '서울시 도봉구', '1120000' 모두 됩니다.",
        "광역(예: 서울특별시)도 됩니다. 광역의 비교 대상은 다른 시도, 기초의 비교 대상은 같은 광역의 같은 유형(구/시/군) 중 인구가 비슷한 곳입니다.",
        "같은 이름이 여러 곳이면(중구, 동구, 고성군, 광주 등) 후보 목록을 돌려줍니다. 이때는 추측하지 말고 사용자에게 어느 곳인지 물어보세요.",
      ].join(" "),
      inputSchema: {
        query: z.string().min(1).describe("자치단체 이름 또는 코드. 예: '도봉구', '서울 중구', '서울특별시', '1120000'"),
        peer_count: z.number().int().min(0).max(16).default(5).describe("돌려줄 유사 자치단체 수(0이면 생략)"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, peer_count }) => {
      const res = deps.regions.resolve(query);
      const popNote = `인구: ${deps.regions.table.source}`;

      if (res.kind === "ambiguous") {
        const lines = res.candidates.map((r) => `| ${r.name} | ${r.lafCd} | ${r.level} |`);
        return needInput(
          [
            `'${query}'에 해당하는 자치단체가 ${res.candidates.length}곳입니다. 어느 곳인지 사용자에게 물어본 뒤 다시 조회하세요.`,
            "",
            "| 자치단체 | 코드 | 구분 |",
            "|---|---|---|",
            ...lines,
          ].join("\n"),
        );
      }
      if (res.kind === "not_found") {
        const sug = res.suggestions.map((r) => `${r.name}(${r.lafCd})`).join(", ");
        return needInput(
          `'${query}'에 해당하는 자치단체를 찾지 못했습니다.${sug ? ` 비슷한 이름: ${sug}` : ""} ` +
            `지방재정365 자치단체 목록(지금 있는 광역 ${deps.regions.all.filter((x) => x.level === "광역" && !x.until).length}, 기초 ${deps.regions.all.filter((x) => x.level === "기초" && !x.until).length}) 기준입니다. 제주·세종에는 기초자치단체가 없습니다.`,
        );
      }

      const r = res.region;
      const prov = r.level === "기초" ? deps.regions.get(r.provinceCd) : undefined;
      const out = [
        `**${r.name}** (자치단체 코드 ${r.lafCd})`,
        "",
        "| 항목 | 값 |",
        "|---|---|",
        `| 구분 | ${r.level} (${r.kind}) |`,
        ...(prov ? [`| 소속 광역 | ${prov.name} (${prov.lafCd}) |`] : []),
        `| 인구 | ${fmtPop(r.population)}${r.populationFrom ? ` (${r.populationFrom.map((c) => deps.regions.get(c)?.name ?? c).join("+")} 공식 인구의 합)` : ""} |`,
        ...(() => {
          const note = deps.regions.lifecycle(r.lafCd, Number(new Date().toISOString().slice(0, 4))).note ?? deps.regions.lifecycle(r.lafCd, 9999).empty;
          return note ? [`| 행정체제 개편 | ${note} |`] : [];
        })(),
      ];

      if (peer_count > 0) {
        const g = deps.regions.peers(r, peer_count);
        if (g.peers.length) {
          out.push("", `**유사 자치단체** (${g.basis})`, "", "| 자치단체 | 코드 | 인구 | 인구 대비 |", "|---|---|---|---|");
          for (const p of g.peers) out.push(peerRow(p.region, p.populationRatio));
          if (g.caution) out.push("", `주의: ${g.caution}`);
        }
      }
      out.push("", popNote);
      return text(out.join("\n"));
    },
  );
}

function peerRow(r: Region, ratio: number): string {
  return `| ${r.name} | ${r.lafCd} | ${fmtPop(r.population)} | ${(ratio * 100).toFixed(0)}% |`;
}

function fmtPop(n: number | null): string {
  if (n == null) return "미확인(새 자치단체라 지방재정365 공식 인구가 아직 없음)";
  return `${n.toLocaleString("ko-KR")}명`;
}
