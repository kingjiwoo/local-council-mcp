# 지방의회 MCP

구의원·시의원의 의정활동(예산 심의, 결산 심사, 행정사무감사)을 돕는 MCP 서버입니다.
자치단체 코드를 파라미터로 받아 광역 17곳, 기초 226곳 어디서나 쓸 수 있게 만듭니다. 첫 시범 지역은 서울 도봉구입니다.

## 범위 (1단계: 재정)

- 데이터는 공식 Open API(지방재정365, 공공데이터포털)로 받을 수 있는 것만 다룹니다. 크롤링과 PDF/HWP 파싱은 하지 않습니다.
- 모든 응답에 출처와 기준일을 붙입니다. 예: `출처: 지방재정365 (2026-xx 기준)`
- 조례·규칙 검색은 포함하지 않습니다. korean-law MCP(`search_law`, `ordinance_radar`, `get_law_system_tree`)를 함께 쓰세요.

## 도구 (개발 중)

| 도구 | 설명 |
| --- | --- |
| `resolve_region` ✅ | 지자체 이름 → 자치단체 코드, 유사 지자체 그룹(기초: 같은 광역의 같은 유형, 광역: 다른 시도) |
| `get_budget` ✅ | 분야·부문·부서·회계·세부사업별 세출예산과 전년 대비 증감, 신규·급증·급감 사업 |
| `get_execution` ✅ | 집행률, 미집행액(불용+이월), 몇 년 연속 집행률이 낮은 사업 |
| `compare_regions` ✅ | 여러 지자체의 같은 분야·주제 예산 비교(금액, 비중, 주민 1인당, 증감률, 순위) |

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

## 자치단체 코드표

`data/regions.json`에 광역 17곳, 기초 226곳의 코드와 인구를 내장합니다. 지방재정365 「주민1인당지방세부담액」(BJHJB) 데이터로 만들며, 매년 초 다시 생성합니다.

```sh
node --env-file=.env --import tsx scripts/gen-regions.ts        # 최신 연도
node --env-file=.env --import tsx scripts/gen-regions.ts 2026   # 연도 지정
```

## 의회별 설정

`councils/<id>.json`에 의회 유형(광역·기초), 자치단체 코드, 비교 그룹, 상임위 소관 대응표를 둡니다. 형식은 `src/councils/schema.ts`를 따르며, 서버 시작 시 검증합니다.

## 개발

```sh
npm install
cp .env.example .env   # LOFIN365_API_KEY 입력. .env는 커밋하지 않습니다.
npm test
npm run dev:stdio      # 로컬 MCP (Claude Desktop, Claude Code)
npm run dev:http       # 원격 MCP: http://localhost:3000/mcp
```

Claude Code에 로컬로 붙이기:

```sh
claude mcp add local-council -- npx tsx /절대경로/local-council-mcp/src/stdio.ts
```
