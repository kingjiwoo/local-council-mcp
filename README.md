<p align="center"><img src="public/icon.png" alt="지방의회 MCP" width="160"></p>

# 지방의회 MCP

구의원·시의원의 의정활동(예산 심의, 결산 심사, 행정사무감사, 조례 발의)을 돕는 MCP 서버입니다.
지방재정365(행정안전부)와 국가법령정보센터(법제처) 공식 자료로 예산·집행과 조례를 함께 봅니다.
자치단체 코드를 파라미터로 받아 광역 17곳, 기초 226곳 어디서나 쓸 수 있게 만듭니다. 첫 시범 지역은 서울 도봉구입니다.

## 의원용 연결 방법

설치할 것은 없습니다. Claude 앱(데스크톱 또는 claude.ai)에 커넥터 주소 하나만 추가하면 됩니다.

1. 아래 커넥터 주소를 복사합니다.

   ```
   https://local-council-mcp.vercel.app/mcp
   ```

2. Claude 앱에서 **설정 → 커넥터 → 사용자 지정 커넥터 추가**를 누르고, 이름(예: 지방의회 MCP)과 주소를 붙여 넣어 저장합니다.
3. 새 대화에서 바로 물어봅니다. 예:
   - "도봉구 2026년 예산에서 작년보다 크게 늘거나 줄어든 사업 알려줘"
   - "서울 25개 구 중 우리 구 청년 예산 비중이 몇 위야? 5분 발언에 쓸 근거로 정리해줘"
   - "도봉구 복지건설위원회 소관 2025년 결산 자료요구서 초안 만들어줘"
   - "3년 연속 집행률이 50%도 안 되는 사업 찾아줘"
   - "도봉구 고립·은둔청년 조례 원문 보여주고, 그 조례 담당부서 예산이랑 집행률도 같이 정리해줘"
   - "서울 25개 구 중 고립·은둔 청년 지원 조례가 없는 구 어디야?"

시범 사용 의원·직원용 한 장짜리 안내: [docs/pilot-guide.md](docs/pilot-guide.md)

조례 검색·원문·상임위 소관 조문은 이 서버로 봅니다. 법률·시행령·판례까지 보려면 법제처 공식 MCP(`https://www.law.go.kr/lawmcp`)나 korean-law 커넥터를 같이 추가하세요.

답에 웹 검색 결과가 섞이면 질문에 "지방의회 MCP로"를 붙여 보세요. 도구를 제대로 고르는지 보는 질문 세트: [docs/eval/tool-selection.md](docs/eval/tool-selection.md)

## 범위

- 데이터는 공식 Open API(지방재정365, 국가법령정보센터)로 받을 수 있는 것만 다룹니다. 크롤링과 PDF/HWP 파싱은 하지 않습니다.
- 모든 응답에 출처와 기준일을 붙입니다. 예: `출처: 지방재정365 (2026-xx 기준)`, `출처: 국가법령정보센터 「○○ 조례」, 시행 2026-xx`
- 조례는 자치법규(조례·규칙)만 다룹니다. 법률·시행령·판례는 법제처 공식 MCP나 korean-law MCP를 함께 쓰세요.

## 도구

| 도구 | 설명 |
| --- | --- |
| `resolve_region` ✅ | 지자체 이름 → 자치단체 코드, 유사 지자체 그룹(기초: 같은 광역의 같은 유형, 광역: 다른 시도) |
| `get_budget` ✅ | 분야·부문·부서·회계·세부사업별 세출예산과 전년 대비 증감, 신규·급증·급감 사업, 항목별 재원 구성(국비·시도비·자체). `funding`으로 시도비가 들어간 사업만 거름 |
| `get_execution` ✅ | 집행률, 미집행액, 이월·불용 추정, 몇 년 연속 집행률이 낮은 사업 |
| `compare_regions` ✅ | 여러 지자체의 같은 분야·주제 예산 비교(금액, 비중, 주민 1인당, 증감률, 순위) |
| `search_ordinance` ✅ | 조례·규칙을 이름이나 본문 낱말로 찾기(자치단체 지정 또는 전국, 광역+소속 시군구). 결과에 일련번호 |
| `get_ordinance_text` ✅ | 조례 원문(조 지정·낱말로 고르기, 부칙·별표·제개정이유), 시행일, **담당부서** → 그 부서 예산 조회로 이어짐 |
| `ordinance_gap` ✅ | 비교 대상 중 같은 취지 조례(이름 기준)가 있는 곳·찾지 못한 곳, 조례 유무별 관련 예산 비중 |
| `get_committee_scope` ✅ | 의회 조례에서 상임위 소관 조문 원문, 집행기관 시행규칙에서 국별 소속 과 |

조례 도구 4개는 서버에 법령정보센터 인증값(`LAW_OC`)이 있을 때만 나타납니다. 배포 서버에는 설정돼 있습니다.

## 조례와 예산 잇기

조례 원문에는 담당부서가 적혀 있습니다(예: 「도봉구 고립ㆍ은둔청년 지원에 관한 조례」 → 청년미래과). 이 부서 이름이 지방재정365 부서명과 같아서, 조례에서 예산으로 바로 넘어갈 수 있습니다.

1. `search_ordinance`로 조례를 찾고 `get_ordinance_text`로 지원 조항과 담당부서를 확인
2. `get_budget(departments=[담당부서])`, `get_budget(keywords=[주제 낱말])`로 관련 세부사업 예산
3. `get_execution`으로 지난해 집행률

부서 전체 예산이라 조례 사업만 골라지지는 않습니다. 사업명으로 고르거나 `keywords`로 좁힙니다. 이 흐름은 `ordinance_budget_check` 프롬프트로 한 번에 시작할 수 있습니다.

## 업무 프롬프트

의원 업무 결과물의 시작점입니다. 자치단체와 주제만 넣으면 어떤 도구를 어떤 순서로 부를지와 결과물 양식을 Claude에게 알려 줍니다.

| 프롬프트 | 업무 | 결과물 |
| --- | --- | --- |
| `speech_evidence` | 구정질문·5분 자유발언 | 핵심 수치 3개, 비교표, 발언 문장 예시, 출처 |
| `data_request` | 결산 심사·행정사무감사 | 자료요구서 초안(요구 자료, 공개 수치 근거, 소관 부서) |
| `budget_questions` | 본예산·추경 심사 | 질의 포인트, 근거 수치, 질의 문장 |
| `ordinance_cost_reference` | 조례 발의 | 유사 조례 시행 자치단체의 관련 예산 참고표 (`ordinance_gap`) |
| `ordinance_budget_check` | 조례 이행 점검 | 조례 조항별 관련 세부사업·예산·집행률 표, 집행부에 확인할 점 (`LAW_OC` 있을 때만) |

예시 결과물(도봉구 실데이터): [발언 근거 패키지](docs/examples/dobong-speech-evidence-youth.md), [자료요구서](docs/examples/dobong-data-request-welfare-2025.md)

## 참고자료(리소스)

- `council://glossary`: 예산현액, 집행률, 불용액, 이월액 등 용어 설명
- `council://data-limits`: 이 데이터로 알 수 없는 것
- `council://councils/{id}`: 의회별 유형, 의결 기한, (있으면) 상임위 소관 대응표

## 데이터 출처

지방재정365 Open API 허브(`https://www.lofin365.go.kr/lf/hub/{데이터코드}`)를 씁니다. 인증키는 **지방재정365에서 따로 발급**받습니다(data.go.kr 키와 다름). 키가 없으면 허브가 표본 5건만 주므로, 서버는 이를 "확인하지 못함"으로 처리합니다.

| 데이터코드 | 이름 | 쓰는 곳 |
| --- | --- | --- |
| `QWGJK` | 세부사업별 세출현황 | 세부사업 예산현액·집행액·집행률 (2016년~) |
| `CDDFA` | 회계별 단체별 세출결산 | 회계별 결산 총액 |
| `GGNSE` | 구조별 기능별 세출결산 | 분야별 결산 총액 |

자치단체 코드는 지방재정365 자체 코드(`laf_cd`, 7자리)입니다. 예: 서울본청 `1100000`, 도봉구 `1120000`.

**회계 범위**: 기본은 일반회계+특별회계입니다. 기금은 기금 간 전출입이 겹쳐 합계가 부풀기 때문에 `scope: "전체"`일 때만 포함합니다.

**데이터 한계**: 의회 의결 뒤 확정된 금액만 있습니다. 의회의 삭감·증액 내역, 불용액과 이월액의 구분, 교육청 예산은 알 수 없습니다.

### 국가법령정보센터 (조례)

국가법령정보센터 Open API(`https://www.law.go.kr/DRF/lawSearch.do`, `lawService.do`, `target=ordin`)로 자치법규 목록과 본문을 받습니다. 인증값(`OC`)은 open.law.go.kr에서 자치법규 활용을 신청해 받습니다.

- 검색은 낱말 AND, 띄어쓰기 무시입니다. 자치단체를 주면 광역 기관코드(`org`)로 범위를 좁혀 빠짐없이 봅니다.
- 같은 취지라도 조례 이름이 자치단체마다 달라 검색어를 여러 개(`alt_queries`) 받습니다. 이름 검색에서 찾지 못한 것은 '없다'가 아니라 '찾지 못함'으로 답합니다.
- 광주광역시·전라남도는 법령정보센터에서 '전남광주통합특별시'로 바뀌어 있어 이름을 맞춰 봅니다. 통합특별시의회(광역) 자체는 아직 찾지 못할 수 있습니다.

## 자치단체 코드표

`data/regions.json`에 광역 17곳, 기초 226곳의 코드와 인구를 내장합니다. 지방재정365 「주민1인당지방세부담액」(BJHJB) 데이터로 만들며, 매년 초 다시 생성합니다.

```sh
node --env-file=.env --import tsx scripts/gen-regions.ts        # 최신 연도
node --env-file=.env --import tsx scripts/gen-regions.ts 2026   # 연도 지정
```

## 상임위 소관으로 보기

기본은 **분야·부서 기준 조회**입니다. 의회별 설정 없이 모든 자치단체에서 동작합니다.

- `departments`: 부서 이름 일부. 서울시처럼 부서명이 "실국 과" 형태면 `["복지실", "시민건강국"]`처럼 실국 이름으로 그 아래 과를 모두 잡습니다. 응답에 실제로 잡힌 부서 목록이 붙으니, 소관과 다르면 고쳐서 다시 물으면 됩니다.
- 상임위 소관은 각 의회 조례(예: 「도봉구의회 기본 조례」 제35조)에 적혀 있습니다. `get_committee_scope`가 그 조문을 법령정보센터에서 찾아 **원문 그대로** 돌려주고(해석은 Claude가 함), 소관이 국 단위면 `bureaus`로 집행기관 행정기구 시행규칙의 국 조문(소속 과 이름)과 지방재정365 부서 이름을 함께 돌려줍니다. 찾지 못하면 `[UNCONFIRMED]`로 답하고 분야·부서 조회를 안내합니다.
- `get_committee_scope`는 서버에 `LAW_OC`(법령정보센터 인증값)가 있을 때만 나타납니다. 없는 서버에서는 법제처 공식 MCP(`https://www.law.go.kr/lawmcp`)나 korean-law 커넥터를 같이 연결하면 같은 흐름을 Claude가 직접 할 수 있습니다.

**선택 사항: 대응표 덮어쓰기.** `councils/<id>.json`에 상임위 소관 대응표가 있으면 `committee`(예: "복지건설위원회")만으로 조회할 수 있습니다. 지금은 도봉구의회만 있고, 새로 늘리지는 않습니다(조직 개편마다 고쳐야 해서 유지가 어렵습니다). 대응표가 있으면 `get_committee_scope`도 대응표를 먼저 돌려줍니다(`source='ordinance'`로 조례 원문 조회). 형식은 `src/councils/schema.ts`를 따르며, 서버 시작 시 검증합니다.

## 개발

```sh
npm install
cp .env.example .env   # LOFIN365_API_KEY, LAW_OC 입력. .env는 커밋하지 않습니다.
npm test
npm run dev:stdio      # 로컬 MCP (Claude Desktop, Claude Code)
npm run dev:http       # 원격 MCP: http://localhost:3000/mcp
```

## 배포 (Vercel)

`api/mcp.js`(웹 표준 핸들러)와 `vercel.json`으로 Vercel 함수에 올립니다. 인증키는 Vercel 환경변수 `LOFIN365_API_KEY`(지방재정365), `LAW_OC`(국가법령정보센터)로만 넣고, 사용자는 키 없이 씁니다. 환경변수를 바꾸면 다시 배포해야 적용됩니다.

```sh
npx vercel link
npx vercel env add LOFIN365_API_KEY production
npx vercel env add LAW_OC production
npx vercel deploy --prod
```

- `/mcp`: MCP 엔드포인트(Streamable HTTP, 상태 없음, POST)
- `/`: 상태 확인(인증키 설정 여부 포함, 키 값은 노출하지 않음)
- IP당 분당 60회 제한(`RATE_LIMIT_PER_MIN`으로 조정)
- 함수 리전은 서울(`icn1`)로 고정합니다. 지방재정365는 해외 리전에서 호출하면 연결되지 않습니다.
- 국가법령정보센터는 Vercel(고정 IP 없음)에서도 인증이 통과하는 것을 2026-12-19 실제 호출로 확인했습니다. 인증이 거부되면 도구가 '인증 거부(인증값이나 서버 IP·도메인 미등록)'로 안내합니다.
- `framework: null`로 둡니다. Vercel이 `src/server.ts` 같은 파일명을 서버 진입점으로 자동 인식하지 않도록 MCP 서버 모듈은 `src/mcp-server.ts`로 둡니다.

Claude Code에 로컬로 붙이기:

```sh
claude mcp add local-council -- npx tsx /절대경로/local-council-mcp/src/stdio.ts
```

## 운영: 오류 분류와 로그

도구가 답하지 못하거나 빈 결과를 낼 때, 고쳐야 하는 오류인지 피할 수 없는 결과인지를 함께 돌려줍니다.

| 분류 | 뜻 | 예 | 대응 |
|---|---|---|---|
| `fix` | 서버 쪽에서 고칠 것(다시 불러도 같음) | 인증키 오류·미설정(NO_KEY, AUTH, ERROR-290), 필수 값 누락(ERROR-300), 응답 형식 변경(MALFORMED, FORMAT), 이용 한도(ERROR-337), 처리하지 못한 예외(EXCEPTION) | 로그를 보고 바로 고친다 |
| `upstream` | 자료원 일시 문제 | 시간 초과·연결 실패(NETWORK), HTTP 5xx, 점검 안내(HTML) | 한두 번은 무시하고, 많이 쌓이면 자료원에 문의한다 |
| `data` | 자료의 한계(정상) | 해당 자료 없음, 검색 0건, 결과가 많아 일부만 받음 | 고칠 것이 아니다 |
| `input` | 질문이 모호함 | 자치단체 이름이 여러 곳 | 사용자가 되묻는다 |

- **AI에게**: 결과 맨 앞에 라벨을 붙입니다. `[UNCONFIRMED]` 확인하지 못함, `[NO_DATA]` 해당 데이터 없음, `[NO_MATCH]` 찾지 못함, `[NEEDS_INPUT]` 되물음. '없다'고 말해도 되는 것은 `[NO_DATA]`뿐입니다.
- **기계가 읽도록**: `_meta["local-council-mcp/outcome"] = { category, source, code }`를 넣습니다. `data`가 아니면 `isError`를 붙입니다.
- **개발자에게**: `fix`는 `console.warn`, `upstream`은 `console.info`로 JSON 한 줄을 남깁니다. 남기는 값은 분류, 자료원, 코드, 데이터셋·API 경로·도구 이름, 상태 코드입니다. 검색어나 자치단체 이름 같은 질문 내용은 남기지 않습니다. `OUTCOME_LOG=off`로 끕니다.

```sh
npx vercel logs local-council-mcp.vercel.app | grep '"category":"fix"'
```
