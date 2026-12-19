import type { RegionIndex } from "../regions/index.js";
import type { Region } from "../regions/types.js";
import type { Unavailable } from "../outcome.js";
import { EMPTY_PREFIX, UNAVAILABLE_PREFIX } from "../format.js";

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export function text(t: string, isError = false): ToolResult {
  return { content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) };
}

/** 자료를 받지 못했을 때(법령정보센터). "없다"고 단정하지 않게 [UNCONFIRMED]를 붙인다. */
export function unconfirmed(subject: string, u: Unavailable): string {
  return `${UNAVAILABLE_PREFIX} [UNCONFIRMED]: ${subject}. ${u.reason}.`;
}

/** 지방재정365 한 해 자료가 없거나 받지 못했을 때 */
export function noYearData(subject: string, d: { kind: "empty"; reason: string } | Unavailable): ToolResult {
  const head = d.kind === "unavailable" ? UNAVAILABLE_PREFIX : EMPTY_PREFIX;
  return text(`${head}: ${subject}. ${d.reason}`, d.kind === "unavailable");
}

/** 자치단체를 하나로 정한다. 못 정하면 사용자에게 보여줄 안내를 돌려준다. */
export function pickRegion(regions: RegionIndex, query: string): { region: Region } | { message: string } {
  const r = regions.resolve(query);
  if (r.kind === "found") return { region: r.region };
  if (r.kind === "ambiguous") {
    return {
      message:
        `'${query}'에 해당하는 자치단체가 여러 곳입니다: ${r.candidates.map((c) => c.name).join(", ")}. ` +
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
): { departments: string[]; fieldCodes: string[]; label: string; note?: string } | { message: string } {
  const council = [...councils.values()].find((c) => c.lafCd === region.lafCd);
  if (!council || !council.committees.length) {
    return {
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
