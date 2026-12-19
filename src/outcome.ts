/**
 * 외부 자료(지방재정365, 국가법령정보센터)를 받지 못한 결과.
 * 어느 자료원에서(source), 어떤 코드로(code), 왜(reason) 받지 못했는지를 끝까지 들고 다닌다.
 * 도구는 이것을 받아 "확인하지 못함" 안내를 만들고, 코드는 오류 분류(고칠 것인지, 피할 수 없는 것인지)에 쓴다.
 */
export type Source = "lofin" | "law";

export interface Unavailable {
  kind: "unavailable";
  source: Source;
  /**
   * 지방재정365: 허브 결과 코드(ERROR-290, ERROR-300 …) 또는 NO_KEY, TOO_MANY_PAGES, HTTP, NETWORK, MALFORMED.
   * 법령정보센터: NO_KEY, AUTH, HTTP, HTML, FORMAT, NETWORK.
   * 서버 안에서 생긴 것: INCOMPLETE(검색 결과를 끝까지 받지 못함), QUOTA(공용 키 한도), MEMBER_KEY(본인 키 거부·한도), DEADLINE(도구 시간 예산 소진).
   */
  code: string;
  reason: string;
  /** code가 HTTP일 때 상태 코드 */
  status?: number;
}

export function unavailable(source: Source, code: string, reason: string, status?: number): Unavailable {
  return { kind: "unavailable", source, code, reason, ...(status ? { status } : {}) };
}

/**
 * 결과 분류. 고쳐야 하는 오류와 피할 수 없는 착오를 가른다.
 * - fix: 이 서버 쪽에서 조치할 것(인증키·설정, 요청 인자 버그, 응답 형식 변경). 다시 불러도 같다.
 * - upstream: 자료원 쪽 일시 문제(5xx, 시간 초과, 점검). 잠시 뒤 다시 부르면 될 수 있다.
 * - data: 자료 자체의 한계(해당 자료 없음, 검색에 걸리지 않음, 일부만 받음). 정상이며 고칠 것이 아니다.
 * - input: 질문이 모호하거나 인자가 모자람(자치단체 이름이 여러 곳 등), 의원이 넣은 본인 키가 거부됨. 사용자에게 되묻는다.
 * - quota: 공용 키가 이용 한도에 닿음. 의원이 본인 키를 넣으면 계속 쓸 수 있다.
 */
export type Category = "fix" | "upstream" | "data" | "input" | "quota";

/** 지방재정365 허브 결과 코드 중 자료원 쪽 장애(서버·DB 오류) */
const LOFIN_UPSTREAM = new Set(["ERROR-500", "ERROR-600", "ERROR-601"]);

export function categorize(u: Unavailable): Category {
  if (u.code === "QUOTA") return "quota";
  if (u.code === "MEMBER_KEY") return "input";
  if (u.code === "INCOMPLETE" || u.code === "TOO_MANY_PAGES") return "data";
  if (u.code === "NETWORK" || u.code === "EMPTY_BODY" || u.code === "DEADLINE") return "upstream";
  if (u.code === "HTTP") return (u.status ?? 500) >= 500 || u.status === 429 ? "upstream" : "fix";
  if (u.source === "law" && u.code === "HTML") return "upstream"; // 점검 안내가 대부분. 인증 거부는 AUTH로 따로 잡는다
  if (u.source === "lofin" && LOFIN_UPSTREAM.has(u.code)) return "upstream";
  // NO_KEY, AUTH, MALFORMED, FORMAT, ERROR-290(인증키), ERROR-300(필수 값), 모르는 코드. ERROR-337(이용 한도)은 클라이언트가 QUOTA·MEMBER_KEY로 바꿔 온다
  return "fix";
}

/** 도구 결과의 _meta에 붙이는 분류 정보 키 */
export const OUTCOME_META_KEY = "local-council-mcp/outcome";

export interface OutcomeMeta {
  category: Category;
  source?: Source;
  code?: string;
}
