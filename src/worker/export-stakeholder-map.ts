// Builds the Stakeholder Map workbook, writes it locally, and emails it (best-effort).
// Run with: npm run stakeholder-export
import "dotenv/config";
import { writeFileSync } from "fs";
import { buildStakeholderMapXlsx } from "../lib/stakeholder-report.js";
import { sendReportEmail } from "../lib/email.js";

const xlsx = await buildStakeholderMapXlsx();
const day = new Date().toISOString().slice(0, 10);
const filename = `stakeholder_map_${day}.xlsx`;
writeFileSync(filename, xlsx);
console.log(`Wrote ${filename}`);

try {
  const sent = await sendReportEmail({
    to: process.env.REPORT_EMAIL ?? "svenabibi@gmail.com",
    subject: `Stakeholder Map — ${day}`,
    text: "Attached: current stakeholder map across all target companies.",
    filename,
    xlsx,
  });
  if (sent) console.log("Emailed.");
} catch (e) {
  console.error("Email step failed (file saved locally regardless):", e);
}
