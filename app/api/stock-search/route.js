// Type-ahead symbol search for the portfolio editor — so any listed stock is
// findable, not just a hand-curated list. Same free Yahoo source the price
// route and index strip use. Only the bare text the user types is ever sent to
// Yahoo; never any holdings, amounts or profile.
import { rateLimit, tooMany } from '../../../lib/rateLimit'
import { mapYahooSector } from '../../../lib/sectors'

export const dynamic = 'force-dynamic'

// Tidy Yahoo's ALLCAPS "HERITAGE FOODS LTD" into "Heritage Foods".
function tidyName(s) {
  let n = String(s || '').trim().replace(/\s+/g, ' ')
  n = n.replace(/\b(limited|ltd\.?)\b/gi, '').replace(/\s+/g, ' ').trim()
  return n
    .split(' ')
    .map(w => (w.length > 1 && w === w.toUpperCase() ? w.charAt(0) + w.slice(1).toLowerCase() : w))
    .join(' ')
}

// Classify by market cap (INR). Rough SEBI-style bands; cap only lightly affects
// the score, so an approximate band is fine, and null falls back client-side.
function capFromMcap(m) {
  const v = Number(m)
  if (!v || v <= 0) return null
  if (v >= 6.7e11) return 'large' // ~₹67,000 cr+
  if (v >= 2.2e11) return 'mid'   // ~₹22,000 cr+
  return 'small'
}

export async function GET(req) {
  const rl = rateLimit(req, { limit: 60, windowMs: 60_000, key: 'stock-search' })
  if (!rl.ok) return tooMany(rl.retryAfter)

  const q = (new URL(req.url).searchParams.get('q') || '').trim()
  if (q.length < 2 || q.length > 48) return Response.json({ results: [] })

  try {
    const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=15&newsCount=0&listsCount=0&enableFuzzyQuery=false`
    const r = await fetch(url, {
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        'Accept': 'application/json', 'Referer': 'https://finance.yahoo.com/', 'Origin': 'https://finance.yahoo.com',
      },
    })
    if (!r.ok) return Response.json({ results: [] })
    const j = await r.json()

    const seen = new Set()
    const results = (j?.quotes || [])
      .filter(x => x && x.quoteType === 'EQUITY' && /\.(NS|BO)$/.test(x.symbol || ''))
      .map(x => ({
        symbol: x.symbol,
        name: tidyName(x.shortname || x.longname || x.symbol.replace(/\.(NS|BO)$/, '')),
        sector: mapYahooSector(x.sector, x.industry) || 'Other',
        cap: capFromMcap(x.marketCap),
        nse: x.symbol.endsWith('.NS'),
      }))
      .sort((a, b) => (a.nse ? 0 : 1) - (b.nse ? 0 : 1)) // prefer NSE listing
      .filter(x => {
        const k = x.name.toLowerCase()
        if (!x.name || seen.has(k)) return false
        seen.add(k); return true
      })
      .slice(0, 8)
      .map(({ symbol, name, sector, cap }) => ({ symbol, name, sector, cap }))

    return Response.json({ results }, { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } })
  } catch (e) {
    return Response.json({ results: [] })
  }
}
