#!/usr/bin/env node
// Validate the REAL lib/xbrlParse.js against the saved BSE samples.
// Detection (kind) and balance-sheet extraction run off the latest instant
// context, so they're exercised even by these quarterly samples. P&L/cash flow
// need a 12-month (annual) context, which only the annual filings carry — so
// here they're expected empty; validate those with `run-xbrl.js --dry`.
const fs = require('fs'), path = require('path')
const { parseXbrl } = require('../../lib/xbrlParse.js')

const DIR = path.join(__dirname, 'samples')
const FILES = fs.readdirSync(DIR).filter(f => /__(IF_NBFC|IF_INDAS|NBFC_OLD|IFLI)__/.test(f)).sort()
const fmt = v => (v == null ? '—' : v.toLocaleString('en-IN'))
for (const f of FILES) {
  const text = fs.readFileSync(path.join(DIR, f), 'utf8')
  const row = parseXbrl(text, {})
  const bs = row.balance_sheet || {}, pnl = row.pnl || {}
  console.log(`\n=== ${f.split('__')[0]} / ${f.split('__')[1]}  → kind=${row.kind}  _ok=${row._ok}  period_end=${row.period_end} (${row.fiscal_label || '—'})`)
  console.log(`  BS: assets ₹${fmt(bs.total_assets)} cr · equity ₹${fmt(bs.total_equity)} cr · loans ₹${fmt(bs.loans)} cr · borrowings ₹${fmt(bs.borrowings)} cr · total_debt ₹${fmt(bs.total_debt)} cr`)
  console.log(`  BS keys (${Object.keys(bs).length}): ${Object.keys(bs).join(', ') || '(none)'}`)
  console.log(`  P&L keys (${Object.keys(pnl).length}): ${Object.keys(pnl).join(', ') || '(none — no annual ctx in a quarterly sample)'}`)
}
