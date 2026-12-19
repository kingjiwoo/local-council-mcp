/**
 * 운영 로그. 개발자가 알아야 하는 결과(fix, upstream)만 JSON 한 줄로 남긴다.
 * 도구 응답은 의원이 보는 AI 화면에만 가므로, 서버를 고쳐야 하는 오류는 여기에 남기지 않으면 아무도 모른다.
 *
 * - fix: console.warn. 인증키·설정, 요청 인자 버그, 응답 형식 변경, 이용 한도, 처리하지 못한 예외
 * - upstream: console.info. 자료원 일시 장애. 한 번은 괜찮고, 많이 쌓이면 자료원에 문의한다
 * - quota: console.info. 공용 키가 한도에 닿음. 자주 나오면 상한이나 키를 늘린다
 * - data, input은 남기지 않는다(정상)
 *
 * 질문 내용(검색어, 자치단체 이름 등)은 남기지 않는다. 자료원, 코드, 데이터셋·API 경로, 도구 이름만 남긴다.
 * Vercel에서는 `vercel logs`나 대시보드 Logs에서 "category":"fix"로 찾는다.
 * OUTCOME_LOG=off면 남기지 않는다(테스트).
 */
import { categorize, type Category, type Unavailable } from "./outcome.js";

export interface OutcomeEvent {
  evt: "outcome";
  category: Category;
  source: "lofin" | "law" | "server";
  code: string;
  /** 데이터셋 코드(지방재정365), API 경로(법령정보센터) 또는 도구 이름 */
  op: string;
  status?: number;
  message?: string;
}

type Sink = (e: OutcomeEvent) => void;

const defaultSink: Sink = (e) => {
  if (process.env.OUTCOME_LOG === "off") return;
  const line = JSON.stringify({ ...e, at: new Date().toISOString() });
  if (e.category === "fix") console.warn(line);
  else console.info(line);
};

let sink: Sink = defaultSink;

/** 테스트에서 로그를 받아 보거나 끈다. 인자 없이 부르면 기본으로 돌아간다. */
export function setOutcomeSink(s?: Sink): void {
  sink = s ?? defaultSink;
}

/** 자료를 받지 못한 결과를 분류해, 개발자가 알아야 하는 것만 남긴다. u를 그대로 돌려준다. */
export function reportUnavailable<T extends Unavailable>(u: T, op: string): T {
  const category = categorize(u);
  if (category === "fix" || category === "upstream" || category === "quota") {
    sink({ evt: "outcome", category, source: u.source, code: u.code, op, ...(u.status ? { status: u.status } : {}) });
  }
  return u;
}

/** 도구 처리 중 처리하지 못한 예외 */
export function reportException(op: string, e: unknown): void {
  const message = (e instanceof Error ? `${e.name}: ${e.message}` : String(e)).slice(0, 200);
  sink({ evt: "outcome", category: "fix", source: "server", code: "EXCEPTION", op, message });
}
