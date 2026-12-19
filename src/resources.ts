import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DATA_LIMITS } from "./format.js";
import type { ServerDeps } from "./mcp-server.js";
import { EXECUTION_LIMITS } from "./tools/getExecution.js";

/** 의원이 질의서·보도자료에 그대로 쓸 수 있는 짧은 용어 설명 */
export const GLOSSARY: [string, string][] = [
  ["본예산(당초예산)", "회계연도 시작 전에 의회가 의결한 첫 예산."],
  ["추가경정예산(추경)", "예산 성립 후 생긴 사유로 이미 성립된 예산을 변경하는 예산."],
  ["최종예산", "본예산에 그해 추경을 모두 반영한 예산. 이 서버의 '예산' 금액(지방재정365 cpl_amt). 회계연도 진행 중이면 기준일까지 반영된 추경만 들어 있다."],
  ["예산안", "집행부가 의회에 낸 원안. 지방재정365에는 의결된 금액만 있어 예산안과 의회 수정 내역은 나오지 않는다."],
  ["예산현액", "최종예산에 전년도에서 넘어온 이월액 등을 더해 그해 실제로 쓸 수 있는 금액. 집행률의 분모."],
  ["집행액", "기준일까지 실제로 지출한 금액."],
  ["집행률", "집행액 ÷ 예산현액."],
  ["미집행액", "예산현액 - 집행액. 불용액과 이월액이 합쳐진 금액으로, 지방재정365는 둘을 나눠 주지 않는다."],
  ["이월 추정·불용 추정", "이 서버의 추정치. 다음 해 같은 사업의 예산현액이 최종예산보다 큰 금액을 이월로, 미집행액에서 이를 뺀 금액을 불용으로 본다. 결산서로 확인이 필요하다."],
  ["불용액", "그해 쓰지 못했고 다음 해로 넘기지도 않아 소멸하는 예산."],
  ["이월액", "그해 쓰지 못한 예산 중 법에 따라 다음 해에 쓰도록 넘긴 금액(명시이월, 사고이월 등)."],
  ["일반회계", "자치단체의 일반적인 수입과 지출을 처리하는 기본 회계."],
  ["특별회계", "특정 사업이나 자금을 따로 관리하려고 일반회계와 구분한 회계(예: 주차장특별회계)."],
  ["기금", "특정 목적을 위해 예산 밖에서 따로 운용하는 자금. 기금 간 전출입이 있어 합치면 금액이 부풀 수 있다."],
  ["분야·부문", "세출을 기능별로 나눈 분류. 분야(예: 사회복지) 아래에 부문(예: 노인)이 있다."],
  ["세부사업", "예산을 편성·집행하는 가장 작은 사업 단위. 의원이 예산서에서 보는 단위."],
  ["국비·시도비·자체재원", "사업 재원. 국가 보조금, 광역(시·도) 보조금, 자치단체 자체 재원."],
  ["예비비", "예측하지 못한 지출에 대비해 따로 둔 예산. 쓰지 않고 남는 것이 정상일 수 있다."],
  ["결산", "회계연도의 실제 수입·지출을 정리해 의회 승인을 받는 절차(지방자치법 제150조)."],
];

export function registerResources(server: McpServer, deps: ServerDeps): void {
  server.registerResource(
    "glossary",
    "council://glossary",
    { title: "재정 용어 설명", description: "예산현액, 집행률, 불용액, 이월액 등 짧은 정의", mimeType: "text/markdown" },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: ["# 재정 용어", "", ...GLOSSARY.map(([k, v]) => `- **${k}**: ${v}`)].join("\n") }],
    }),
  );

  server.registerResource(
    "data-limits",
    "council://data-limits",
    { title: "데이터 한계", description: "지방재정365로 알 수 있는 것과 없는 것", mimeType: "text/markdown" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "text/markdown",
          text: [
            "# 이 서버 데이터로 알 수 없는 것",
            "",
            `- ${DATA_LIMITS}`,
            `- ${EXECUTION_LIMITS}`,
            "- 동(洞)·지역구 단위 예산 배분은 나오지 않습니다. 집행부 자료요구가 필요합니다.",
            "- 세부사업 아래 통계목(인건비, 운영비 등)과 건별 지출 내역은 나오지 않습니다.",
            "- 주제별 비교는 세부사업명 검색이라 이름이 다른 사업은 빠지거나 섞일 수 있습니다.",
            "- 예산 단계: 금액은 최종예산(당초+추경, 올해는 기준일까지 반영분)과 예산현액·집행액입니다. 의회에 낸 예산안, 의결 당시 본예산, 의회 수정(삭감·증액) 내역은 나오지 않습니다. 다음 회계연도 예산은 회계연도가 시작된 뒤에 나옵니다.",
            "- 금액 단위는 원입니다(응답은 억원으로 표기). 세부사업 집행액 합계가 회계별 결산액과 원 단위까지 같은 것으로 확인했습니다(도봉구 2023·2024). 특별회계는 세부사업 합계와 결산액이 조금 다를 수 있습니다.",
            ...(deps.law.hasKey
              ? ["- 조례·규칙은 이 서버(search_ordinance, get_ordinance_text)로, 법률 전문·판례는 법제처 MCP나 korean-law MCP로 확인하세요."]
              : ["- 조례·규칙은 korean-law MCP(search_law, ordinance_radar, get_law_system_tree)로 확인하세요."]),
          ].join("\n"),
        },
      ],
    }),
  );

  server.registerResource(
    "council",
    new ResourceTemplate("council://councils/{id}", {
      list: async () => ({
        resources: [...deps.councils.values()].map((c) => ({ uri: `council://councils/${c.id}`, name: c.name, mimeType: "text/markdown" })),
      }),
    }),
    { title: "의회별 설정", description: "의회 유형, 의결 기한, (선택) 상임위 소관 대응표", mimeType: "text/markdown" },
    async (uri, { id }) => {
      const c = deps.councils.get(String(id));
      if (!c) throw new Error(`의회 설정이 없습니다: ${id}`);
      const lines = [
        `# ${c.name}`,
        "",
        `- 유형: ${c.type}의회, 자치단체: ${c.regionName} (${c.lafCd})`,
        `- 본예산 의결 기한: ${c.budgetDeadline}`,
        "",
        "## 상임위 소관",
        "",
        ...(c.committees.length
          ? c.committees.map((m) => `- **${m.name}**: ${m.scope ?? ""}\n  - 부서: ${m.departments.join(", ") || "-"}`)
          : ["(대응표 없음. 선택 사항입니다. 의회 조례에서 소관 실국을 확인해 get_budget·get_execution의 departments로 조회하세요)"]),
      ];
      if (c.mappingNote) lines.push("", `근거: ${c.mappingNote}`);
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text: lines.join("\n") }] };
    },
  );
}
