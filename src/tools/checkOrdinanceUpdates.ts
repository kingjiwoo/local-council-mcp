/**
 * check_ordinance_updates: 상위 법령이 개정됐는데 우리 자치법규는 그 뒤로 바뀌지 않은 곳(정비 검토 후보).
 * 조례 발의·개정 아이템을 찾을 때 쓴다. 후보일 뿐이고, 실제로 고쳐야 하는지는 상위 법령의 개정 조문을 보고 의원이 판단한다.
 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatYmd, table } from "../format.js";
import { formatYmd8 } from "../law/committee.js";
import { lawOrgCode, lawOwnOrgCode } from "../law/orgs.js";
import { findStale, loadLinks, withRevisions } from "../law/updates.js";
import type { ServerDeps } from "../mcp-server.js";
import { failed, needInput, notice, pickRegion, text, unconfirmed } from "./common.js";

const squash = (s: string) => s.replace(/\s+/g, "");

export function registerCheckOrdinanceUpdates(server: McpServer, deps: ServerDeps): void {
  server.registerTool(
    "check_ordinance_updates",
    {
      title: "상위법 개정 뒤 그대로인 조례 찾기",
      description: [
        "상위 법령(법률·시행령·시행규칙)이 개정됐는데 우리 자치단체의 조례·규칙은 그 뒤로 개정되지 않은 곳을 찾습니다. 조례 정비·개정 발의 아이템을 찾을 때 씁니다.",
        "국가법령정보센터의 법령-자치법규 연계 정보로, 상위 법령의 최신 공포일이 자치법규의 마지막 공포일보다 늦은 것을 최근 개정 순으로 보여 줍니다.",
        "후보일 뿐입니다: 상위 법령의 개정이 그 조례와 관련 없는 조문이거나 다른 법 개정에 따른 자구 수정일 수 있습니다. 실제 정비가 필요한지는 상위 법령의 개정 조문(신구조문대비)과 조례 원문(get_ordinance_text)을 맞춰 보고 판단하세요.",
      ].join(" "),
      inputSchema: {
        region: z.string().describe("자치단체. 예: '도봉구', '서울특별시'"),
        since_years: z.number().int().min(1).max(10).default(2).describe("최근 몇 년 안에 공포된 상위 법령 개정만 볼지"),
        query: z.array(z.string()).max(5).optional().describe("자치법규명이나 상위 법령명에 든 낱말로 좁히기(하나라도). 예: ['청년'], ['주차']"),
        kind: z.enum(["조례", "규칙", "전체"]).default("조례"),
        top: z.number().int().min(5).max(100).default(30),
        show_changes: z
          .number()
          .int()
          .min(0)
          .max(10)
          .default(5)
          .describe("앞쪽 후보 몇 개의 상위 법령에 대해 최근 개정에서 바뀐 조(신구조문대비)를 붙일지. 0이면 안 붙임"),
        include_other_law_revisions: z
          .boolean()
          .default(false)
          .describe("상위 법령의 최신 개정이 타법개정(다른 법 개정에 따른 자구 수정)인 것도 볼지. 기본은 뺌"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const picked = pickRegion(deps.regions, args.region);
      if ("message" in picked) return notice(picked);
      const region = picked.region;
      const province = region.level === "광역" ? region : deps.regions.get(region.provinceCd);
      const own = lawOwnOrgCode(region);
      const provOrg = province ? lawOrgCode(province) : undefined;
      if (!own || !provOrg) {
        return needInput(
          `${region.name}의 국가법령정보센터 기관코드를 아직 확인하지 못해 이 도구를 쓸 수 없습니다. search_ordinance(regions=['${region.name}'])로 조례를 찾아 get_ordinance_text로 상위 법령을 확인하세요.`,
        );
      }
      const today = deps.finance.today();
      const since = `${Number(today.slice(0, 4)) - args.since_years}${today.slice(4)}`;
      const { links, ords } = await loadLinks(deps.law, provOrg, own);
      if (links.kind === "unavailable") return failed(`${region.name} 법령-자치법규 연계 목록`, links);
      if (ords.kind === "unavailable") return failed(`${region.name} 자치법규 목록`, ords);
      if (links.kind !== "ok" || ords.kind !== "ok") return text(`${region.name}의 법령-자치법규 연계 정보가 없습니다 [NO_DATA].`);

      const kindOk = (k: string) => args.kind === "전체" || k === args.kind;
      const { stale, unmatched } = findStale(
        links.value.items.filter((l) => kindOk(l.ordKind)),
        ords.value.items.filter((o) => kindOk(o.kind)),
        since,
      );
      const qs = (args.query ?? []).map(squash).filter(Boolean);
      const narrowed = qs.length ? stale.filter((s) => qs.some((q) => squash(s.name).includes(q) || s.laws.some((l) => squash(l.name).includes(q)))) : stale;
      const rv = await withRevisions(deps.law, narrowed, args.include_other_law_revisions);
      const shown = rv.stale;
      const linkedOrds = new Set(links.value.items.filter((l) => kindOk(l.ordKind)).map((l) => l.ordSeq)).size;

      const out = [
        `## ${region.name}: 상위 법령 개정 뒤 바뀌지 않은 ${args.kind === "전체" ? "자치법규" : args.kind} (정비 검토 후보)`,
        "",
        `- 대상: 상위 법령과 연계된 ${args.kind === "전체" ? "자치법규" : args.kind} ${linkedOrds}개`,
        `- 기준: 상위 법령의 최신 공포일이 ${formatYmd(since)} 이후이고 그 ${args.kind === "전체" ? "자치법규" : args.kind}의 마지막 공포일보다 늦은 것`,
        ...(qs.length ? [`- 낱말: ${args.query!.join(", ")}`] : []),
        "",
        `후보 ${shown.length}개${shown.length > args.top ? ` (최근 개정 순 ${args.top}개만 보임)` : ""}` +
          (rv.otherOnly ? `. 상위 법령의 최신 개정이 타법개정뿐인 ${rv.otherOnly}개는 뺐습니다(include_other_law_revisions=true로 볼 수 있음)` : ""),
      ];
      if (shown.length) {
        out.push(
          "",
          table(
            ["자치법규", "마지막 공포", "상위 법령(그 뒤 개정)", "법령 공포", "법령 시행", "개정 구분", "일련번호"],
            shown.slice(0, args.top).map((s) => {
              const [l, ...more] = s.laws;
              const eff = l!.effective > today ? `${formatYmd8(l!.effective)} (시행 예정)` : formatYmd8(l!.effective);
              return [s.name, formatYmd8(s.promulgated), `${l!.name}${more.length ? ` 외 ${more.length}개` : ""}`, formatYmd8(l!.promulgated), eff, l!.revision ?? "-", s.seq];
            }),
          ),
        );
        if (args.show_changes > 0) {
          const laws = [...new Set(shown.slice(0, args.top).flatMap((s) => s.laws.slice(0, 1).map((l) => l.name)))].slice(0, args.show_changes);
          const got = await Promise.all(laws.map((n) => deps.law.lawChanges(n)));
          out.push("", `### 최근 개정에서 바뀐 조 (앞쪽 상위 법령 ${laws.length}개)`, "");
          laws.forEach((n, i) => {
            const g = got[i]!;
            if (g.kind === "ok") {
              const c = g.value;
              const list = c.changed.length ? c.changed.slice(0, 12).join(", ") + (c.changed.length > 12 ? ` 외 ${c.changed.length - 12}개` : "") : "조문 대비에서 바뀐 조를 가리지 못함";
              out.push(`- **${n}** (${c.revision}, 공포 ${formatYmd8(c.promulgated)}, 시행 ${formatYmd8(c.effective)}): ${list}`);
            } else if (g.kind === "empty") out.push(`- **${n}**: 신구법 비교 자료를 찾지 못함 [NO_MATCH]`);
            else out.push(`- **${n}**: ${unconfirmed("신구법 비교", g)}`);
          });
          out.push("", "바뀐 조가 그 조례가 위임받거나 인용한 조인지 get_ordinance_text로 조례 원문과 맞춰 보세요. 이 목록은 가장 최근 개정 한 번의 대비입니다.");
        }
        const upcoming = shown.filter((s) => s.laws.some((l) => l.effective > today));
        if (upcoming.length) out.push("", `상위 법령 시행이 아직 오지 않은 후보 ${upcoming.length}개: 시행 전에 조례를 맞출 필요가 있는지 먼저 보세요.`);
      } else {
        out.push("", "조건에 맞는 후보가 없습니다. since_years를 늘리거나 query를 빼고 다시 보세요.");
      }
      if (links.value.truncated || ords.value.truncated) out.push("", "주의: 목록이 길어 앞부분(2,000건)만 봤습니다.");
      if (rv.unknown) out.push("", `${rv.unknown}개 후보는 상위 법령의 개정 구분을 확인하지 못했습니다('-'로 표시).`);
      out.push("", "개정 구분은 상위 법령의 최신 개정 기준입니다. 그보다 앞서(조례 공포 뒤) 있었던 개정은 신구조문대비로 확인하세요.");
      if (unmatched) out.push("", `연계 목록의 자치법규 중 ${unmatched}개는 현행 목록과 맞추지 못해 뺐습니다(폐지·개정으로 일련번호가 바뀐 경우).`);
      out.push(
        "",
        "읽는 법: 후보는 '상위 법령이 더 최근에 바뀌었다'는 뜻일 뿐입니다. 그 개정이 이 조례가 위임받은 조문인지, 다른 법 개정에 따른 자구 수정(타법개정)인지는 상위 법령의 신구조문대비로 확인하세요. 조례 원문은 get_ordinance_text(seq=일련번호)로 봅니다.",
        "",
        `출처: 국가법령정보센터(법제처) 법령-자치법규 연계 정보와 자치법규 목록, ${formatYmd(today)} 조회.`,
      );
      return text(out.join("\n"));
    },
  );
}
