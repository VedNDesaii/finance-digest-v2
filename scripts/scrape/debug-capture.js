#!/usr/bin/env node
// ============================================================================
// debug-capture.js — grab the raw material needed to extend the parsers for the
// ~86 companies the P&L pass couldn't read (financials + December-year filers).
//
// For each ticker it saves (to scripts/scrape/samples/, NO DB writes):
//   <ticker>_filings.json      full BSE filing list (period-ends + XBRL filenames)
//   <ticker>_result_<FY>.txt   the standalone ANNUAL result-page text (the P&L block)
// and prints a compact filing summary so the period structure is visible.
//
// Why: NBFCs/HFCs/insurers/AMCs file a different P&L schedule than the general
// template, so lib/bseParse.js finds no revenue → "no P&L parsed". Seeing the real
// line labels lets me extend the parser precisely instead of guessing. Dec-year
// filers (ABB etc.) return nothing under the March period-ids — the filing list
// then shows their real (Dec) periods so we can route them through the XBRL pass.
//
// Runs on YOUR machine (BSE's Akamai needs the real browser + residential IP).
// Reuses the proven fetch helpers (fetch-bse.js) and the same filing-list API as
// run-xbrl.js. Default set spans a lender, an HFC, an AMC, an insurer, a big
// financier, and a Dec-year filer:
//   node scripts/scrape/debug-capture.js
//   node scripts/scrape/debug-capture.js --only CHOLAFIN,ICICIAMC
// ============================================================================

const fs = require('fs')
const path = require('path')
const { fetchResultText, fetchViaPage, closeBrowser, resetContext } = require('./fetch-bse.js')

const DIR = __dirname
const OUT = path.join(DIR, 'samples')
const LIST_API = 'https://api.bseindia.com/BseIndiaAPI/api/Corp_FinanceResult_ng_new/w'
// The same global ANNUAL period-ids the P&L pass uses (March year-ends). For a
// Dec-year filer these return no P&L — which is the signal; the filing list shows
// the real periods.
const PERIODS = [
  { fy: 'FY26', qtr: '129.50', year: '2026' },
  { fy: 'FY25', qtr: '125.50', year: '2025' },
]

const args = process.argv.slice(2)
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const ONLY = (val('--only', 'CHOLAFIN,CANFINHOME,ICICIAMC,ICICILIFE,RECLTD,ABB') || '')
  .split(',').map(s => s.trim().toUpperCase()).filter(Boolean)

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const isBlocked = (t) => !t || String(t).startsWith('FETCHERR') || /Access Denied/i.test(String(t))

async function listWithRetry(url, tries = 4) {
  for (let t = 0; t < tries; t++) {
    const text = await fetchViaPage(url)
    if (!isBlocked(text)) return text
    if (t < tries - 1) { await resetContext().catch(() => {}); await sleep(3000 + t * 2000) }
  }
  return null
}
async function resultWithRetry(scrip, opts, tries = 4) {
  let last = { text: '', url: '' }
  for (let t = 0; t < tries; t++) {
    try { last = await fetchResultText(scrip, opts) } catch (e) { last = { text: '', url: '', err: e.message } }
    if (last.text && !/Access Denied/i.test(last.text)) return last
    await resetContext().catch(() => {}); await sleep(2500 + t * 2000)
  }
  return last
}

// quarter_code 'MC2023-2024' → 'FY24'
function fyFromCode(code) { const m = /^MC(\d{4})-(\d{4})$/.exec(code || ''); return m ? ('FY' + String(+m[2]).slice(-2)) : null }

async function main() {
  fs.mkdirSync(OUT, { recursive: true })
  const companies = JSON.parse(fs.readFileSync(path.join(DIR, 'companies.json'), 'utf8'))
  for (const ticker of ONLY) {
    const co = companies.find(c => c.ticker === ticker)
    if (!co) { console.log(`! ${ticker}: not in companies.json`); continue }
    console.log(`\n=== ${ticker} (${co.bse_code}) · ${co.name} ===`)

    // 1) filing list — the period structure + XBRL filenames
    const raw = await listWithRetry(`${LIST_API}?SCRIP_CD=${co.bse_code}&FlagDur=7&HFQ=&ISUBGROUP_CODE=&segment=C`)
    if (raw) {
      fs.writeFileSync(path.join(OUT, `${ticker}_filings.json`), raw)
      let rows = []; try { rows = (JSON.parse(raw).Table) || [] } catch {}
      if (rows.length) {
        console.log('  filing row keys:', Object.keys(rows[0]).join(', '))
        const seen = new Set()
        for (const r of rows) {
          const fy = fyFromCode(r.quarter_code); if (!fy || seen.has(fy)) continue; seen.add(fy)
          console.log(`   ${fy}  code=${r.quarter_code}  std=${r.XMLName || '-'}  con=${r.Consol_XMLName || '-'}`)
        }
      } else console.log('  filing list: not JSON / empty (saved raw)')
    } else console.log('  filing list: blocked after retries')

    // 2) standalone annual result-page text — to read the actual P&L line labels
    for (const p of PERIODS) {
      const { text } = await resultWithRetry(co.bse_code, { qtr: p.qtr, rtype: 'D', typ: 'A', year: p.year, company: co.name })
      const file = path.join(OUT, `${ticker}_result_${p.fy}.txt`)
      if (text && !/Access Denied/i.test(text)) {
        fs.writeFileSync(file, text)
        const hasPL = /Revenue From Operations|Interest Earned|Interest Income|Total Income|Net Profit/i.test(text)
        console.log(`  ✓ ${p.fy} result page saved (${(text.length / 1024).toFixed(0)} KB)${hasPL ? '' : '  [no P&L block — wrong period for this filer]'}`)
      } else console.log(`  ✗ ${p.fy} result page: blocked/empty`)
      await sleep(1400)
    }
  }
  await closeBrowser()
  console.log('\nDone. Saved to scripts/scrape/samples/ — I will read them directly and extend the parsers.')
}

main().catch(e => { console.error(e); closeBrowser(); process.exit(1) })
