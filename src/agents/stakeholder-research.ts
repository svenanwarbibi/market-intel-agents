import { z } from "zod/v4";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { anthropic, MODELS } from "../lib/anthropic.js";
import type { Doc } from "../ingest/landscape-sources.js";
import type { PatentHit } from "../ingest/stakeholder-sources.js";
import { TITLE_NORMALIZED, SOURCE_TYPES, type TargetCompany } from "../lib/stakeholder-persist.js";

// Same fix as src/agents/stakeholders.ts (Chapter 7): don't use messages.parse() — it
// returns the FIRST JSON-shaped text block, but the model can emit an early "starting
// searches" placeholder before its real final answer when interleaving thinking/tool use.
const ContactSchema = z.object({
  name: z.string(),
  titleRaw: z.string(),
  titleNormalized: z.enum(TITLE_NORMALIZED),
  sourceUrl: z.string(),
  sourceType: z.enum(SOURCE_TYPES),
  confidence: z.enum(["high", "medium", "low"]),
  notes: z.string(),
});
const ResultSchema = z.object({
  contacts: z.array(ContactSchema),
  methodologyNote: z.string(),
});
export type StakeholderResearchResult = z.infer<typeof ResultSchema>;

const SYSTEM_INSTRUCTIONS = `Du bist ein B2B-Marktrecherche-Spezialist. Finde reale, namentlich benannte
Entscheidungsträger bei einem einzelnen Zielunternehmen aus Verpackung/FMCG/Beverage in DACH/EU.

Gesuchte Rollen (auf vier Kategorien normalisieren):
- "Head of Innovation" — auch: Head of Innovation Department, Innovation Director, Head of Innovation
  Management, Innovation Management Director, Leiter Innovationsmanagement
- "Head of Product Development" — auch: Produktentwicklungsleiter, Produktentwicklungsabteilung,
  Entwicklungsleiter
- "Head of R&D" — auch: Leiter F&E, Head of R&D, R&D Director
- "Head of Packaging Innovation" — auch: Sustainable Packaging Director

Dir stehen zwei Informationsquellen zur Verfügung:
1. Ein bereits gesammelter Korpus (Firmenwebsite-Seiten, Fachpresse/Verbandsartikel, ggf. Patent-Treffer)
   — unten angehängt.
2. Ein web_search-Tool für Konferenz-Speaker-Listen und ergänzende Recherche. LinkedIn ist als
   Quelle technisch gesperrt (blocked_domains) — verlasse dich nicht darauf und erwähne es nicht
   als Quelle.

Für jeden gefundenen Kontakt:
- name, titleRaw (Originaltitel wie gefunden), titleNormalized (eine der vier Kategorien oben)
- sourceUrl: die tatsächliche URL, aus der der Name stammt (aus dem Korpus oder einem web_search-Treffer)
- sourceType: company_website | press_release | trade_press | industry_association |
  conference_speaker_list | patent_database | other
- confidence: "high" wenn direkt auf der offiziellen Unternehmensseite/Pressemitteilung genannt,
  "medium" wenn aus Fachpresse/Verband/Konferenzliste, "low" wenn nur indirekt (z.B. Patent-Erfinder
  ohne bestätigte aktuelle Rolle)
- notes: kurze Begründung/Kontext

WICHTIG: Erfinde nichts. Kein Trainingsdaten-Wissen ohne Quellenbeleg. Wenn für eine Rollen-Kategorie
kein verifizierbarer Name gefunden wird, lasse sie einfach weg — es gibt keine Mindestanzahl.
Du MUSST web_search mindestens einmal aufrufen, bevor du antwortest, außer der Korpus liefert
bereits eindeutige, zitierfähige Treffer für alle relevanten Rollen. Schreibe nur EINEN finalen
Text-Block mit deiner vollständigen Antwort — keinen Platzhalter vorab.`;

const outputFormat = zodOutputFormat(ResultSchema);

async function callOnce(company: TargetCompany, corpusText: string) {
  const res = await anthropic.messages.create({
    model: MODELS.chapter,
    max_tokens: 16000,
    thinking: { type: "enabled", budget_tokens: 6000 },
    tools: [
      {
        type: "web_search_20250305",
        name: "web_search",
        max_uses: 15,
        blocked_domains: ["linkedin.com", "xing.com"],
      },
    ],
    output_config: { effort: "max", format: outputFormat },
    system: [
      { type: "text", text: SYSTEM_INSTRUCTIONS },
      { type: "text", text: `KORPUS für ${company.name}:\n\n${corpusText}`, cache_control: { type: "ephemeral" } },
    ],
    messages: [
      {
        role: "user",
        content: `Zielunternehmen: ${company.name} (${company.industry ?? "Packaging/FMCG/Beverage"}, ${company.geography ?? "DACH/EU"}).\nRecherchiere Stakeholder für die vier Rollenkategorien.`,
      },
    ],
  });

  const searched = res.content.some((b: any) => b.type === "server_tool_use" || b.type === "web_search_tool_result");
  const textBlocks = res.content.filter((b: any) => b.type === "text") as any[];
  const lastText = textBlocks[textBlocks.length - 1]?.text;
  const parsed = lastText ? (outputFormat as any).parse(lastText) : null;
  return { searched, parsed: parsed as StakeholderResearchResult | null };
}

export async function runStakeholderResearch(
  company: TargetCompany,
  corpus: Doc[],
  patents: PatentHit[]
): Promise<StakeholderResearchResult> {
  const corpusText =
    corpus.map((d) => `SOURCE [${d.source}]: ${d.title}\nURL: ${d.url}\n${d.text.slice(0, 1500)}`).join("\n\n---\n\n") +
    (patents.length
      ? "\n\n---\n\nPATENT-TREFFER (Espacenet, IPC B65D — nur als 'low confidence'-Lead verwenden):\n" +
        patents
          .map((p) => `Erfinder: ${p.inventorName} — Patent "${p.patentTitle}" (${p.patentNumber})\nURL: ${p.url}`)
          .join("\n\n")
      : "");

  let last: { searched: boolean; parsed: StakeholderResearchResult | null } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    last = await callOnce(company, corpusText);
    if (last.searched || (last.parsed?.contacts.length ?? 0) > 0) break;
  }

  if (!last?.parsed) throw new Error(`Stakeholder research returned no structured output for ${company.name}`);
  return last.parsed;
}
