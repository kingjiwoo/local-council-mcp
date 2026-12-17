import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { config } from "../src/config.js";
import { loadCouncils } from "../src/councils/load.js";

describe("의회 설정", () => {
  it("레포의 설정 파일이 모두 검증을 통과한다", () => {
    const councils = loadCouncils(config.councilsDir);
    expect(councils.get("dobong")).toMatchObject({ type: "기초", lafCd: "1120000" });
    expect(councils.get("seoul")).toMatchObject({ type: "광역", lafCd: "1100000", compareGroup: "other-provinces" });
  });

  it("형식이 틀린 파일은 파일명과 함께 실패한다", () => {
    const dir = mkdtempSync(join(tmpdir(), "councils-"));
    writeFileSync(join(dir, "bad.json"), JSON.stringify({ id: "bad", lafCd: "12" }));
    expect(() => loadCouncils(dir)).toThrow(/bad\.json/);
  });
});
