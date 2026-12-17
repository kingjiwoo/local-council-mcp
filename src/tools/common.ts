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
