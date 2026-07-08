// Runs the stakeholder research pipeline over all target_companies.
// Run with: npm run stakeholder-research
import "dotenv/config";
import { listTargetCompanies, upsertStakeholderContact } from "../lib/stakeholder-persist.js";
import {
  fetchCompanyWebsiteDocs,
  fetchTradePressDocs,
  fetchEspacenetPackagingPatents,
} from "../ingest/stakeholder-sources.js";
import { runStakeholderResearch } from "../agents/stakeholder-research.js";

const companies = await listTargetCompanies();
if (companies.length === 0) {
  console.log("No target companies found. Run `npm run seed-companies` first.");
  process.exit(0);
}

console.log(`Researching ${companies.length} target companies…`);

for (const company of companies) {
  console.log(`\n→ ${company.name}`);
  try {
    const [websiteDocs, tradePressDocs, patents] = await Promise.all([
      fetchCompanyWebsiteDocs(company),
      fetchTradePressDocs(company),
      fetchEspacenetPackagingPatents(company),
    ]);
    console.log(`  ${websiteDocs.length} website docs, ${tradePressDocs.length} trade-press docs, ${patents.length} patent hits.`);

    const result = await runStakeholderResearch(company, [...websiteDocs, ...tradePressDocs], patents);
    for (const contact of result.contacts) {
      await upsertStakeholderContact({
        companyId: company.id,
        name: contact.name,
        titleRaw: contact.titleRaw,
        titleNormalized: contact.titleNormalized,
        sourceUrl: contact.sourceUrl,
        sourceType: contact.sourceType,
        confidence: contact.confidence,
        notes: contact.notes,
      });
    }
    console.log(`  ✓ ${result.contacts.length} contact(s) saved. ${result.methodologyNote}`);
  } catch (e) {
    console.error(`  ✗ Failed for ${company.name}:`, e);
  }
}

console.log("\nDone.");
