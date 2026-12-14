-- ============================================================================
-- Company fundamentals backend for the FinanceDigest research platform
-- Review this, then run it once in the Supabase SQL editor.
-- Safe to re-run (idempotent). Adds two NEW tables; touches nothing existing.
--
-- Source model: PRIMARY-SOURCE, as-filed figures (BSE result filings etc.),
-- written by the local Playwright ingestion job via the service-role key.
-- The app READS these (fast, reliable); it never scrapes at request time.
-- Public read-only; all writes go through the service role (bypasses RLS).
-- ============================================================================

-- 1. companies: the listed-company master -----------------------------------
create table if not exists public.companies (
  ticker       text primary key,              -- canonical base symbol, upper (e.g. 'INFY')
  name         text not null,
  nse_symbol   text,
  bse_code     text,                          -- BSE scrip code (e.g. '500209')
  isin         text,
  sector       text,                          -- our KB sector (lib/sectors.js)
  industry     text,                          -- Yahoo/GICS industry label
  bse_slug     text,                          -- BSE url slug (e.g. 'infosys-ltd') for scraping
  face_value   numeric,
  incorporated int,                           -- year founded, when known
  listed_year  int,                           -- year of listing, when known
  updated_at   timestamptz not null default now()
);
create index if not exists companies_by_bse on public.companies (bse_code);
create index if not exists companies_by_nse on public.companies (nse_symbol);

-- 2. company_financials: one row per statement period ------------------------
-- pnl / balance_sheet / cash_flow are JSONB of normalized line items in the
-- unit/currency given (default ₹ crore). Keys are documented in lib/research.js
-- (FIELD maps). Any line item not reported is simply absent — never zero-filled,
-- never fabricated. 'basis' separates standalone vs consolidated filings.
create table if not exists public.company_financials (
  id           bigint generated always as identity primary key,
  ticker       text not null references public.companies(ticker) on delete cascade,
  basis        text not null check (basis in ('standalone','consolidated')),
  period_type  text not null check (period_type in ('annual','quarterly')),
  period_end   date not null,                 -- statement end date (e.g. 2026-03-31)
  fiscal_label text,                          -- human label (e.g. 'FY26', 'Q2 FY27')
  currency     text not null default 'INR',
  unit         text not null default 'cr',    -- 'cr' = ₹ crore
  pnl          jsonb,                          -- profit & loss line items
  balance_sheet jsonb,                         -- balance sheet line items (may be null early)
  cash_flow    jsonb,                          -- cash flow line items (may be null early)
  audited      boolean,
  as_filed     boolean not null default true, -- true = primary source, as furnished by company
  source       text not null default 'BSE',
  source_url   text,
  fetched_at   timestamptz not null default now(),
  unique (ticker, basis, period_type, period_end)
);
create index if not exists fin_lookup
  on public.company_financials (ticker, basis, period_type, period_end desc);

-- 3. ingestion bookkeeping: track what the scraper has covered ---------------
create table if not exists public.fundamentals_runs (
  id          bigint generated always as identity primary key,
  ticker      text,
  ok          boolean,
  periods     int,                            -- rows written this run
  note        text,
  ran_at      timestamptz not null default now()
);

-- 4. RLS: public may READ; writes only via service role ----------------------
alter table public.companies            enable row level security;
alter table public.company_financials   enable row level security;

drop policy if exists companies_read on public.companies;
create policy companies_read on public.companies
  for select using (true);

drop policy if exists financials_read on public.company_financials;
create policy financials_read on public.company_financials
  for select using (true);

-- (no insert/update/delete policies → anon/auth cannot write; the service-role
--  key used by the ingestion job bypasses RLS entirely.)
