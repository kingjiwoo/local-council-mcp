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
  /** 인구(명). 지방재정365 재정지표 산출에 쓰인 인구 */
  population: number;
}

export interface RegionTable {
  generatedAt: string;
  source: string;
  /** 인구 기준 회계연도 */
  populationYear: number;
  regions: Region[];
}
