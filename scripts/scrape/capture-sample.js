#!/usr/bin/env node
// ============================================================================
// capture-sample.js — save a real BSE "Integrated_Finance" filing (the recent-year
// HTML format the XBRL pass can't read) to disk, so lib/ifParse.js can be built
// and validated against actual structure instead of guesswork.
//
// Reuses the proven warmed-browser fetch (fetch-bse.js). Runs on YOUR machine
// (BSE's Akamai needs the real browser + a residential IP). Writes nothing to the DB.
//
//   node scripts/scrape/capture-sample.js --only RELIANCE
//   node scripts/scrape/capture-sample.js --only INFY,HINDUNILVR
//
// Saves:
//   scripts/scrape/samples/<ticker>_filings.json        the filing list (API shape)
//   scripts/scrape/samples/<ticker>_<basis>_<fy>.html   each Integrated_Finance file
// and prints the first lines of each so we can see labels + number format.
// ============================================================================

const fs = require('fs')
const path = require('path')
const { fetchViaPage, closeBrowser, resetContext } = require('./fetch-bse.js')

const DIR = __dirname
const OUT = path.join(DIR, 'samples')
const API = 'https://api.bseindia.com/BseIndiaAPI/api/Corp_FinanceResult_ng_new/w'
const XBRL_BASE = 'https://www.bseindia.com/XBRLFILES/'

const args = process.argv.slice(2)
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const ONLY = (val('--only', 'RELIANCE') || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const isBlocked = (t) => !t || t.startsWith('FETCHERR') || /Access Denied/i.test(String(t))
const IF_RE = /Integrated_Finance|IFIndas|IFBanking/i

async function fetchWithRetry(url, tries = 4) {
  for (let t = 0; t < tries; t++) {
    const text = await fetchViaPage(url)
    if (!isBlocked(text)) return text
    if (t < tries - 1) { try { await resetContext() } catch {} await sleep(3000 + t * 2000) }
  }
  return null
}

function annualFromCode(code) { const m = /^MC(\d{4})-(\d{4})$/.exec(code || ''); return m ? { fy: 'FY' + String(+m[2]).slice(-2), year: +m[2] } : null }

async function main() {
  fs.mkdirSync(OUT, { recursive: true })
  const companies = JSON.parse(fs.readFileSync(path.join(DIR, 'companies.json'), 'utf8'))
  for (const ticker of ONLY) {
    const co = companies.find(c => c.ticker === ticker)
    if (!co) { console.log(`! ${ticker}: not in companies.json (add it or run build-master.js first)`); continue }
    console.log(`\n=== ${ticker} (${co.bse_code}) ===`)

    const listUrl = `${API}?SCRIP_CD=${co.bse_code}&FlagDur=7&HFQ=&ISUBGROUP_CODE=&segment=C`
    const raw = await fetchWithRetry(listUrl)
    if (!raw) { console.log('  filing list: blocked after retries'); continue }
    fs.writeFileSync(path.join(OUT, `${ticker}_filings.json`), raw)
    let rows = []; try { rows = (JSON.parse(raw).Table) || [] } catch { console.log('  filing list: not JSON (saved raw)'); continue }

    // newest annual filing per FY, keep both bases' filenames
    const byFy = new Map()
    for (const r of rows) {
      const a = annualFromCode(r.quarter_code); if (!a) continue
      if (!byFy.has(a.fy)) byFy.set(a.fy, { fy: a.fy, std: r.XMLName || null, con: r.Consol_XMLName || null })
    }
    const ifFilings = [...byFy.values()].filter(f => IF_RE.test(f.std || '') || IF_RE.test(f.con || ''))
    if (!ifFilings.length) {
      console.log(`  no Integrated_Finance filings found. Filenames seen: ${[...byFy.values()].slice(0, 3).map(f => f.std || f.con).join(', ')}`)
      continue
    }
    for (const f of ifFilings.slice(0, 2)) {
      for (const [basis, fn] of [['standalone', f.std], ['consolidated', f.con]]) {
        if (!fn || !IF_RE.test(fn)) continue
        const url = XBRL_BASE + fn.replace(/^\//, '')
        const text = await fetchWithRetry(url)
        if (!text) { console.log(`  ${f.fy} ${basis}: blocked`); continue }
        const file = path.join(OUT, `${ticker}_${basis}_${f.fy}.html`)
        fs.writeFileSync(file, text)
        console.log(`  ✓ saved ${path.relative(process.cwd(), file)}  (${(text.length / 1024).toFixed(0)} KB)`)
        console.log('    ' + text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) + ' …')
        await sleep(1400)
      }
    }
  }
  await closeBrowser()
  console.log('\nDone. Send me the saved .html (and *_filings.json) and I\'ll build lib/ifParse.js against it.')
}

main().catch(e => { console.error(e); closeBrowser(); process.exit(1) })
