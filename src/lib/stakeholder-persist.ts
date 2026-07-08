import { db } from "./db.js";

export type TargetCompany = {
  id: string;
  name: string;
  website: string | null;
  industry: string | null;
  geography: string | null;
};

export const TITLE_NORMALIZED = [
  "Head of Innovation",
  "Head of Product Development",
  "Head of R&D",
  "Head of Packaging Innovation",
] as const;
export type TitleNormalized = (typeof TITLE_NORMALIZED)[number];

export const SOURCE_TYPES = [
  "company_website",
  "press_release",
  "trade_press",
  "industry_association",
  "conference_speaker_list",
  "patent_database",
  "other",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export type Confidence = "high" | "medium" | "low";

export type StakeholderContact = {
  id?: string;
  companyId: string;
  name: string;
  titleRaw: string;
  titleNormalized: TitleNormalized;
  sourceUrl: string;
  sourceType: SourceType;
  confidence: Confidence;
  notes?: string;
  isManual?: boolean;
};

export async function listTargetCompanies(): Promise<TargetCompany[]> {
  const { data, error } = await db.from("target_companies").select("id, name, website, industry, geography").order("name");
  if (error) throw error;
  return (data ?? []) as TargetCompany[];
}

export async function upsertTargetCompany(c: { name: string; website?: string; industry?: string; geography?: string }): Promise<string> {
  const { data: existing } = await db.from("target_companies").select("id").eq("name", c.name).maybeSingle();
  if (existing) return existing.id as string;
  const { data, error } = await db
    .from("target_companies")
    .insert({ name: c.name, website: c.website ?? null, industry: c.industry ?? null, geography: c.geography ?? null })
    .select("id")
    .single();
  if (error || !data) throw error ?? new Error("Failed to insert target company");
  return data.id as string;
}

// Refreshes an existing automated (non-manual) row for the same company+name, or inserts
// a new one. Manual entries (is_manual: true) are never touched by automated reruns.
export async function upsertStakeholderContact(c: StakeholderContact): Promise<void> {
  const { data: existing } = await db
    .from("stakeholder_contacts")
    .select("id")
    .eq("company_id", c.companyId)
    .eq("name", c.name)
    .eq("is_manual", false)
    .maybeSingle();

  const row = {
    company_id: c.companyId,
    name: c.name,
    title_raw: c.titleRaw,
    title_normalized: c.titleNormalized,
    source_url: c.sourceUrl,
    source_type: c.sourceType,
    confidence: c.confidence,
    notes: c.notes ?? null,
    is_manual: c.isManual ?? false,
    researched_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  if (existing) {
    const { error } = await db.from("stakeholder_contacts").update(row).eq("id", existing.id);
    if (error) throw error;
  } else {
    const { error } = await db.from("stakeholder_contacts").insert(row);
    if (error) throw error;
  }
}

export async function listStakeholderContacts(): Promise<(StakeholderContact & { id: string; companyName: string })[]> {
  const { data, error } = await db
    .from("stakeholder_contacts")
    .select(
      "id, name, title_raw, title_normalized, source_url, source_type, confidence, notes, is_manual, company_id, target_companies(name)"
    )
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r: any) => ({
    id: r.id,
    companyId: r.company_id,
    companyName: r.target_companies?.name ?? "",
    name: r.name,
    titleRaw: r.title_raw,
    titleNormalized: r.title_normalized,
    sourceUrl: r.source_url,
    sourceType: r.source_type,
    confidence: r.confidence,
    notes: r.notes ?? undefined,
    isManual: r.is_manual,
  }));
}
