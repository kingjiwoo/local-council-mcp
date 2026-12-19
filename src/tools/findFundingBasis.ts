/**
 * 시·도비 요청 근거 찾기.
 * 구(시·군) 예산이 막힌 사업(의회 삭감, 단체장 부동의 등)을 시·도 보조로 추진할 수 있는지 볼 때,
 * 근거가 될 만한 자료를 한 번에 모은다: 광역의 같은 취지 조례의 재정지원 조항, 광역 지방보조금 조례의 기준보조율·부담 조항,
 * 광역 예산의 관련 사업, 우리 구 사업의 재원 구성, 상위 법률 조항, 요청 시기.
 * 판단(무엇을 근거로 요청할지)은 의원이 한다. 도구는 찾은 것과 못 찾은 것을 나눠 보여 준다.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { applyFilter, fundingMix, sum } from "../finance/analyze.js";
import { DATA_LIMITS, formatEok, formatYmd, SOURCE_NAME, table } from "../format.js";
import type { OrdinArticle, OrdinText } from "../law/client.js";
import { articleNo, formatYmd8 } from "../law/committee.js";
import { collectOrdinances } from "../law/gap.js";
import { isOrgOf, lawOrgCode } from "../law/orgs.js";
import type { ServerDeps } from "../mcp-server.js";
import { failed, needInput, notice, pickRegion, text, unconfirmed } from "./common.js";
import { DATASETS } from "../lofin/datasets.js";
import { matchRates, parseRateTable, rateAnnexes } from "../law/subsidy.js";
import type { OrdinItem } from "../law/client.js";
import type { Region } from "../regions/types.js";

const squash = (s: string) => s.replace(/\s+/g, "");
/** 재정지원 조항을 가리는 낱말 */
const FUND_WORDS = ["재정적지원", "재정지원", "보조", "예산의범위", "경비", "비용"];
/** 기초자치단체를 대상으로 하는지 가리는 낱말 */
const LOCAL_WORDS = ["자치구", "구청장", "시ㆍ군", "시·군", "시장ㆍ군수", "시장·군수", "기초자치단체"];
const MAX_ORDINANCES = 3;
const CLIP = 500;

const clip = (s: string, n = CLIP) => (s.length > n ? `${s.slice(0, n)}…` : s);
const quote = (s: string) =>
  clip(s)
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");

/** 조문에서 재정지원·기초자치단체 낱말이 든 줄만(첫 줄은 항상). 긴 조문을 자르다 근거 줄이 빠지지 않게 */
export function relevantLines(textBody: string): string {
  const lines = textBody.split("\n");
  const hit = (l: string) => [...FUND_WORDS, ...LOCAL_WORDS].some((w) => squash(l).includes(squash(w)));
  const keep = lines.filter((l, i) => i === 0 || hit(l));
  const body = keep.length < lines.length ? [...keep, "(관련 없는 항·호 생략)"] : keep;
  return body.join("\n");
}

export function fundingArticles(t: OrdinText): { article: OrdinArticle; local: boolean }[] {
  return t.articles
    .filter((a) => FUND_WORDS.some((w) => squash(a.text).includes(w)))
    .map((a) => ({ article: a, local: LOCAL_WORDS.some((w) => squash(a.text).includes(squash(w))) }));
}

/** 보조금 조례에서 기준보조율·부담·의견 청취 조항 */
export function subsidyArticles(t: OrdinText): OrdinArticle[] {
  const words = ["기준보조율", "차등보조율", "보조율", "부담"];
  return t.articles.filter((a) => words.some((w) => squash(a.title).includes(w))).slice(0, 6);
}

/** 요청 시기 안내. 광역 본예산은 회계연도 시작 15일 전까지 의결(지방자치법 제142조②) */
export function timingNote(today: string): string {
  const year = Number(today.slice(0, 4));
  const deadline = `${year}1216`;
  return today > deadline
    ? `오늘(${formatYmd(today)})은 ${year + 1}년 광역 본예산 의결 기한(${year}-12-16, 회계연도 시작 15일 전)이 지났습니다. 지금 요청하면 ${year + 1}년 광역 추가경정예산이나 ${year + 2}년 본예산이 대상입니다.`
    : `${year + 1}년 광역 본예산은 ${year}-12-16(회계연도 시작 15일 전)까지 의결합니다. 그 전이면 광역의회 예산 심사에서, 지나면 추가경정예산이나 다음 해 본예산에서 다룹니다.`;
}

const MAX_RATE_ROWS = 10;

/** 보조금 조례 시행규칙의 보조율 별표에서 관련 사업 행을 인용한다 */
async function ruleRates(deps: ServerDeps, province: Region, ordinance: OrdinItem, keywords: string[]): Promise<string[]> {
  const head = `**「${ordinance.name} 시행규칙」 사업별 보조율**`;
  const found = await deps.law.searchOrdinance({ query: `${ordinance.name} 시행규칙`, knd: "30002", org: lawOrgCode(province) });
  if (found.kind === "unavailable") return ["", head, unconfirmed("시행규칙 검색", found)];
  const rule = found.kind === "ok" ? found.value.items.find((it) => isOrgOf(province, it.org) && /시행규칙/.test(it.name)) : undefined;
  if (!rule) {
    return ["", head, `찾지 못함 [NO_MATCH]: 「${ordinance.name} 시행규칙」을 이름 검색에서 찾지 못했습니다. search_ordinance(regions=['${province.name}'], query='보조금', kind='규칙')로 확인하세요.`];
  }
  const t = await deps.law.getOrdinance(rule.seq);
  const out = ["", `**「${rule.name}」** (시행 ${formatYmd8(rule.effective)}, 일련번호 ${rule.seq})`];
  if (t.kind === "unavailable") return [...out, unconfirmed("본문", t)];
  if (t.kind !== "ok") return out;
  const annexes = rateAnnexes(t.value.annexes);
  if (!annexes.length) {
    const files = (t.value.annexes ?? []).filter((a) => /보조율/.test(a.title));
    return [
      ...out,
      files.length
        ? `보조율 별표가 파일로만 제공됩니다: ${files.map((a) => `${a.label} ${a.title}${a.file ? ` (${a.file})` : ""}`).join("; ")}. 파일에서 해당 사업을 확인하세요.`
        : "사업별 보조율 별표를 찾지 못했습니다. get_ordinance_text로 조문과 별표 목록을 확인하세요.",
    ];
  }
  for (const a of annexes) {
    const rows = parseRateTable(a.content!);
    out.push("", `${a.label} ${a.title}: 보조 대상 사업 ${rows.length}개`);
    if (!rows.length) {
      out.push(`표를 읽지 못했습니다. 원문 파일에서 확인하세요${a.file ? `: ${a.file}` : ""}.`);
      continue;
    }
    const { hits, catchAll } = matchRates(rows, keywords);
    const shown = [...hits.slice(0, MAX_RATE_ROWS), ...catchAll];
    if (hits.length) out.push(`사업명에 '${keywords.join("', '")}'가 든 사업 ${hits.length}개${hits.length > MAX_RATE_ROWS ? `(앞 ${MAX_RATE_ROWS}개만 보임)` : ""}:`);
    else
      out.push(
        `사업명에 '${keywords.join("', '")}'가 든 보조 대상 사업이 없습니다(사업명 기준). 이름이 다른 비슷한 사업이 있을 수 있으니 별표 전체를 확인하세요. 목록에 없다면 대상 사업 추가(규칙 개정)를 요청하거나, 아래 포괄 항목에 따라 광역 예산에 사업명과 보조율을 넣어 달라고 요청하는 방법을 검토할 수 있습니다.`,
      );
    if (shown.length) out.push("", table(["번호", "사업", "보조율", "비고"], shown.map((r) => [String(r.no), r.name, r.rate, r.note])));
  }
  return out;
}

export function registerFindFundingBasis(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "find_funding_basis",
    {
      title: "시·도비 요청 근거 찾기",
      description: [
        "구·시·군 예산으로 추진하기 어려운 사업(의회 삭감, 단체장 부동의 등)을 시·도 보조금으로 요청할 근거를 모읍니다.",
        "광역의 같은 취지 조례에서 재정지원 조항(기초자치단체가 대상인지 표시), 광역 지방보조금 조례의 기준보조율·자치구 부담 조항과 시행규칙 별표의 사업별 보조율, 광역 예산의 관련 사업, 우리 구 사업의 재원 구성, 상위 법률 조항, 요청 시기를 보여 줍니다.",
        "다른 구가 같은 사업에 시·도비를 받은 선례는 compare_regions(base=우리 구, group='province_all', keywords=…, sort_by='시도비 비율')로 함께 보세요.",
        "무엇을 근거로 요청할지는 의원이 판단합니다. 찾지 못한 근거를 '없다'고 단정하지 마세요.",
      ].join(" "),
      inputSchema: {
        region: z.string().describe("기초자치단체 이름. 예: '도봉구'"),
        keywords: z.array(z.string()).min(1).max(5).describe("사업·주제 낱말. 예산은 세부사업명, 조례는 이름으로 찾습니다. 예: ['고립', '은둔']"),
        ordinance_queries: z
          .array(z.string())
          .max(4)
          .optional()
          .describe("광역 조례를 찾을 검색어를 따로 줄 때. 예: ['고립청년', '고독사']. 생략하면 keywords"),
        year: z.number().int().min(2016).optional().describe("예산 회계연도. 생략하면 올해"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const picked = pickRegion(deps.regions, args.region);
      if ("message" in picked) return notice(picked);
      const region = picked.region;
      if (region.level !== "기초") return needInput(`${region.name}은(는) 광역자치단체입니다. 시·도비 요청 근거는 기초자치단체(구·시·군) 이름으로 찾습니다.`);
      const province = deps.regions.get(region.provinceCd);
      if (!province) return needInput(`${region.name}의 광역자치단체를 찾지 못했습니다.`);
      const year = args.year ?? deps.finance.currentYear();
      const queries = [...new Set((args.ordinance_queries?.length ? args.ordinance_queries : args.keywords).map((q) => q.trim()).filter(Boolean))];
      const filter = { scope: "전체" as const, keywords: args.keywords };

      const [ord, sub, ownYear, provYear] = await Promise.all([
        collectOrdinances(deps.law, queries, { knd: "30001", org: lawOrgCode(province), maxPages: 3 }),
        collectOrdinances(deps.law, ["보조금"], { knd: "30001", org: lawOrgCode(province), maxPages: 3 }),
        deps.finance.year(region.lafCd, year),
        deps.finance.year(province.lafCd, year),
      ]);
      if (ord.kind === "unavailable" && sub.kind === "unavailable") return failed(`${province.name} 조례 검색`, ord);

      // 3절(보조금 조례 본문·시행규칙 보조율)은 2절을 기다리지 않고 미리 받기 시작한다
      const subPick =
        sub.kind === "unavailable"
          ? undefined
          : [...sub.value.items.values()]
              .filter((it) => isOrgOf(province, it.org) && /보조금/.test(it.name) && !/의회/.test(it.name))
              .sort((a, b) => Number(/관리/.test(b.name)) - Number(/관리/.test(a.name)))[0];
      const subText = subPick ? deps.law.getOrdinance(subPick.seq) : undefined;
      const subRule = subPick ? ruleRates(deps, province, subPick, args.keywords) : undefined;

      const out: string[] = [`## 시·도비 요청 근거: ${region.name} '${args.keywords.join("', '")}' 사업`, "", `- 광역: ${province.name}`, `- 예산 회계연도: ${year}`];

      // 1. 우리 구 사업과 재원
      out.push("", `### 1. ${region.name} 관련 사업과 재원`);
      if (ownYear.kind !== "ok") out.push("", ownYear.kind === "unavailable" ? unconfirmed(`${region.name} ${year}년 예산`, ownYear) : `${region.name} ${year}년 예산 자료가 없습니다.`);
      else {
        const rows = applyFilter(ownYear.rows, filter).sort((a, b) => b.budget - a.budget);
        if (!rows.length) out.push("", `사업명에 '${args.keywords.join("', '")}'가 들어간 사업이 없습니다(사업명 기준 검색).`);
        else {
          out.push(
            "",
            table(
              ["세부사업", "부서", "회계", "예산", "재원"],
              rows.slice(0, 15).map((r) => [r.bizName, r.deptName, r.acctName, formatEok(r.budget), fundingMix(r, "기초")]),
            ),
          );
          const own = rows.filter((r) => r.natl <= 0 && r.prov <= 0);
          if (own.length) out.push("", `자체 재원만으로 하는 사업 ${own.length}개: ${own.map((r) => r.bizName).join(", ")}. 시·도비 요청을 검토해 볼 수 있는 사업입니다.`);
        }
      }

      // 2. 광역 같은 취지 조례의 재정지원 조항
      out.push("", `### 2. ${province.name} 같은 취지 조례의 재정지원 조항`);
      if (ord.kind === "unavailable") out.push("", unconfirmed(`${province.name} '${queries.join("', '")}' 조례`, ord));
      else {
        const mine = [...ord.value.items.values()].filter((it) => isOrgOf(province, it.org)).slice(0, MAX_ORDINANCES);
        if (!mine.length) {
          out.push(
            "",
            `찾지 못함 [NO_MATCH]: ${province.name} 조례 이름에서 '${queries.join("', '")}'를 찾지 못했습니다. 이름이 다를 수 있으니 search_ordinance(regions=['${province.name}'], search='본문')로 다시 찾아보세요. 찾지 못했다고 광역 조례가 없다고 단정할 수 없습니다.`,
          );
        }
        // 조례 본문은 동시에 받는다
        const texts = await Promise.all(mine.map((it) => deps.law.getOrdinance(it.seq)));
        for (const [i, it] of mine.entries()) {
          const t = texts[i]!;
          out.push("", `**「${it.name}」** (시행 ${formatYmd8(it.effective)}, 일련번호 ${it.seq})`);
          if (t.kind === "unavailable") {
            out.push(unconfirmed("본문", t));
            continue;
          }
          if (t.kind !== "ok") continue;
          if (t.value.department) out.push(`담당부서: ${t.value.department}${t.value.phone ? ` (${t.value.phone})` : ""}`);
          const fa = fundingArticles(t.value);
          if (!fa.length) out.push("재정지원 조항을 찾지 못했습니다(조문에 '재정', '보조', '예산의 범위', '경비'가 없음).");
          for (const { article, local } of fa.slice(0, 3)) {
            out.push("", `${articleNo(article)}(${article.title}) — ${local ? "**기초자치단체가 대상에 들어 있음**" : "기초자치단체가 대상으로 명시되지 않음"}`, quote(relevantLines(article.text)));
          }
          if (fa.length && !fa.some((f) => f.local)) {
            out.push(
              "",
              "이 조례의 재정지원 조항은 구·시·군을 대상으로 명시하지 않았습니다. 구 사업에 대한 보조는 지방재정법 제23조②와 광역 지방보조금 조례(아래 3)를 근거로 요청하거나, 광역의회에 '구·시·군 사업 지원' 조항 신설을 제안하는 방법을 검토할 수 있습니다.",
            );
          }
        }
      }

      // 3. 광역 지방보조금 조례
      out.push("", `### 3. ${province.name} 보조금 조례의 기준보조율·부담 조항`);
      if (sub.kind === "unavailable") out.push("", unconfirmed(`${province.name} 보조금 조례`, sub));
      else {
        const pick = subPick;
        if (!pick) out.push("", `찾지 못함 [NO_MATCH]: ${province.name} 보조금 조례를 이름 검색에서 찾지 못했습니다. search_ordinance(regions=['${province.name}'], query='보조금')로 확인하세요.`);
        else {
          const t = await subText!;
          out.push("", `**「${pick.name}」** (시행 ${formatYmd8(pick.effective)}, 일련번호 ${pick.seq})`);
          if (t.kind === "unavailable") out.push(unconfirmed("본문", t));
          else if (t.kind === "ok") {
            const arts = subsidyArticles(t.value);
            if (!arts.length) out.push("기준보조율·부담 조항을 찾지 못했습니다. get_ordinance_text로 전문을 확인하세요.");
            for (const a of arts) out.push("", `${articleNo(a)}(${a.title})`, quote(a.text));
          }
          out.push(...(await subRule!));
        }
      }

      // 4. 광역 예산의 관련 사업
      out.push("", `### 4. ${province.name} ${year}년 예산의 관련 사업`);
      if (provYear.kind !== "ok") out.push("", provYear.kind === "unavailable" ? unconfirmed(`${province.name} ${year}년 예산`, provYear) : `${province.name} ${year}년 예산 자료가 없습니다.`);
      else {
        const rows = applyFilter(provYear.rows, filter).sort((a, b) => b.budget - a.budget);
        if (!rows.length) out.push("", `사업명에 '${args.keywords.join("', '")}'가 들어간 광역 사업이 없습니다(사업명 기준 검색).`);
        else {
          out.push(
            "",
            table(
              ["세부사업", "부서", "예산"],
              rows.slice(0, 15).map((r) => [r.bizName, r.deptName, formatEok(r.budget)]),
            ),
            "",
            `합계 ${formatEok(sum(rows).budget)}, ${rows.length}개. 이 중 구·시·군에 보조하는 사업이 있으면 그 사업의 대상 확대나 증액을 요청할 수 있습니다(사업명만으로는 보조 여부를 알 수 없으니 광역 담당부서에 확인).`,
          );
        }
      }

      // 5. 법률과 시기
      out.push(
        "",
        "### 5. 상위 법률과 요청 시기",
        "",
        "- 지방재정법 제23조②: 시·도는 정책상 필요하거나 시·군·자치구의 재정 사정상 특히 필요하면 예산의 범위에서 시·군·자치구에 보조금을 교부할 수 있습니다.",
        "- 지방자치법 제142조③: 지방의회는 단체장의 동의 없이 지출예산 각 항의 금액을 늘리거나 새 비용항목을 설치할 수 없습니다(단체장이 부동의하면 의회가 구 예산을 늘릴 수 없는 이유).",
        "- 조문 원문은 korean-law MCP나 국가법령정보센터에서 확인하세요(이 서버는 자치법규만 읽습니다).",
        `- ${timingNote(deps.finance.today())}`,
        "",
        "다음: compare_regions로 같은 광역 다른 구의 시·도비 선례를 보고, 근거를 골라 요청 문안을 쓰세요. 무엇을 근거로 삼을지는 의원이 판단합니다.",
        "",
        `출처: ${SOURCE_NAME} 「${DATASETS.QWGJK.name}」(재원은 재원 합계 기준 비율), 국가법령정보센터(법제처) 자치법규. ${DATA_LIMITS}`,
      );
      return text(out.join("\n"));
    },
  );
}

