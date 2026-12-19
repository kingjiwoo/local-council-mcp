/**
 * 의원 업무 결과물을 만드는 시작점(MCP prompts).
 * 각 프롬프트는 어떤 도구를 어떤 순서로 부를지와 결과물 양식을 정한다.
 * 클라이언트 호환을 위해 이름은 영문, 제목은 한글로 둔다.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const commonRules = (law: boolean) => `
## 공통 규칙
- 숫자는 반드시 이 서버 도구가 돌려준 값만 씁니다. 추정하거나 계산을 지어내지 않습니다.
- 이 서버 도구로 확인할 수 있는 예산·집행${law ? '·조례' : ''}는 웹 검색으로 찾지 않습니다. 웹 검색으로 보완한 내용은 출처를 따로 밝힙니다.
- 도구가 '확인하지 못함'([UNCONFIRMED])이나 '찾지 못함'([NO_MATCH])을 돌려주면 '없다'고 쓰지 말고 그대로 적습니다.
- 금액은 억원으로 통일하고, 모든 수치 옆이나 끝에 출처와 기준일을 붙입니다.
- 정당·특정 의원에게 유리하거나 불리한 해석, '방만하다', '부실하다' 같은 평가는 쓰지 않습니다. 수치는 '확인해 볼 만한 지점'으로만 제시합니다.
- 지방재정365에는 의결된 확정 금액만 있습니다. '의회가 삭감했다/늘렸다'는 내용은 쓰지 않습니다.
- committee로 조회했는데 대응표가 없다는 답이 오면, ${law ? "get_committee_scope로 의회 조례의 소관 조문을 확인해(필요하면 bureaus로 소속 과까지)" : "안내대로 의회 조례에서 소관 실국을 확인해"} departments로 다시 조회합니다. 소관으로 본 부서와 그 근거(조례 조문 또는 '확인하지 못해 분야 기준으로 봄')를 결과물에 적습니다.
- 결과물은 의원이 그대로 고쳐 쓸 초안입니다. 마지막에 '확인이 필요한 점'을 짧게 적습니다.
`.trim();

function msg(text: string) {
  return { messages: [{ role: "user" as const, content: { type: "text" as const, text } }] };
}

/** law: 법령정보센터 조례 도구(get_committee_scope, ordinance_gap)가 등록됐는지 */
export function registerPrompts(server: McpServer, opts: { law: boolean } = { law: false }): void {
  const COMMON_RULES = commonRules(opts.law);
  // C. 구정질문·5분 자유발언
  server.registerPrompt(
    "speech_evidence",
    {
      title: "발언 근거 패키지 (구정질문·5분 발언)",
      description: "주제(청년, 돌봄, 주차 등)에 대해 우리 자치단체 예산을 같은 광역의 다른 자치단체와 비교해 발언용 핵심 수치 3개, 비교표, 출처 문구를 만듭니다.",
      argsSchema: {
        region: z.string().describe("자치단체. 예: 도봉구"),
        topic: z.string().describe("발언 주제. 예: 청년 정책"),
        keywords: z.string().optional().describe("세부사업명 검색어, 쉼표로 구분. 예: 청년,청년층. 생략하면 주제에서 고름"),
      },
    },
    ({ region, topic, keywords }) =>
      msg(`
${region}의 '${topic}' 관련 예산으로 구정질문·5분 자유발언 근거 패키지를 만들어 주세요.

## 순서
1. resolve_region으로 '${region}'을 확인합니다. 후보가 여럿이면 저에게 물어보세요.
2. 검색어를 정합니다: ${keywords ? `'${keywords}'` : `주제에서 세부사업명에 쓰일 만한 단어 1~3개를 고르고, 무엇을 골랐는지 밝혀 주세요`}.
   검색 결과에 '전출금'(일반회계에서 기금 등으로 옮기는 회계상 이전, 사업비가 아님)이 섞일 수 있으니 이후 호출에는 exclude=['전출금']을 넣습니다.
3. compare_regions(base='${region}', group='province_all', keywords=검색어)로 같은 광역의 모든 기초(광역이면 전국 시도)와 비교합니다.
4. compare_regions(base='${region}', group='peers', keywords=검색어)로 인구가 비슷한 곳과도 비교합니다.
5. get_budget(region='${region}', keywords=검색어, group_by='세부사업')으로 우리 쪽 사업 목록과 전년 대비 변화를 봅니다. 3년 추이가 필요하면 year를 바꿔 한 번 더 부릅니다.
   주제와 관련된 기금(예: 청년기금)이 있을 수 있으니 get_budget(region='${region}', group_by='회계', scope='전체')로 회계 목록을 보고, 있으면 scope='전체'로 한 번 더 확인해 기금 금액을 따로 적습니다.
${opts.law ? `6. ordinance_gap(query=주제 조례 이름에 들어갈 말, alt_queries=[다른 이름 2~3개], regions=[우리 자치단체와 비교 상위 2~3곳])으로 같은 주제 조례가 있는지 확인합니다.` : "6. (선택) korean-law MCP가 연결돼 있으면 비교 상위 2~3곳과 우리 자치단체에 같은 주제 조례가 있는지 search_ordinance 등으로 확인합니다. 연결돼 있지 않으면 이 단계를 건너뛰었다고 적습니다."}

## 결과물 양식
### 발언 근거 패키지: ${topic}
**핵심 수치 3개** (각 한 문장, 수치 + 비교 + 출처)
**비교표** (순위, 자치단체, 금액, 비중, 주민 1인당, 전년 대비 — 우리 자치단체 굵게)
**우리 자치단체 관련 사업** (상위 사업 5개 내외와 전년 대비)
**발언 문장 예시** (2~3개. 사실을 제시하고 집행부에 묻는 형태. 예: "서울 25개 자치구 중 ○위입니다. 이에 대한 구청장의 계획은 무엇입니까?")
**출처와 기준일**
**확인이 필요한 점** (사업명 검색의 한계, 조례 확인 여부 등)

${COMMON_RULES}
`.trim()),
  );

  // B. 결산 심사·행정사무감사
  server.registerPrompt(
    "data_request",
    {
      title: "자료요구서 초안 (결산 심사·행정사무감사)",
      description: "집행률이 낮거나 미집행액이 큰 사업, 몇 년째 집행이 낮은 사업을 찾아 집행부에 보낼 서류제출 요구 목록 초안을 만듭니다.",
      argsSchema: {
        region: z.string().describe("자치단체. 예: 도봉구"),
        year: z.string().optional().describe("회계연도. 생략하면 지난 회계연도"),
        committee: z.string().optional().describe("상임위. 예: 복지건설위원회. 생략하면 전체"),
      },
    },
    ({ region, year, committee }) =>
      msg(`
${region}${committee ? ` ${committee} 소관` : ""} ${year ? `${year}회계연도` : "지난 회계연도"} 세출 집행을 보고 결산 심사·행정사무감사용 자료요구서 초안을 만들어 주세요.

## 순서
1. resolve_region으로 '${region}'을 확인합니다.
2. get_execution(region='${region}'${year ? `, year=${year}` : ""}${committee ? `, committee='${committee}'` : ""})을 부릅니다.
3. 3년 연속 저집행 사업이 다음 해에도 편성됐는지 보려면 get_budget(region='${region}', year=다음 해${committee ? `, committee='${committee}'` : ""}, group_by='세부사업')을 부르고 해당 사업을 찾습니다.
4. 요구 항목을 7~12개로 추립니다. 우선순위: (1) 여러 해 연속 저집행 (2) 불용 추정이 큰 사업 (3) 이월됐는데 다음 해에도 집행이 거의 없는 사업 (4) 미집행액이 큰 사업. 이월된 뒤 다음 해에 대부분 집행된 사업은 우선순위를 낮추고 그 사실을 적습니다.

## 결과물 양식
### 자료요구서 (초안)
- 수신: ${region}청장 (소관 부서는 항목별 표기)
- 근거: 지방자치법 제48조(서류제출 요구)${committee ? "" : ", 행정사무감사의 경우 제49조"}
- 제출 기한: (의회 일정에 맞춰 기입)
- 제출 형식: 전자파일(엑셀 또는 한글)

| 번호 | 요구 자료 | 요구 사유(공개 자료 수치) | 소관 부서 |
|---|---|---|---|

요구 자료는 구체적으로 씁니다. 예:
- "○○사업 ${year ?? "해당 연도"} 집행 부진 사유, 불용액과 이월액(명시·사고 구분) 내역, 향후 집행 계획"
- "○○사업 계약 현황(계약일, 금액, 업체, 공정률)"
- "○○사업 국·시비 교부 시기와 금액"
요구 사유에는 도구가 준 수치(예산현액, 집행률, 연도별 집행률)와 출처·기준일을 씁니다.

마지막에 **확인이 필요한 점**: 미집행액은 불용과 이월이 합쳐진 금액이라 구분이 필요하다는 점, 사업명·부서가 바뀐 경우 연속 판단이 빠질 수 있다는 점.

${COMMON_RULES}
`.trim()),
  );

  // A. 예산안·추경 심사
  server.registerPrompt(
    "budget_questions",
    {
      title: "예산 심사 질의서 초안 (본예산·추경)",
      description: "소관 상임위 예산의 전년 대비 증감, 신규·급증 사업, 전년 집행률, 유사 자치단체 수준을 근거로 질의 포인트와 질의 문장을 만듭니다.",
      argsSchema: {
        region: z.string().describe("자치단체. 예: 도봉구"),
        committee: z.string().optional().describe("상임위. 예: 복지건설위원회"),
        year: z.string().optional().describe("심사 대상 회계연도. 생략하면 올해"),
      },
    },
    ({ region, committee, year }) =>
      msg(`
${region}${committee ? ` ${committee} 소관` : ""} ${year ? `${year}년` : "올해"} 예산 심사용 질의서 초안을 만들어 주세요.

## 순서
1. get_budget(region='${region}'${year ? `, year=${year}` : ""}${committee ? `, committee='${committee}'` : ""}, group_by='부서')로 부서별 예산과 신규·급증·급감 사업을 봅니다.
2. get_execution(region='${region}', year=심사 연도의 전년${committee ? `, committee='${committee}'` : ""})으로 급증·신규 사업의 전년 집행률을 확인합니다.
3. 비중이 큰 분야 1~2개는 compare_regions(base='${region}', field=분야)로 유사 자치단체 수준을 봅니다.
4. 질의 포인트 5~8개를 고릅니다. 예: 전년 집행률이 낮은데 증액된 사업, 금액이 큰 신규 사업, 유사 자치단체와 수준 차이가 큰 분야.

## 결과물 양식
### 예산 심사 질의서 (초안)
질의 포인트마다:
1. **포인트** 한 줄
2. **근거 수치** (표 또는 한두 줄, 출처·기준일)
3. **질의 문장** (예: "○○사업 예산이 전년 대비 38% 늘었는데, 전년 집행률은 61%였습니다. 증액 근거는 무엇입니까?")
마지막에 **추가로 요구할 자료** 목록.

참고: 지방재정365에는 의결된 금액만 있어 심사 중인 예산안(집행부 원안)은 나오지 않습니다. 원안 숫자는 예산안 책자로 확인해야 한다고 적어 주세요.

${COMMON_RULES}
`.trim()),
  );

  // D. 조례 발의
  server.registerPrompt(
    "ordinance_cost_reference",
    {
      title: "조례 비용추계 참고자료",
      description: opts.law
        ? "같은 취지의 조례를 시행 중인 다른 자치단체의 관련 예산 규모를 모아 비용추계 참고표를 만듭니다. ordinance_gap으로 조례 유무를 찾고, 안 되면 korean-law MCP를 씁니다."
        : "같은 취지의 조례를 시행 중인 다른 자치단체의 관련 예산 규모를 모아 비용추계 참고표를 만듭니다. korean-law MCP와 함께 씁니다.",
      argsSchema: {
        region: z.string().describe("발의하는 의회의 자치단체. 예: 도봉구"),
        topic: z.string().describe("조례 취지. 예: 청년 월세 지원"),
        keywords: z.string().optional().describe("세부사업명 검색어, 쉼표로 구분"),
      },
    },
    ({ region, topic, keywords }) =>
      msg(`
'${topic}' 조례를 ${region}에서 발의하려 합니다. 비용추계 참고자료를 만들어 주세요.

## 순서
${opts.law ? `1. ordinance_gap(query=조례 이름에 들어갈 말, alt_queries=[같은 취지의 다른 이름 2~4개], base='${region}', group='province_all'${keywords ? `, keywords='${keywords}'` : ""})으로 우리 광역 안에서 같은 취지 조례가 있는 곳과 찾지 못한 곳을 나눕니다. 자치단체마다 이름이 달라(예: '고립ㆍ은둔청년 지원' / '은둔형 외톨이 지원' / '사회적 고립청년 지원') 짧은 핵심 낱말로 여러 개 넣고, 결과 조례명 중 취지가 다른 것은 뺍니다.
   '확인하지 못함'(법령정보센터 키 미설정 등)이 나오면 korean-law MCP(search_ordinance, ordinance_radar)로 찾고, 그것도 없으면 저에게 알려 주고 2단계부터 우리 광역 안에서만 봅니다.` : "1. korean-law MCP로 같은 취지의 다른 자치단체 조례를 찾습니다(search_ordinance, ordinance_radar 등). 연결돼 있지 않으면 저에게 알려 주고 2단계부터 우리 광역 안에서만 봅니다."}
2. 조례가 있는 자치단체 중 ${region}과 같은 광역이거나 규모가 비슷한 곳을 5~10곳 고릅니다.
3. compare_regions(base='${region}', regions=[고른 곳], keywords=${keywords ? `'${keywords}'` : "주제에 맞는 검색어"})로 관련 세부사업 예산을 비교합니다.
4. 금액이 잡힌 곳은 get_budget(region=그곳, keywords=검색어, group_by='세부사업', trend_from=3년 전)으로 실제 사업명과 해마다의 규모를 확인해 취지가 맞는지, 첫해 뒤 늘었는지 봅니다. 재원 열(국비·시도비·자체)로 누가 얼마를 대는지도 적습니다.
5. 재원 분담: find_funding_basis(region='${region}', keywords=[${keywords ? `'${keywords.split(",")[0]!.trim()}'` : "주제 낱말"}])로 국비 기준보조율과 광역 조례의 지원 근거를 확인합니다. 근거가 없으면 '전액 자체 재원 전제'라고 적습니다.${opts.law ? "\n6. 다른 자치단체 조례 중 1~2개를 get_ordinance_text(seq=…, find=['지원', '예산', '보조'])로 열어 지원 대상·지원 내용·지원 한도 조항을 확인합니다. 단가·한도는 그 조문 원문에서만 가져옵니다." : ""}

## 결과물 양식
### 조례 비용추계 참고자료: ${topic}
| 자치단체 | 조례명(시행일) | 관련 세부사업 | 예산(억원) | 주민 1인당 | 재원(국·시도·자체) | 기준일 |

### 다년도 추계 틀 (참고)
| 연도 | 대상자 수(가정) | 1인당 단가(근거) | 사업비 | 국비 | 시도비 | 구비 |
- 시행 첫해부터 5년을 칸으로 두고, 대상자 수·단가는 가정임을 밝히고 근거(위 조례 조문, 비교 자치단체 예산÷대상 등)를 칸마다 적습니다. 모르는 칸은 비워 두고 '집행부 자료요구'라고 씁니다.
- 일회성 비용(시스템 구축 등)과 매년 드는 비용을 나눕니다. 물가 상승이나 대상 증가를 넣으면 그 비율을 적습니다.

### 검산
- 사업비 = 대상자 수 × 단가가 칸마다 맞는지, 국비+시도비+구비 = 사업비인지 확인합니다.
- 재원 비율은 5단계에서 확인한 보조율·조례 근거와 같은지 봅니다. 근거 없이 국비·시도비를 넣지 않습니다.
- 비교 자치단체의 실제 예산(1인당)과 견줘 추계가 크게 벗어나면 이유를 적습니다.
- 우리 자치단체에 이미 비슷한 세부사업이 있는지 get_budget(region='${region}', keywords=검색어)로 보고, 있으면 중복·확대 여부를 적습니다.

- 인구 대비로 ${region}에 적용하면 어느 범위인지 '참고 범위'로만 제시합니다(계산식 명시).
- **한계**: 정확한 비용추계는 지원 대상 수, 단가, 시행 시기에 따라 달라 집행부나 의회사무국 협조가 필요합니다. 이 표는 참고 근거입니다. 비용추계서 작성 의무와 서식은 각 의회 조례·회의규칙을 따르니 확인하세요.

${COMMON_RULES}
`.trim()),
  );

  // D-2. 결산·행정사무감사: 부서 한 곳을 한 장으로
  server.registerPrompt(
    "audit_briefing",
    {
      title: "부서별 감사 브리핑 (결산·행정사무감사)",
      description:
        "한 부서의 예산 증감, 집행률·미집행·연속 저집행, 5년 추이, 소관 조례의 이행과 정비 후보를 한 장으로 모으고, 자료요구 목록과 질의 문장을 뽑습니다. 결산 심사·행정사무감사 준비용.",
      argsSchema: {
        region: z.string().describe("자치단체. 예: 도봉구"),
        department: z.string().describe("부서 이름 일부, 쉼표로 여러 개. 예: 청년미래과 / 복지정책과,어르신복지과"),
        topic: z.string().optional().describe("부서 소관 주제 낱말, 쉼표로 구분(조례 찾기용). 예: 청년,고립"),
        year: z.string().optional().describe("예산 회계연도. 생략하면 올해(집행은 지난 회계연도)"),
      },
    },
    ({ region, department, topic, year }) => {
      const depts = `[${department.split(",").map((d) => `'${d.trim()}'`).join(", ")}]`;
      const topics = topic ? `[${topic.split(",").map((t) => `'${t.trim()}'`).join(", ")}]` : undefined;
      const y = year ? `, year=${year}` : "";
      const lawSteps = opts.law
        ? `
5. 소관 조례: search_ordinance(regions=['${region}'], query=${topics ? "주제 낱말" : "부서 소관 주제의 핵심 낱말"})로 찾고, get_ordinance_text로 담당부서가 이 부서인지와 지원·책무·실태조사 조항을 확인합니다. 조항마다 1~4의 사업이 붙어 있는지 맞춥니다.
6. 조례 정비 후보: check_ordinance_updates(region='${region}'${topics ? `, query=${topics}` : ""})로 상위 법령이 바뀌었는데 그대로인 소관 조례를 봅니다.`
        : "";
      return msg(`
${region} ${department}에 대한 결산 심사·행정사무감사 브리핑을 한 장으로 만들어 주세요. 웹 검색은 쓰지 말고 이 서버 도구로만 확인합니다.

## 순서
1. get_budget(region='${region}'${y}, departments=${depts}, group_by='세부사업', top=30): 올해 예산, 전년 대비 증감, 신규·급증·급감·전년만 사업, 재원과 매칭 부담. 조회된 부서 이름이 맞는지 먼저 봅니다.
2. get_execution(region='${region}', departments=${depts}, min_cash_eok=0.5, lookback_years=3): 지난 회계연도 집행률, 미집행액, 이월·불용 추정, 3년 연속 저집행 사업.
3. get_budget(region='${region}'${y}, departments=${depts}, group_by='부서', compare_prev=false, trend_from=회계연도-4): 부서 예산 5년 추이.
4. 필요하면 compare_regions(base='${region}', group='province_all', keywords=[핵심 사업 낱말])로 같은 광역 다른 자치단체와 비교합니다.${lawSteps}

## 결과물 양식
### 감사 브리핑: ${region} ${department}
**부서 한눈에**
| 항목 | 값 | 기준일 |
(올해 예산, 전년 대비, 지난해 집행률, 미집행액, 사업 수, 재원 구성, 5년 추이 한 줄)

**짚어 볼 지점** (3~5개, 수치 근거와 함께. 예: 3년 연속 집행률 40% 미만인데 올해 예산 +30%)

${opts.law ? "**소관 조례 이행·정비**: 조례 조항 ↔ 관련 사업·예산, 상위 법령 개정 뒤 그대로인 조례\n\n" : ""}**자료요구 목록**
| 요구 자료 | 사유(위 지점과 연결) | 기한 |

**질의 문장** 3개 (사실 확인형으로, 평가·단정 없이)

- 공개 데이터로 알 수 없는 것(세부 집행 내역, 계약, 인력, 성과지표)은 '자료요구 필요'로 적습니다.
- 사업명 기준 매칭이라 부서 이름·사업명이 바뀐 사업은 신규/전년만으로 잘못 잡힐 수 있으니 단정하지 말고 집행부에 확인할 점으로 둡니다.

${COMMON_RULES}
`.trim());
    },
  );

  // E. 조례 ↔ 예산 (법령정보센터 키가 있을 때만)
  if (!opts.law) return;
  server.registerPrompt(
    "ordinance_budget_check",
    {
      title: "조례 이행 점검 (조례 조항 ↔ 예산·집행)",
      description: "우리 자치단체 조례의 지원 조항과 담당부서를 원문으로 확인하고, 그 부서와 주제어로 예산·집행을 찾아 조항별로 맞춰 봅니다. 조례는 있는데 예산이 안 보이는 조항을 짚습니다.",
      argsSchema: {
        region: z.string().describe("자치단체. 예: 도봉구"),
        topic: z.string().describe("조례 주제. 예: 고립·은둔 청년"),
        keywords: z.string().optional().describe("세부사업명 검색어, 쉼표로 구분. 예: 고립,은둔"),
        year: z.string().optional().describe("예산 회계연도. 생략하면 올해"),
      },
    },
    ({ region, topic, keywords, year }) =>
      msg(`
${region}의 '${topic}' 조례가 예산과 집행으로 이어지고 있는지 점검해 주세요. 웹 검색은 쓰지 말고 이 서버 도구로만 확인합니다.

## 순서
1. search_ordinance(query=주제 핵심 낱말, alt_queries=[다른 이름 2~3개], regions=['${region}'])로 조례를 찾습니다. 없으면 search='본문'으로 한 번 더 찾고, 그래도 없으면 '이름·본문 검색에서 찾지 못함'으로 적고 멈춥니다.
2. get_ordinance_text(seq=찾은 일련번호)로 원문을 읽습니다. 지원사업·책무·실태조사·위원회처럼 예산이 들 만한 조항과 담당부서를 확인합니다. 조례가 길면 find=['지원', '사업', '예산']으로 고릅니다.
3. get_budget(region='${region}'${year ? `, year=${year}` : ""}, departments=[담당부서], group_by='세부사업')으로 담당부서 사업을 보고, get_budget(region='${region}'${year ? `, year=${year}` : ""}, keywords=${keywords ? `[${keywords.split(",").map((k) => `'${k.trim()}'`).join(", ")}]` : "[주제 낱말 1~3개]"}, group_by='세부사업')으로 다른 부서에 있는 관련 사업도 찾습니다.
4. get_execution(region='${region}', keywords=같은 낱말, min_cash_eok=0)으로 지난 회계연도 집행률을 봅니다.
4-1. 조례 제정(또는 지원 조항 신설) 연도를 부칙·시행일로 확인하고, get_budget(region='${region}', keywords=같은 낱말, trend_from=그 연도-3, mark_year=그 연도, compare_prev=false)으로 전후 예산 추이를 봅니다.
5. 조항마다 관련 세부사업을 맞춥니다. 사업명으로 판단이 어려우면 '관련 여부 확인 필요'로 둡니다.

## 결과물 양식
### 조례 이행 점검: ${topic}
- 조례: 「조례명」(시행일, 담당부서) — 출처: 국가법령정보센터
| 조항 | 조항 내용(요약) | 관련 세부사업 | 예산(억원) | 지난해 집행률 | 비고 |
- 조례 전후 예산 추이: 제정 전 연평균 → 제정 뒤 연평균(억원). 조례 때문이라고 단정하지 않습니다.
- 관련 사업이 안 보이는 조항은 '이 데이터에서 관련 사업을 찾지 못함'으로 적습니다('예산이 없다'고 단정하지 않음. 사업명이 다르거나 다른 사업에 포함됐을 수 있음).
- 수치마다 지방재정365 기준일을 붙이고, 조문 인용은 원문 그대로 씁니다.
**집행부에 확인할 점** (예: 제○조 실태조사 시행 여부와 예산 편성 사업명)

${COMMON_RULES}
`.trim()),
  );

  server.registerPrompt(
    "upper_funding_request",
    {
      title: "시·도비 요청 근거 정리",
      description:
        "구 예산으로 추진하기 어려운 사업(의회 삭감, 단체장 부동의 등)을 시·도 보조금으로 요청할 수 있도록, 광역 조례 조항·보조율·다른 구 선례·요청 시기를 근거표로 정리합니다.",
      argsSchema: {
        region: z.string().describe("기초자치단체. 예: 도봉구"),
        project: z.string().describe("사업 또는 주제. 예: 고립위기가구 지원 체계 구축"),
        keywords: z.string().describe("세부사업명·조례 검색어, 쉼표로 구분. 예: 고립,은둔"),
        situation: z.string().optional().describe("상황. 예: 구청장 부동의로 증액 불가, 의회 삭감"),
      },
    },
    ({ region, project, keywords, situation }) => {
      const kw = `[${keywords.split(",").map((k) => `'${k.trim()}'`).join(", ")}]`;
      return msg(`
${region}의 '${project}'을(를) 시·도비로 추진할 근거를 정리해 주세요.${situation ? ` 상황: ${situation}.` : ""} 웹 검색은 쓰지 말고 이 서버 도구로 확인합니다.

## 순서
1. find_funding_basis(region='${region}', keywords=${kw})로 우리 구 사업의 재원, 광역의 같은 취지 조례의 재정지원 조항(기초자치단체가 대상인지), 광역 보조금 조례의 기준보조율·부담 조항, 시행규칙 별표의 사업별 보조율(해당 사업이 없으면 포괄 항목), 광역 예산의 관련 사업, 요청 시기와 국비(국고보조 기준보조율, 관련 법률의 국가 보조 조항, 신청 시기)를 봅니다. 조례가 안 나오면 ordinance_queries로, 법률이 안 나오면 law_queries로 다른 이름(2~3개)을 넣어 한 번 더 찾습니다.
2. compare_regions(base='${region}', group='province_all', keywords=${kw}, scope='전체', sort_by='시도비 비율')로 같은 광역의 다른 구가 같은 사업에 시·도비를 받은 선례를, precedent='국비'로 국비 선례를 봅니다.
3. 필요하면 get_ordinance_text로 근거 조문 전문을, get_budget(region=광역, keywords=…, group_by='세부사업')으로 광역 사업을 더 봅니다.

## 결과물 양식
### 시·도비 요청 근거: ${project}
**현황**: 우리 구 사업, 예산(억원), 재원 구성, 기준일

| 근거 | 내용 | 출처 | 강도 |
|---|---|---|---|
| 광역 조례 | 「조례명」 제○조 원문 인용(기초자치단체가 지원 대상인지) | 국가법령정보센터 | 직접 / 간접 |
| 보조율 | 시행규칙 별표의 사업별 보조율(없으면 포괄 항목)과 조례의 분야별 기준보조율 | 〃 | |
| 선례 | 같은 사업에 시·도비를 받은 구와 비율 | 지방재정365 | |
| 광역 사업 | 대상 확대·증액을 요청할 만한 광역 사업 | 지방재정365 | |
| 국비 | 국고보조 기준보조율(시행령 별표 1, 없으면 포괄 항목), 관련 법률의 국가 보조 조항, 국비 선례 | 국가법령정보센터·지방재정365 | 직접 / 간접 |
| 법률 | 지방재정법 제23조② | 법률 | 일반 근거 |

- '강도'는 광역 조례가 기초자치단체를 지원 대상으로 명시하면 '직접', 아니면 '간접'으로 적습니다.
- 광역 조례에 기초자치단체 지원 조항이 없으면 '광역 조례 개정 제안'을 함께 적습니다.

**요청 경로와 시기**: 광역 담당부서(조례의 담당부서), 광역의회 소관 상임위, 추경/본예산 중 어느 것인지. 국비는 소관 중앙부처(법률의 담당부서)와 신청 기한(전년도 4월 30일 이전), 공모 여부
**확인할 점**: 광역 담당부서에 물을 것(보조 가능 여부, 공모 일정, 사업별 보조율 규칙)

무엇을 근거로 요청할지는 의원이 판단합니다. 근거를 찾지 못한 칸은 '찾지 못함'으로 두고 '없다'고 단정하지 마세요.

${COMMON_RULES}
`.trim());
    },
  );

  // F. 의사 절차 점검 (법령정보센터 키가 있을 때만). 정치적 중립: 판정하지 않고 쓸 수 있는 절차를 모두 나열
  server.registerPrompt(
    "ordinance_amendment_draft",
    {
      title: "조례 일부개정안 검토용 초안",
      description:
        "바꾸려는 조례의 현행 원문을 가져와 일부개정조례안 문안과 신구조문대비표 초안을 만듭니다. 문안은 원문을 인용한 부분만 쓰고, 인용한 상위 법령 조문은 실제로 있는지 확인합니다. 검토용 초안이며 의회사무국 입법 검토가 필요합니다.",
      argsSchema: {
        region: z.string().describe("자치단체. 예: 도봉구"),
        ordinance: z.string().describe("바꿀 조례 이름 일부 또는 일련번호. 예: 고립ㆍ은둔청년 지원"),
        change: z.string().describe("바꾸려는 내용을 사실로. 예: 지원 대상에 34세 초과 39세 이하도 넣고, 실태조사 주기를 3년에서 2년으로"),
        reference_seqs: z.string().optional().describe("본보기로 볼 다른 자치단체 조례 일련번호, 쉼표로 구분"),
      },
    },
    ({ region, ordinance, change, reference_seqs }) => {
      const refs = (reference_seqs ?? "").split(",").map((s) => s.trim()).filter((s) => /^\d+$/.test(s));
      const target = /^\d+$/.test(ordinance.trim()) ? `seq='${ordinance.trim()}'` : `region='${region}', name='${ordinance}'`;
      return msg(`
${region} 조례를 고치려 합니다. 바꾸려는 내용: ${change}
일부개정조례안 검토용 초안을 만들어 주세요.

## 순서
1. get_ordinance_text(${target})로 현행 원문을 받습니다. 조문이 많으면 목차를 보고 바꿀 조만 articles로 다시 부르거나, '다음' 안내대로 이어 봅니다. 시행일과 일련번호를 적어 둡니다.
2. ${refs.length ? `compare_ordinances(seqs=['현행 일련번호', ${refs.map((s) => `'${s}'`).join(", ")}], quote_items=[바꾸려는 내용에 맞는 항목])로 본보기 조례의 해당 조문 원문을 봅니다.` : "본보기가 필요하면 search_ordinance로 같은 취지의 다른 자치단체 조례를 찾고 compare_ordinances(seqs=[현행, 본보기…], quote_items=[바꾸려는 항목])로 해당 조문 원문을 봅니다."}
3. 상위 법령과 맞는지: check_ordinance_updates(region='${region}', query=['${ordinance}'])로 이 조례 뒤 개정된 상위 법령과 바뀐 조를 봅니다.
4. 문안을 씁니다. 인용하는 법령 조문(예: 「○○법」 제△조)은 모두 법제처 MCP나 korean-law MCP(search_law → get_law_text)로 그 조가 현행에 있는지, 내용이 맞는지 확인합니다. 확인하지 못한 인용은 그대로 두지 말고 '[확인 필요]'를 붙입니다.

## 결과물 양식
### [검토용 초안] ${region} ○○ 조례 일부개정조례안
- 대상: 「현행 조례명」(시행 YYYY-MM-DD, 일련번호 …)
- **개정 이유**: 바꾸려는 내용과 근거(상위 법령 개정, 본보기 조례 등) 3줄 이내
- **주요 내용**: 가. … 나. …
- **개정문**: "○○ 조례 일부를 다음과 같이 개정한다." 다음에 "제X조제Y항 중 "현행 문구"를 "바꿀 문구"로 한다." 형식으로. 현행 문구는 1단계 원문에서 글자 그대로 옮깁니다.
- **부칙**: 시행일(예: 공포한 날부터 시행)과 필요하면 경과조치

### 신구조문대비표
| 현 행 | 개 정 안 |
- 왼쪽은 1단계 원문 그대로, 바뀌는 부분만 표시합니다. 바뀌지 않는 항·호는 '(현행과 같음)', 새로 넣는 조는 왼쪽에 '<신 설>'로 씁니다.

### 확인한 인용
| 인용 | 확인 결과 | 출처(법령 시행일) |

### 검토가 필요한 점
- 비용이 드는 내용이면 비용추계서가 필요할 수 있습니다(ordinance_cost_reference 프롬프트).
- 상위 법령 위임 범위를 넘는지, 다른 조례와 겹치는지는 의회사무국 입법 검토로 확인합니다.

## 지킬 것
- 원문에 없는 조문 번호나 문구를 지어내지 않습니다. 현행 문구가 원문과 한 글자라도 다르면 개정문이 틀립니다.
- 이 결과는 검토용 초안이며 법제 심사를 대신하지 않습니다.

${COMMON_RULES}
`.trim());
    },
  );

  server.registerPrompt(
    "procedure_check",
    {
      title: "의사 절차 점검 (회의규칙·예결위·수정동의)",
      description:
        "예산안·안건 처리 과정에서 관련 의사 절차 규정(회의규칙, 예산결산특별위원회 조례, 의회 기본 조례)의 조문 원문을 찾고, 쓸 수 있는 절차를 요건·근거 조문과 함께 표로 정리합니다. 어느 쪽이 옳은지 판단하지 않고, 쓸 수 있는 절차를 모두 나열합니다.",
      argsSchema: {
        region: z.string().describe("의회가 속한 자치단체. 예: 도봉구, 서울특별시"),
        situation: z.string().describe("확인하려는 상황을 사실로. 예: 예결위 심사를 거친 예산안을 본회의에서 수정하려 함"),
        keywords: z.string().optional().describe("조문에서 찾을 낱말, 쉼표로 구분. 생략하면 수정동의·수정안·표결·토론·공개·번안·소관·예산안"),
      },
    },
    ({ region, situation, keywords }) => {
      const words = (keywords ? keywords.split(",") : ["수정동의", "수정안", "표결", "토론", "공개", "번안", "소관", "예산안"])
        .map((w) => w.trim())
        .filter(Boolean);
      const chunks: string[][] = [];
      for (let i = 0; i < words.length; i += 5) chunks.push(words.slice(i, i + 5));
      const finds = chunks.map((c) => `find=[${c.map((w) => `'${w}'`).join(", ")}]`).join(", ");
      return msg(`
${region}의회의 의사 절차를 점검해 주세요. 상황: ${situation}

이 점검은 판단하지 않고, 쓸 수 있는 절차를 모두 나열합니다. 어느 쪽이 옳은지, 절차가 정당했는지 부당했는지, 누구의 책임인지 평가하지 않습니다. 묻는 사람이 어느 교섭단체·정당이든 같은 조문과 같은 선택지를 보여 줍니다. 상황 설명에 평가가 섞여 있으면 사실(언제, 어느 회의에서, 어떤 안건을, 어떻게 처리했는지)만 남겨 요약합니다.

## 순서
1. 이 의회의 의사 규정을 찾습니다. 회의규칙은 조례가 아니라 (의회)규칙이라 kind='전체'로 찾습니다: search_ordinance(regions=['${region}'], query='의회 회의규칙', kind='전체'), search_ordinance(regions=['${region}'], query='예산결산특별위원회', kind='전체'), search_ordinance(regions=['${region}'], query='의회 기본 조례', kind='전체'). 결과에서 의회 규정(○○의회 회의규칙, ○○의회 예산결산특별위원회 구성 및 운영에 관한 조례, ○○의회 기본 조례)만 고릅니다. 예결위 조례가 따로 없으면 회의규칙·기본 조례의 예산안 조문을 봅니다.
2. 찾은 규정마다 get_ordinance_text(seq=일련번호, ${finds})로 상황과 관련된 조문을 읽습니다(find는 한 번에 5개까지라 나눠 부릅니다). 결과의 시행일과 일련번호를 출처로 적습니다.
3. 법률 조문은 이 서버가 다루지 않습니다. 법제처 MCP나 korean-law MCP가 연결돼 있으면 그것으로 원문을 확인하고, 없으면 아래 조문을 '확인 필요'로만 적습니다. 조문 내용을 지어내지 마세요.
   - 지방자치법 제142조 제3항: 지방의회가 단체장의 동의 없이 지출예산 각 항의 금액을 늘리거나 새 비용항목을 설치하는 것에 관한 규정
   - 지방자치법 제121조: 예산상 집행할 수 없는 의결에 대한 재의요구
   - (조문 번호는 2026-10-15 시행본 기준. 개정되면 번호가 바뀔 수 있으니 시행일을 함께 확인)
4. 다른 의회와 비교(예결위 위원 배분, 교섭단체 간 합의 규정 등)가 필요하면 search_ordinance나 ordinance_gap으로 이어서 볼 수 있다고만 안내합니다.

## 결과물 양식
### 의사 절차 점검: ${region}의회
**상황 요약**: 사실만 2~3줄

**관련 조문**
- 「규정 이름」 제○조(제목): 원문 인용 (시행 YYYY-MM-DD, 일련번호)
- 법률 조문: 확인한 원문과 출처, 확인하지 못했으면 '확인 필요(조문 번호)'

**쓸 수 있는 절차**
| 절차 | 요건(예: 재적 1/3 이상 찬성) | 누가 쓸 수 있는지 | 언제(어느 단계에서) | 근거 조문 |
(회의 공개, 토론 신청, 수정동의, 번안, 표결 방법, 재의요구 등 규정에 있는 것을 빠짐없이. 어느 한쪽에 유리한 절차만 고르지 않습니다)

**공개 자료로 확인할 점**: 회의록, 의안 처리 결과, 위원회 심사보고서에서 사실관계를 확인할 항목

- 조문을 찾지 못한 칸은 '찾지 못함'으로 두고 '규정이 없다'고 단정하지 마세요.
- 해석이 갈릴 수 있는 조문은 해석을 내리지 말고 '해석은 의회 사무국·법제 담당에 확인'으로 둡니다.

${COMMON_RULES}
`.trim());
    },
  );
}
