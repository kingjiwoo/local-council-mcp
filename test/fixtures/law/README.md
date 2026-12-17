# 법령정보센터 fixture

인증키(LAW_OC)가 없어 실제 응답을 받지 못했다. 응답 **형식**은 korean-law-mcp(MIT, chrisryugj/korean-law-mcp)의
실측 축약 fixture(`OrdinSearch/law`, `LawService.자치법규기본정보`, `조문.조[]`)를 따랐고,
**조문 내용**은 「서울특별시 도봉구의회 기본 조례」(일련번호 2160349, 2026-08-13 시행) 제35조를 옮겼다. 제1조·제34조 문구는 테스트용으로 줄여 쓴 것이라 원문과 다를 수 있다.
실제 키로 호출해 형식이 다르면 이 파일들과 `src/law/client.ts`를 함께 고친다.
