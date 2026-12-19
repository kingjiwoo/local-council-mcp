import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { table } from "../format.js";
import type { OrdinArticle, OrdinItem, OrdinText } from "../law/client.js";
import { articleNo, formatYmd8 } from "../law/committee.js";
import { collectOrdinances } from "../law/gap.js";
import { isOrgOf, lawOrgCode } from "../law/orgs.js";
import type { ServerDeps } from "../mcp-server.js";
import { failed, needInput, noMatchLine, notice, pickRegion, text, type ToolResult, withMeta } from "./common.js";
import { nameMatches } from "./searchOrdinance.js";

const squash = (s: string) => s.replace(/\s+/g, "");
/** articles·find 없이 부르면 이보다 짧은 조례는 전문, 긴 조례는 목차와 앞 조문만 */
const WHOLE_LIMIT = 6000;
const HEAD_ARTICLES = 3;
/** 한 번에 돌려줄 조문 글자 수 상한 */
const MAX_CHARS = 15000;

/** '3', '제3조', '35의2', '제35조의2' → '제3조', '제35조의2' */
export function normArticleNo(s: string | number): string {
  const m = String(s).replace(/\s+/g, "").match(/^(?:제)?(\d+)(?:조)?(?:의(\d+))?$/);
  if (!m) return String(s);
  return `제${Number(m[1])}조${m[2] ? `의${Number(m[2])}` : ""}`;
}

const quote = (a: OrdinArticle) => a.text.split("\n").map((l) => `> ${l}`).join("\n");

/** 일련번호 없이 자치단체와 이름으로 찾기 */
async function findByName(
  deps: ServerDeps,
  regionName: string,
  name: string,
): Promise<{ seq: string } | { result: ToolResult }> {
  const picked = pickRegion(deps.regions, regionName);
  if ("message" in picked) return { result: notice(picked) };
  const region = picked.region;
  const c = await collectOrdinances(deps.law, [name], { org: lawOrgCode(region), maxPages: 2 });
  if (c.kind === "unavailable") return { result: failed(`${regionName} '${name}' 자치법규`, c) };
  const mine = [...c.value.items.values()].filter((it) => isOrgOf(region, it.org));
  const incomplete = c.value.searches.some((x) => x.fetched < x.total);
  const want = squash(name);
  const exact = mine.filter((it) => squash(it.name) === want || squash(it.name).endsWith(want));
  const pool = exact.length ? exact : mine.filter((it) => nameMatches(it.name, name));
  if (pool.length === 1) return { seq: pool[0]!.seq };
  if (!pool.length) {
    const line = noMatchLine(
      `${region.name} '${name}' 자치법규`,
      `이름에 '${name}'이(가) 들어간 자치법규를 찾지 못했습니다${incomplete ? "(검색 결과가 많아 앞쪽만 봄)" : ""}. search_ordinance로 짧은 낱말이나 본문 검색으로 찾은 뒤 seq로 다시 부르세요. 찾지 못했다고 없다고 단정할 수 없습니다.`,
    );
    return { result: withMeta(text(line), { category: "data", ...(incomplete ? { code: "INCOMPLETE" } : {}) }) };
  }
  const rows = pool
    .sort((a: OrdinItem, b: OrdinItem) => a.name.localeCompare(b.name, "ko"))
    .slice(0, 15)
    .map((it) => [`「${it.name}」`, it.kind, formatYmd8(it.effective), it.seq]);
  return {
    result: text([
      `${region.name}에서 '${name}'에 맞는 자치법규가 ${pool.length}건${incomplete ? " 이상(검색 결과가 많아 앞쪽만 봄)" : ""}입니다. 어느 것인지 골라 seq로 다시 부르세요.${incomplete ? " 찾는 것이 없으면 이름을 더 구체적으로 주세요." : ""}`,
      "",
      table(["자치법규", "종류", "시행일", "일련번호"], rows),
    ].join("\n")),
  };
}

function pickArticles(t: OrdinText, articles?: (string | number)[], find?: string[]): { list: OrdinArticle[]; missing: string[]; mode: "지정" | "전문" | "목차" } {
  if (articles?.length || find?.length) {
    const wanted = (articles ?? []).map(normArticleNo);
    const words = (find ?? []).map(squash).filter(Boolean);
    const list = t.articles.filter((a) => wanted.includes(articleNo(a)) || (words.length && words.some((w) => squash(a.text).includes(w))));
    const have = new Set(t.articles.map(articleNo));
    return { list, missing: wanted.filter((w) => !have.has(w)), mode: "지정" };
  }
  const len = t.articles.reduce((n, a) => n + a.text.length, 0);
  if (len <= WHOLE_LIMIT) return { list: t.articles, missing: [], mode: "전문" };
  return { list: t.articles.slice(0, HEAD_ARTICLES), missing: [], mode: "목차" };
}

export function registerGetOrdinanceText(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "get_ordinance_text",
    {
      title: "조례 원문 읽기",
      description: [
        "자치법규(조례·규칙)의 조문 원문을 국가법령정보센터에서 그대로 가져옵니다. 시행일, 제·개정 구분, 담당부서와 전화번호도 함께 돌려줍니다. 공식 원문이므로 조문은 웹 검색 대신 이 도구로 확인하세요.",
        "seq(일련번호, search_ordinance 결과)로 부르거나, region과 name(조례 이름 전체나 일부)으로 부릅니다.",
        "articles=[3, '35의2']로 특정 조를, find=['지원 대상']으로 그 낱말이 든 조를 고릅니다. 둘 다 없으면 짧은 조례는 전문, 긴 조례는 목차와 앞 조문만 돌려줍니다.",
        "include로 부칙, 별표(첨부 파일 주소), 제개정이유를 더합니다.",
        "담당부서가 지방재정365 부서명과 같으면 get_budget·get_execution에 departments=[담당부서]로 그 조례 담당 부서의 예산을 볼 수 있습니다(부서 전체 예산이라 조례 사업만은 아님).",
        "조문 해석은 당신이 하되, 인용은 돌려준 원문 그대로 쓰세요.",
      ].join(" "),
      inputSchema: {
        seq: z.string().regex(/^\d+$/).optional().describe("자치법규 일련번호(MST). search_ordinance 결과의 일련번호"),
        region: z.string().optional().describe("seq가 없을 때 자치단체. 예: '도봉구'"),
        name: z.string().optional().describe("seq가 없을 때 조례 이름 전체나 일부. 예: '고립ㆍ은둔청년 지원에 관한 조례', '고립 은둔'"),
        articles: z.array(z.union([z.string(), z.number()])).max(20).optional().describe("볼 조. 예: [3, '제7조', '35의2']"),
        find: z.array(z.string().min(1)).max(5).optional().describe("이 낱말이 든 조만(띄어쓰기 무시). 예: ['지원 대상', '예산']"),
        include: z.array(z.enum(["부칙", "별표", "제개정이유"])).optional(),
        start: z.number().int().min(0).default(0).describe("이어보기: 고른 조 중 몇 번째부터 실을지(0부터). 결과 끝의 '다음' 안내 값을 그대로 씀"),
        max_chars: z.number().int().min(2000).max(MAX_CHARS).default(MAX_CHARS).describe("조문 본문 최대 글자 수. 토큰을 아끼려면 줄이고, 나머지는 start로 이어 봄"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      let seq = args.seq;
      if (!seq) {
        if (!args.region || !args.name) return needInput("seq(일련번호)나 region과 name을 함께 주세요. 일련번호는 search_ordinance로 찾을 수 있습니다.");
        const f = await findByName(deps, args.region, args.name);
        if ("result" in f) return f.result;
        seq = f.seq;
      }
      const r = await deps.law.getOrdinance(seq);
      if (r.kind === "unavailable") return failed(`자치법규 일련번호 ${seq} 본문`, r);
      if (r.kind === "empty" || !r.value.name)
        return withMeta(
          text(noMatchLine(`자치법규 일련번호 ${seq} 본문`, "법령정보센터에 이 일련번호의 본문이 없습니다. 일련번호는 개정되면 바뀌니 search_ordinance로 현행 일련번호를 다시 찾으세요.")),
          { category: "data" },
        );
      const t = r.value;

      const picked = pickArticles(t, args.articles, args.find);
      const { missing, mode } = picked;
      // 목차 모드에서 이어보기면 앞 조문만이 아니라 전체 조문에서 이어 감
      const all = mode === "목차" && args.start > 0 ? t.articles : picked.list;
      const list = all.slice(args.start);
      const out: string[] = [`## 「${t.name}」`, ""];
      out.push(
        `- 자치단체: ${t.org}`,
        `- 시행일: ${formatYmd8(t.effective)} (공포 ${formatYmd8(t.promulgated)}${t.revision ? `, ${t.revision}` : ""})`,
        `- 조문 수: ${t.articles.length}개`,
      );
      if (t.department) out.push(`- 담당부서: ${t.department}${t.phone ? ` (${t.phone})` : ""}`);
      out.push("");

      if (mode === "목차" && args.start === 0) {
        out.push("### 목차", t.articles.map((a) => `- ${articleNo(a)}${a.title ? `(${a.title})` : ""}`).join("\n"), "");
        out.push(`조문이 길어 앞 ${list.length}개 조만 싣습니다. 필요한 조는 articles나 find로 다시 부르세요.`, "");
      }
      if (mode === "지정" && !list.length) out.push("지정한 조나 낱말에 해당하는 조문이 없습니다.", "");
      let chars = 0;
      const cut: string[] = [];
      for (const a of list) {
        if (cut.length || (chars + a.text.length > args.max_chars && chars > 0)) {
          cut.push(articleNo(a));
          continue;
        }
        chars += a.text.length;
        out.push(quote(a), "");
      }
      const next = args.start + (list.length - cut.length);
      const rest = mode === "목차" && args.start === 0 ? t.articles.length - next : cut.length;
      if (rest > 0) {
        const call = JSON.stringify({ seq: t.seq, ...(args.articles ? { articles: args.articles } : {}), ...(args.find ? { find: args.find } : {}), start: next, ...(args.max_chars !== MAX_CHARS ? { max_chars: args.max_chars } : {}) });
        out.push(`아직 싣지 않은 조 ${rest}개. 다음: get_ordinance_text(${call}). 일련번호가 같으면 같은 판의 원문을 이어 봅니다.`, "");
      }
      if (missing.length) out.push(`이 조례에 없는 조: ${missing.join(", ")}.`, "");

      const inc = new Set(args.include ?? []);
      if (inc.has("부칙")) out.push("### 부칙", t.addenda?.length ? t.addenda.map((x) => `> ${x}`).join("\n\n") : "부칙이 없습니다.", "");
      if (inc.has("별표")) {
        out.push("### 별표·서식", t.annexes?.length ? t.annexes.map((x) => `- ${x.label} ${x.title}${x.file ? ` (파일: ${x.file})` : ""}`).join("\n") : "별표·서식이 없습니다.", "");
      }
      if (inc.has("제개정이유")) out.push("### 제개정이유", t.reason ?? "제개정이유가 실려 있지 않습니다.", "");

      // 예산으로 잇기: 담당부서 → 지방재정365 부서명
      const region = deps.regions.resolve(t.org);
      if (t.department && region.kind === "found" && !/의회/.test(t.department)) {
        out.push(
          `예산으로 이어 보기: get_budget(region='${region.region.name}', departments=['${t.department}'], group_by='세부사업')으로 담당부서 예산을, get_execution(region='${region.region.name}', departments=['${t.department}'])으로 집행을 볼 수 있습니다. 부서 전체 예산이라 이 조례 사업만은 아니니, 사업명을 보고 고르거나 keywords로 좁히세요. 지방재정365 부서명이 다르면 결과가 비어 있을 수 있습니다.`,
          "",
        );
      }
      out.push(`출처: 국가법령정보센터(법제처) 자치법규 「${t.name}」, 시행 ${formatYmd8(t.effective)}, 일련번호 ${t.seq}.`);
      return text(out.join("\n"));
    },
  );
}
