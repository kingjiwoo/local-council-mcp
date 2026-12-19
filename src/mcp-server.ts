import { toolDeadlineMs, withBudget } from "./runtime.js";
import { limitFromEnv, publicQuota } from "./keys.js";
import { type Cache, cacheFromEnv } from "./cache/store.js";
import { LawClient } from "./law/client.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { loadCouncils } from "./councils/load.js";
import type { Council } from "./councils/schema.js";
import { config } from "./config.js";
import { DATA_LIMITS } from "./format.js";
import { LofinClient } from "./lofin/client.js";
import { FinanceData } from "./finance/data.js";
import { reportException } from "./log.js";
import { registerPrompts } from "./prompts.js";
import { RegionIndex } from "./regions/index.js";
import { registerResources } from "./resources.js";
import { registerCompareRegions } from "./tools/compareRegions.js";
import { registerGetBudget } from "./tools/getBudget.js";
import { registerGetCommitteeScope } from "./tools/getCommitteeScope.js";
import { registerGetExecution } from "./tools/getExecution.js";
import { registerFindFundingBasis } from "./tools/findFundingBasis.js";
import { registerGetOrdinanceText } from "./tools/getOrdinanceText.js";
import { registerSearchOrdinance } from "./tools/searchOrdinance.js";
import { registerCheckOrdinanceUpdates } from "./tools/checkOrdinanceUpdates.js";
import { registerCompareOrdinances } from "./tools/compareOrdinances.js";
import { registerOrdinanceGap } from "./tools/ordinanceGap.js";
import { registerResolveRegion } from "./tools/resolveRegion.js";

export const SERVER_NAME = "지방의회 MCP";
export const SERVER_VERSION = "0.1.0";

/**
 * 서버 안내문. 조례 도구(get_committee_scope, ordinance_gap)는 법령정보센터 인증키(LAW_OC)가 있을 때만 등록하고 안내한다.
 * 키가 없으면(현재 Vercel) 조례 도구가 생기기 전과 같은 안내문·도구·프롬프트를 보여 준다.
 */
export function serverInstructions(hasLaw: boolean): string {
  return [
  `지방의원(광역·기초)의 예산 심의, 결산 심사, 행정사무감사, 구정·시정질문${hasLaw ? ", 조례 발의" : ""}를 돕는 서버입니다. 지방재정365(행정안전부)${hasLaw ? "와 국가법령정보센터(법제처)" : ""} 공식 자료를 씁니다.`,
  `예산·집행${hasLaw ? "·조례" : ""} 질문은 웹 검색보다 이 서버의 도구를 먼저 쓰세요. 도구로 확인하지 못한 내용만 웹 검색으로 보완하고, 웹 검색으로 얻은 내용은 출처를 따로 밝혀 도구 결과와 섞지 마세요.`,
  "특정 주제나 사업(예: 고립·은둔 청년, 청년 월세, 공영주차장)의 예산·집행은 get_budget·get_execution·compare_regions에 keywords=['고립', '은둔']처럼 세부사업명에 들어갈 낱말을 넣어 찾습니다.",
  "응답은 표 → 한두 줄 요약 → 출처와 기준일 순서로 쓰고, 금액은 억원으로 통일합니다.",
  "도구 결과 맨 앞 라벨을 따르세요. [UNCONFIRMED](확인하지 못함)와 [NO_MATCH](검색에서 찾지 못함)는 '없다'고 말하지 말고 확인하지 못했다고 전합니다. [NO_DATA](해당 데이터 없음)만 그 조건의 자료가 없다고 말할 수 있고, [NEEDS_INPUT]은 사용자에게 되묻습니다. 공용 키 한도 안내가 나오면 본인 키를 넣는 방법을 그대로 전하고, 키를 대화에 적지 말라고 알려 주세요.",
  "숫자를 평가하거나 특정 정당·의원에게 유리한 해석을 하지 말고, 확인해 볼 만한 지점으로만 제시하세요.",
  DATA_LIMITS,
  "의원 업무 결과물은 프롬프트(speech_evidence 발언 근거, data_request 자료요구서, budget_questions 질의서, ordinance_cost_reference 조례 비용참고)에서 시작할 수 있습니다. 용어는 council://glossary를 참고하세요.",
  ...(hasLaw
    ? [
        "상임위 소관으로 보려면 get_committee_scope로 의회 조례의 소관 조문을 확인한 뒤 departments로 조회하고, 어떤 부서를 소관으로 봤는지 밝히세요.",
        "조례·규칙은 search_ordinance로 찾고(이름 또는 본문 낱말), 조문 원문은 get_ordinance_text로 읽습니다(담당부서가 나오면 departments로 예산까지 이어 봄). 여러 자치단체의 조례 유무를 표로 비교할 때는 ordinance_gap을 씁니다. 구 예산이 막힌 사업(의회 삭감, 단체장 부동의)을 시·도비로 요청할 근거는 find_funding_basis와 compare_regions(sort_by='시도비 비율')로 찾습니다. 상위 법령이 바뀌었는데 우리 조례가 그대로인 곳(조례 정비 아이템)은 check_ordinance_updates로, 같은 취지 조례를 조문 항목별로 맞대 보려면 compare_ordinances를 씁니다. 법률·시행령·판례처럼 이 서버에 없는 자료만 korean-law MCP를 쓰세요.",
      ]
    : ["조례·규칙은 korean-law MCP(search_law, ordinance_radar, get_law_system_tree)를 함께 쓰세요."]),
  ].join("\n");
}

export interface ServerDeps {
  lofin: LofinClient;
  law: LawClient;
  councils: Map<string, Council>;
  regions: RegionIndex;
  finance: FinanceData;
  /** 메모리·공유 저장소. 없으면 각 클라이언트가 자기 메모리만 쓴다 */
  cache?: Cache;
}

export function defaultDeps(): ServerDeps {
  const cache = cacheFromEnv();
  const lofinLimit = limitFromEnv("PUBLIC_DAILY_LIMIT_LOFIN");
  const lawLimit = limitFromEnv("PUBLIC_DAILY_LIMIT_LAW");
  const lofin = new LofinClient({ apiKey: config.lofinApiKey, cache, ...(lofinLimit ? { quota: publicQuota(cache, "lofin", lofinLimit) } : {}) });
  const regions = RegionIndex.fromFile(config.regionsPath, config.regionChangesPath);
  return {
    cache,
    lofin,
    law: new LawClient({ oc: config.lawOc, cache, ...(lawLimit ? { quota: publicQuota(cache, "law", lawLimit) } : {}) }),
    councils: loadCouncils(config.councilsDir),
    regions,
    finance: new FinanceData(lofin, { lifecycle: (cd, fyr) => regions.lifecycle(cd, fyr) }),
  };
}

/**
 * MCP 서버를 만든다.
 * 원격(HTTP)에서는 요청마다 새로 만들므로 무거운 초기화는 deps로 밖에서 한 번만 한다.
 */
export function createServer(deps: ServerDeps): McpServer {
  const server = new McpServer(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
      icons: [
        { src: `${config.publicUrl}/icon.png`, mimeType: "image/png", sizes: ["512x512"] },
        { src: `${config.publicUrl}/icon-192.png`, mimeType: "image/png", sizes: ["192x192"] },
      ],
    },
    { instructions: serverInstructions(deps.law.hasKey) },
  );
  logToolExceptions(server);
  registerResolveRegion(server, deps);
  registerGetBudget(server, deps);
  registerCompareRegions(server, deps);
  registerGetExecution(server, deps);
  if (deps.law.hasKey) {
    registerGetCommitteeScope(server, deps);
    registerOrdinanceGap(server, deps);
    registerSearchOrdinance(server, deps);
    registerGetOrdinanceText(server, deps);
    registerFindFundingBasis(server, deps);
    registerCheckOrdinanceUpdates(server, deps);
    registerCompareOrdinances(server, deps);
  }
  registerResources(server, deps);
  registerPrompts(server, { law: deps.law.hasKey });
  return server;
}

/**
 * 도구 처리 중 예외는 SDK가 isError 결과로 바꿔 돌려주므로 서버 로그에 남지 않는다.
 * 등록하는 모든 도구를 감싸 예외를 운영 로그(fix, EXCEPTION)에 남기고 그대로 다시 던진다.
 */
function logToolExceptions(server: McpServer): void {
  const register = server.registerTool.bind(server) as (...a: unknown[]) => unknown;
  (server as { registerTool: unknown }).registerTool = (name: string, cfg: unknown, cb: (...a: unknown[]) => unknown) =>
    register(name, cfg, async (...a: unknown[]) => {
      try {
        // 도구 호출마다 시간 예산(기본 45초). 자료원 호출은 남은 시간 안에서만 기다린다(src/runtime.ts)
        return await withBudget(toolDeadlineMs(), async () => cb(...a));
      } catch (e) {
        reportException(name, e);
        throw e;
      }
    });
}
