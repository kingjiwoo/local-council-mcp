import { OWN_KEY_GUIDE } from "../keys.js";
import type { RegionIndex } from "../regions/index.js";
import type { Region } from "../regions/types.js";
import { type Category, categorize, OUTCOME_META_KEY, type OutcomeMeta, type Unavailable } from "../outcome.js";
import { EMPTY_PREFIX, NO_MATCH_PREFIX, UNAVAILABLE_PREFIX } from "../format.js";

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean; _meta?: Record<string, unknown> };

export function text(t: string, isError = false): ToolResult {
  return { content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) };
}

/*
 * 결과 안내 라벨. LLM이 "없음"과 "확인하지 못함"을 섞지 않게 본문 맨 앞에 붙인다.
 *   [UNCONFIRMED] 확인하지 못함: 자료를 받지 못했다. '없다'고 답하면 안 된다.
 *   [NO_DATA]     해당 데이터 없음: 자료원이 그 조건의 자료가 없다고 답했다.
 *   [NO_MATCH]    찾지 못함: 검색에 걸리지 않았다. 이름이 다를 수 있어 '없다'고 단정할 수 없다.
 *   [NEEDS_INPUT] 질문이 모호하거나 인자가 모자란다. 사용자에게 되묻는다.
 * 분류(fix/upstream/data/input)는 _meta[OUTCOME_META_KEY]에 넣고, 자료 한계(data)가 아니면 isError를 붙인다.
 */

const HINT: Record<Category, string> = {
  upstream: "자료원 쪽 일시 문제로 보입니다. 잠시 뒤 한 번 더 조회해 보고, 그래도 안 되면 확인하지 못했다고 전하세요.",
  fix: "이 서버의 설정이나 코드 문제로 보여 다시 조회해도 같을 가능성이 큽니다. 확인하지 못했다고 전하세요(서버 운영자 확인 필요).",
  data: "",
  input: "",
  quota: OWN_KEY_GUIDE,
};

export function withMeta(r: ToolResult, meta: OutcomeMeta): ToolResult {
  return { ...r, ...(meta.category !== "data" ? { isError: true } : {}), _meta: { ...r._meta, [OUTCOME_META_KEY]: meta } };
}

export function metaOf(u: Unavailable): OutcomeMeta {
  return { category: categorize(u), source: u.source, code: u.code };
}

const trimDot = (s: string) => s.trim().replace(/[.。]+$/, "");

/** 자료를 받지 못했다는 한 줄. 분류에 따라 다시 조회할지 알려 준다. */
export function unconfirmed(subject: string, u: Unavailable): string {
  const hint = HINT[categorize(u)];
  return `${UNAVAILABLE_PREFIX} [UNCONFIRMED]: ${subject}. ${trimDot(u.reason)}. '없다'고 답하지 마세요.${hint ? ` ${hint}` : ""}`;
}

/** 자료를 받지 못해 도구가 답하지 못할 때 */
export function failed(subject: string, u: Unavailable, extra: string[] = []): ToolResult {
  return withMeta(text([unconfirmed(subject, u), ...extra].join("\n")), metaOf(u));
}

/** 자료원이 그 조건의 자료가 없다고 답했을 때 */
export function noData(subject: string, reason: string): ToolResult {
  return withMeta(text(`${EMPTY_PREFIX} [NO_DATA]: ${subject}. ${reason}`), { category: "data" });
}

/** 검색에 걸리지 않았다는 한 줄 */
export function noMatchLine(subject: string, detail: string): string {
  return `${NO_MATCH_PREFIX} [NO_MATCH]: ${subject}. ${detail}`;
}

/** 질문이 모호하거나 인자가 모자랄 때 */
export function needInput(message: string): ToolResult {
  return withMeta(text(`[NEEDS_INPUT] ${message}`), { category: "input" });
}

/** pickRegion·committeeScope 등이 돌려준 안내 */
export function notice(m: { message: string; category?: Category }): ToolResult {
  return m.category === "data" ? withMeta(text(m.message), { category: "data" }) : needInput(m.message);
}

/** 지방재정365 한 해 자료가 없거나 받지 못했을 때 */
export function noYearData(subject: string, d: { kind: "empty"; reason: string } | Unavailable): ToolResult {
  return d.kind === "unavailable" ? failed(subject, d) : noData(subject, d.reason);
}

/** 자치단체를 하나로 정한다. 못 정하면 사용자에게 보여줄 안내를 돌려준다. */
export function pickRegion(regions: RegionIndex, query: string): { region: Region } | { message: string } {
  const r = regions.resolve(query);
  if (r.kind === "found") return { region: r.region };
  if (r.kind === "ambiguous") {
    return {
      message:
        `'${query}'에 해당하는 자치단체가 여러 곳입니다: ${r.candidates.map((c) => c.name + (c.until ? `(${c.until.slice(0, 4)}-${c.until.slice(4, 6)}-${c.until.slice(6)}까지)` : c.formerNames?.length ? `(옛 ${c.formerNames.join("·")})` : "")).join(", ")}. ` +
        "어느 곳인지 사용자에게 물어본 뒤 광역 이름을 붙여 다시 조회하세요(예: '서울 중구').",
    };
  }
  return { message: `'${query}'에 해당하는 자치단체를 찾지 못했습니다. resolve_region으로 이름을 확인하세요.` };
}

/** 동시에 limit개까지만 실행한다(지방재정365에 한꺼번에 몰리지 않게). */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return out;
}

/** 상임위 이름 → 소관 부서·분야. 의회 설정이 없으면 안내를 돌려준다. */
export function committeeScope(
  councils: Map<string, import("../councils/schema.js").Council>,
  region: Region,
  name: string,
  /** get_committee_scope가 등록돼 있는지(법령정보센터 인증키) */
  hasLaw = false,
): { departments: string[]; fieldCodes: string[]; label: string; note?: string } | { message: string; category?: Category } {
  const council = [...councils.values()].find((c) => c.lafCd === region.lafCd);
  if (!council || !council.committees.length) {
    return {
      category: "data",
      message:
        `${region.name} 의회의 상임위 소관 대응표는 이 서버에 없습니다(대응표는 선택 사항입니다). ` +
        (hasLaw
          ? "get_committee_scope로 그 의회의 상임위 소관 조문(의회 기본 조례, 위원회 조례 등)을 확인해 소관 실국·부서를 정한 뒤, "
          : "그 의회의 상임위 소관을 정한 조례(의회 기본 조례, 위원회 조례 등)를 법령 검색 도구로 확인해 소관 실국·부서를 정한 뒤, ") +
        "committee 없이 departments=[소관 실국·부서 이름]으로 다시 조회하세요. 조례를 확인하지 못했으면 분야(field)로 조회하고, " +
        "어느 쪽이든 어떤 부서·분야를 소관으로 봤는지 사용자에게 밝히세요.",
    };
  }
  const q = name.replace(/\s+/g, "");
  const found = council.committees.filter((c) => c.name.replace(/\s+/g, "").includes(q));
  if (found.length !== 1) {
    const list = council.committees.map((c) => c.name).join(", ");
    return { message: `${council.name}에서 '${name}' 위원회를 ${found.length ? "하나로 정하지" : "찾지"} 못했습니다. 상임위: ${list || "(대응표 없음)"}` };
  }
  const c = found[0]!;
  return {
    departments: c.departments,
    fieldCodes: c.fieldCodes,
    label: `${council.name} ${c.name} 소관${c.scope ? `(${c.scope})` : ""}`,
    note: council.mappingNote,
  };
}
