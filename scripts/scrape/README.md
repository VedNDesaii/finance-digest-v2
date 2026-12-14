# FinanceDigest fundamentals scraper

Primary-source fundamentals → Supabase. The app reads from Supabase; price stays
live via Yahoo. Nothing is estimated — a line a filing doesn't carry is left null.

## Layers
- **Layer 1 (this script, `run.js`): standalone detailed P&L** from BSE result
  filings. Proven on INFY/TCS/RELIANCE; BSE period-ids are global so it scales to
  the whole list. ~4–5 recent years per company.
- **Layer 2 (next, `xbrl.js` — TODO): consolidated P&L + balance sheet + cash flow**
  from XBRL filings (both bases, full detail). Fills what Layer 1 can't.

## Prereqs (one-time)
1. Playwright + Chromium installed:  `npm i -D playwright && npx playwright install chromium`  (done)
2. Supabase schema applied: run `supabase/migrations/0002_fundamentals.sql` in the Supabase SQL editor.
3. `.env.local` has (same file the app uses):
   ```
   NEXT_PUBLIC_SUPABASE_URL=...
   SUPABASE_SERVICE_ROLE_KEY=...        # service role — needed for writes
   ```

## Run
```bash
# prove it without touching the DB (fetch + parse + print)
node scripts/scrape/run.js --dry --only INFY,TCS --years 5

# write a small batch to Supabase
node scripts/scrape/run.js --limit 25

# full run (resumable — safe to stop/restart; completed tickers are skipped)
node scripts/scrape/run.js
```

### Flags
- `--dry` fetch + parse + print, no DB writes
- `--only INFY,TCS` just these tickers
- `--limit N` first N companies
- `--years N` how many fiscal years back (default 5)
- `--delay ms` / `--co-delay ms` politeness between page loads / companies (defaults 1400 / 1200)
- `--force` ignore the resume file and re-scrape everything
- `--with-consolidated` also attempt BSE consolidated HTML (normally left to Layer 2 XBRL)

## Notes
- **Headful**: a Chromium window opens — this is deliberate. BSE's Akamai bot-manager
  blocks plain headless; the visible browser passes (same reason the in-app pane works).
  Set `HEADLESS=new` to try the new headless mode, or `PW_CHANNEL=chrome` to use installed Chrome.
- **Laptop**: keep it awake/plugged in during a full run. The run is **resumable**
  (`scripts/scrape/.progress.json`), so sleep/restart only pauses it.
- **Polite by default** (~1.4s/page). Don't crank the delays down or Akamai will block the IP.
- **Data integrity**: every page's "Company Name" is checked against the expected
  name; a mismatch is skipped and flagged (catches a wrong `bse_code`).

## Company master
`companies.json` — seeded with verified large-caps. The full **Nifty-1000** list is
assembled by `build-master.js` (TODO) from NSE index constituents (symbol + ISIN)
joined to the BSE scrip master (ISIN → bse_code).
