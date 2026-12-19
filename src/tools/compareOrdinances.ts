/**
 * compare_ordinances: 같은 취지 조례 2~6개를 조문 항목별로 맞대 보고, 우리 조례에 빠진 항목과 다른 조례의 참고 문안을 보여 준다.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { table } from "../format.js";
import { articleNo, formatYmd8 } from "../law/committee.js";
import { diffItems, ITEMS, itemsOf } from "../law/compare.js";
import type { OrdinArticle, OrdinText } from "../law/client.js";
import type { ServerDeps } from "../mcp-server.js";
import { failed, text, unconfirmed } from "./common.js";

const CLIP = 400;
const clip = (s: string, n = CLIP) => (s.length > n ? `${s.slice(0, n)}…` : s);
const quote = (s: string) =>
  clip(s)
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");
const cell = (arts: OrdinArticle[] | undefined) => (arts?.length ? arts.map((a) => `${articleNo(a)}(${a.title})`).join(", ") : "—");

export function registerCompareOrdinances(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "compare_ordinances",
    {
      title: "조례 조문 비교",
      description: [
        "같은 취지 조례 2~6개를 조문 항목별(정의, 책무, 계획, 실태조사, 지원 대상, 지원 사업, 재정 지원, 위원회, 센터, 위탁, 협력, 홍보·교육, 포상, 개인정보)로 나란히 놓고, 기준 조례(첫 번째)에 빠진 항목과 다른 조례의 참고 문안을 보여 줍니다.",
        "조례 제정·개정안을 쓸 때 씁니다. 일련번호는 search_ordinance나 ordinance_gap 결과에서 가져옵니다.",
        "항목은 조 제목과 본문 낱말로 가린 것이라 빠지거나 잘못 잡힐 수 있습니다. 문안을 옮길 때는 get_ordinance_text로 원문 전체를 확인하세요.",
      ].join(" "),
      inputSchema: {
        seqs: z.array(z.string().regex(/^\d+$/)).min(2).max(6).describe("자치법규 일련번호. 첫 번째가 기준(우리 조례 또는 쓰려는 조례의 본보기)"),
        quote_items: z
          .array(z.enum(ITEMS.map((i) => i.key) as [string, ...string[]]))
          .max(5)
          .optional()
          .describe("모든 조례의 원문을 함께 볼 항목. 예: ['지원 대상', '재정 지원']"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const seqs = [...new Set(args.seqs)];
      const got = await Promise.all(seqs.map((s) => deps.law.getOrdinance(s)));
      const texts: OrdinText[] = [];
      const skipped: string[] = [];
      got.forEach((g, i) => {
        if (g.kind === "ok") texts.push(g.value);
        else skipped.push(g.kind === "unavailable" ? unconfirmed(`일련번호 ${seqs[i]} 본문`, g) : `- 일련번호 ${seqs[i]}: 본문이 없습니다 [NO_DATA]`);
      });
      if (got[0]!.kind === "unavailable" && texts.length < 2) return failed(`일련번호 ${seqs[0]} 본문`, got[0]!);
      if (texts.length < 2) return text(["비교하려면 본문을 받은 조례가 2개 이상 있어야 합니다.", ...skipped].join("\n"));

      const label = (t: OrdinText, i: number) => `${String.fromCharCode(65 + i)}. ${t.org.split(" ").at(-1) ?? t.org}`;
      const maps = texts.map(itemsOf);
      const base = texts[0]!;
      const out = [`## 조례 조문 비교 (${texts.length}개)`, ""];
      texts.forEach((t, i) => out.push(`- **${label(t, i)}**${i === 0 ? " (기준)" : ""}: 「${t.name}」 ${t.org}, 시행 ${formatYmd8(t.effective)}, 조문 ${t.articles.length}개, 일련번호 ${t.seq}${t.department ? `, 담당 ${t.department}` : ""}`));
      if (skipped.length) out.push("", "**받지 못한 조례**", ...skipped);

      out.push(
        "",
        table(
          ["항목", ...texts.map((t, i) => label(t, i))],
          ITEMS.filter((it) => maps.some((m) => m.has(it.key))).map((it) => [it.key, ...maps.map((m) => cell(m.get(it.key)))]),
        ),
      );

      const { missing, onlyBase } = diffItems(maps[0]!, maps.slice(1));
      out.push("", `### ${label(base, 0)}에 없는 항목 (${missing.length}개)`);
      if (!missing.length) out.push("", "다른 조례에 있고 기준 조례에 없는 항목이 없습니다(항목 기준).");
      for (const k of missing) {
        out.push("", `**${k}**`);
        texts.forEach((t, i) => {
          const a = maps[i]!.get(k)?.[0];
          if (i > 0 && a) out.push("", `${label(t, i)} ${articleNo(a)}(${a.title})`, quote(a.text));
        });
      }
      if (onlyBase.length) out.push("", `${label(base, 0)}에만 있는 항목: ${onlyBase.join(", ")}`);

      for (const k of args.quote_items ?? []) {
        out.push("", `### 항목 원문: ${k}`);
        texts.forEach((t, i) => {
          const arts = maps[i]!.get(k);
          if (!arts?.length) out.push("", `${label(t, i)}: 해당 조를 찾지 못함`);
          else for (const a of arts.slice(0, 2)) out.push("", `${label(t, i)} ${articleNo(a)}(${a.title})`, quote(a.text));
        });
      }

      out.push(
        "",
        "읽는 법: 항목은 조 제목과 본문 낱말로 가렸습니다. '—'는 그 항목을 찾지 못했다는 뜻이고, 다른 조 안에 들어 있을 수 있습니다. 문안을 옮기기 전에 get_ordinance_text로 원문 전체와 상위 법령의 위임 범위를 확인하세요.",
        "",
        "출처: 국가법령정보센터(법제처) 자치법규.",
      );
      return text(out.join("\n"));
    },
  );
}
