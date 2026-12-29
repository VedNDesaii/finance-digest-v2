#!/usr/bin/env node
// ============================================================================
// probe-history.js — empirical test: will BSE's results API still LIST the old
// (FY19–FY24) annual XBRL filings, or only the recent IFIndAs window?
//
// We KNOW the old files exist and parse (RELIANCE/TCS/INFY have FY19–FY21 from
// XBRLFILES/FourOneUploadDocument/Main_Ind_As_*.xml). The question is whether the
// current list API (Corp_FinanceResult_ng_new) can still enumerate them for a
// company we never deep-pulled. This tries a handful of param variants and prints,
// for each: HTTP ok?, row count, the distinct period codes, oldest/newest FY, and
// whether any XMLName is an old Main_Ind_As file.
//
// Read-only, NO DB writes. Runs on YOUR machine (BSE Akamai needs the real browser).
//   node scripts/scrape/probe-history.js
//   node scripts/scrape/probe-history.js --only TITAN,RELIANCE
// ============================================================================
const { fetchViaPage, closeBrowser, resetContext } = require('./fetch-bse.js')

const API = 'https://api.bseindia.com/BseIndiaAPI/api/Corp_FinanceResult_ng_new/w'
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const isBlocked = (t) => !t || String(t).startsWith('FETCHERR') || /Access Denied/i.test(String(t))

const args = process.argv.slice(2)
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d }
// scrip map for the default probe set
const SCRIPS = { TITAN: '500114', RELIANCE: '500325', ASIANPAINT: '500820', MARUTI: '532500' }
const ONLY = (val('--only', 'TITAN,RELIANCE') || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)

// Variants to try (param combos on the SAME endpoint). %2F = "/".
const variants = (cd) => ([
  { name: 'baseline FlagDur=7',        url: `${API}?SCRIP_CD=${cd}&FlagDur=7&HFQ=&ISUBGROUP_CODE=&segment=C` },
  { name: 'FlagDur=0',                 url: `${API}?SCRIP_CD=${cd}&FlagDur=0&HFQ=&ISUBGROUP_CODE=&segment=C` },
  { name: 'no FlagDur',                url: `${API}?SCRIP_CD=${cd}&HFQ=&ISUBGROUP_CODE=&segment=C` },
  { name: 'Fromdate/Todate yyyymmdd',  url: `${API}?SCRIP_CD=${cd}&FlagDur=7&Fromdate=20190101&Todate=20260401&HFQ=&ISUBGROUP_CODE=&segment=C` },
  { name: 'fromdate/todate ddmmyyyy',  url: `${API}?SCRIP_CD=${cd}&FlagDur=7&fromdate=01%2F01%2F2019&todate=01%2F04%2F2026&HFQ=&ISUBGROUP_CODE=&segment=C` },
  { name: 'HFQ=H (half/annual all)',   url: `${API}?SCRIP_CD=${cd}&FlagDur=7&HFQ=H&ISUBGROUP_CODE=&segment=C` },
])

async function getJson(url, tries = 3) {
  for (let t = 0; t < tries; t++) {
    const text = await fetchViaPage(url)
    if (!isBlocked(text)) { try { return JSON.parse(text) } catch { return { _raw: String(text).slice(0, 120) } } }
    if (t < tries - 1) { await resetContext().catch(() => {}); await sleep(3000) }
  }
  return null
}

function summarize(j) {
  const rows = (j && j.Table) || []
  const codes = [...new Set(rows.map(r => r.quarter_code).filter(Boolean))].sort()
  // annual codes look like MC2019-2020; capture end year
  const fyEnds = codes.map(c => { const m = /(\d{4})-(\d{4})$/.exec(c); return m ? +m[2] : null }).filter(Boolean).sort((a, b) => a - b)
  const names = rows.map(r => r.XMLName || r.Consol_XMLName || '').filter(Boolean)
  const hasOld = names.some(n => /Main_Ind_As|FourOneUpload/i.test(n))
  const hasNew = names.some(n => /Integrated_Finance|IFIndAs/i.test(n))
  return { rowCount: rows.length, codes, oldestFYend: fyEnds[0] || null, newestFYend: fyEnds[fyEnds.length - 1] || null, hasOld, hasNew }
}

async function main() {
  for (const tk of ONLY) {
    const cd = SCRIPS[tk]
    if (!cd) { console.log(`! ${tk}: no scrip in probe map — edit SCRIPS`); continue }
    console.log(`\n######## ${tk} (${cd}) ########`)
    for (const v of variants(cd)) {
      const j = await getJson(v.url)
      if (j === null) { console.log(`  [${v.name}]  BLOCKED after retries`); await sleep(1500); continue }
      if (j._raw) { console.log(`  [${v.name}]  non-JSON: ${j._raw}`); await sleep(1500); continue }
      const s = summarize(j)
      console.log(`  [${v.name}]`)
      console.log(`      rows=${s.rowCount}  FYend ${s.oldestFYend}..${s.newestFYend}  oldMainIndAs=${s.hasOld}  newIFIndAs=${s.hasNew}`)
      console.log(`      codes: ${s.codes.join(' ')}`)
      await sleep(1800)
    }
    await resetContext().catch(() => {})
  }
  await closeBrowser()
  console.log('\nDone. Paste the output back — I will read which variant (if any) lists FY19–FY24.')
}
main().catch(e => { console.error(e); closeBrowser(); process.exit(1) })
