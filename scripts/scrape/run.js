#!/usr/bin/env node
// ============================================================================
// FinanceDigest fundamentals scraper — BSE P&L → Supabase.
//
//   node scripts/scrape/run.js --dry                 # fetch+parse, print, no DB
//   node scripts/scrape/run.js --only INFY,TCS --dry # just these
//   node scripts/scrape/run.js --limit 50            # first 50, write to Supabase
//   node scripts/scrape/run.js                       # full run, resumable
//
// Resumable: completed tickers are recorded in scripts/scrape/.progress.json and
// skipped on the next run (laptop can sleep/restart safely). Polite by default so
// BSE's Akamai doesn't throttle. Reads Supabase creds from .env.local / .env.
// Writes ONLY the P&L (balance sheet + cash flow come from the XBRL pass).
// ============================================================================

const fs = require('fs')
const path = require('path')
const { parseBseResult } = require('../../lib/bseParse.js')
const { fetchResultText, closeBrowser, resetContext } = require('./fetch-bse.js')

const ROOT = path.join(__dirname, '..', '..')
const DIR = __dirname
const PROGRESS = path.join(DIR, '.progress.json')

// ---- BSE annual period ids (global period codes; RType switches basis) ------
const PERIODS = [
  { fy: 'FY26', qtr: '129.50', year: '2026' },
  { fy: 'FY25', qtr: '125.50', year: '2025' },
  { fy: 'FY24', qtr: '121.50', year: '2024' },
  { fy: 'FY23', qtr: '117.50', year: '2023' },
  { fy: 'FY22', qtr: '113.50', year: '2022' },
]
// Layer 1 = standalone detailed P&L (BSE HTML; global period-ids, proven).
// Consolidated P&L + balance sheet + cash flow come from the XBRL pass (Layer 2),
// which carries both bases in full — BSE's consolidated HTML uses per-company ids
// that aren't worth discovering when XBRL covers it. --with-consolidated re-enables
// the HTML consolidated attempt if ever needed.
const BASES = process.argv.includes('--with-consolidated')
  ? [{ rtype: 'D', basis: 'standalone' }, { rtype: 'c', basis: 'consolidated' }]
  : [{ rtype: 'D', basis: 'standalone' }]

// ---- tiny helpers -----------------------------------------------------------
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
// Akamai occasionally returns "Access Denied" (more often under sustained load).
// Retry, and on a denial drop the browser so the next try re-warms a fresh session.
async function fetchWithRetry(scrip, opts, tries = 4) {
  let last = { text: '', url: '' }
  for (let t = 0; t < tries; t++) {
    try { last = await fetchResultText(scrip, opts) } catch (e) { last = { text: '', url: '', err: e.message } }
    if (last.text && !/Access Denied/i.test(last.text)) return last
    await resetContext().catch(() => { }) // fresh Akamai clearance
    await sleep(2500 + t * 2000)
  }
  return last
}
const norm = (s) => String(s || '').toLowerCase().replace(/\b(ltd|limited|the)\b/g, '').replace(/[^a-z0-9]/g, '')
function parseCompanyName(text) {
  const m = String(text || '').match(/Company Name\s*:?\s*([^\n]+?)(?:\s{2,}|\n|$)/i)
  return m ? m[1].trim() : null
}

function loadEnv(file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([\w.]+)\s*=\s*(.*)\s*$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
    }
  } catch { }
}
function loadProgress() { try { return new Set(JSON.parse(fs.readFileSync(PROGRESS, 'utf8')).done || []) } catch { return new Set() } }
function saveProgress(done) { try { fs.writeFileSync(PROGRESS, JSON.stringify({ done: [...done], ts: new Date().toISOString() }, null, 0)) } catch { } }

// ---- args -------------------------------------------------------------------
const args = process.argv.slice(2)
const has = (f) => args.includes(f)
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const DRY = has('--dry')
const FORCE = has('--force')
const LIMIT = parseInt(val('--limit', '0'), 10) || 0
const ONLY = (val('--only', '') || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
const MAXYEARS = parseInt(val('--years', String(PERIODS.length)), 10) || PERIODS.length
const REQ_DELAY = parseInt(val('--delay', '1400'), 10)   // between page loads
const CO_DELAY = parseInt(val('--co-delay', '1200'), 10) // between companies

async function getSupabase() {
  loadEnv(path.join(ROOT, '.env.local')); loadEnv(path.join(ROOT, '.env'))
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
  if (!url || !key) throw new Error('Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local — needed unless --dry.')
  const { createClient } = require('@supabase/supabase-js')
  return createClient(url, key, { auth: { persistSession: false } })
}

async function scrapeCompany(co, periods, have) {
  const rows = []
  let nameSeen = null, mismatch = false, denied = 0, skipped = 0
  for (const p of periods) {
    for (const b of BASES) {
      // per-period resume: annual period ends 31-Mar; skip if already in the DB
      if (have && have.has(`${b.basis}|${p.year}-03-31`)) { skipped++; continue }
      const { text, url } = await fetchWithRetry(co.bse_code, { qtr: p.qtr, rtype: b.rtype, typ: 'A', year: p.year, company: co.name })
      if (!text || /Access Denied/i.test(text)) { console.log(`    ! ${p.fy} ${b.basis}: blocked after retries`); denied++; await sleep(REQ_DELAY); continue }
      const nm = parseCompanyName(text)
      if (nm) { nameSeen = nm; if (norm(nm) && norm(co.name) && !norm(nm).includes(norm(co.name).slice(0, 8)) && !norm(co.name).includes(norm(nm).slice(0, 8))) mismatch = true }
      const row = parseBseResult(text, { basis: b.basis, period_type: 'annual', source_url: url })
      if (row._ok) { row.ticker = co.ticker; rows.push(row) }
      await sleep(REQ_DELAY)
    }
  }
  return { rows, nameSeen, mismatch, denied, skipped }
}

async function main() {
  const all = JSON.parse(fs.readFileSync(path.join(DIR, 'companies.json'), 'utf8'))
  let list = ONLY.length ? all.filter(c => ONLY.includes(c.ticker)) : all
  const done = FORCE ? new Set() : loadProgress()
  list = list.filter(c => !done.has(c.ticker))
  if (LIMIT) list = list.slice(0, LIMIT)
  const periods = PERIODS.slice(0, MAXYEARS)

  console.log(`\nFinanceDigest scraper · ${DRY ? 'DRY RUN (no DB writes)' : 'WRITING TO SUPABASE'}`)
  console.log(`companies: ${list.length}${done.size ? ` (skipping ${done.size} already done)` : ''} · years: ${periods.map(p => p.fy).join(',')}\n`)

  const sb = DRY ? null : await getSupabase()
  let okCount = 0, rowCount = 0, failCount = 0

  for (let i = 0; i < list.length; i++) {
    const co = list[i]
    process.stdout.write(`[${i + 1}/${list.length}] ${co.ticker} (${co.bse_code}) … `)

    // per-period resume: pull what's already stored so we fetch only the gaps
    let have = null
    if (!DRY) {
      const { data } = await sb.from('company_financials').select('basis,period_end').eq('ticker', co.ticker)
      have = new Set((data || []).map(r => `${r.basis}|${r.period_end}`))
    }

    const { rows, nameSeen, mismatch, denied, skipped } = await scrapeCompany(co, periods, have)

    if (mismatch) { console.log(`⚠ NAME MISMATCH (expected "${co.name}", page says "${nameSeen}") — skipped, verify bse_code`); failCount++; await sleep(CO_DELAY); continue }

    if (!rows.length) {
      // nothing new fetched — either fully covered already, or still blocked, or genuinely empty
      if (skipped && denied === 0) { console.log(`✓ already complete (${skipped} in DB)`); done.add(co.ticker); if (!DRY) saveProgress(done); await sleep(CO_DELAY); continue }
      if (denied) { console.log(`${skipped} in DB · ${denied} still blocked — will retry next run`); failCount++; await sleep(CO_DELAY); continue }
      console.log('no P&L parsed'); failCount++; await sleep(CO_DELAY); continue
    }

    const years = [...new Set(rows.map(r => r.fiscal_label))].join(',')
    const bases = [...new Set(rows.map(r => r.basis))].join('+')
    console.log(`✓ ${rows.length} new [${bases}] ${years}${skipped ? ` (+${skipped} in DB)` : ''}${denied ? ` · ${denied} blocked` : ''}  "${nameSeen || co.name}"`)

    if (DRY) {
      const latest = rows.find(r => r.basis === 'consolidated') || rows[0]
      console.log(`      e.g. ${latest.basis} ${latest.fiscal_label}: revenue ₹${latest.pnl.revenue?.toLocaleString('en-IN')} cr · net profit ₹${latest.pnl.net_profit?.toLocaleString('en-IN')} cr · EPS ${latest.pnl.eps_diluted ?? latest.pnl.eps_basic}`)
    } else {
      // upsert company, then its periods
      await sb.from('companies').upsert({
        ticker: co.ticker, name: co.name, nse_symbol: co.nse_symbol, bse_code: co.bse_code,
        isin: co.isin, sector: co.sector || null, updated_at: new Date().toISOString(),
      }, { onConflict: 'ticker' })
      const payload = rows.map(r => ({
        ticker: r.ticker, basis: r.basis, period_type: r.period_type, period_end: r.period_end,
        fiscal_label: r.fiscal_label, currency: r.currency, unit: r.unit, pnl: r.pnl,
        audited: r.audited, as_filed: r.as_filed, source: r.source, source_url: r.source_url,
        fetched_at: new Date().toISOString(),
      }))
      const { error } = await sb.from('company_financials').upsert(payload, { onConflict: 'ticker,basis,period_type,period_end' })
      // Don't mark done on a write failure — leave it to retry on the next run.
      if (error) { console.log(`      ! Supabase: ${error.message}`); failCount++; await sleep(CO_DELAY); continue }
    }

    rowCount += rows.length; okCount++
    // Mark done only when nothing is still blocked; a genuinely-absent period (no
    // denials) counts as resolved, so newly-listed cos don't get retried forever.
    if (denied === 0) { done.add(co.ticker); if (!DRY) saveProgress(done) }
    await sleep(CO_DELAY)
  }

  console.log(`\nDone. ${okCount} companies, ${rowCount} period-rows${DRY ? ' (dry)' : ' written'}, ${failCount} failed.`)
  await closeBrowser()
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
