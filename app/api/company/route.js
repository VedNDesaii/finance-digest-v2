// Company research API — assembles everything the research page needs for a
// ticker: the company record, its primary-source statements (from Supabase,
// populated by the ingestion job), a LIVE price (free Yahoo chart endpoint),
// and the computed analysis (growth, scorecard, red flags, valuation).
//
// Reads only — never scrapes at request time. Falls back to the bootstrap seed
// (lib/seed.js) when the DB has no rows yet, so the page works before ingestion.
import { rateLimit, tooMany } from '../../../lib/rateLimit'
import { getSeed } from '../../../lib/seed'
import { analyze } from '../../../lib/research'
import { baseSymbol } from '../../../lib/sectors'

export const dynamic = 'force-dynamic'

const UA = 'Mozilla/5.0 (compatible; FinanceDigest/1.0)'

// Live price via the same unauthenticated Yahoo chart source the app already uses.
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
      dayHigh: meta.regularMarketDayHigh ?? null, dayLow: meta.regularMarketDayLow ?? null,
      fiftyTwoWeekHigh: meta.fiftyTwoWeekHigh ?? null, fiftyTwoWeekLow: meta.fiftyTwoWeekLow ?? null,
    }
  } catch { return null }
}

// Lazy, crash-proof DB read (missing env or RLS issues → fall back to seed).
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
  const rl = rateLimit(req, { limit: 40, windowMs: 60_000, key: 'company' })
  if (!rl.ok) return tooMany(rl.retryAfter)

  const { searchParams } = new URL(req.url)
  const ticker = baseSymbol(searchParams.get('ticker') || '')
  if (!ticker || !/^[A-Z0-9&.\-]{1,20}$/.test(ticker)) {
    return Response.json({ error: 'Invalid ticker.' }, { status: 400 })
  }

  // DB first, then bootstrap seed.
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

  // Provenance badge should match the basis the analysis actually used, and
  // prefer a primary-source (BSE) row over a Yahoo fallback when both exist for
  // that basis — otherwise a lender shown from its BSE standalone statements can
  // still read "Yahoo" from an unrelated consolidated row.
  if (rows.length && source !== 'seed' && analysis?.basisUsed) {
    const used = rows.filter(r => r.basis === analysis.basisUsed)
    const srcRow = used.find(r => r.source && r.source !== 'Yahoo') || used[0]
    if (srcRow?.source) source = srcRow.source
  }

  // DB rows arrive unordered — report the most recent period by date, not array position.
  const latestRow = rows.length ? rows.reduce((a, b) => (new Date(b.period_end) > new Date(a.period_end) ? b : a)) : null

  return Response.json(
    { company, price, analysis, periods: rows.length, source,
      asOf: latestRow?.fiscal_label || null },
    { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } }
  )
}
