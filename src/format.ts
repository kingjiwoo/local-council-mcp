/**
 * 응답 표기 규칙: 금액은 억원으로 통일하고 단위를 매번 적는다.
 * 모든 응답 끝에 출처와 기준일을 붙인다.
 */

export const SOURCE_NAME = "지방재정365(행정안전부)";

/** 원 → 억원 문자열. 예: 908_868_937_878 → "9,088.7억원" */
export function formatEok(won: number, digits = 1): string {
  const eok = won / 1e8;
  // 0.1억원 미만은 소수 둘째 자리까지 보여 0.0억원으로 뭉개지지 않게 한다.
  if (won !== 0 && Math.abs(eok) < 0.1) digits = 2;
  return `${eok.toLocaleString("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits })}억원`;
}

/** 비율(0~1) → "61.2%" */
export function formatPct(ratio: number, digits = 1): string {
  if (!Number.isFinite(ratio)) return "계산 불가";
  // 1% 미만은 순위 차이가 보이도록 소수 둘째 자리까지
  if (ratio !== 0 && Math.abs(ratio) < 0.01) digits = Math.max(digits, 2);
  return `${(ratio * 100).toFixed(digits)}%`;
}

/** YYYYMMDD → YYYY-MM-DD */
export function formatYmd(ymd: string): string {
  return /^\d{8}$/.test(ymd) ? `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}` : ymd;
}

export function sourceLine(datasetName: string, asOf: string): string {
  return `출처: ${SOURCE_NAME} 「${datasetName}」, ${formatYmd(asOf)} 기준`;
}

/** 모든 재정 도구 응답에 붙이는 데이터 한계 문구 */
export const DATA_LIMITS = [
  "지방재정365는 의회 의결 뒤 확정된 금액만 제공합니다. 집행부 원안 대비 의회의 삭감·증액 여부와 그 이유, 의결 과정은 이 데이터로 알 수 없습니다.",
  "교육청 예산(교육비특별회계)은 이 도구의 조회 범위가 아닙니다.",
].join(" ");

export const UNAVAILABLE_PREFIX = "확인하지 못함";
export const EMPTY_PREFIX = "해당 데이터 없음";
export const NO_MATCH_PREFIX = "찾지 못함";

/** 증감률. 전년이 0이면 "신규" */
export function formatRate(rate: number): string {
  if (rate === Infinity) return "신규";
  if (!Number.isFinite(rate)) return "-";
  const pct = rate * 100;
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

/** 증감액(억원), 부호 포함 */
export function formatDiffEok(won: number): string {
  return `${won > 0 ? "+" : ""}${formatEok(won)}`;
}

export function table(header: string[], rows: string[][]): string {
  const esc = (c: string) => c.replace(/\|/g, "\\|");
  return [
    `| ${header.join(" | ")} |`,
    `|${header.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`),
  ].join("\n");
}

/** 받침에 맞춘 조사. 예: josa("도봉구", "은", "는") → "도봉구는" */
export function josa(word: string, withBatchim: string, without: string): string {
  const last = word.charCodeAt(word.length - 1);
  if (last < 0xac00 || last > 0xd7a3) return `${word}${withBatchim}(${without})`;
  return word + ((last - 0xac00) % 28 ? withBatchim : without);
}
