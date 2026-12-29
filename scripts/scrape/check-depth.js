#!/usr/bin/env node
// READ-ONLY diagnostic: what depth does company_financials actually hold?
// Queries Supabase only (never BSE), so it's safe to run alongside a scrape.
//   node scripts/scrape/check-depth.js
// Shows global coverage + per-ticker detail for a sample across company types,
// and — crucially — whether balance_sheet is genuinely populated or empty {}.
const fs = require('fs')
const path = require('path')
const ROOT = path.join(__dirname, '..', '..')

function loadEnv(file) {
  try { for (const line of fs.readFileSync(file, 'utf8').split('\n')) { const m = line.match(/^\s*([\w.]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '') } } catch {}
}
const kcount = o => (o && typeof o === 'object') ? Object.keys(o).length : 0

async function main() {
  loadEnv(path.join(ROOT, '.env.local')); loadEnv(path.join(ROOT, '.env'))
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) { console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local'); process.exit(1) }
  const { createClient } = require('@supabase/supabase-js')
  const sb = createClient(url, key, { auth: { persistSession: false } })

  // ---- global scan (paged) ----
  let from = 0, page = 1000, all = []
  for (;;) {
    const { data, error } = await sb.from('company_financials').select('ticker,basis,period_end,balance_sheet,cash_flow,pnl').range(from, from + page - 1)
    if (error) { console.error('query error:', error.message); process.exit(1) }
    all = all.concat(data)
    if (data.length < page) break
    from += page
  }
  const tickers = new Set(all.map(r => r.ticker))
  const bsRows = all.filter(r => kcount(r.balance_sheet) > 0)
  const emptyBsRows = all.filter(r => r.balance_sheet != null && kcount(r.balance_sheet) === 0) // {} — truthy but empty
  const cfRows = all.filter(r => kcount(r.cash_flow) > 0)
  const bsTickers = new Set(bsRows.map(r => r.ticker))
  console.log(`\n=== company_financials: ${all.length} rows · ${tickers.size} tickers ===`)
  console.log(`  rows with populated balance_sheet (keys>0): ${bsRows.length}  → ${bsTickers.size} tickers`)
  console.log(`  rows with EMPTY balance_sheet {} (truthy!):  ${emptyBsRows.length}`)
  console.log(`  rows with populated cash_flow:               ${cfRows.length}`)

  // ---- per-ticker detail ----
  const SAMPLE = ['TITAN', 'RELIANCE', 'TCS', 'HDFCBANK', 'CHOLAFIN', '360ONE', 'RECLTD', 'ASIANPAINT']
  for (const t of SAMPLE) {
    const rows = all.filter(r => r.ticker === t).sort((a, b) => String(a.period_end).localeCompare(b.period_end))
    console.log(`\n--- ${t}: ${rows.length} rows ---`)
    for (const r of rows) {
      const bs = kcount(r.balance_sheet), cf = kcount(r.cash_flow)
      const ta = r.balance_sheet && r.balance_sheet.total_assets
      const rev = r.pnl && r.pnl.revenue
      console.log(`  ${r.basis.padEnd(12)} ${r.period_end}  pnl.rev=${rev ?? '—'}  BS keys=${bs}${ta != null ? ` (assets ₹${ta} cr)` : ''}  CF keys=${cf}`)
    }
  }
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
