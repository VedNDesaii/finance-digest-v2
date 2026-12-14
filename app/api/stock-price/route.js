// Live per-stock quote for the portfolio — same free Yahoo chart source the
// index strip and candlestick charts use, so prices stay consistent. Only a
// bare symbol is ever sent to Yahoo; never any user data.
//
// This route was referenced by components/MyPortfolio.js but never existed, so
// portfolio live prices / paper P&L silently failed. This provides it.
import { rateLimit, tooMany } from '../../../lib/rateLimit'
import { mapYahooSector } from '../../../lib/sectors'

export const dynamic = 'force-dynamic'

// Yahoo's search endpoint returns a stock's GICS sector + industry with no auth
// (quoteSummary/quote are crumb-gated). We use it to classify any holding.
async function fetchSector(sym) {
  try {
    const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(sym)}&quotesCount=1&newsCount=0&listsCount=0`
    const r = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'application/json', 'Referer': 'https://finance.yahoo.com/', 'Origin': 'https://finance.yahoo.com',
      },
    })
    if (!r.ok) return { sector: null }
    const j = await r.json()
    const q = (j?.quotes || []).find(x => x.symbol === sym) || (j?.quotes || [])[0] || {}
    return { sector: mapYahooSector(q.sector, q.industry), gics: q.sector || null, industry: q.industry || null }
  } catch (e) { return { sector: null } }
}

export async function POST(req) {
  // Free upstream, but cap per IP so a loop can't hammer Yahoo through us.
  const rl = rateLimit(req, { limit: 60, windowMs: 60_000, key: 'stock-price' })
  if (!rl.ok) return tooMany(rl.retryAfter)

  const body = await req.json().catch(() => ({}))
  const raw = typeof body.ticker === 'string' ? body.ticker.trim() : ''
  // Yahoo symbols: letters/digits plus . - & ^ = (covers RELIANCE.NS, BAJAJ-AUTO.NS, M&M.NS, ^NSEI, INR=X)
  if (!raw || raw.length > 24 || !/^[A-Za-z0-9.\-&^=]+$/.test(raw)) {
    return Response.json({ error: 'Invalid ticker.' }, { status: 400 })
  }

  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(raw)}?interval=1m&range=1d&includePrePost=false`
    // Price (chart) + sector (search) in parallel.
    const [r, meta2] = await Promise.all([
      fetch(url, { cache: 'no-store', headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FinanceDigest/1.0)' } }),
      fetchSector(raw),
    ])
    if (!r.ok) return Response.json({ error: `Price unavailable (${r.status}).` }, { status: 502 })
    const j = await r.json()
    const res = j?.chart?.result?.[0]
    const meta = res?.meta
    if (!meta) return Response.json({ error: 'No price data.' }, { status: 502 })

    let price = meta.regularMarketPrice
    if (price == null) {
      const closes = res.indicators?.quote?.[0]?.close || []
      for (let i = closes.length - 1; i >= 0; i--) if (closes[i] != null) { price = closes[i]; break }
    }
    const prev = meta.chartPreviousClose ?? meta.previousClose
    if (price == null || prev == null) return Response.json({ error: 'No price data.' }, { status: 502 })

    const changePct = +(((price - prev) / prev) * 100).toFixed(2)
    return Response.json(
      {
        price: +Number(price).toFixed(2),
        prevClose: +Number(prev).toFixed(2),
        change: +Number(price - prev).toFixed(2),
        changePct,
        currency: meta.currency || (raw.endsWith('.NS') || raw.endsWith('.BO') ? 'INR' : ''),
        time: meta.regularMarketTime || null,
        sector: meta2.sector || null,
        gics: meta2.gics || null,
        industry: meta2.industry || null,
        source: 'Yahoo Finance',
      },
      { headers: { 'Cache-Control': 'public, s-maxage=20, stale-while-revalidate=40' } }
    )
  } catch (e) {
    return Response.json({ error: 'Price request failed.' }, { status: 500 })
  }
}
