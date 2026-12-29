#!/usr/bin/env node
// ============================================================================
// FinanceDigest Layer 2 — BSE Ind-AS XBRL → balance sheet + cash flow +
// consolidated statements, written into the SAME company_financials rows.
//
//   node scripts/scrape/run-xbrl.js --dry --only INFY
//   node scripts/scrape/run-xbrl.js --only INFY,TCS
//   node scripts/scrape/run-xbrl.js                 # all, resumable
//
// Per company: list its result filings (Corp_FinanceResult_ng_new JSON API),
// take the ANNUAL ones (quarter_code MC####-####), fetch the standalone +
// consolidated XBRL for each (older in-bse-fin or newer in-capmkt /
// Integrated_Finance, incl. inline-XBRL), parse (lib/xbrlParse.js), and upsert.
// Standalone rows get balance_sheet + cash_flow added (P&L refreshed, same
// values); consolidated rows are inserted whole. Covers March & Dec/odd year-end
// filers; life insurers (IFLI) map via the premium/benefits schedule; general
// insurers (IFGI) remain unmapped → skipped. Nothing is fabricated.
// ============================================================================

const fs = require('fs')
const path = require('path')
const { parseXbrl } = require('../../lib/xbrlParse.js')
const { fetchViaPage, closeBrowser, resetContext } = require('./fetch-bse.js')

const ROOT = path.join(__dirname, '..', '..')
const DIR = __dirname
const PROGRESS = path.join(DIR, '.progress-xbrl.json')
const API = 'https://api.bseindia.com/BseIndiaAPI/api/Corp_FinanceResult_ng_new/w'
const XBRL_BASE = 'https://www.bseindia.com/XBRLFILES/'

const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const args = process.argv.slice(2)
const has = (f) => args.includes(f)
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const DRY = has('--dry')
const FORCE = has('--force')
const LIMIT = parseInt(val('--limit', '0'), 10) || 0
const ONLY = (val('--only', '') || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
const REQ_DELAY = parseInt(val('--delay', '1200'), 10)
const CO_DELAY = parseInt(val('--co-delay', '1200'), 10)

function loadProgress() { try { return new Set(JSON.parse(fs.readFileSync(PROGRESS, 'utf8')).done || []) } catch { return new Set() } }
function saveProgress(done) { try { fs.writeFileSync(PROGRESS, JSON.stringify({ done: [...done], ts: new Date().toISOString() }, null, 0)) } catch {} }
function loadEnv(file) {
  try { for (const line of fs.readFileSync(file, 'utf8').split('\n')) { const m = line.match(/^\s*([\w.]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '') } } catch {}
}
async function getSupabase() {
  loadEnv(path.join(ROOT, '.env.local')); loadEnv(path.join(ROOT, '.env'))
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local — needed unless --dry.')
  const { createClient } = require('@supabase/supabase-js')
  return createClient(url, key, { auth: { persistSession: false } })
}

// Annual (year-cumulative) codes: the 2nd char is 'C'; the 1st is the year-end
// month — M=Mar (standard), D=Dec, J=Jun, S=Sep (calendar/odd-year filers).
// 'MC2023-2024' → {fy:'FY24', year:2024}; quarters (MQ/DQ) & halves (SN/JH) → null.
// The real fiscal_label + period_end come from the XBRL, so year here only drives
// dedup / the have() optimization (a Dec filer's -12-31 period just re-fetches).
function annualFromCode(code) {
  const m = /^[MDJS]C(\d{4})-(\d{4})$/.exec(code || '')
  if (!m) return null
  const end = +m[2]
  return { fy: 'FY' + String(end).slice(-2), year: end }
}

// A blocked fetch returns an Akamai "Access Denied" HTML page or a FETCHERR string.
const isBlocked = (t) => !t || t.startsWith('FETCHERR') || /^<!DOCTYPE html/i.test(String(t).trim())

// Fetch via the warmed BSE page, retrying Akamai denials with a context re-warm.
// Without this, a transient denial (common on the first fetch of a run, before the
// browser is warm) permanently skips that filing — which is how INFY lost Layer 2.
async function fetchWithRetry(url, tries = 3) {
  for (let t = 0; t < tries; t++) {
    const text = await fetchViaPage(url)
    if (!isBlocked(text)) return text
    if (t < tries - 1) { try { if (resetContext) await resetContext() } catch {} await sleep(3000 + t * 2500) }
  }
  return null
}

// Get the annual filings (newest per FY) with their std/con XBRL file paths.
async function listAnnualFilings(scrip) {
  const u = `${API}?SCRIP_CD=${scrip}&FlagDur=7&HFQ=&ISUBGROUP_CODE=&segment=C`
  const t = await fetchWithRetry(u)
  if (!t) return { err: 'list fetch failed', filings: [] }
  let j; try { j = JSON.parse(t) } catch { return { err: 'list parse failed', filings: [] } }
  const rows = j.Table || []
  const byFy = new Map() // newest row wins (API is newest-first)
  for (const r of rows) {
    const a = annualFromCode(r.quarter_code)
    if (!a) continue
    if (!byFy.has(a.fy)) byFy.set(a.fy, { fy: a.fy, year: a.year, std: r.XMLName || null, con: r.Consol_XMLName || null, name: r.scrip_name || r.company_name })
  }
  return { filings: [...byFy.values()] }
}

// Parseable XBRL instances across every BSE serialization (lib/xbrlParse.js):
//   older in-bse-fin : Main_Ind_As (general) · Banking_ (banks) · NBFC_ (NBFC/HFC)
//   newer in-capmkt  : Integrated_Finance_Ind_As / IFIndAs (general, inline-XBRL .html)
//                      Integrated_Finance_NBFC / IFNBFC (NBFC) · IFBanking (banks)
//                      IFLI (life insurers — premium/benefits two-account schedule)
//                      IFGI (general insurers — gross-premium/incurred-claims schedule)
//   older GI_          in-bse-fin general-insurer serialization (same local names as IFGI)
const isRealXbrl = (fn) => {
  if (typeof fn !== 'string' || !/\.(xml|html?)$/i.test(fn)) return false
  return /Main_Ind_As|Banking_|NBFC_|Integrated_Finance|IFIndAs|IFNBFC|IFBanking|IFLI|IFGI|(^|\/)GI_\d/i.test(fn)
}

async function scrapeCompanyXbrl(co, have) {
  const { filings, err } = await listAnnualFilings(co.bse_code)
  if (err) return { rows: [], err }
  const rows = []
  let nameSeen = null, denied = 0, skipped = 0
  for (const f of filings) {
    for (const [basis, fn] of [['standalone', f.std], ['consolidated', f.con]]) {
      if (!isRealXbrl(fn)) { skipped++; continue } // integrated-HTML / missing → Layer 2 can't use yet
      if (have && have.has(`${basis}|${f.year}-03-31`)) { skipped++; continue } // already has BS/CF
      const url = XBRL_BASE + fn.replace(/^\//, '')
      const text = await fetchWithRetry(url)
      if (!text) { denied++; await sleep(REQ_DELAY); continue }
      const row = parseXbrl(text, { basis, source_url: url })
      if (row._ok) { row.ticker = co.ticker; rows.push(row); nameSeen = f.name }
      await sleep(REQ_DELAY)
    }
  }
  return { rows, nameSeen, denied, skipped }
}

async function main() {
  const all = JSON.parse(fs.readFileSync(path.join(DIR, 'companies.json'), 'utf8'))
  let list = ONLY.length ? all.filter(c => ONLY.includes(c.ticker)) : all
  const done = FORCE ? new Set() : loadProgress()
  list = list.filter(c => !done.has(c.ticker))
  if (LIMIT) list = list.slice(0, LIMIT)

  console.log(`\nFinanceDigest Layer 2 (XBRL) · ${DRY ? 'DRY RUN (no DB writes)' : 'WRITING TO SUPABASE'}`)
  console.log(`companies: ${list.length}${done.size ? ` (skipping ${done.size} done)` : ''}\n`)

  const sb = DRY ? null : await getSupabase()
  let okCount = 0, rowCount = 0, failCount = 0

  for (let i = 0; i < list.length; i++) {
    const co = list[i]
    process.stdout.write(`[${i + 1}/${list.length}] ${co.ticker} (${co.bse_code}) … `)

    let have = null
    if (!DRY && !FORCE) {
      const { data } = await sb.from('company_financials').select('basis,period_end,balance_sheet').eq('ticker', co.ticker)
      have = new Set((data || []).filter(r => r.balance_sheet).map(r => `${r.basis}|${r.period_end}`))
    }

    const { rows, nameSeen, denied, skipped, err } = await scrapeCompanyXbrl(co, have)
    if (err) { console.log(`! ${err}`); failCount++; await sleep(CO_DELAY); continue }
    if (!rows.length) {
      if (skipped && !denied) { console.log(`✓ nothing new (${skipped} already have depth / integrated-only)`); done.add(co.ticker); if (!DRY) saveProgress(done); await sleep(CO_DELAY); continue }
      console.log(`no XBRL parsed${denied ? ` · ${denied} blocked` : ''}`); failCount++; await sleep(CO_DELAY); continue
    }

    const years = [...new Set(rows.map(r => r.fiscal_label))].join(',')
    const bases = [...new Set(rows.map(r => r.basis))].join('+')
    console.log(`✓ ${rows.length} statements [${bases}] ${years}${skipped ? ` (+${skipped} skipped)` : ''}${denied ? ` · ${denied} blocked` : ''}`)

    if (DRY) {
      const r = rows[0]
      const bs = r.balance_sheet || {}, cf = r.cash_flow || {}
      const fmt = v => (v == null ? '—' : v.toLocaleString('en-IN'))
      const extra = r.kind === 'bank'
        ? `deposits ₹${fmt(bs.deposits)} cr · advances ₹${fmt(bs.advances)} cr`
        : r.kind === 'nbfc'
          ? `loans ₹${fmt(bs.loans)} cr · total_debt ₹${fmt(bs.total_debt)} cr`
          : `capex ₹${fmt(cf.capex)} cr · inventories ₹${fmt(bs.inventories)} cr · dividends ₹${fmt(cf.dividends)} cr`
      console.log(`      e.g. ${r.basis} ${r.fiscal_label} [${r.kind}]: assets ₹${fmt(bs.total_assets)} cr · equity ₹${fmt(bs.total_equity)} cr · CFO ₹${fmt(cf.cfo)} cr · ${extra}`)
    } else {
      await sb.from('companies').upsert({ ticker: co.ticker, name: co.name, nse_symbol: co.nse_symbol, bse_code: co.bse_code, isin: co.isin, sector: co.sector || null, updated_at: new Date().toISOString() }, { onConflict: 'ticker' })
      const payload = rows.map(r => ({
        ticker: r.ticker, basis: r.basis, period_type: r.period_type, period_end: r.period_end,
        fiscal_label: r.fiscal_label, currency: r.currency, unit: r.unit,
        pnl: r.pnl, balance_sheet: r.balance_sheet, cash_flow: r.cash_flow,
        audited: r.audited, as_filed: r.as_filed, source: r.source, source_url: r.source_url,
        fetched_at: new Date().toISOString(),
      }))
      // Transient "fetch failed" on the Supabase write is common over a long run
      // (network blips / Node happy-eyeballs). Retry with short backoff before giving up.
      let wErr = null
      for (let attempt = 1; attempt <= 4; attempt++) {
        try { wErr = (await sb.from('company_financials').upsert(payload, { onConflict: 'ticker,basis,period_type,period_end' })).error }
        catch (e) { wErr = e }
        if (!wErr) break
        if (attempt < 4) { console.log(`      … write failed (${wErr.message || wErr}); retry ${attempt}/3`); await sleep(attempt * 1500) }
      }
      if (wErr) { console.log(`      ! Supabase: ${wErr.message || wErr} — gave up after 4 tries`); failCount++; await sleep(CO_DELAY); continue }
    }

    rowCount += rows.length; okCount++
    if (denied === 0) { done.add(co.ticker); if (!DRY) saveProgress(done) }
    await sleep(CO_DELAY)
  }

  console.log(`\nDone. ${okCount} companies, ${rowCount} statements${DRY ? ' (dry)' : ' written'}, ${failCount} failed.`)
  await closeBrowser()
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
