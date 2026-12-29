#!/usr/bin/env node
// READ-ONLY coverage sweep: of the Nifty-500 universe (companies.json), which
// tickers would render a REAL research page vs a thin/empty one? A page needs at
// least one ANNUAL row with a populated balance_sheet (that's what the scorecard
// snapshots). Classifies each universe name:
//   OK      — has ≥1 annual row with a populated balance_sheet
//   THIN    — has rows, but no annual row with a balance_sheet (renders sparse)
//   MISSING — no rows at all in company_financials (not scraped yet)
// Also prints the bank/nbfc/general split and flags finance-sounding names that
// still classify "general" (a possible parse gap like the CANFIN false-alarm).
//   node scripts/scrape/coverage.js
const fs = require('fs')
const path = require('path')
const ROOT = path.join(__dirname, '..', '..')

function loadEnv(file) {
  try { for (const line of fs.readFileSync(file, 'utf8').split('\n')) { const m = line.match(/^\s*([\w.]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '') } } catch {}
}
const kc = o => (o && typeof o === 'object') ? Object.keys(o).length : 0
const hasBS = r => kc(r.balance_sheet) > 0

// mirror lib/research.js routing: advances ⇒ bank, loans/total_debt ⇒ nbfc, else general
function kindOf(bs, pnl) {
  bs = bs || {}; pnl = pnl || {}
  if (pnl.operating_profit != null || bs.advances != null) return 'bank'
  if (bs.loans != null || bs.total_debt != null) return 'nbfc'
  return 'general'
}
const FIN_NAME = /\b(bank|financ|finserv|housing|home finance|capital|invest|insurance|life|lending|microfin|nbfc|holdings?)\b/i

async function main() {
  loadEnv(path.join(ROOT, '.env.local')); loadEnv(path.join(ROOT, '.env'))
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) { console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local'); process.exit(1) }
  const { createClient } = require('@supabase/supabase-js')
  const sb = createClient(url, key, { auth: { persistSession: false } })

  const universe = require(path.join(ROOT, 'scripts', 'scrape', 'companies.json'))
  const nameFor = Object.fromEntries(universe.map(c => [c.ticker, c.name || '']))

  // pull everything once (paged)
  let from = 0, page = 1000, all = []
  for (;;) {
    const { data, error } = await sb.from('company_financials')
      .select('ticker,basis,period_type,period_end,balance_sheet,pnl').range(from, from + page - 1)
    if (error) { console.error('query error:', error.message); process.exit(1) }
    all = all.concat(data)
    if (data.length < page) break
    from += page
  }
  const byTicker = new Map()
  for (const r of all) { if (!byTicker.has(r.ticker)) byTicker.set(r.ticker, []); byTicker.get(r.ticker).push(r) }

  const ok = [], thin = [], missing = [], kinds = { bank: [], nbfc: [], general: [] }, suspects = []
  for (const c of universe) {
    const rows = byTicker.get(c.ticker) || []
    if (!rows.length) { missing.push(c.ticker); continue }
    const annual = rows.filter(r => r.period_type === 'annual')
    const annualBS = annual.filter(hasBS).sort((a, b) => String(b.period_end).localeCompare(a.period_end))
    if (!annualBS.length) { thin.push(c.ticker); continue }
    ok.push(c.ticker)
    const latest = annualBS[0]
    const k = kindOf(latest.balance_sheet, latest.pnl)
    kinds[k].push(c.ticker)
    if (k === 'general' && FIN_NAME.test(nameFor[c.ticker])) suspects.push(`${c.ticker} (${nameFor[c.ticker]})`)
  }

  const show = (arr, n = 40) => arr.slice(0, n).join(', ') + (arr.length > n ? ` … +${arr.length - n} more` : '')
  console.log(`\n=== Nifty-500 universe: ${universe.length} names ===`)
  console.log(`  OK (renders a real page):   ${ok.length}`)
  console.log(`  THIN (rows, no annual BS):  ${thin.length}`)
  console.log(`  MISSING (no rows at all):   ${missing.length}`)
  console.log(`\n  Type split among OK:  bank ${kinds.bank.length} · nbfc ${kinds.nbfc.length} · general ${kinds.general.length}`)
  if (thin.length)     console.log(`\n  THIN:    ${show(thin)}`)
  if (missing.length)  console.log(`\n  MISSING: ${show(missing)}`)
  if (suspects.length) console.log(`\n  ⚠️  finance-named but classified GENERAL (possible parse gap):\n    ${suspects.join('\n    ')}`)
  else                 console.log(`\n  ✓ no finance-named company is mis-classified as general.`)

  // CANFINHOME detail (the false-alarm ticker) to confirm it's healthy
  const ch = (byTicker.get('CANFINHOME') || []).filter(r => r.period_type === 'annual').sort((a, b) => String(a.period_end).localeCompare(b.period_end))
  console.log(`\n--- CANFINHOME: ${ch.length} annual rows ---`)
  for (const r of ch) console.log(`  ${r.basis.padEnd(12)} ${r.period_end}  kind=${kindOf(r.balance_sheet, r.pnl)}  BS keys=${kc(r.balance_sheet)}  loans=${r.balance_sheet?.loans ?? '—'}`)
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
