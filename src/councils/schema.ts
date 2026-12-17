import { z } from "zod";

/**
 * 의회별 설정. 광역과 기초의 차이(비교 그룹, 의결 기한, 상임위 소관)를 코드 대신 설정으로 둔다.
 * 파일 위치: councils/<id>.json
 */
export const CommitteeSchema = z.object({
  name: z.string(),
  /** 소관 설명(국 이름 등) */
  scope: z.string().optional(),
  /** 지방재정365 분야 코드(fld_cd), 예: "080" 사회복지 */
  fieldCodes: z.array(z.string()).default([]),
  /** 부서명에 이 문자열이 들어가면 소관으로 본다. 예: "복지정책과" */
  departments: z.array(z.string()).default([]),
});

export const CouncilSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  name: z.string(),
  type: z.enum(["광역", "기초"]),
  /** 지방재정365 자치단체 코드(laf_cd) */
  lafCd: z.string().regex(/^\d{7}$/),
  regionName: z.string(),
  /** 비교 기본값. 광역=다른 시도, 기초=같은 광역의 기초 */
  compareGroup: z.enum(["other-provinces", "same-province-local"]),
  /** 본예산 의결 기한 안내(지방자치법 제142조 제2항) */
  budgetDeadline: z.string(),
  committees: z.array(CommitteeSchema).default([]),
  /** 대응표를 누가 언제 어떤 자료로 만들었는지 */
  mappingNote: z.string().optional(),
});

export type Council = z.infer<typeof CouncilSchema>;
export type Committee = z.infer<typeof CommitteeSchema>;
