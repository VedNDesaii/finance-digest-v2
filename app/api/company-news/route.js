// Company news API — processed_articles has no ticker tag, so we match recent
// articles by the company's name and ticker across title / headline / body.
// Reads only (public anon key, RLS public-read). Best-effort: returns [] on any
// miss rather than erroring the page.
import { rateLimit, tooMany } from '../../../lib/rateLimit'
import { baseSymbol } from '../../../lib/sectors'

export const dynamic = 'force-dynamic'

const SELECT = 'id,title,headline,investor_take,simplified_article,category,source,created_at,sentiment,image_url,coverage_count'
const sanitize = (s) => (s || '').replace(/[,%()*]/g, ' ').replace(/\s+/g, ' ').trim()
const WANT = 5
// Yahoo sector → this app's article category, for the sector fallback.
const SECTOR_CAT = {
  'Technology': 'technology-it', 'Financial Services': 'banking-finance', 'Energy': 'energy-oil',
  'Consumer Defensive': 'fmcg-consumer', 'Consumer Cyclical': 'auto-ev', 'Healthcare': 'pharma-health',
  'Basic Materials': 'metals-mining', 'Industrials': 'infrastructure', 'Utilities': 'energy-oil',
  'Real Estate': 'real-estate', 'Communication Services': 'telecom-media',
}

export async function GET(req) {
  const rl = rateLimit(req, { limit: 40, windowMs: 60_000, key: 'conews' })
  if (!rl.ok) return tooMany(rl.retryAfter)

  const { searchParams } = new URL(req.url)
  const ticker = baseSymbol(searchParams.get('ticker') || '')
  if (!ticker || !/^[A-Z0-9&.\-]{1,20}$/.test(ticker)) {
    return Response.json({ error: 'Invalid ticker.' }, { status: 400 })
  }
  let name = sanitize(searchParams.get('name') || '')

  try {
    const { supabase } = await import('../../../lib/supabase')
    let sector = null
    if (!name) {
      const { data: c } = await supabase.from('companies').select('name,sector').eq('ticker', ticker).maybeSingle()
      name = sanitize(c?.name || ''); sector = c?.sector || null
    } else {
      const { data: c } = await supabase.from('companies').select('sector').eq('ticker', ticker).maybeSingle()
      sector = c?.sector || null
    }

    // Build precise-ish search terms: the cleaned company name, a 2-word short
    // form for long names, and the ticker token.
    const clean = name.replace(/\s+(Limited|Ltd\.?|Corporation|Corp\.?|Company|Co\.?|Industries|Enterprises)\.?$/i, '').trim()
    const terms = []
    if (clean && clean.length >= 4) terms.push(clean)
    const words = clean.split(/\s+/)
    if (words.length > 2) terms.push(words.slice(0, 2).join(' '))

    const conds = []
    for (const t of terms) {
      conds.push(`title.ilike.%${t}%`, `headline.ilike.%${t}%`, `detailed_article.ilike.%${t}%`)
    }
    // ticker only in title/headline (body would over-match short tickers)
    conds.push(`title.ilike.%${ticker}%`, `headline.ilike.%${ticker}%`)

    const { data: hits } = await supabase
      .from('processed_articles').select(SELECT)
      .or(conds.join(',')).order('created_at', { ascending: false }).limit(WANT)
    const news = (hits || []).map(a => ({ ...a, _rel: 'company' }))

    // Fallback: the corpus is a small, macro-leaning feed, so most single stocks
    // have no direct coverage. Fill with recent news from the company's sector so
    // the section stays relevant (clearly tagged, not passed off as company news).
    const cat = SECTOR_CAT[sector]
    if (news.length < WANT && cat) {
      const have = new Set(news.map(a => a.id))
      const { data: sec } = await supabase
        .from('processed_articles').select(SELECT)
        .eq('category', cat).order('created_at', { ascending: false }).limit(WANT + 4)
      for (const a of (sec || [])) {
        if (news.length >= WANT) break
        if (!have.has(a.id)) { news.push({ ...a, _rel: 'sector' }); have.add(a.id) }
      }
    }

    return Response.json(
      { ticker, name, sector, companyMatches: (hits || []).length, news },
      { headers: { 'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900' } }
    )
  } catch {
    return Response.json({ ticker, news: [] })
  }
}
