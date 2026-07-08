import Parser from "rss-parser";
import type { Doc } from "./landscape-sources.js";
import type { TargetCompany } from "../lib/stakeholder-persist.js";

const UA = "market-intel-agents/0.1 (stakeholder desk research)";
const parser = new Parser({ headers: { "User-Agent": UA }, timeout: 15000 });

// Trade press / industry associations named in the brief — Google News `site:` search
// scoped to these domains, since none expose a public search API.
const TRADE_PRESS_DOMAINS = [
  "verpackungsrundschau.de",
  "packagingeurope.com",
  "fefco.org",
  "ik-ev.de",
];

const COMPANY_PAGE_PATHS = [
  "impressum",
  "imprint",
  "about-us",
  "ueber-uns",
  "about",
  "management",
  "leadership",
  "team",
  "unternehmen/management",
  "press",
  "presse",
  "newsroom",
];

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchPage(url: string, ms = 15000): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA }, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Company website: try a handful of likely paths (Impressum/Management/Presse) rather
// than crawling — cheap, ToS-safe (first-party site), and Impressum reliably names
// Geschäftsführung where a Handelsregister lookup would otherwise be needed.
export async function fetchCompanyWebsiteDocs(company: TargetCompany): Promise<Doc[]> {
  if (!company.website) return [];
  const base = company.website.replace(/\/$/, "");
  const tasks = COMPANY_PAGE_PATHS.map(async (path) => {
    const url = `${base}/${path}`;
    const html = await fetchPage(url);
    if (!html) return null;
    const text = stripHtml(html).slice(0, 4000);
    if (text.length < 100) return null;
    const doc: Doc = { id: "", source: `company_website:${path}`, url, title: `${company.name} — ${path}`, text };
    return doc;
  });
  const settled = await Promise.allSettled(tasks);
  const docs: Doc[] = [];
  for (const s of settled) if (s.status === "fulfilled" && s.value) docs.push(s.value);
  docs.forEach((d, i) => (d.id = `w${i + 1}`));
  return docs;
}

function googleNewsUrl(query: string): string {
  return (
    "https://news.google.com/rss/search?q=" +
    encodeURIComponent(query) +
    "&hl=de&gl=DE&ceid=DE:de"
  );
}

// Fachpresse/Verbände: Google News RSS scoped with `site:` to the four named domains,
// plus a general query for the company name + role keywords.
export async function fetchTradePressDocs(company: TargetCompany): Promise<Doc[]> {
  const tasks: Promise<Doc[]>[] = [];
  for (const domain of TRADE_PRESS_DOMAINS) {
    const q = `"${company.name}" site:${domain}`;
    tasks.push(
      (async () => {
        try {
          const feed = await parser.parseURL(googleNewsUrl(q));
          return (feed.items ?? []).slice(0, 5).map((item, i) => ({
            id: "",
            source: `trade_press:${domain}`,
            url: item.link ?? "",
            title: (item.title ?? "").trim(),
            text: (item.contentSnippet ?? item.content ?? item.title ?? "").replace(/\s+/g, " ").trim(),
            publishedAt: item.isoDate,
          }));
        } catch {
          return [];
        }
      })()
    );
  }
  const settled = await Promise.allSettled(tasks);
  const docs: Doc[] = [];
  const seen = new Set<string>();
  for (const s of settled) {
    if (s.status !== "fulfilled") continue;
    for (const d of s.value) {
      const key = (d.url || d.title).toLowerCase();
      if (!d.title || !key || seen.has(key)) continue;
      seen.add(key);
      docs.push(d);
    }
  }
  docs.forEach((d, i) => (d.id = `t${i + 1}`));
  return docs;
}

// Espacenet OPS (EPO) — official free REST API, OAuth2 client-credentials flow.
// Requires ESPACENET_CONSUMER_KEY / ESPACENET_CONSUMER_SECRET (register at
// developers.epo.org). Returns [] with a console warning if unset — best-effort,
// like the email step, so a missing key never breaks the rest of the pipeline.
export type PatentHit = {
  inventorName: string;
  patentTitle: string;
  patentNumber: string;
  url: string;
};

let cachedToken: { token: string; expiresAt: number } | null = null;

async function getEspacenetToken(): Promise<string | null> {
  const key = process.env.ESPACENET_CONSUMER_KEY;
  const secret = process.env.ESPACENET_CONSUMER_SECRET;
  if (!key || !secret) {
    console.error("  Espacenet skipped: ESPACENET_CONSUMER_KEY/SECRET not set.");
    return null;
  }
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.token;

  const basic = Buffer.from(`${key}:${secret}`).toString("base64");
  const res = await fetch("https://ops.epo.org/3.2/auth/accesstoken", {
    method: "POST",
    headers: { Authorization: `Basic ${basic}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) {
    console.error("  Espacenet auth failed:", res.status);
    return null;
  }
  const json: any = await res.json();
  const token = json.access_token as string;
  const expiresIn = Number(json.expires_in ?? 1200) * 1000;
  cachedToken = { token, expiresAt: Date.now() + expiresIn - 30_000 };
  return token;
}

// Packaging-relevant IPC classes: B65D (containers/packaging), B65B (packaging machinery).
export async function fetchEspacenetPackagingPatents(company: TargetCompany): Promise<PatentHit[]> {
  const token = await getEspacenetToken();
  if (!token) return [];

  const cql = `pa="${company.name}" and ipc=B65D`;
  const url = `https://ops.epo.org/3.2/rest-services/published-data/search?q=${encodeURIComponent(cql)}`;
  try {
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
    if (!res.ok) {
      console.error("  Espacenet search failed:", res.status, "for", company.name);
      return [];
    }
    const json: any = await res.json();
    const docs =
      json?.["ops:world-patent-data"]?.["ops:biblio-search"]?.["ops:search-result"]?.["exchange-documents"] ?? [];
    const list = Array.isArray(docs) ? docs : docs ? [docs] : [];
    const hits: PatentHit[] = [];
    for (const d of list.slice(0, 10)) {
      const doc = d["exchange-document"];
      const docNumber = doc?.["@doc-number"] ?? "unknown";
      const titleNode = doc?.["bibliographic-data"]?.["invention-title"];
      const title = Array.isArray(titleNode) ? titleNode[0]?.["$"] : titleNode?.["$"];
      const inventors = doc?.["bibliographic-data"]?.["parties"]?.["inventors"]?.["inventor"];
      const inventorList = Array.isArray(inventors) ? inventors : inventors ? [inventors] : [];
      for (const inv of inventorList) {
        const name = inv?.["inventor-name"]?.["name"]?.["$"] ?? inv?.["$"];
        if (!name) continue;
        hits.push({
          inventorName: String(name),
          patentTitle: String(title ?? "Untitled patent"),
          patentNumber: String(docNumber),
          url: `https://worldwide.espacenet.com/patent/search?q=${encodeURIComponent(docNumber)}`,
        });
      }
    }
    return hits;
  } catch (e) {
    console.error("  Espacenet request error:", e);
    return [];
  }
}
