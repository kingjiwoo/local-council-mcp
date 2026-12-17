import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const config = {
  lofinApiKey: process.env.LOFIN365_API_KEY?.trim() || undefined,
  port: Number(process.env.PORT ?? 3000),
  /** src/ 또는 dist/ 어디서 실행해도 레포 루트의 councils/를 찾는다 */
  regionsPath: process.env.REGIONS_PATH ?? join(here, "..", "data", "regions.json"),
  councilsDir: process.env.COUNCILS_DIR ?? join(here, "..", "councils"),
};
