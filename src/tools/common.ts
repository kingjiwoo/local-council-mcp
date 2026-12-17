import type { RegionIndex } from "../regions/index.js";
import type { Region } from "../regions/types.js";

export type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

export function text(t: string, isError = false): ToolResult {
  return { content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) };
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
): { departments: string[]; fieldCodes: string[]; label: string; note?: string } | { message: string } {
  const council = [...councils.values()].find((c) => c.lafCd === region.lafCd);
  if (!council) {
    return { message: `${region.name}의 상임위 소관 대응표가 아직 없습니다. committee 없이 분야(field)나 부서 기준으로 조회하세요.` };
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
