#!/usr/bin/env node
// ============================================================================
// nse-capture.js — grab a few NSE result-XBRL samples so I can validate that
// our existing parser (lib/xbrlParse.js) reads NSE filings BEFORE building the
// full NSE deep-history pipeline.
//
// NSE needs NO cookies — just a browser User-Agent (verified by the public
// india-xbrl-filings project). The XBRL instance URL is in each record's `xbrl`
// field. The listing is NOT per-symbol: one date-window request returns every
// company's filings, which we filter client-side.
//   • legacy   endpoint (pre-2025): /api/corporates-financial-results  (period=Quarterly, history via from_date/to_date windows)
//   • integrated endpoint (2025+):  /api/integrated-filing-results     (paged)
//
// Node 18+ (global fetch; undici speaks HTTP/1.1, which nsearchives requires).
// Runs on YOUR machine (residential IP). Read-only; saves to samples/nse/.
//   node scripts/scrape/nse-capture.js
// ============================================================================
const fs = require('fs')
const path = require('path')
const OUT = path.join(__dirname, 'samples', 'nse')

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
}
const LEGACY = 'https://www.nseindia.com/api/corporates-financial-results'
const INTEGRATED = 'https://www.nseindia.com/api/integrated-filing-results'
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

// test set: general × bank × NBFC, to exercise every parser path
const SYMS = new Set(['TITAN', 'RELIANCE', 'ASIANPAINT', 'HDFCBANK', 'BAJFINANCE'])

async function getJson(url) {
  const res = await fetch(url, { headers: HEADERS })
  const t = await res.text()
  if (!res.ok) throw new Error(`HTTP ${res.status} · ${t.slice(0, 80)}`)
  try { return JSON.parse(t) } catch { throw new Error(`non-JSON · ${t.slice(0, 80)}`) }
}
function rowsOf(j) { return Array.isArray(j) ? j : (j.data || []) }
function cleanUrl(u) {
  if (u == null) return null
  const s = String(u).trim()
  if (!s || ['NA', 'N/A', 'NULL', '-'].includes(s.toUpperCase())) return null
  if (/\/-$/.test(s)) return null
  return s.startsWith('/') ? 'https://www.nseindia.com' + s : s
}
const sym = (r) => (r.symbol || r.sm_symbol || '').toUpperCase()
const pend = (r) => r.to || r.periodTo || r.toDate || r.qe_Date || ''
const isConsol = (r) => { const v = String(r.consolidated ?? r.consol ?? '').toLowerCase(); return (v === 'true' || v === 'consolidated' || v === 'cons') && !v.includes('non') }
const stamp = (r) => r.filingDateTs || r.creation_Date || r.broadCastDate || r.filingDate || ''

async function download(u, file) {
  try {
    const res = await fetch(u, { headers: HEADERS })
    const t = await res.text()
    if (!res.ok || !t) { console.log(`    ✗ ${res.status} ${path.basename(file)}`); return false }
    fs.writeFileSync(file, t); console.log(`    ✓ saved ${path.basename(file)} (${(t.length / 1024).toFixed(0)} KB)`); return true
  } catch (e) { console.log(`    ✗ ${e.message}`); return false }
}

async function main() {
  if (typeof fetch === 'undefined') { console.error('Need Node 18+ (global fetch).'); process.exit(1) }
  fs.mkdirSync(OUT, { recursive: true })
  const manifest = []

  // --- legacy windows: FY2020 + FY2024 annuals (filed ~Apr–Aug) ---
  for (const [from, to, lbl] of [['01-04-2020', '31-08-2020', 'FY20'], ['01-04-2024', '31-08-2024', 'FY24']]) {
    console.log(`\n== legacy ${from}..${to} (${lbl}) ==`)
    let rows = []
    try { rows = rowsOf(await getJson(`${LEGACY}?index=equities&period=Quarterly&from_date=${from}&to_date=${to}`)) }
    catch (e) { console.log('  list ERR:', e.message); continue }
    console.log('  total records in window:', rows.length)
    const mine = rows.filter(r => SYMS.has(sym(r)))
    console.log('  records for test symbols:', mine.length, '| sample keys:', Object.keys(mine[0] || {}).slice(0, 18).join(','))
    // keep March year-end (annual) rows, newest filing per (sym,basis)
    const pick = new Map()
    for (const r of mine) {
      const end = pend(r)
      if (!/(^|[^0-9])03[-/]20(20|24)|20(20|24)[-/]03|mar.*20(20|24)/i.test(end)) continue
      const k = `${sym(r)}|${isConsol(r) ? 'C' : 'S'}`
      if (!pick.has(k) || String(stamp(r)) > String(stamp(pick.get(k)))) pick.set(k, r)
    }
    for (const [k, r] of pick) {
      const url = cleanUrl(r.xbrl)
      console.log(`  ${k.padEnd(18)} end=${pend(r)} ind_as=${r.indAs || r.ind_as || '?'} xbrl=${url ? 'Y' : 'none'}`)
      if (!url) continue
      const file = path.join(OUT, `${sym(r)}__${lbl}__${isConsol(r) ? 'con' : 'std'}.xml`)
      if (await download(url, file)) manifest.push({ sym: sym(r), fy: lbl, basis: isConsol(r) ? 'consolidated' : 'standalone', end: pend(r), url, file: path.basename(file) })
      await sleep(1200)
    }
  }

  // --- integrated (2025+): FY2026 annual, paged ---
  console.log(`\n== integrated 01-04-2026..31-10-2026 (FY26) ==`)
  const seen = new Map()
  for (let page = 1; page <= 8; page++) {
    let j; try { j = await getJson(`${INTEGRATED}?index=equities&from_date=01-04-2026&to_date=31-10-2026&page=${page}`) } catch (e) { console.log('  page', page, 'ERR', e.message); break }
    const rows = rowsOf(j); if (!rows.length) break
    for (const r of rows) { if (SYMS.has(sym(r)) && /03[-/]2026|2026[-/]03|mar.*2026/i.test(pend(r))) { const k = `${sym(r)}|${isConsol(r) ? 'C' : 'S'}`; if (!seen.has(k)) seen.set(k, r) } }
    await sleep(1000)
  }
  console.log('  integrated records for test symbols:', seen.size)
  for (const [k, r] of seen) {
    const url = cleanUrl(r.xbrl)
    console.log(`  ${k.padEnd(18)} end=${pend(r)} xbrl=${url ? 'Y' : 'none'}`)
    if (!url) continue
    const file = path.join(OUT, `${sym(r)}__FY26__${isConsol(r) ? 'con' : 'std'}.xml`)
    if (await download(url, file)) manifest.push({ sym: sym(r), fy: 'FY26', basis: isConsol(r) ? 'consolidated' : 'standalone', end: pend(r), url, file: path.basename(file) })
    await sleep(1200)
  }

  fs.writeFileSync(path.join(OUT, '_manifest.json'), JSON.stringify(manifest, null, 2))
  console.log(`\nDone. ${manifest.length} files in scripts/scrape/samples/nse/ — I'll parse-test them.`)
}
main().catch(e => { console.error(e); process.exit(1) })
