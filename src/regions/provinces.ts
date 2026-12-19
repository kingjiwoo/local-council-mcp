import type { Kind } from "./types.js";

/** 지방재정365 광역 약칭 → 정식 이름과 유형. 약칭은 API의 wa_laf_hg_nm 값이다. */
export const PROVINCES: Record<string, { name: string; kind: Kind; aliases: string[] }> = {
  서울: { name: "서울특별시", kind: "특별시", aliases: ["서울시"] },
  부산: { name: "부산광역시", kind: "광역시", aliases: ["부산시"] },
  대구: { name: "대구광역시", kind: "광역시", aliases: ["대구시"] },
  인천: { name: "인천광역시", kind: "광역시", aliases: ["인천시"] },
  광주: { name: "광주광역시", kind: "광역시", aliases: ["광주시"] },
  대전: { name: "대전광역시", kind: "광역시", aliases: ["대전시"] },
  울산: { name: "울산광역시", kind: "광역시", aliases: ["울산시"] },
  세종: { name: "세종특별자치시", kind: "특별자치시", aliases: ["세종시"] },
  경기: { name: "경기도", kind: "도", aliases: [] },
  강원: { name: "강원특별자치도", kind: "특별자치도", aliases: ["강원도"] },
  충북: { name: "충청북도", kind: "도", aliases: [] },
  충남: { name: "충청남도", kind: "도", aliases: [] },
  전북: { name: "전북특별자치도", kind: "특별자치도", aliases: ["전라북도"] },
  전남: { name: "전라남도", kind: "도", aliases: [] },
  경북: { name: "경상북도", kind: "도", aliases: [] },
  경남: { name: "경상남도", kind: "도", aliases: [] },
  제주: { name: "제주특별자치도", kind: "특별자치도", aliases: ["제주도"] },
  전남광주: { name: "전남광주통합특별시", kind: "특별시", aliases: ["전남광주특별시", "광주전남통합특별시", "통합특별시"] },
};
