#!/usr/bin/env node
// ============================================================================
// build-master.js — assemble scripts/scrape/companies.json for the full Nifty 500.
//
// The P&L pass (run.js) and the XBRL pass (run-xbrl.js) address each company by
// its BSE `bse_code`. companies.json ships with only a handful of verified large
// caps; this builds the rest by JOINING:
//
//   NSE Nifty-500 constituents  (Symbol + ISIN)        ──┐
//                                                        ├── join on ISIN ──► bse_code
//   BSE scrip master            (ISIN + Security Code)  ──┘
//
// Nothing is guessed. A ticker whose ISIN has no BSE match is written to
// scripts/scrape/unmatched.txt and left OUT of companies.json (so the scrape
// never runs against a wrong code). The 6 hand-verified entries always win.
//
// INPUTS — drop either/both in scripts/scrape/sources/ (one-click public files):
//   • nifty500.csv   NSE: "Company Name,Industry,Symbol,Series,ISIN Code"
//                    https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv
//   • bse_scrips.csv BSE "List of Scrips" (Active Equity) export — any CSV/JSON
//                    with an ISIN column and a Security-Code column.
//                    https://www.bseindia.com/corporates/List_Scrips.aspx  (Equity → Active → Submit → download)
// Column names are detected by header, so minor format drift is tolerated.
//
// USAGE:
//   node scripts/scrape/build-master.js            # from local source files
//   node scripts/scrape/build-master.js --fetch    # best-effort auto-fetch NSE list first
//   node scripts/scrape/build-master.js --dry      # report coverage, don't write companies.json
// ============================================================================

const fs = require('fs')
const path = require('path')

const DIR = __dirname
const SRC = path.join(DIR, 'sources')
const OUT = path.join(DIR, 'companies.json')
const UNMATCHED = path.join(DIR, 'unmatched.txt')

const args = process.argv.slice(2)
const has = (f) => args.includes(f)
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const DRY = has('--dry')
const FETCH = has('--fetch')

// ---- tiny CSV parser (quoted fields, embedded commas/quotes, BOM, CRLF) -----
function parseCsv(text) {
  const rows = []
  let row = [], field = '', inQ = false
  const s = String(text || '').replace(/^﻿/, '')
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (inQ) {
      if (c === '"') { if (s[i + 1] === '"') { field += '"'; i++ } else inQ = false }
      else field += c
    } else if (c === '"') inQ = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++
      if (field !== '' || row.length) { row.push(field); rows.push(row); row = []; field = '' }
    } else field += c
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

const norm = (s) => String(s == null ? '' : s).trim()
const normIsin = (s) => norm(s).toUpperCase().replace(/[^A-Z0-9]/g, '')
const isIsin = (s) => /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(normIsin(s))

// find a column index whose header matches any of the given regexes
function findCol(header, ...res) {
  for (const re of res) {
    const i = header.findIndex(h => re.test(norm(h)))
    if (i >= 0) return i
  }
  return -1
}

// Parse a source file (CSV or JSON array) into { headerDetected, records:[{...}] }.
// For CSV we return rows keyed by detected roles; JSON is returned as-is objects.
function readSource(file) {
  if (!fs.existsSync(file)) return null
  const raw = fs.readFileSync(file, 'utf8')
  if (/\.json$/i.test(file) || /^\s*[\[{]/.test(raw)) {
    try { const j = JSON.parse(raw); return { json: Array.isArray(j) ? j : (j.Table || j.data || []) } } catch { /* fall through */ }
  }
  const rows = parseCsv(raw).filter(r => r.some(c => norm(c) !== ''))
  if (!rows.length) return null
  // find the header row: the first row that contains an ISIN-looking column header
  let hIdx = rows.findIndex(r => r.some(c => /isin/i.test(norm(c))))
  if (hIdx < 0) hIdx = 0
  return { header: rows[hIdx], rows: rows.slice(hIdx + 1) }
}

// pick a value from a JSON record by trying several key regexes
function jget(obj, ...res) {
  for (const re of res) { for (const k of Object.keys(obj)) if (re.test(k)) { const v = obj[k]; if (norm(v) !== '') return v } }
  return ''
}

function loadNse(src) {
  if (!src) return []
  const out = []
  if (src.json) {
    for (const o of src.json) {
      const sym = norm(jget(o, /^symbol$/i, /symbol/i))
      const isin = normIsin(jget(o, /isin/i))
      if (!sym || !isIsin(isin)) continue
      out.push({ ticker: sym.toUpperCase(), nse_symbol: sym.toUpperCase(), isin, name: norm(jget(o, /company.*name|^name$/i)), sector: norm(jget(o, /industry|sector/i)) })
    }
    return out
  }
  const h = src.header
  const ci = findCol(h, /isin/i)
  const cs = findCol(h, /^symbol$/i, /symbol/i)
  const cn = findCol(h, /company.*name/i, /^name$/i)
  const cg = findCol(h, /industry/i, /sector/i)
  if (ci < 0 || cs < 0) { console.error(`! NSE file: need ISIN + Symbol columns (saw: ${h.join(' | ')})`); return [] }
  for (const r of src.rows) {
    const sym = norm(r[cs]).toUpperCase(), isin = normIsin(r[ci])
    if (!sym || !isIsin(isin)) continue
    out.push({ ticker: sym, nse_symbol: sym, isin, name: cn >= 0 ? norm(r[cn]) : '', sector: cg >= 0 ? norm(r[cg]) : '' })
  }
  return out
}

// BSE scrip master → two indexes: by ISIN and by Security Id (≈ NSE symbol), so we
// can join whether or not the ticker list carries ISINs.
function loadBse(src) {
  const byIsin = new Map(), bySymbol = new Map()
  if (!src) return { byIsin, bySymbol }
  const add = (isin, code, secid, name) => {
    isin = normIsin(isin); code = norm(code); const sym = norm(secid).toUpperCase()
    if (!/^\d{6}$/.test(code)) return
    const rec = { bse_code: code, isin: isIsin(isin) ? isin : '', security_id: sym, name: norm(name) }
    if (rec.isin && !byIsin.has(rec.isin)) byIsin.set(rec.isin, rec)
    if (sym && !bySymbol.has(sym)) bySymbol.set(sym, rec)
  }
  // Column/field names differ between BSE's CSV export (Security Code / Security Id /
  // ISIN No) and its JSON API (SCRIP_CD / scrip_id / ISIN_NUMBER) — match both.
  const RX = {
    isin: /isin/i,
    code: /security.?code|scrip.?code|scrip.?cd|sc_?code|sc_?cd|^cd$|^code$/i,
    secid: /security.?id|scrip.?id/i,
    name: /security.?name|scrip.?name|issuer.?name|company.?name/i,
  }
  if (src.json) { for (const o of src.json) add(jget(o, RX.isin), jget(o, RX.code), jget(o, RX.secid), jget(o, RX.name)); return { byIsin, bySymbol } }
  const h = src.header
  const ci = findCol(h, RX.isin)
  const cc = findCol(h, RX.code)
  const cd = findCol(h, RX.secid)
  const cn = findCol(h, RX.name)
  if (ci < 0 || cc < 0) { console.error(`! BSE file: need ISIN + Security Code columns (saw: ${h.join(' | ')})`); return { byIsin, bySymbol } }
  for (const r of src.rows) add(r[ci], r[cc], cd >= 0 ? r[cd] : '', cn >= 0 ? r[cn] : '')
  return { byIsin, bySymbol }
}

// Fallback ticker source: scripts/tickers_nse.txt (one NSE symbol per line, # comments).
function loadTickerList(file) {
  const out = []
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const s = norm(line); if (!s || s.startsWith('#')) continue
    for (const sym of s.split(/[\s,]+/)) { const t = norm(sym).toUpperCase(); if (/^[A-Z0-9&.\-]{1,20}$/.test(t)) out.push({ ticker: t, nse_symbol: t, isin: '', name: '', sector: '' }) }
  }
  return out
}

async function maybeFetchNse(dest) {
  // Best-effort: NSE sits behind Akamai, so a plain GET may be blocked. We reuse the
  // scrape's warmed-browser trick via a page on nseindia.com. If anything fails we
  // just tell the user to download the CSV by hand — never write a partial file.
  try {
    const { getContext } = require('./fetch-bse.js')
    const ctx = await getContext() // warms bseindia; we open a fresh nse page below
    const page = await ctx.newPage()
    await page.goto('https://www.nseindia.com/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
    await page.waitForTimeout(3000)
    const csv = await page.evaluate(async () => {
      try { const r = await fetch('https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv'); return await r.text() } catch (e) { return 'ERR:' + e }
    })
    await page.close()
    if (csv && !csv.startsWith('ERR:') && /isin/i.test(csv)) { fs.mkdirSync(SRC, { recursive: true }); fs.writeFileSync(dest, csv); return true }
  } catch (e) { console.error('  (auto-fetch NSE failed: ' + e.message + ')') }
  return false
}

// BSE "List of Scrips" (active equity) via the warmed-browser fetch the scrape already
// relies on — passes Akamai from a residential IP (unlike a plain GET, and unlike NSE).
// Saves the raw JSON to sources/bse_scrips.json; returns the row count (0 = failed).
async function fetchBseScrips(dest) {
  const sleep = (ms) => new Promise(r => setTimeout(r, ms))
  const blocked = (t) => !t || String(t).startsWith('FETCHERR') || /Access Denied/i.test(String(t)) || /^<!DOCTYPE/i.test(String(t).trim())
  const endpoints = [
    'https://api.bseindia.com/BseIndiaAPI/api/ListOfScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active',
    'https://api.bseindia.com/BseIndiaAPI/api/ListofScripData/w?Group=&Scripcode=&industry=&segment=Equity&status=Active',
  ]
  let fetchViaPage, closeBrowser, resetContext
  try { ({ fetchViaPage, closeBrowser, resetContext } = require('./fetch-bse.js')) } catch (e) { console.error('(playwright missing: ' + e.message + ')'); return 0 }
  try {
    for (const url of endpoints) {
      for (let t = 0; t < 4; t++) {
        const text = await fetchViaPage(url)
        if (!blocked(text)) {
          try {
            const j = JSON.parse(text)
            const arr = Array.isArray(j) ? j : (j.Table || j.data || [])
            if (arr.length && /isin/i.test(Object.keys(arr[0]).join(','))) {
              fs.mkdirSync(SRC, { recursive: true }); fs.writeFileSync(dest, JSON.stringify(arr))
              console.log(`\n  (BSE fields seen: ${Object.keys(arr[0]).slice(0, 12).join(', ')})`)
              return arr.length
            }
          } catch { /* not JSON — try next endpoint */ }
          break
        }
        try { await resetContext() } catch {}
        await sleep(3000 + t * 2000)
      }
    }
  } finally { try { await closeBrowser() } catch {} }
  return 0
}

async function main() {
  fs.mkdirSync(SRC, { recursive: true })
  const nseFile = ['nifty500.csv', 'ind_nifty500list.csv', 'nse.csv'].map(f => path.join(SRC, f)).find(fs.existsSync)
  const bseFile = ['bse_scrips.csv', 'bse_scrips.json', 'bse.csv', 'ListOfScrips.csv', 'Equity.csv'].map(f => path.join(SRC, f)).find(fs.existsSync)

  const tickersFile = path.join(DIR, '..', 'tickers_nse.txt')
  let nsePath = nseFile, usingTickerList = false
  // Only chase the (optional) NSE list if we have no local ticker fallback.
  if (!nsePath && FETCH && !fs.existsSync(tickersFile)) {
    const dest = path.join(SRC, 'nifty500.csv')
    process.stdout.write('fetching NSE Nifty-500 list … ')
    nsePath = (await maybeFetchNse(dest)) ? (console.log('ok'), dest) : (console.log('failed'), null)
    try { require('./fetch-bse.js').closeBrowser() } catch {}
  }

  // Auto-fetch the BSE scrip master by default when there's no local copy (pass
  // --no-fetch to skip and supply the file yourself).
  let bsePath = bseFile
  if (!bsePath && !has('--no-fetch')) {
    process.stdout.write('fetching BSE scrip master (a Chromium window will open — that\'s how BSE lets us in) … ')
    const dest = path.join(SRC, 'bse_scrips.json')
    const n = await fetchBseScrips(dest)
    bsePath = n ? (console.log(`ok — ${n} scrips`), dest) : (console.log('failed'), null)
  }
  if (!bsePath) return bail('BSE scrip master', 'bse_scrips.csv', 'https://www.bseindia.com/corporates/List_Scrips.aspx  (Segment: Equity · Status: Active · Submit · download)')

  // Ticker list: the NSE CSV (symbol + ISIN) if present, else the existing
  // scripts/tickers_nse.txt (symbols only — we then join BSE on Security Id).
  let nse
  if (nsePath) nse = loadNse(readSource(nsePath))
  else if (fs.existsSync(tickersFile)) { usingTickerList = true; nse = loadTickerList(tickersFile) }
  else return bail('NSE Nifty-500 list', 'nifty500.csv', 'https://nsearchives.nseindia.com/content/indices/ind_nifty500list.csv')

  const { byIsin, bySymbol } = loadBse(readSource(bsePath))
  console.log(`\nticker source: ${usingTickerList ? 'scripts/tickers_nse.txt (symbols → join BSE on Security Id)' : path.relative(process.cwd(), nsePath)}`)
  console.log(`tickers: ${nse.length} · BSE scrips indexed: ${byIsin.size} by ISIN / ${bySymbol.size} by Security Id`)
  if (!nse.length || !bySymbol.size) process.exit(1)

  // verified entries always win (hand-checked bse_codes)
  let verified = []
  try { verified = JSON.parse(fs.readFileSync(OUT, 'utf8')) } catch {}
  const vByTicker = new Map(verified.map(v => [v.ticker.toUpperCase(), v]))

  const out = [], unmatched = []
  for (const c of nse) {
    const v = vByTicker.get(c.ticker)
    if (v && /^\d{6}$/.test(String(v.bse_code || ''))) { out.push({ ticker: c.ticker, name: v.name || c.name, bse_code: v.bse_code, nse_symbol: c.ticker, isin: c.isin || v.isin || '', sector: v.sector || c.sector || '' }); continue }
    const hit = (c.isin && byIsin.get(c.isin)) || bySymbol.get(c.ticker)   // ISIN first, then Security Id
    if (hit) out.push({ ticker: c.ticker, name: c.name || hit.name, bse_code: hit.bse_code, nse_symbol: c.ticker, isin: c.isin || hit.isin || '', sector: c.sector || '' })
    else unmatched.push(c.ticker)
  }
  // keep any verified entry not in the NSE list (e.g. a ticker renamed) so we never regress
  for (const v of verified) if (!out.some(o => o.ticker === v.ticker.toUpperCase())) out.push(v)
  out.sort((a, b) => a.ticker.localeCompare(b.ticker))

  console.log(`matched to a bse_code: ${nse.length - unmatched.length}/${nse.length}  ·  unmatched: ${unmatched.length}  ·  total written (incl. verified): ${out.length}`)
  if (unmatched.length) console.log(`  unmatched tickers → ${path.relative(process.cwd(), UNMATCHED)} (${unmatched.slice(0, 12).join(', ')}${unmatched.length > 12 ? ', …' : ''})`)

  if (DRY) { console.log('\n--dry: companies.json NOT written.'); return }
  fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n')
  fs.writeFileSync(UNMATCHED, unmatched.join('\n') + (unmatched.length ? '\n' : ''))
  console.log(`\n✓ wrote ${out.length} companies → ${path.relative(process.cwd(), OUT)}`)
  console.log('  next: node scripts/scrape/run.js --limit 25   (P&L)  then  run-xbrl.js --limit 25   (BS/CF)')
}

function bail(what, fname, where) {
  console.error(`\n✗ missing the ${what}.`)
  console.error(`  Save it as  scripts/scrape/sources/${fname}`)
  console.error(`  From: ${where}`)
  console.error(`  Then re-run:  node scripts/scrape/build-master.js`)
  process.exit(1)
}

main().catch(e => { console.error(e); process.exit(1) })
