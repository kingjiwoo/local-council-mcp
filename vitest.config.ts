import { defineConfig } from "vitest/config";

export default defineConfig({
  // 운영 로그(src/log.ts)를 테스트 출력에 섞지 않는다. 로그를 보는 테스트는 setOutcomeSink로 받는다.
  test: { env: { OUTCOME_LOG: "off" } },
});
