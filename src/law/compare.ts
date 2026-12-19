/**
 * 같은 취지 조례를 조문 단위로 맞대 보기. 조례마다 '지원 대상', '실태조사', '위원회' 같은 항목이 어느 조에 있는지 찾는다.
 * 조 제목을 먼저 보고, 재정지원처럼 제목에 잘 안 드러나는 항목은 본문 낱말로도 본다.
 */
import type { OrdinArticle, OrdinText } from "./client.js";

const squash = (s: string) => s.replace(/\s+/g, "");

export interface Item {
  key: string;
  /** 조 제목에 든 낱말(정규식) */
  title: RegExp;
  /** 본문에 든 낱말(정규식). 있으면 제목에 없어도 잡는다 */
  body?: RegExp;
}

/** 비교 항목. 순서대로 표에 나온다 */
export const ITEMS: Item[] = [
  { key: "정의", title: /정의/ },
  { key: "책무", title: /책무|역할/ },
  { key: "기본계획·시행계획", title: /계획/ },
  { key: "실태조사", title: /실태조사|조사/ },
  { key: "지원 대상", title: /대상/ },
  { key: "대상자 발굴", title: /발굴/ },
  { key: "지원 사업", title: /지원사업|사업|지원$|지원\b/ },
  { key: "재정 지원", title: /재정|비용|경비|보조/, body: /재정적지원|재정지원|예산의범위|경비의전부|비용의전부|보조할수/ },
  { key: "위원회", title: /위원회/ },
  { key: "센터·지원시설", title: /센터|지원기관|전담기관|시설/ },
  { key: "전문인력", title: /전문가|전문인력|인력/ },
  { key: "위탁", title: /위탁/ },
  { key: "협력·연계", title: /협력|연계|협약|네트워크/ },
  { key: "홍보·교육", title: /홍보|교육|인식개선/ },
  { key: "포상", title: /포상/ },
  { key: "개인정보", title: /개인정보|정보보호|비밀/ },
];

export function itemsOf(t: OrdinText): Map<string, OrdinArticle[]> {
  const m = new Map<string, OrdinArticle[]>();
  for (const it of ITEMS) {
    const hits = t.articles.filter((a) => it.title.test(squash(a.title)) || (it.body ? it.body.test(squash(a.text)) : false));
    if (hits.length) m.set(it.key, hits);
  }
  return m;
}

/** 기준 조례에 없고 다른 조례에 있는 항목, 기준 조례에만 있는 항목 */
export function diffItems(base: Map<string, OrdinArticle[]>, others: Map<string, OrdinArticle[]>[]): { missing: string[]; onlyBase: string[] } {
  const missing = ITEMS.map((i) => i.key).filter((k) => !base.has(k) && others.some((o) => o.has(k)));
  const onlyBase = ITEMS.map((i) => i.key).filter((k) => base.has(k) && others.length > 0 && others.every((o) => !o.has(k)));
  return { missing, onlyBase };
}
