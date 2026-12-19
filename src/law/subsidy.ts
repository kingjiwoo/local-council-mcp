/**
 * 광역 지방보조금 조례 시행규칙의 '보조 대상 사업과 보조율' 별표 읽기.
 * 예: 「서울특별시 지방보조금 관리 조례 시행규칙」 별표 1 '보조금 지급대상사업의 범위와 시비보조율(제2조 관련)'.
 * 별표 본문은 상자 그림 문자(│ ├ ┌ └)로 그린 표다. 한 사업이 여러 줄에 걸치고, 새 사업은 첫 칸이 '번호. '로 시작한다.
 * 원문의 글머리표 일부는 '?'로 깨져 온다(법령정보센터 응답 그대로). 보여 줄 때 '·'로 바꾼다.
 */
import type { OrdinAnnex } from "./client.js";

export interface RateRow {
  no: number;
  name: string;
  rate: string;
  note: string;
}

const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
const squash = (s: string) => s.replace(/\s+/g, "");

/** 보조율 표로 보이는 별표(제목에 '보조율'이 들고 본문이 있는 것) */
export function rateAnnexes(annexes: OrdinAnnex[] | undefined): OrdinAnnex[] {
  return (annexes ?? []).filter((a) => /보조율/.test(a.title) && !/차등/.test(a.title) && a.content?.length);
}

/** 상자 표에서 '번호. 사업명 │ 보조율 │ 비고' 행을 읽는다. 열이 3개가 아닌 줄은 건너뛴다 */
export function parseRateTable(lines: string[]): RateRow[] {
  const rows: RateRow[] = [];
  let cur: { no: number; cells: string[][] } | undefined;
  const flush = () => {
    if (!cur) return;
    const [name, rate, note] = cur.cells.map((c) => c.filter(Boolean));
    rows.push({
      no: cur.no,
      name: tidy(name!.join(" ")).replace(/^\d+\.\s*/, ""),
      rate: tidy(rate!.join(" ")),
      note: note!.map((n) => tidy(n.replace(/^\?/, "·"))).join(" "),
    });
    cur = undefined;
  };
  for (const raw of lines) {
    // 국가 법령 별표는 바깥 테두리가 굵은 선(┃)이다
    const line = raw.trim().replace(/^┃|┃$/g, "│");
    if (!line.startsWith("│")) continue;
    const cells = line.split("│").slice(1, -1).map(tidy);
    if (cells.length !== 3) continue;
    const m = cells[0]!.match(/^(\d+)\.\s*/);
    if (m) {
      flush();
      cur = { no: Number(m[1]), cells: cells.map((c) => [c]) };
    } else if (cur) {
      cells.forEach((c, i) => cur!.cells[i]!.push(c));
    }
  }
  flush();
  return rows;
}

/** 낱말이 사업명에 든 행, 그리고 '그 밖에' 같은 포괄 항목 */
export function matchRates(rows: RateRow[], keywords: string[]): { hits: RateRow[]; catchAll: RateRow[] } {
  const ks = keywords.map(squash).filter(Boolean);
  const hits = rows.filter((r) => ks.some((k) => squash(r.name).includes(k)));
  const catchAll = rows.filter((r) => /^그\s*밖에|^기타/.test(r.name) && !hits.includes(r));
  return { hits, catchAll };
}
