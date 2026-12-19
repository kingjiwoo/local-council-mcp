/**
 * 지방재정365 자치단체와 국가법령정보센터 자치법규의 기관 이름·코드 대응.
 *
 * - 검색 org 파라미터: 광역 기관코드(행정표준코드)를 주면 그 광역과 소속 기초의 자치법규만 나온다.
 *   전국 검색은 '서울특별시의회'처럼 결과가 1,000건을 넘어 원하는 조례가 뒤로 밀린다.
 * - 2026-12-19 실제 호출로 확인: 아래 코드마다 그 광역 이름의 자치법규가 나옴.
 * - 광주광역시·전라남도는 법령정보센터에서 '전남광주통합특별시'로 바뀌어 있고(옛 광역은 '(구)광주광역시'),
 *   지방재정365는 아직 나눠 쓴다. 통합특별시 기관코드는 확인하지 못해 org 없이 전국 검색한다.
 */
import { readFileSync } from "node:fs";
import { config } from "../config.js";
import type { Region } from "../regions/types.js";

/** 지방재정365 광역 코드 → 법령정보센터 광역 기관코드 */
const PROVINCE_ORG: Record<string, string> = {
  "1100000": "6110000", // 서울특별시
  "2600000": "6260000", // 부산광역시
  "2700000": "6270000", // 대구광역시
  "2800000": "6280000", // 인천광역시
  "3000000": "6300000", // 대전광역시
  "3100000": "6310000", // 울산광역시
  "3200000": "5690000", // 세종특별자치시
  "4100000": "6410000", // 경기도
  "4200000": "6530000", // 강원특별자치도
  "4300000": "6430000", // 충청북도
  "4400000": "6440000", // 충청남도
  "4500000": "6540000", // 전북특별자치도
  "4700000": "6470000", // 경상북도
  "4800000": "6480000", // 경상남도
  "4900000": "6500000", // 제주특별자치도
};

/** 법령정보센터에서 광역 이름이 바뀐 곳: 지방재정365 광역 코드 → 법령정보센터 광역 이름 */
const PROVINCE_RENAMED: Record<string, string> = {
  "2900000": "전남광주통합특별시", // 광주광역시
  "4600000": "전남광주통합특별시", // 전라남도
};

const squash = (s: string) => s.replace(/\s+/g, "");

/** 검색 org 파라미터로 쓸 광역 기관코드. 모르면 undefined(전국 검색) */
export function lawOrgCode(region: Region): string | undefined {
  return PROVINCE_ORG[region.provinceCd];
}

/** 법령정보센터 지자체기관명으로 나올 수 있는 이름들(공백 제거). 예: ["서울특별시도봉구"] */
export function lawOrgNames(region: Region): string[] {
  const names = [squash(region.name)];
  const renamed = PROVINCE_RENAMED[region.provinceCd];
  if (renamed) names.push(squash(region.level === "기초" ? `${renamed} ${region.shortName}` : renamed));
  return names;
}

export function isOrgOf(region: Region, org: string): boolean {
  return lawOrgNames(region).includes(squash(org));
}

/** 여러 자치단체가 모두 한 광역이면 그 기관코드 */
export function commonOrgCode(regions: Region[]): string | undefined {
  const codes = new Set(regions.map(lawOrgCode));
  return codes.size === 1 ? [...codes][0] : undefined;
}

let localCodes: Record<string, string> | undefined;

/**
 * 자치단체 자신의 법령정보센터 기관코드. 광역은 위 표, 기초는 data/law-orgs.json(2026-12-20 실제 호출로 맞춤).
 * 법령-자치법규 연계 목록(lnkOrg)과 한 자치단체의 자치법규 전체(org=광역&sborg=기초)에 쓴다. 모르면 undefined
 */
export function lawOwnOrgCode(region: Region): string | undefined {
  if (region.level === "광역") return PROVINCE_ORG[region.lafCd];
  if (!localCodes) {
    try {
      localCodes = (JSON.parse(readFileSync(config.lawOrgsPath, "utf8")) as { locals: Record<string, string> }).locals;
    } catch {
      localCodes = {};
    }
  }
  return localCodes[region.lafCd];
}
