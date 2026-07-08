import { z } from "zod/v4";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { anthropic, MODELS } from "../lib/anthropic.js";
import type { Scope } from "../scope.js";
import type { Landscape } from "./landscape.js";
import type { Doc } from "../ingest/landscape-sources.js";

// Chapter 7 — Stakeholder Map. Grounded in live web_search results (not model recall)
// because named-individual/job-title claims go stale fast and are easy to hallucinate.
const SYSTEM_INSTRUCTIONS = `You are a B2B market intelligence specialist. Your task is to identify real, named decision-makers at organisations relevant to the research scope.

You have a web_search tool. Use it to look up and verify every person before including them —
search for the company name plus the role (e.g. "Acme GmbH Head of Innovation"), then confirm the
name, title and organisation from what the search actually returns. Do not rely on memory alone.

For each of the four stakeholder groups listed below, find named individuals who:
1. Hold that role (or a close equivalent) at a company in the competitive landscape OR at a major potential customer organisation in the target vertical
2. Are publicly identifiable via LinkedIn, company website, press releases, or industry publications you found via web_search
3. Are relevant to the IC-3 coaching and transformation offering

Stakeholder groups to research:
- Innovation Manager (also: Head of Innovation, Chief Innovation Officer, Innovation Director)
- HR Manager (also: Chief People Officer, VP People, Head of HR, Director of Human Resources)
- Learning & Development Manager (also: Head of L&D, CLO, Director of Learning, Talent Development Lead)
- Product Development Manager (also: VP Product, Head of Product Development, Product Director)

For each person, provide:
- Their full name (real, verifiable via a search result)
- Their exact job title
- Their organisation name
- A direct reference URL from an actual web_search result (LinkedIn profile, company team page, press release, or industry article that names them) — never a URL you did not get from a search result
- A one-sentence rationale: why are they relevant to an IC-3 coaching pitch?

IMPORTANT: Do not fabricate names. There is no minimum count — if web_search cannot surface a
real, verifiable person for a slot, skip it rather than inventing one. A short, fully-verified
list is much more useful than a padded one with invented entries.

You MUST actually call web_search multiple times before writing your final answer — do not
write a placeholder or "starting searches" response as your answer; the only text you write
should be your final, complete result after the searches are done.`;

const StakeholderSchema = z.object({
  group: z.enum([
    "Innovation Manager",
    "HR Manager",
    "Learning & Development Manager",
    "Product Development Manager",
  ]),
  name: z.string(),
  title: z.string(),
  organisation: z.string(),
  referenceUrl: z.string(),
  rationale: z.string(),
});

const StakeholdersOutputSchema = z.object({
  stakeholders: z.array(StakeholderSchema),
  methodologyNote: z.string(),
});

export type StakeholdersOutput = z.infer<typeof StakeholdersOutputSchema>;

// NOTE: deliberately NOT using anthropic.messages.parse() — when the model interleaves
// thinking/tool-use turns, it can emit several JSON-shaped text blocks (an early "starting
// searches" stub, then the real final answer), and the SDK's parse() helper takes the FIRST
// text block as parsed_output instead of the last. We call messages.create() and parse the
// last text block ourselves.
const outputFormat = zodOutputFormat(StakeholdersOutputSchema);

async function callOnce(scope: Scope, companiesList: string, corpusText: string) {
  const res = await anthropic.messages.create({
    model: MODELS.chapter,
    max_tokens: 16000,
    thinking: { type: "enabled", budget_tokens: 6000 },
    tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 20 }],
    output_config: { effort: "max", format: outputFormat },
    system: [
      { type: "text", text: SYSTEM_INSTRUCTIONS },
      {
        type: "text",
        text: `TARGET COMPANIES FROM LANDSCAPE ANALYSIS:\n\n${companiesList}`,
        cache_control: { type: "ephemeral" },
      },
      {
        type: "text",
        text: `RESEARCH CORPUS (background context only — verify people via web_search, not this corpus):\n\n${corpusText}`,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [
      {
        role: "user",
        content: `Research scope: ${JSON.stringify(scope)}\n\nUse web_search to identify real, named stakeholders across all four groups. Prioritise people at the companies listed above, then expand to major organisations in the ${scope.verticals.join(", ")} space.`,
      },
    ],
  });

  const searched = res.content.some((b: any) => b.type === "server_tool_use" || b.type === "web_search_tool_result");
  const textBlocks = res.content.filter((b: any) => b.type === "text") as any[];
  const lastText = textBlocks[textBlocks.length - 1]?.text;
  const parsed = lastText ? (outputFormat as any).parse(lastText) : null;
  return { searched, parsed: parsed as StakeholdersOutput | null };
}

export async function runStakeholders(
  scope: Scope,
  corpus: Doc[],
  landscape: Landscape
): Promise<StakeholdersOutput> {
  const companiesList = landscape.competitors
    .map((c) => `- ${c.name}: ${c.servicesOverlap ?? ""}`)
    .join("\n");

  const corpusText = corpus
    .slice(0, 40)
    .map((d) => `SOURCE: ${d.title}\nURL: ${d.url}\n${d.text.slice(0, 600)}`)
    .join("\n\n---\n\n");

  // The model occasionally skips web_search and answers empty on the first try; retry once
  // if that happens before accepting an empty (but honestly-searched) result.
  let last: { searched: boolean; parsed: StakeholdersOutput | null } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    last = await callOnce(scope, companiesList, corpusText);
    if (last.searched) break;
  }

  if (!last?.parsed) throw new Error("Stakeholders agent returned no structured output");
  return last.parsed;
}
