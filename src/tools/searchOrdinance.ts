import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { table } from "../format.js";
import { ORDIN_KIND, type OrdinItem } from "../law/client.js";
import { formatYmd8 } from "../law/committee.js";
import { collectOrdinances } from "../law/gap.js";
import { commonOrgCode, isOrgOf } from "../law/orgs.js";
import type { ServerDeps } from "../mcp-server.js";
import type { Region } from "../regions/types.js";
import { failed, noMatchLine, notice, pickRegion, text, withMeta } from "./common.js";

const squash = (s: string) => s.replace(/\s+/g, "");
/** 지역을 좁히면 광역 하나 안이라 3쪽(300건)이면 거의 다 본다. 전국은 결과가 많아 앞쪽만 본다 */
const PAGES_REGION = 5;
const PAGES_NATION = 3;

/** 이름에 검색어 낱말이 모두 들어 있으면 이름으로 걸린 것 */
export function nameMatches(name: string, query: string): boolean {
  const n = squash(name);
  return query.split(/\s+/).filter(Boolean).every((w) => n.includes(w));
}

export function registerSearchOrdinance(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "search_ordinance",
    {
      title: "조례 찾기",
      description: [
        "국가법령정보센터 자치법규(조례·규칙)를 이름이나 본문 낱말로 찾아 목록(자치단체, 조례명, 시행일, 일련번호)을 돌려줍니다. 공식 자료이므로 조례는 웹 검색보다 이 도구로 먼저 찾으세요.",
        "regions를 주면 그 자치단체 것만, 생략하면 전국에서 찾습니다. 광역 이름에 include_locals=true를 주면 소속 시군구까지 봅니다.",
        "이름이 자치단체마다 달라(예: '고립ㆍ은둔청년 지원', '은둔형 외톨이 지원') alt_queries에 다른 이름을 2~4개 넣고, 이름에 없고 조항 안에만 있는 내용은 search='본문'으로 찾습니다.",
        "본문 검색은 낱말만 겹치는 다른 취지 조례가 섞이니 조례명을 보고 고르세요. 여러 자치단체의 조례 유무를 표로 비교할 때는 ordinance_gap을 씁니다.",
        "찾지 못했다고 '조례가 없다'고 단정하지 마세요.",
      ].join(" "),
      inputSchema: {
        query: z.string().min(1).describe("검색어. 낱말이 모두 들어간 것을 찾음(띄어쓰기 무시). 예: '고립 은둔', '청년 월세'"),
        alt_queries: z.array(z.string().min(1)).max(4).optional().describe("같은 취지의 다른 검색어(합쳐서 봄). 예: ['은둔형 외톨이', '고립 청년']"),
        regions: z.array(z.string()).max(30).optional().describe("자치단체 이름. 예: ['도봉구'], ['서울특별시']. 생략하면 전국"),
        include_locals: z.boolean().default(false).describe("regions의 광역에 소속 시군구까지 포함할지"),
        kind: z.enum(["조례", "규칙", "전체"]).default("조례").describe("자치법규 종류. 규칙은 단체장 규칙(시행규칙 등)"),
        search: z.enum(["이름", "본문"]).default("이름").describe("이름 검색 또는 본문(조문 내용) 검색"),
        limit: z.number().int().min(5).max(100).default(30).describe("표에 보일 최대 개수"),
        offset: z.number().int().min(0).default(0).describe("이어보기: 앞 결과에서 몇 건 다음부터 보일지. 결과 끝의 '다음' 안내 값을 그대로 씀"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const picked: Region[] = [];
      for (const q of args.regions ?? []) {
        const r = pickRegion(deps.regions, q);
        if ("message" in r) return notice(r);
        picked.push(r.region);
      }
      const targets: Region[] = [...picked];
      if (args.include_locals) {
        for (const r of picked) if (r.level === "광역") targets.push(...deps.regions.localsOf(r.provinceCd));
      }

      const queries = [...new Set([args.query, ...(args.alt_queries ?? [])].map((q) => q.trim()).filter(Boolean))];
      const qLabel = queries.map((q) => `'${q}'`).join(", ");
      const where = picked.length ? picked.map((r) => r.name).join(", ") + (args.include_locals ? "(소속 시군구 포함)" : "") : "전국";
      const org = targets.length ? commonOrgCode(targets) : undefined;
      const c = await collectOrdinances(deps.law, queries, {
        knd: args.kind === "전체" ? undefined : ORDIN_KIND[args.kind],
        org,
        search: args.search === "본문" ? 2 : 1,
        maxPages: targets.length ? PAGES_REGION : PAGES_NATION,
      });
      if (c.kind === "unavailable") return failed(`${where} ${qLabel} 자치법규 검색`, c);
      const { items, searches } = c.value;

      let found: OrdinItem[] = [...items.values()];
      if (targets.length) found = found.filter((it) => targets.some((r) => isOrgOf(r, it.org)));
      found.sort((a, b) => a.org.localeCompare(b.org, "ko") || a.name.localeCompare(b.name, "ko"));
      const incomplete = searches.filter((s) => s.fetched < s.total);

      const out: string[] = [`## 자치법규 검색: ${qLabel} (${where}, ${args.kind}, ${args.search} 검색)`, ""];
      if (!found.length) {
        out.push(
          noMatchLine(
            `${where} ${qLabel} 자치법규`,
            incomplete.length
              ? "검색 결과를 다 받지 못한 채 찾지 못했습니다. regions로 좁히거나 검색어를 구체적으로 해 다시 찾아보세요. 찾지 못했다고 조례가 없다고 단정할 수 없습니다."
              : `${args.search} 검색으로 찾지 못했습니다. 이름이 다를 수 있으니 짧은 핵심 낱말이나 search='본문'으로 다시 찾아보세요. 찾지 못했다고 조례가 없다고 단정할 수 없습니다.`,
          ),
        );
      } else {
        const shown = found.slice(args.offset, args.offset + args.limit);
        const head = ["자치단체", "자치법규", "종류", "시행일", "일련번호"];
        if (args.search === "본문") head.push("걸린 곳");
        out.push(
          table(
            head,
            shown.map((it) => {
              const row = [it.org, `「${it.name}」`, it.kind, formatYmd8(it.effective), it.seq];
              if (args.search === "본문") row.push(queries.some((q) => nameMatches(it.name, q)) ? "이름" : "본문에만");
              return row;
            }),
          ),
        );
        const end = args.offset + shown.length;
        out.push(
          "",
          `${found.length}건${found.length > shown.length ? ` 중 ${args.offset + 1}~${end}번째` : ""}.` +
            (end < found.length ? ` 다음: 같은 인자에 offset=${end}로 다시 부르면 ${end + 1}번째부터 봅니다.` : ""),
        );
        out.push("조문 원문과 담당부서는 get_ordinance_text(seq=일련번호)로 봅니다.");
      }
      out.push(
        "",
        `검색: ${searches.map((s) => `'${s.query}' ${s.total}건${s.fetched < s.total ? `(앞 ${s.fetched}건만 받음)` : ""}`).join(", ")} (현행, ${org ? "광역 범위로 좁혀서" : "전국"}).`,
      );
      if (incomplete.length) out.push("주의: 검색 결과가 많아 일부만 받았습니다. regions로 좁히거나 검색어를 구체적으로 하면 빠짐없이 봅니다.");
      if (args.search === "본문") out.push("주의: '본문에만'은 조례 이름에는 검색어가 없고 조항 안에 낱말이 있는 것입니다. 취지가 다를 수 있으니 확인하세요.");
      out.push("", "출처: 국가법령정보센터(법제처) 자치법규 검색. 일련번호는 그 판(개정)의 번호로, 개정되면 바뀝니다.");
      const res = text(out.join("\n"));
      return found.length ? res : withMeta(res, { category: "data", ...(incomplete.length ? { code: "INCOMPLETE" } : {}) });
    },
  );
}
