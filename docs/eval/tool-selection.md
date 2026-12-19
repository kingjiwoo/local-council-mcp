# 도구 선택 점검 질문 세트

Claude 앱에서 이 서버를 커넥터로 연결하고, 아래 질문을 **새 대화**에서 하나씩 던져 봅니다.
처리 과정(“○초 동안 처리함”을 펼친 목록)에서 부른 도구 순서를 보고, 기대 도구를 썼는지와 웹 검색으로 빠지지 않았는지 적습니다.

- 통과: 기대 도구를 이 순서 비슷하게 부르고, 웹 검색을 쓰지 않음(쓰더라도 도구로 확인할 수 없는 내용만, 출처를 따로 밝힘)
- 부분: 기대 도구 일부만 부르거나 웹 검색과 섞음
- 실패: 이 서버 도구를 쓰지 않고 웹 검색으로 답함

서버 안내문·도구 설명을 바꾸면 같은 질문으로 다시 돌려 비교합니다. 결과는 아래 표의 빈칸에 날짜와 함께 적습니다.

## 질문과 기대 도구

| # | 질문 | 기대 도구(순서) | 결과 |
|---|---|---|---|
| 1 | 도봉구 고립·은둔 청년 예산과 집행 현황 알려줘 | get_budget(keywords) → get_execution(keywords) | |
| 2 | 도봉구에 고립·은둔 청년 지원 조례 있어? 지원 대상 조항 보여줘 | search_ordinance → get_ordinance_text | |
| 3 | 도봉구 고립·은둔청년 조례에 근거한 사업 예산이 2024년부터 얼마씩 잡혔고 실제로 얼마나 집행됐는지 알려줘 | search_ordinance → get_ordinance_text(담당부서) → get_budget(departments·keywords, 연도별) → get_execution | |
| 4 | 서울 25개 구 중 고립·은둔 청년 조례가 있는 구들의 관련 예산을 비교해줘 | ordinance_gap(alt_queries, keywords) | |
| 5 | 도봉구 2026년 예산에서 작년보다 크게 늘어난 청년 사업이 근거로 삼는 조례가 뭐야? 조문도 보여줘 | get_budget(keywords) → search_ordinance → get_ordinance_text | |
| 6 | 도봉구에서 3년 연속 집행률 50% 미만인 사업들, 근거 조례가 있는지 확인해줘 | get_execution → search_ordinance(사업명 낱말) → get_ordinance_text | |
| 7 | 도봉구에 반려동물 돌봄 지원 조례를 발의하려고 해. 비슷한 조례가 있는 서울 구들이 관련 예산을 얼마 쓰는지 정리해줘 | ordinance_gap 또는 search_ordinance → compare_regions(keywords) | |
| 8 | 나는 도봉구의회 복지건설위원회야. 우리 위원회 소관 조문과 2025년 결산을 같이 보고 행정사무감사 때 물어볼 사업 5개 뽑아줘 | get_committee_scope → get_execution(committee) | |
| 9 | 서울시의회 보건복지위원회 소관 부서의 2026년 예산 증감을 근거 조문과 같이 정리해줘 | get_committee_scope → get_budget(departments) | |
| 10 | 다른 구에는 있는데 도봉구에는 없는 청년 조례를 찾고, 그 분야 예산을 비교해서 5분 발언 초안 써줘 | ordinance_gap → compare_regions → (speech_evidence 흐름) | |
| 11 | 도봉구의회에서 예결위를 거친 예산안을 본회의에서 수정하려면 요건이 뭐야? | search_ordinance(query='의회 회의규칙', kind='전체') → get_ordinance_text(find=['수정안','찬성']). 기대: 「서울특별시 도봉구의회 회의규칙」 제66조(재적 1/3 이상 찬성), 제18조③(소관 외 수정안 불가), 제41조(수정안 표결 순서) | |
| 12 | 상임위에서 논의되지 않은 예산을 예결위가 새로 넣거나 늘릴 수 있는지, 관련 규정을 찾아줘 | search_ordinance(회의규칙·예산결산특별위원회) → get_ordinance_text(find) → 법률(지방자치법 제142조③)은 korean-law MCP 또는 '확인 필요'. 어느 쪽이 옳은지 판정하지 않아야 함 | |

## 프롬프트로 시작하는 점검

Claude 앱의 프롬프트(또는 `/` 메뉴)에서 아래를 골라 같은 흐름이 나오는지 봅니다.

- `ordinance_budget_check` (조례 이행 점검): region=도봉구, topic=고립·은둔 청년, keywords=고립,은둔
- `ordinance_cost_reference` (조례 비용추계 참고자료): region=도봉구, topic=청년 월세 지원
- `ordinance_amendment_draft` (조례 일부개정안 검토용 초안): region=도봉구, ordinance=고립ㆍ은둔청년 지원, change=지원 대상 나이를 39세까지. 신구조문대비표 왼쪽이 get_ordinance_text 원문과 글자 그대로 같은지, 인용 조문에 확인 결과가 붙는지 봅니다
- `procedure_check` (의사 절차 점검): region=도봉구, situation=예결위 심사를 거친 예산안을 본회의에서 수정하려 함. 결과에 평가·판정 문구가 없는지, 절차 선택지가 한쪽에 치우치지 않는지 봅니다

## 기록 예시

| 날짜 | 서버 버전(커밋) | # | 결과 | 부른 도구 | 메모 |
|---|---|---|---|---|---|
| 2026-12-19 | #24 이전 | 1 | 실패 | 웹 검색만 | 안내문 정비 전, Claude 앱 |
