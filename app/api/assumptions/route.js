// Assumptions API: filed history + official macro inputs -> model assumptions.
// Reads only. No AI. Loaded when the reader opens Analysis > Assumptions.
import { rateLimit, tooMany } from '../../../lib/rateLimit'
import { getSeed } from '../../../lib/seed'
import { analyze } from '../../../lib/research'
import { baseSymbol, sectorOf } from '../../../lib/sectors'
import { fromDb, livePrice, monthlyCloses, alignMonths } from '../../../lib/companyData'
import { buildAssumptions, pickSeries, betaFrom, chooseBeta } from '../../../lib/assumptions'
import { MACRO, staleInputs } from '../../../lib/macroInputs'
import { inputsFor, INDUSTRY_BETA } from '../../../lib/companyInputs'

export const dynamic = 'force-dynamic'
const INDEX = { sym: '^CRSLDX', name: 'Nifty 500' }

export async function GET(req) {
  const rl = rateLimit(req, { limit: 30, windowMs: 60_000, key: 'assumptions' })
  if (!rl.ok) return tooMany(rl.retryAfter)
  const ticker = baseSymbol(new URL(req.url).searchParams.get('ticker') || '')
  if (!ticker || !/^[A-Z0-9&.\-]{1,20}$/.test(ticker)) return Response.json({ error: 'Invalid ticker.' }, { status: 400 })

  let { company, rows } = await fromDb(ticker)
  if (!rows.length) { const s = getSeed(ticker); if (s) { company = company || s.company; rows = s.rows } }
  if (!rows.length) return Response.json({ error: 'No filed statements for this company yet.' }, { status: 404 })

  const sym = `${company?.nse_symbol || ticker}.NS`
  const [price, stock, index] = await Promise.all([livePrice(sym), monthlyCloses(sym), monthlyCloses(INDEX.sym)])
  const analysis = analyze(rows, price)
  const { basis, annual, note } = pickSeries(analysis)
  const latest = annual[annual.length - 1]
  const beta = chooseBeta(betaFrom(...alignMonths(stock, index)), INDUSTRY_BETA[company?.sector || sectorOf(ticker)], INDEX.name)
  const today = new Date().toISOString().slice(0, 10)
  const out = buildAssumptions({
    annual, macro: MACRO, today, marketCap: analysis.valuation?.marketCap ?? null,
    inputs: { ...inputsFor(ticker, basis, latest?.fiscal_label || 'FY00'), ...(beta ? { beta } : {}) },
    filing: { label: `${company?.name || ticker} filings, ${basis}`, url: latest?.source_url || null },
  })
  return Response.json({ ticker, basis, asOf: latest?.fiscal_label || null, today, ...out, growth: undefined,
    warnings: [...(note ? [note] : []), ...out.warnings, ...staleInputs(MACRO, today)] },
    { headers: { 'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400' } })
}
