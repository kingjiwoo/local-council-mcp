import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** 레포 루트의 파일을 찾는다. src/·dist/에서 실행하거나 Vercel 함수(/var/task)에서 실행해도 찾도록 후보를 차례로 본다. */
function repoPath(...parts: string[]): string {
  const candidates = [join(process.cwd(), ...parts), join(here, "..", ...parts), join(here, "..", "..", ...parts)];
  return candidates.find((p) => existsSync(p)) ?? candidates[0]!;
}

export const config = {
  lofinApiKey: process.env.LOFIN365_API_KEY?.trim() || undefined,
  /** 국가법령정보센터 Open API 인증값(OC). 없으면 조례 도구만 '키 미설정'으로 안내하고 재정 도구는 그대로 동작 */
  lawOc: process.env.LAW_OC?.trim() || undefined,
  port: Number(process.env.PORT ?? 3000),
  /** 아이콘 등 공개 파일의 기준 주소 */
  publicUrl: (process.env.PUBLIC_URL ?? "https://local-council-mcp.vercel.app").replace(/\/$/, ""),
  regionsPath: process.env.REGIONS_PATH ?? repoPath("data", "regions.json"),
  regionChangesPath: process.env.REGION_CHANGES_PATH ?? repoPath("data", "region-changes.json"),
  councilsDir: process.env.COUNCILS_DIR ?? repoPath("councils"),
  /** 법령정보센터 기초자치단체 기관코드(scripts/gen-law-orgs.ts로 만듦) */
  lawOrgsPath: process.env.LAW_ORGS_PATH ?? repoPath("data", "law-orgs.json"),
};
