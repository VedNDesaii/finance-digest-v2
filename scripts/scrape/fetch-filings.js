#!/usr/bin/env node
// ============================================================================
// fetch-filings.js — download the ACTUAL filing files (the results HTML page is
// empty for financials), so lib/ifParse.js can be built against real content.
//
// Reuses each <ticker>_filings.json saved by debug-capture.js (re-lists only if
// missing), then downloads ONE newest file per distinct format it finds —
// Integrated_Finance_Ind_As (general) / _NBFC (lenders) / IFLI (insurers) /
// IFBanking (banks), and the older Main_Ind_As / NBFC_ / Banking_ XBRL — so one
// short run covers every statement format. Saves to scripts/scrape/samples/ and
// prints size + a content sniff (XBRL vs HTML). No DB writes. Runs on YOUR machine.
//   node scripts/scrape/fetch-filings.js
//   node scripts/scrape/fetch-filings.js --only CHOLAFIN,ABB
// ============================================================================

const fs = require('fs')
const path = require('path')
const { fetchViaPage, closeBrowser, resetContext } = require('./fetch-bse.js')

const DIR = __dirname
const OUT = path.join(DIR, 'samples')
const LIST_API = 'https://api.bseindia.com/BseIndiaAPI/api/Corp_FinanceResult_ng_new/w'
const XBRL_BASE = 'https://www.bseindia.com/XBRLFILES/'

const args = process.argv.slice(2)
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const ONLY = (val('--only', 'CHOLAFIN,CANFINHOME,RECLTD,ICICILIFE,ABB') || '')
  .split(',').map(s => s.trim().toUpperCase()).filter(Boolean)

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const isBlocked = (t) => !t || String(t).startsWith('FETCHERR') || /Access Denied/i.test(String(t))

async function viaRetry(url, tries = 4) {
  for (let t = 0; t < tries; t++) {
    const x = await fetchViaPage(url)
    if (!isBlocked(x)) return x
    if (t < tries - 1) { await resetContext().catch(() => {}); await sleep(3000 + t * 2000) }
  }
  return null
}

async function getRows(co) {
  const f = path.join(OUT, `${co.ticker}_filings.json`)
  let raw = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null
  if (!raw) {
    raw = await viaRetry(`${LIST_API}?SCRIP_CD=${co.bse_code}&FlagDur=7&HFQ=&ISUBGROUP_CODE=&segment=C`)
    if (raw) fs.writeFileSync(f, raw)
  }
  try { return (JSON.parse(raw).Table) || [] } catch { return [] }
}

// Classify a filing filename into a statement-format bucket.
function classify(fn) {
  if (/Integrated_Finance_NBFC|IFNBFC/i.test(fn)) return 'IF_NBFC'
  if (/IFLI/i.test(fn)) return 'IFLI'
  if (/IFGI/i.test(fn)) return 'IFGI'
  if (/IFBanking/i.test(fn)) return 'IF_BANK'
  if (/Integrated_Finance_Ind_As|IFIndAs/i.test(fn)) return 'IF_INDAS'
  if (/Integrated_Finance/i.test(fn)) return 'IF_OTHER'
  if (/Main_Ind_As/i.test(fn)) return 'MAIN_INDAS'
  if (/(^|\/)Banking_/i.test(fn)) return 'BANKING'
  if (/(^|\/)NBFC_/i.test(fn)) return 'NBFC_OLD'
  return 'OTHER'
}
function sniff(t) {
  if (/<xbrl|xmlns:in-bse|<xbrli:|<in-bse-fin/i.test(t)) return 'XBRL'
  if (/<!DOCTYPE html|<html/i.test(t)) return 'HTML'
  return '?'
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true })
  const companies = JSON.parse(fs.readFileSync(path.join(DIR, 'companies.json'), 'utf8'))
  for (const ticker of ONLY) {
    const co = companies.find(c => c.ticker === ticker)
    if (!co) { console.log(`! ${ticker}: not in master`); continue }
    console.log(`\n=== ${ticker} (${co.bse_code}) ===`)
    const rows = await getRows(co)
    if (!rows.length) { console.log('  no filing rows'); continue }

    // newest filename per format bucket (API is newest-first; scan std then con)
    const pick = new Map()
    for (const r of rows) {
      for (const fn of [r.XMLName, r.Consol_XMLName]) {
        if (!fn || fn === '-') continue
        const tag = classify(fn)
        if (!pick.has(tag)) pick.set(tag, fn)
      }
    }
    for (const [tag, fn] of pick) {
      const url = XBRL_BASE + fn.replace(/^\//, '')
      const text = await viaRetry(url)
      if (!text) { console.log(`  ✗ ${tag}: blocked (${fn})`); continue }
      const base = fn.split('/').pop()
      const file = path.join(OUT, `${ticker}__${tag}__${base}`)
      fs.writeFileSync(file, text)
      console.log(`  ✓ ${tag.padEnd(10)} ${(text.length / 1024).toFixed(0).padStart(4)} KB  ${sniff(text)}  ${base}`)
      await sleep(1400)
    }
  }
  await closeBrowser()
  console.log('\nDone. Filing files saved to scripts/scrape/samples/ — I will read them and build lib/ifParse.js.')
}

main().catch(e => { console.error(e); closeBrowser(); process.exit(1) })
