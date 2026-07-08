// Seeds target_companies from src/data/target-companies.seed.json.
// Fill that file with your 25 companies (see target-companies.example.json for the shape),
// then run: npm run seed-companies
import "dotenv/config";
import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { join } from "path";
import { upsertTargetCompany } from "../lib/stakeholder-persist.js";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const seedPath = join(__dirname, "..", "data", "target-companies.seed.json");

type SeedRow = { name: string; website?: string; industry?: string; geography?: string };

const rows: SeedRow[] = JSON.parse(readFileSync(seedPath, "utf-8"));

if (rows.length === 0) {
  console.log(
    `No companies in ${seedPath} yet. Fill it with your 25 target companies ` +
      `(see src/data/target-companies.example.json for the shape) and rerun.`
  );
  process.exit(0);
}

for (const row of rows) {
  const id = await upsertTargetCompany(row);
  console.log(`✓ ${row.name} → ${id}`);
}
console.log(`Seeded ${rows.length} companies.`);
