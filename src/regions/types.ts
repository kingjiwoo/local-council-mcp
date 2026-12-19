export type Level = "광역" | "기초";
export type Kind = "특별시" | "광역시" | "특별자치시" | "도" | "특별자치도" | "시" | "군" | "구";

export interface Region {
  /** 지방재정365 자치단체 코드 */
  lafCd: string;
  /** 정식 이름. 예: "서울특별시 도봉구", "서울특별시" */
  name: string;
  /** 짧은 이름. 예: "도봉구", "서울" */
  shortName: string;
  level: Level;
  kind: Kind;
  /** 소속 광역 코드(광역이면 자기 자신) */
  provinceCd: string;
  /** 인구(명). 지방재정365 재정지표 산출에 쓰인 인구. 새로 생긴 곳처럼 공식 인구가 아직 없으면 null */
  population: number | null;
  /** 출범일(YYYYMMDD). 이 날 전 자료는 없다 */
  since?: string;
  /** 마지막 날(YYYYMMDD). 폐지·통합된 곳 */
  until?: string;
  /** 폐지·통합 뒤 사무를 잇는 자치단체 코드 */
  successors?: string[];
  /** 이름이 바뀐 곳의 옛 짧은 이름. 예: 서해구 ← 서구 */
  formerNames?: string[];
  renamedOn?: string;
  /** 지방재정365 광역 코드가 자치단체 코드와 다를 때(전남광주통합특별시: 본청 6100000, 광역 1300000) */
  waLafCd?: string;
  /** 기존 자치단체에서 나뉘어 생긴 곳: 나뉘어 나온 곳의 코드 */
  splitFrom?: string[];
  /** 개편이 있던 해에 답에 붙일 안내(renamedOn 해까지) */
  changeNote?: string;
  /** 인구를 다른 곳의 합으로 계산했을 때 그 코드들 */
  populationFrom?: string[];
}

export interface RegionChanges {
  asOf: string;
  source: string;
  add: Region[];
  update: (Partial<Region> & { lafCd: string })[];
}

export interface RegionTable {
  generatedAt: string;
  source: string;
  /** 인구 기준 회계연도 */
  populationYear: number;
  regions: Region[];
}
