// Shared data access for the company, report and assumptions routes.
const UA = 'Mozilla/5.0 (compatible; FinanceDigest/1.0)'

// Live price via the same unauthenticated Yahoo chart source the app already uses.
export async function livePrice(sym) {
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
export async function fromDb(ticker) {
  try {
    const { supabase } = await import('./supabase')
    const [{ data: c }, { data: f }] = await Promise.all([
      supabase.from('companies').select('*').eq('ticker', ticker).maybeSingle(),
      supabase.from('company_financials').select('*').eq('ticker', ticker),
    ])
    return { company: c || null, rows: f || [] }
  } catch { return { company: null, rows: [] } }
}

// Month-end closes for the last 5 years as { 'YYYY-MM': close }, split-adjusted. {} on any failure.
export async function monthlyCloses(sym) {
  try {
    const r = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1mo&range=5y`, { cache: 'no-store', headers: { 'User-Agent': UA } })
    if (!r.ok) return {}
    const res = (await r.json())?.chart?.result?.[0]
    const c = res?.indicators?.adjclose?.[0]?.adjclose || res?.indicators?.quote?.[0]?.close || []
    const out = {}
    ;(res?.timestamp || []).forEach((t, i) => { if (c[i] > 0) out[new Date(t * 1000).toISOString().slice(0, 7)] = c[i] })
    return out
  } catch { return {} }
}
// Keep only months present in both series, oldest first, so returns line up.
export function alignMonths(a, b) {
  const m = Object.keys(a).filter((k) => b[k]).sort()
  return [m.map((k) => a[k]), m.map((k) => b[k])]
}
