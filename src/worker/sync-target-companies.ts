// Derives target_companies automatically from the app's own existing research —
// no manual company list. Scans all completed research_jobs whose scope verticals
// match Packaging/FMCG/Beverage, pulls the Chapter 6 (Market-Fit) opportunities
// (the prospective-client organisations, not Chapter 1's competitor/analyst-firm list),
// dedupes near-identical names, ranks by best composite score, and keeps the top N.
// Run with: npm run sync-companies
import "dotenv/config";
import { db } from "../lib/db.js";
import { upsertTargetCompany } from "../lib/stakeholder-persist.js";

const VERTICAL_KEYWORDS = ["fmcg", "beverage", "food", "packaging", "verpackung", "consumer goods"];
const TOP_N = 20;

function matchesScope(verticals: string[]): boolean {
  return verticals.some((v) => VERTICAL_KEYWORDS.some((k) => v.toLowerCase().includes(k)));
}

// Collapses punctuation/case variants of the same legal entity name
// (e.g. "X GmbH & Co KG" vs "X GmbH & Co. KG") to one dedup key.
function normalizeKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

type Agg = { name: string; bestComposite: number; geography: string | null; isEU: boolean | null };

const { data: jobs, error: jobsError } = await db.from("research_jobs").select("id, scope").eq("status", "done");
if (jobsError) throw jobsError;

const relevantJobIds = (jobs ?? [])
  .filter((j: any) => {
    const scope = typeof j.scope === "string" ? JSON.parse(j.scope) : j.scope;
    return matchesScope(scope?.verticals ?? []);
  })
  .map((j: any) => j.id as string);

if (relevantJobIds.length === 0) {
  console.log("No completed jobs with a Packaging/FMCG/Beverage vertical found yet — run some analyses first.");
  process.exit(0);
}

const { data: ch6, error: ch6Error } = await db
  .from("chapter_outputs")
  .select("job_id, payload")
  .eq("chapter", 6)
  .in("job_id", relevantJobIds);
if (ch6Error) throw ch6Error;

const byKey = new Map<string, Agg>();
for (const row of ch6 ?? []) {
  for (const o of (row as any).payload?.opportunities ?? []) {
    const key = normalizeKey(o.organisation);
    const best = Math.max(0, ...(o.matchedOfferings ?? []).map((m: any) => m.composite ?? 0));
    const existing = byKey.get(key);
    if (!existing || best > existing.bestComposite) {
      byKey.set(key, { name: o.organisation, bestComposite: best, geography: o.geography ?? null, isEU: o.isEU ?? null });
    }
  }
}

const ranked = [...byKey.values()].sort((a, b) => b.bestComposite - a.bestComposite).slice(0, TOP_N);

console.log(`${relevantJobIds.length} relevant job(s), ${byKey.size} unique organisation(s), keeping top ${ranked.length}.\n`);

for (const c of ranked) {
  const geography = /dach/i.test(c.geography ?? "") ? "DACH" : c.isEU ? "EU" : (c.geography ?? "EU");
  const id = await upsertTargetCompany({ name: c.name, industry: "Packaging/FMCG/Beverage", geography });
  console.log(`✓ ${c.name} (composite ${c.bestComposite.toFixed(2)}) → ${id}`);
}
console.log(`\nSynced ${ranked.length} target companies.`);
