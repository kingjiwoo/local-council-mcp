/**
 * 국비(국고보조) 근거 읽기: 법률의 '국가가 지방자치단체에 비용을 보조할 수 있다' 조항, 국고보조 신청 시기.
 * 기준보조율 표(「보조금 관리에 관한 법률 시행령」 별표 1)는 subsidy.ts의 표 읽기를 그대로 쓴다.
 */
import { formatYmd } from "../format.js";
import type { OrdinArticle, OrdinText } from "./client.js";

const squash = (s: string) => s.replace(/\s+/g, "");
const MONEY = /비용|경비|예산|재정/;
const GIVE = /보조|지원|출연/;

/** 국가가 비용을 보조·지원하는 조항. local은 지방자치단체가 받는 쪽으로 적혀 있는지 */
export function nationalSupportArticles(t: OrdinText): { article: OrdinArticle; local: boolean }[] {
  return t.articles
    .filter((a) => {
      const s = squash(a.text);
      return /국가/.test(s) && MONEY.test(s) && GIVE.test(s);
    })
    .map((a) => ({ article: a, local: a.text.split("\n").some(isLocalGrant) }));
}

/** '국가는 … 지방자치단체에 보조(지원)할 수 있다' 꼴의 줄 */
export function isLocalGrant(line: string): boolean {
  const s = squash(line);
  return /국가/.test(s) && /지방자치단체(에|에게|에대하여)/.test(s) && GIVE.test(s) && MONEY.test(s);
}

/** 조문에서 국가의 비용 보조·지원 줄만(첫 줄은 항상) */
export function nationalLines(text: string): string {
  const lines = text.split("\n");
  const keep = lines.filter((l, i) => i === 0 || (/국가/.test(l) && GIVE.test(l)));
  return (keep.length < lines.length ? [...keep, "(관련 없는 항·호 생략)"] : keep).join("\n");
}

/** 국고보조 신청 시기. 보조금법 제4조④: 제출일은 해당 회계연도 전년도 4월 30일 이전 */
export function nationalTiming(today: string): string {
  const y = Number(today.slice(0, 4));
  const target = today <= `${y}0430` ? y + 1 : y + 2;
  return (
    `국고보조금 예산 계상 신청의 제출일은 해당 회계연도 전년도 4월 30일 이전입니다(보조금법 제4조④, 구체 일정·서식은 중앙부처가 정함). ` +
    `오늘(${formatYmd(today)}) 기준으로 새로 신청할 수 있는 가장 빠른 대상은 ${target}년 국가 예산(${target - 1}-04-30 이전 신청)입니다. ` +
    "부처 공모사업은 일정이 따로 있으니 해당 부처 공고를 확인하세요."
  );
}
