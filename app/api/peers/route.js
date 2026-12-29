// Peers API — given a ticker, returns same-sector companies with their latest
// computed fundamentals (no price needed), so the research page can show a peer
// comparison. Reads only; one query for the sector list, one for all their
// financials, then the shared engine (lib/research.js) computes each peer.
import { rateLimit, tooMany } from '../../../lib/rateLimit'
import { analyze } from '../../../lib/research'
import { baseSymbol } from '../../../lib/sectors'

export const dynamic = 'force-dynamic'
const MAX_PEERS = 10

// compact, price-free metric set from a full analysis
function metrics(a) {
  if (!a) return null
  const series = a.consolidated?.annual?.length ? a.consolidated : a.standalone
  const years = series?.annual || []
  if (!years.length) return null
  const y = years[years.length - 1]
  const d = y.d || {}, p = y.pnl || {}, g = a.growth || {}
  return {
    fiscal_label: y.fiscal_label,
    revenue: p.revenue ?? null,
    rev_cagr: g.rev_cagr_5 ?? g.rev_cagr_3 ?? null,
    opm_pct: d.opm_pct ?? null,
    npm_pct: d.npm_pct ?? null,
    roe_pct: d.roe_pct ?? null,
    roce_pct: d.roce_pct ?? null,
    de: d.de ?? null,
    interest_cover: d.interest_cover ?? null,
    ccc: d.ccc ?? null,
    cash_conv: d.cash_conv ?? null,
  }
}

export async function GET(req) {
  const rl = rateLimit(req, { limit: 30, windowMs: 60_000, key: 'peers' })
  if (!rl.ok) return tooMany(rl.retryAfter)

  const { searchParams } = new URL(req.url)
  const ticker = baseSymbol(searchParams.get('ticker') || '')
  if (!ticker || !/^[A-Z0-9&.\-]{1,20}$/.test(ticker)) {
    return Response.json({ error: 'Invalid ticker.' }, { status: 400 })
  }

  try {
    const { supabase } = await import('../../../lib/supabase')
    const { data: self } = await supabase
      .from('companies').select('ticker,name,sector').eq('ticker', ticker).maybeSingle()
    const sector = self?.sector || null
    if (!sector) {
      return Response.json({ sector: null, peers: [] },
        { headers: { 'Cache-Control': 'public, s-maxage=300' } })
    }

    const { data: cos } = await supabase
      .from('companies').select('ticker,name').eq('sector', sector).limit(40)
    const nameOf = Object.fromEntries((cos || []).map(c => [c.ticker, c.name]))
    if (self?.name) nameOf[ticker] = self.name
    const tickers = Array.from(new Set([...(cos || []).map(c => c.ticker), ticker]))

    const { data: fin } = await supabase
      .from('company_financials').select('*').in('ticker', tickers)
    const byTicker = {}
    for (const r of (fin || [])) (byTicker[r.ticker] ||= []).push(r)

    let peers = []
    for (const t of tickers) {
      const rows = byTicker[t]
      if (!rows || !rows.length) continue
      const m = metrics(analyze(rows, null))
      if (!m) continue
      peers.push({ ticker: t, name: nameOf[t] || t, isSelf: t === ticker, ...m })
    }
    peers.sort((a, b) => (b.revenue || 0) - (a.revenue || 0))
    const selfPeer = peers.find(p => p.isSelf)
    peers = peers.slice(0, MAX_PEERS)
    if (selfPeer && !peers.some(p => p.isSelf)) peers = [selfPeer, ...peers.slice(0, MAX_PEERS - 1)]

    return Response.json(
      { sector, count: peers.length, peers },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600' } }
    )
  } catch {
    return Response.json({ sector: null, peers: [], error: 'peers_failed' })
  }
}
