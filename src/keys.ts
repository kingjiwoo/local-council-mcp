/**
 * 본인 인증키. 공용 키(서버 환경변수)가 한도에 닿으면 의원이 자기 키를 연결에 넣어 계속 쓴다.
 *
 * - 넣는 곳: 헤더 X-Lofin365-Key / X-Law-OC (권장), 또는 연결 주소 ?lofin_key= / ?law_oc= (헤더를 못 넣는 앱용)
 * - 도구 인자로는 받지 않는다(대화와 AI에 키가 남으므로).
 * - 서버는 키를 저장하거나 로그에 남기지 않고 그 요청에만 쓴다. 캐시 저장 이름에도 넣지 않는다.
 * - 공용 키 하루 상한: PUBLIC_DAILY_LIMIT_LOFIN / PUBLIC_DAILY_LIMIT_LAW(자료원 호출 횟수). 없으면 세지 않는다.
 *   CACHE_URL이 있으면 서버 전체에서, 없으면 서버(인스턴스)마다 따로 센다.
 */
import type { Cache } from "./cache/store.js";
import type { ServerDeps } from "./mcp-server.js";
import type { Source } from "./outcome.js";

export interface OwnKeys {
  lofin?: string;
  law?: string;
}

const KEY_RE = /^[A-Za-z0-9._~-]{4,128}$/;
const clean = (v: string | null | undefined) => {
  const s = v?.trim();
  return s && KEY_RE.test(s) ? s : undefined;
};

export function readOwnKeys(headers: { get(name: string): string | null }, url: URL): OwnKeys {
  const lofin = clean(headers.get("x-lofin365-key")) ?? clean(url.searchParams.get("lofin_key"));
  const law = clean(headers.get("x-law-oc")) ?? clean(url.searchParams.get("law_oc"));
  return { ...(lofin ? { lofin } : {}), ...(law ? { law } : {}) };
}

/** 본인 키가 있으면 그 요청만을 위한 클라이언트를 만든다. 캐시는 공용과 같이 쓴다 */
export function withOwnKeys(base: ServerDeps, keys: OwnKeys): ServerDeps {
  if (!keys.lofin && !keys.law) return base;
  const lofin = keys.lofin ? base.lofin.withMemberKey(keys.lofin) : base.lofin;
  return {
    ...base,
    lofin,
    finance: keys.lofin ? base.finance.withClient(lofin) : base.finance,
    law: keys.law ? base.law.withMemberKey(keys.law) : base.law,
  };
}

/** 한국 시간 날짜(YYYYMMDD) */
const kstDay = (now: Date) => new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");

/** 공용 키 하루 상한. 자료원 호출 직전에 불러 넘으면 false */
export function publicQuota(cache: Cache, source: Source, limit: number, now: () => Date = () => new Date()): () => Promise<boolean> {
  return async () => {
    const n = await cache.incr(`lcm:v1:quota:${source}:${kstDay(now())}`, 26 * 3600_000);
    // 0이면 저장소에 닿지 못한 것: 막지 않는다
    return n === 0 || n <= limit;
  };
}

export function limitFromEnv(name: string): number | undefined {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export const OWN_KEY_GUIDE =
  "본인 인증키를 연결에 넣으면 계속 쓸 수 있습니다: 지방재정365 인증키는 lofin365.go.kr 회원가입 후 Open API 인증키 신청, 국가법령정보 OC는 open.law.go.kr에서 OPEN API 활용 신청. 연결 헤더 X-Lofin365-Key·X-Law-OC에 넣거나, 헤더를 못 넣는 앱은 연결 주소 끝에 ?lofin_key=키&law_oc=OC를 붙입니다(그 주소는 남에게 보여주지 마세요). 키를 대화창에 적지 마세요.";

