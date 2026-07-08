create table if not exists research_jobs (
  id uuid primary key default gen_random_uuid(),
  scope jsonb not null,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  created_by text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  token_cost bigint
);

create table if not exists documents (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references research_jobs(id) on delete cascade,
  source text,
  url text,
  title text,
  author text,
  published_at timestamptz,
  raw_text text,
  lang text,
  hash text,
  fetched_at timestamptz not null default now()
);
create index if not exists documents_job_idx on documents(job_id);
create unique index if not exists documents_job_hash_idx on documents(job_id, hash);

create table if not exists chapter_outputs (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references research_jobs(id) on delete cascade,
  chapter int not null check (chapter between 1 and 7),
  payload jsonb not null,
  model text,
  token_cost bigint,
  automation_tag text,
  needs_human_review boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists chapter_outputs_job_chapter_idx on chapter_outputs(job_id, chapter);

create table if not exists claims (
  id uuid primary key default gen_random_uuid(),
  chapter_output_id uuid not null references chapter_outputs(id) on delete cascade,
  statement text not null,
  confidence real,
  document_id uuid references documents(id)
);

-- Stakeholder-Recherche-Modul — independent of research_jobs/chapter_outputs.
-- A maintained target-account list (25 Packaging/FMCG/Beverage companies in DACH/EU)
-- with structured, sourced, manually-correctable stakeholder contacts.
create table if not exists target_companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  website text,
  industry text,
  geography text,
  created_at timestamptz not null default now()
);

create table if not exists stakeholder_contacts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references target_companies(id) on delete cascade,
  name text not null,
  title_raw text not null,
  title_normalized text not null check (title_normalized in (
    'Head of Innovation', 'Head of Product Development', 'Head of R&D', 'Head of Packaging Innovation'
  )),
  source_url text not null,
  source_type text not null check (source_type in (
    'company_website','press_release','trade_press','industry_association',
    'conference_speaker_list','patent_database','other'
  )),
  confidence text not null check (confidence in ('high','medium','low')),
  researched_at timestamptz not null default now(),
  notes text,
  is_manual boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stakeholder_contacts_company_idx on stakeholder_contacts(company_id);
