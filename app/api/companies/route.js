// Company index API — the lightweight list (ticker + name) that powers the
// company search / autocomplete. Reads only the `companies` table from Supabase
// and returns a compact {t, n} array the client caches and filters locally.
import { rateLimit, tooMany } from '../../../lib/rateLimit'

export const dynamic = 'force-dynamic'

export async function GET(req) {
  const rl = rateLimit(req, { limit: 30, windowMs: 60_000, key: 'companies' })
  if (!rl.ok) return tooMany(rl.retryAfter)
  try {
    const { supabase } = await import('../../../lib/supabase')
    const { data, error } = await supabase.from('companies').select('ticker,name').order('name')
    if (error) throw error
    const companies = (data || [])
      .filter(c => c.ticker)
      .map(c => ({ t: c.ticker, n: c.name || c.ticker }))
    return Response.json(
      { companies },
      { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } }
    )
  } catch {
    // Never 500 the search — just return an empty index so the box degrades gracefully.
    return Response.json({ companies: [] }, { status: 200 })
  }
}
