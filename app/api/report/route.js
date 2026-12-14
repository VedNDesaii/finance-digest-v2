// Deep-research report API — same primary-source path as /api/company (DB-first,
// seed fallback, live price, analyze()), then shaped into the structured 11-section
// research-report MODEL (lib/reportModel.js). Reads only; fabricates nothing.
import { rateLimit, tooMany } from '../../../lib/rateLimit'
import { getSeed } from '../../../lib/seed'
import { analyze } from '../../../lib/research'
import { buildReportModel } from '../../../lib/reportModel'
import { baseSymbol } from '../../../lib/sectors'

export const dynamic = 'force-dynamic'

const UA = 'Mozilla/5.0 (compatible; FinanceDigest/1.0)'

async function livePrice(sym) {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`
    const r = await fetch(url, { cache: 'no-store', headers: { 'User-Agent': UA } })
    if (!r.ok) return null
    const res = (await r.json())?.chart?.result?.[0]
    const meta = res?.meta
    if (!meta) return null
    let price = meta.regularMarketPrice
    if (price == null) {
      const closes = res.indicators?.quote?.[0]?.close || []
      for (let i = closes.length - 1; i >= 0; i--) if (closes[i] != null) { price = closes[i]; break }
    }
    const prev = meta.chartPreviousClose ?? meta.previousClose
    if (price == null) return null
    const change = prev != null ? price - prev : null
    return {
      price: +Number(price).toFixed(2),
      prevClose: prev != null ? +Number(prev).toFixed(2) : null,
      change: change != null ? +change.toFixed(2) : null,
      changePct: change != null && prev ? +((change / prev) * 100).toFixed(2) : null,
      currency: meta.currency || 'INR',
    }
  } catch { return null }
}

async function fromDb(ticker) {
  try {
    const { supabase } = await import('../../../lib/supabase')
    const [{ data: c }, { data: f }] = await Promise.all([
      supabase.from('companies').select('*').eq('ticker', ticker).maybeSingle(),
      supabase.from('company_financials').select('*').eq('ticker', ticker),
    ])
    return { company: c || null, rows: f || [] }
  } catch { return { company: null, rows: [] } }
}

export async function GET(req) {
  const rl = rateLimit(req, { limit: 40, windowMs: 60_000, key: 'report' })
  if (!rl.ok) return tooMany(rl.retryAfter)

  const { searchParams } = new URL(req.url)
  const ticker = baseSymbol(searchParams.get('ticker') || '')
  if (!ticker || !/^[A-Z0-9&.\-]{1,20}$/.test(ticker)) {
    return Response.json({ error: 'Invalid ticker.' }, { status: 400 })
  }

  let { company, rows } = await fromDb(ticker)
  let source = rows.length ? (rows[0]?.source || 'DB') : null
  if (!rows.length) {
    const s = getSeed(ticker)
    if (s) { company = company || s.company; rows = s.rows; source = 'seed' }
  }
  if (!company && !rows.length) {
    return Response.json({ error: 'No research data for this company yet.' }, { status: 404 })
  }

  const priceSym = `${company?.nse_symbol || ticker}.NS`
  const price = await livePrice(priceSym)
  const analysis = analyze(rows, price)
  const latestRow = rows.length ? rows.reduce((a, b) => (new Date(b.period_end) > new Date(a.period_end) ? b : a)) : null
  const asOf = latestRow?.fiscal_label || null

  const report = buildReportModel({ company, rows, price, analysis, asOf, source })

  return Response.json(
    { report, source, asOf, periods: rows.length },
    { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
  )
}
