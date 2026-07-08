import ExcelJS from "exceljs";
import { listStakeholderContacts } from "./stakeholder-persist.js";

// Standalone workbook for the target-account stakeholder list — not tied to a single
// research_job like buildReportXlsx(), so it gets its own builder/file.
export async function buildStakeholderMapXlsx(): Promise<Buffer> {
  const contacts = await listStakeholderContacts();

  const wb = new ExcelJS.Workbook();
  wb.creator = "Market Intel";
  wb.created = new Date();

  const ws = wb.addWorksheet("Stakeholder Map");
  ws.columns = [
    { header: "Company", key: "company", width: 28 },
    { header: "Name", key: "name", width: 22 },
    { header: "Title (raw)", key: "titleRaw", width: 32 },
    { header: "Title (normalized)", key: "titleNormalized", width: 26 },
    { header: "Source URL", key: "sourceUrl", width: 50 },
    { header: "Source type", key: "sourceType", width: 22 },
    { header: "Confidence", key: "confidence", width: 12 },
    { header: "Researched", key: "researchedAt", width: 14 },
    { header: "Manual?", key: "isManual", width: 10 },
    { header: "Notes", key: "notes", width: 50 },
  ];

  for (const c of contacts) {
    ws.addRow({
      company: c.companyName,
      name: c.name,
      titleRaw: c.titleRaw,
      titleNormalized: c.titleNormalized,
      sourceUrl: c.sourceUrl,
      sourceType: c.sourceType,
      confidence: c.confidence,
      isManual: c.isManual ? "yes" : "",
      notes: c.notes ?? "",
    });
  }

  ws.getRow(1).font = { bold: true };
  ws.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF0ECE4" } };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  for (const key of ["titleRaw", "sourceUrl", "notes"]) ws.getColumn(key).alignment = { wrapText: true, vertical: "top" };
  ws.eachRow((r) => r.eachCell((cell) => { if (!cell.alignment) cell.alignment = { vertical: "top" }; }));

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf as any);
}
