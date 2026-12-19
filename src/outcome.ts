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
   * 서버 안에서 생긴 것: INCOMPLETE(검색 결과를 끝까지 받지 못함).
   */
  code: string;
  reason: string;
}

export function unavailable(source: Source, code: string, reason: string): Unavailable {
  return { kind: "unavailable", source, code, reason };
}
