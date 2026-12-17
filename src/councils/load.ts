import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { CouncilSchema, type Council } from "./schema.js";

/** councils/ 디렉터리의 설정 파일을 모두 읽어 검증한다. 형식이 틀리면 시작 단계에서 실패시킨다. */
export function loadCouncils(dir: string): Map<string, Council> {
  const out = new Map<string, Council>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
    const raw: unknown = JSON.parse(readFileSync(join(dir, file), "utf8"));
    const parsed = CouncilSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`의회 설정 파일 형식 오류: ${file}\n${parsed.error.message}`);
    }
    if (out.has(parsed.data.id)) throw new Error(`의회 id 중복: ${parsed.data.id}`);
    out.set(parsed.data.id, parsed.data);
  }
  return out;
}
