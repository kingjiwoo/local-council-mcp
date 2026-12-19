# 법령정보센터 fixture

2026-12-19 국가법령정보센터 Open API 실제 응답이다. `자치법규상세링크` 안의 인증키(OC)는 `***`로 가렸다.

| 파일 | 요청 |
|---|---|
| `search_dobong_uihoe_{wiwon,basic,rule}.xml` | lawSearch `org=6110000`, query '도봉구의회 위원회' / '도봉구의회 기본 조례' / '도봉구의회 회의규칙' |
| `search_seoul_uihoe_{wiwon,basic,rule}.xml` | 같은 방식, '서울특별시의회 …' |
| `search_dobong_orgrule.xml` | `org=6110000`, '도봉구 행정기구 시행규칙' |
| `search_gap_*.xml` | `org=6110000&knd=30001`, '고립 은둔 청년' / '은둔형 외톨이' / '고립 청년' |
| `ordin_2160349.json` | lawService MST=2160349 「서울특별시 도봉구의회 기본 조례」(2026-08-13 시행) |
| `ordin_2165313.json` | MST=2165313 「서울특별시의회 기본 조례」(2026-08-27 시행) |
| `ordin_2093357.json` | MST=2093357 「서울특별시 도봉구 행정기구 설치 조례 시행규칙」(2026-01-01 시행) |
| `search_eundun_body.xml` | `org=6110000&knd=30001&search=2`, '은둔' (본문 검색, 16건) |
| `ordin_1871109.json` | MST=1871109 「서울특별시 도봉구 고립ㆍ은둔청년 지원에 관한 조례」(2023-11-09 시행) |
| `auth_error.{xml,json}` | 틀린 인증키로 호출했을 때(HTTP 200, '사용자 정보 검증에 실패하였습니다') |

조례가 개정되면 일련번호가 바뀐다. 테스트는 이 시점의 응답을 기준으로 한다.
