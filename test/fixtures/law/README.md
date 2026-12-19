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
| `search_seoul_goryp.xml` | `org=6110000&knd=30001`, '고립' (35건) |
| `search_seoul_bojogeum.xml` | `org=6110000&knd=30001`, '보조금' (45건) |
| `ordin_2001369.json` | MST=2001369 「서울특별시 고독사 예방 및 사회적 고립가구 안전망 확충을 위한 조례」(2025-01-03 시행) |
| `ordin_2054509.json` | MST=2054509 「서울특별시 사회적 고립청년 지원에 관한 조례」(2025-07-14 시행) |
| `ordin_2070423.json` | MST=2070423 「서울특별시 지방보조금 관리 조례」(2025-09-29 시행) |
| `ordin_2130717.json` | MST=2130717 「서울특별시 지방보조금 관리 조례 시행규칙」(2026-06-01 시행). 조문 앞 4개와 별표 1(시비보조율 91개 사업)·별표 2만 남김. 별표는 최상위 `별표단위`로 온다 |
| `search_seoul_bojogeum_rule.xml` | lawSearch.do query="서울특별시 지방보조금 관리 조례 시행규칙", knd=30002, org=6110000 (1건) |
| `search_law_bojogeum.xml` | lawSearch.do target=law query="보조금 관리에 관한 법률" (5건, 시행령 포함). 2026-12-20 |
| `search_law_fiscal.xml` · `search_law_godoksa.xml` | target=law query="국가재정법", "고독사" |
| `law_292123.json` | target=law MST=292123 「보조금 관리에 관한 법률 시행령」(2026-12-03 시행). 제4조와 별표 1(기준보조율 122개 사업)·별표 2만 남김. 별표 바깥 테두리가 굵은 선(┃) |
| `law_286449.json` · `law_292785.json` · `law_254853.json` | 「보조금 관리에 관한 법률」 제4조, 「국가재정법」 제31조, 「고독사 예방 및 관리에 관한 법률」 제16·19조만 남김 |
| `auth_error.{xml,json}` | 틀린 인증키로 호출했을 때(HTTP 200, '사용자 정보 검증에 실패하였습니다') |

조례가 개정되면 일련번호가 바뀐다. 테스트는 이 시점의 응답을 기준으로 한다.
| `oldnew_search_car.xml` | lawSearch.do target=oldAndNew query=자동차관리법 시행규칙 (2026-12-20, OC 마스킹) |
| `oldnew_292991.json` | lawService.do target=oldAndNew MST=292991 신구법 비교. 조문 앞 24개만 남김 |
