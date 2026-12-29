#!/usr/bin/env node
// ============================================================================
// run-nse.js — NSE deep-history layer. BSE's API only serves a recent window and
// purges old files, so FY2019–FY2024 history is unreachable there. NSE keeps its
// result XBRL for years and serves it with just a browser User-Agent (no cookies).
//
// For every company it lists the annual (March year-end) result filings FY2019→
// FY2024, downloads each XBRL, parses it with the SAME lib/xbrlParse.js (NSE uses
// the in-bse-fin taxonomy with OneD/FourD/OneI contexts our parser now handles),
// and upserts with source='NSE-XBRL'. The 2020+ taxonomy carries P&L + balance
// sheet + cash flow; the older 2018 taxonomy (≈FY2019–FY2020) carries P&L only,
// which we still keep (allowPnlOnly) so the trend reaches 2019. BSE keeps FY2025–26.
//
// The listing is universe-wide (no symbol param): ~30 date-window requests cover
// everyone; we filter client-side by nse_symbol. Downloads are the bulk of the run.
//
// NSE needs no cookie warmup. Runs on YOUR machine (residential IP). Node 18+.
//   node scripts/scrape/run-nse.js --dry --only TITAN,RELIANCE,HDFCBANK,BAJFINANCE
//   node scripts/scrape/run-nse.js --dry --only TITAN --from 01-01-2023   # fewer windows, faster test
//   node scripts/scrape/run-nse.js                                        # full universe, writes to Supabase
// Flags: --dry  --only A,B  --limit N  --force  --from DD-MM-YYYY  --workers N
// ============================================================================
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { parseXbrl } = require('../../lib/xbrlParse.js')

const DIR = __dirname
const PROGRESS = path.join(DIR, '.progress-nse.json')
const CACHE = path.join(DIR, '.cache-nse') // raw XBRL cache so a crash/re-run doesn't re-download
const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'en-US,en;q=0.9',
}
const LEGACY = 'https://www.nseindia.com/api/corporates-financial-results'
const FY_MIN = 2019, FY_MAX = 2024 // end-years to fetch from NSE (BSE already covers FY25–26)

const args = process.argv.slice(2)
const has = (f) => args.includes(f)
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const DRY = has('--dry'), FORCE = has('--force')
const ONLY = (val('--only', '') || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean)
const LIMIT = +val('--limit', '0')
const WORKERS = Math.max(1, +val('--workers', '6'))
const FROM = val('--from', '01-01-2019')
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

const MON = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }
function parseNseDate(s) {
  if (s == null) return null
  s = String(s).trim(); let m
  if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return `${m[1]}-${m[2]}-${m[3]}`
  if ((m = /^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{4})/.exec(s))) { const mm = MON[m[2].toLowerCase()]; if (mm) return `${m[3]}-${mm}-${String(m[1]).padStart(2, '0')}` }
  if ((m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/.exec(s))) return `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`
  const n = Number(s); if (isFinite(n) && n > 1e11) { const d = new Date(n); if (!isNaN(d)) return d.toISOString().slice(0, 10) }
  const d = new Date(s); if (!isNaN(d)) return d.toISOString().slice(0, 10)
  return null
}
const dmy = (d) => `${String(d.getDate()).padStart(2, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${d.getFullYear()}`
function buildWindows(fromStr, span = 100) {
  const [dd, mm, yy] = fromStr.split('-').map(Number)
  let start = new Date(yy, mm - 1, dd); const end = new Date(); const out = []
  while (start <= end) { const to = new Date(Math.min(start.getTime() + span * 86400000, end.getTime())); out.push([dmy(start), dmy(to)]); start = new Date(to.getTime() + 86400000) }
  return out
}
function cleanUrl(u) {
  if (u == null) return null
  const s = String(u).trim()
  if (!s || ['NA', 'N/A', 'NULL', '-'].includes(s.toUpperCase())) return null
  if (/\/-$/.test(s)) return null
  return s.startsWith('/') ? 'https://www.nseindia.com' + s : s
}
const sym = (r) => (r.symbol || r.sm_symbol || '').toUpperCase()
const pend = (r) => parseNseDate(r.to || r.periodTo || r.toDate || r.qe_Date || '')
const isConsol = (r) => { const v = String(r.consolidated ?? r.consol ?? '').toLowerCase(); return (v === 'true' || v === 'consolidated' || v === 'cons' || v === 'c') && !v.includes('non') }
const stamp = (r) => String(r.filingDateTs || r.creation_Date || r.broadCastDate || r.filingDate || '')

async function fetchText(url, json, tries = 4) {
  for (let t = 0; t < tries; t++) {
    try {
      const res = await fetch(url, { headers: HEADERS })
      const txt = await res.text()
      if (res.status === 404) return null
      if (res.ok && txt) return json ? JSON.parse(txt) : txt
    } catch { /* retry */ }
    await sleep(1500 * (t + 1) + Math.random() * 600)
  }
  return null
}
async function pool(items, n, fn) {
  let i = 0; const out = new Array(items.length)
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k) } }))
  return out
}

function loadEnv(f) { try { const p = path.join(DIR, '..', '..', f); if (!fs.existsSync(p)) return; for (const l of fs.readFileSync(p, 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '') } } catch {} }
function loadProgress() { try { return new Set(JSON.parse(fs.readFileSync(PROGRESS, 'utf8')).done || []) } catch { return new Set() } }
function saveProgress(done) { try { fs.writeFileSync(PROGRESS, JSON.stringify({ done: [...done], ts: new Date().toISOString() }, null, 2)) } catch {} }
const cachePath = (url) => path.join(CACHE, crypto.createHash('md5').update(url).digest('hex') + '.xml')
function cacheGet(url) { try { const p = cachePath(url); if (fs.existsSync(p)) return fs.readFileSync(p, 'utf8') } catch {} return null }
function cachePut(url, txt) { try { if (!fs.existsSync(CACHE)) fs.mkdirSync(CACHE, { recursive: true }); fs.writeFileSync(cachePath(url), txt) } catch {} }

async function main() {
  if (typeof fetch === 'undefined') { console.error('Need Node 18+ (global fetch).'); process.exit(1) }
  const companies = JSON.parse(fs.readFileSync(path.join(DIR, 'companies.json'), 'utf8'))
  // nse_symbol (upper) → company; only companies that have an NSE symbol
  const symMap = new Map()
  for (const c of companies) { if (c.nse_symbol) symMap.set(String(c.nse_symbol).toUpperCase(), c) }
  const wantTicker = ONLY.length ? new Set(ONLY) : null

  // Supabase client — needed to write, and to read each company's fiscal-year-end
  // month so non-March filers (Dec/Sept year-ends) are handled, not just March.
  loadEnv('.env.local'); loadEnv('.env')
  let sb = null
  try {
    const { createClient } = require('../../node_modules/@supabase/supabase-js')
    const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY
    if (url && key) sb = createClient(url, key)
  } catch {}
  if (!DRY && !sb) { console.error('Missing Supabase env (.env.local / .env). Use --dry to test without writing.'); process.exit(1) }

  // fiscal-year-end month per ticker, inferred from existing rows (the dominant
  // period_end month); default March. This lets Dec/Sept year-end filers through.
  const fye = {}
  if (sb) {
    const months = {}; let f = 0
    for (;;) {
      const { data } = await sb.from('company_financials').select('ticker,period_end').range(f, f + 999)
      if (!data || !data.length) break
      for (const r of data) { const mo = (r.period_end || '').slice(5, 7); if (!mo) continue; (months[r.ticker] = months[r.ticker] || {})[mo] = (months[r.ticker][mo] || 0) + 1 }
      if (data.length < 1000) break; f += 1000
    }
    for (const t in months) fye[t] = Object.entries(months[t]).sort((a, b) => b[1] - a[1])[0][0]
  }
  const fyeMonth = (tk) => fye[tk] || '03'

  // ---- Phase A: list every annual filing (each company's own year-end) FY2019–FY2024 across date windows ----
  const wins = buildWindows(FROM, 100)
  console.log(`NSE deep-history · ${DRY ? 'DRY (no writes)' : 'WRITING to Supabase'} · listing ${wins.length} windows from ${FROM}`)
  const pick = new Map() // `${ticker}|${basis}|${fy}` → best row (latest filing, has xbrl)
  for (const [from, to] of wins) {
    const rows = await fetchText(`${LEGACY}?index=equities&period=Quarterly&from_date=${from}&to_date=${to}`, true)
    const arr = Array.isArray(rows) ? rows : (rows && rows.data) || []
    let kept = 0
    for (const r of arr) {
      const co = symMap.get(sym(r)); if (!co) continue
      if (wantTicker && !wantTicker.has(co.ticker.toUpperCase())) continue
      const pe = pend(r); if (!pe || pe.slice(5, 7) !== fyeMonth(co.ticker)) continue // the company's own fiscal year-end
      const endY = +pe.slice(0, 4); if (endY < FY_MIN || endY > FY_MAX) continue
      const url = cleanUrl(r.xbrl); if (!url) continue
      const basis = isConsol(r) ? 'consolidated' : 'standalone'
      const fy = 'FY' + String(endY).slice(-2)
      const key = `${co.ticker}|${basis}|${fy}`
      const prev = pick.get(key)
      if (!prev || stamp(r) > prev._stamp) { pick.set(key, { ticker: co.ticker, name: co.name, basis, fy, period_end: pe, url, _stamp: stamp(r) }); kept++ }
    }
    process.stdout.write(`  ${from}→${to}: ${arr.length} rows, +${kept}\r`)
    await sleep(900 + Math.random() * 400)
  }
  console.log('')
  const targets = [...pick.values()]
  const tickers = [...new Set(targets.map(t => t.ticker))]
  console.log(`Found ${targets.length} filings across ${tickers.length} companies.`)

  // resume: skip companies already done (unless --force)
  const done = FORCE ? new Set() : loadProgress()
  const todo = targets.filter(t => !done.has(t.ticker))
  const todoTickers = [...new Set(todo.map(t => t.ticker))]
  const limited = LIMIT ? todoTickers.slice(0, LIMIT) : todoTickers
  const limitedSet = new Set(limited)
  const work = todo.filter(t => limitedSet.has(t.ticker))
  console.log(`Downloading ${work.length} XBRL files for ${limited.length} companies (workers=${WORKERS})…`)

  // ---- Phase B: download + parse ----
  let parsed = 0, failed = 0
  const byTicker = new Map()
  await pool(work, WORKERS, async (t) => {
    let text = cacheGet(t.url)
    if (!text) { text = await fetchText(t.url, false); if (text) cachePut(t.url, text) }
    if (!text) { failed++; return }
    let row; try { row = parseXbrl(text, { basis: t.basis, periodEnd: t.period_end, source: 'NSE-XBRL', source_url: t.url, allowPnlOnly: true }) } catch { failed++; return }
    if (!row._ok) { failed++; return }
    row.ticker = t.ticker; row._name = t.name
    if (!byTicker.has(t.ticker)) byTicker.set(t.ticker, [])
    byTicker.get(t.ticker).push(row); parsed++
    if (parsed % 25 === 0) process.stdout.write(`  parsed ${parsed}/${work.length}\r`)
  })
  console.log(`\nParsed ${parsed} statements (${failed} failed/empty).`)

  // ---- Phase C: report (dry) or upsert ----
  if (DRY) {
    for (const [tk, rows] of [...byTicker].sort()) {
      const yrs = [...new Set(rows.map(r => r.fiscal_label))].sort().join(',')
      const full = rows.filter(r => Object.keys(r.balance_sheet).length || Object.keys(r.cash_flow).length).length
      console.log(`  ${tk.padEnd(12)} ${rows.length} stmts  (${full} with BS/CF)  ${yrs}`)
      const s = rows.find(r => r.fiscal_label === 'FY24' && r.basis === 'standalone') || rows[0]
      if (s) console.log(`       e.g. ${s.fiscal_label} ${s.basis} [${s.kind}]: rev ₹${s.pnl.revenue} cr · np ₹${s.pnl.net_profit} cr · cfo ₹${(s.cash_flow || {}).cfo ?? '—'} cr`)
    }
    console.log(`\nDRY done. ${parsed} statements across ${byTicker.size} companies (nothing written).`)
    return
  }

  let wrote = 0, writeFail = 0
  const companiesDone = new Set(done)
  for (const [tk, rows] of byTicker) {
    const co = companies.find(c => c.ticker === tk) || {}
    try { await sb.from('companies').upsert({ ticker: tk, name: co.name || rows[0]._name, nse_symbol: co.nse_symbol, bse_code: co.bse_code, isin: co.isin, sector: co.sector || null, updated_at: new Date().toISOString() }, { onConflict: 'ticker' }) } catch {}
    const payload = rows.map(r => ({
      ticker: tk, basis: r.basis, period_type: r.period_type, period_end: r.period_end,
      fiscal_label: r.fiscal_label, currency: r.currency, unit: r.unit,
      pnl: r.pnl, balance_sheet: r.balance_sheet, cash_flow: r.cash_flow,
      audited: r.audited, as_filed: r.as_filed, source: r.source, source_url: r.source_url,
      fetched_at: new Date().toISOString(),
    }))
    let wErr = null
    for (let a = 1; a <= 4; a++) {
      try { wErr = (await sb.from('company_financials').upsert(payload, { onConflict: 'ticker,basis,period_type,period_end' })).error } catch (e) { wErr = e }
      if (!wErr) break
      if (a < 4) { console.log(`  … write ${tk} failed (${wErr.message || wErr}); retry ${a}/3`); await sleep(a * 1500) }
    }
    if (wErr) { console.log(`  ! ${tk}: ${wErr.message || wErr} — gave up`); writeFail++; continue }
    wrote += payload.length; companiesDone.add(tk); saveProgress(companiesDone)
  }
  console.log(`\nDone. ${companiesDone.size - done.size} companies, ${wrote} statements written, ${writeFail} failed.`)
}
main().catch(e => { console.error('FATAL', e); process.exit(1) })
