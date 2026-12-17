// ============================================================================
// Deep-research report MODEL — turns the output of analyze() (lib/research.js)
// into the structured 11-section equity-research report FinanceDigest renders
// per company ("understand the company without opening the annual report").
//
// CRITICAL CONTRACT:
//   • This module produces NO numbers of its own — it only arranges, labels and
//     tone-codes figures that research.js already computed from filed data.
//   • Every quantitative claim is derived from primary-source statements.
//   • Sections that need data we don't yet source (business narrative, peers,
//     industry, guidance history, governance) are returned as GATED gap cards
//     that say plainly what's missing and which source will fill it — never
//     fabricated, never guessed. An LLM prose layer may later ELABORATE on these
//     numbers, but must never invent a figure or fill a gated section from thin
//     air.
//
// Pure, null-safe. Missing inputs degrade to `null` → the renderer shows "—".
// ============================================================================

const n = (x) => (typeof x === 'number' && isFinite(x) ? x : null)

// tone: 'good' | 'ok' | 'bad' | 'neutral' — drives colour coding in the UI.
function toneBy(v, goodCut, okCut, dir = 'high') {
  if (v == null) return 'neutral'
  if (dir === 'high') return v >= goodCut ? 'good' : v >= okCut ? 'ok' : 'bad'
  return v <= goodCut ? 'good' : v <= okCut ? 'ok' : 'bad' // 'low' is better
}

// A labelled metric for a dashboard tile or a detail row.
const metric = (label, value, unit, tone = 'neutral', badge = 'derived', note = null) =>
  ({ label, value: n(value), unit, tone, badge, note })

// ----------------------------------------------------------------------------
export function buildReportModel({ company, rows, price, analysis, asOf, source }) {
  const basisUsed = analysis?.basisUsed || 'standalone'
  const series = analysis?.[basisUsed] || { annual: [], quarterly: [] }
  const annual = series.annual || []
  // snapshot = latest annual row WITH a balance sheet; P&L-only tail years (FY25/26) must
  // not null out balance-sheet metrics. Growth/trends still use the full series.
  const latest = [...annual].reverse().find(r => r.balance_sheet) || annual[annual.length - 1] || null
  const d = latest?.d || {}
  const g = analysis?.growth || {}
  const sc = analysis?.scorecard || { overall: null, confidence: 'none', pillars: [] }
  const val = analysis?.valuation || null
  const flags = analysis?.redFlags || []
  const name = company?.name || company?.ticker || 'Company'
  const ticker = company?.ticker || ''
  const sector = company?.sector || null
  const hasBS = !!latest?.balance_sheet
  const hasCF = !!latest?.cash_flow
  const years = g.years || annual.length

  // Banks get an entirely different report (deposits≠debt; NIM/ROA/asset quality).
  if (d.is_bank) return buildBankReportModel({ company, price, analysis, asOf, source, series, annual, latest, d, g, sc, val, flags, name, ticker, sector, hasBS, hasCF, years, basisUsed })

  // -- classifications (strictly from computed signals) ----------------------
  const revCagr = g.rev_cagr_5 ?? g.rev_cagr_3
  const growthClass =
    revCagr == null ? { label: 'Not enough history', tone: 'neutral', basis: `${years} yr(s) of data` }
    : revCagr >= 15 ? { label: 'High growth', tone: 'good', basis: `Revenue ${revCagr}% CAGR` }
    : revCagr >= 6  ? { label: 'Moderate growth', tone: 'ok', basis: `Revenue ${revCagr}% CAGR` }
    :                 { label: 'Low growth', tone: 'bad', basis: `Revenue ${revCagr}% CAGR` }

  // financial strength: net-cash / leverage + cash conversion + interest cover
  let fsScore = 0, fsN = 0
  const addFs = (ok) => { if (ok != null) { fsScore += ok ? 1 : 0; fsN++ } }
  if (d.net_cash != null) addFs(d.net_cash > 0)
  if (d.de != null) addFs(d.de < 0.5)
  if (d.cash_conv != null) addFs(d.cash_conv >= 70)
  if (d.interest_cover != null) addFs(d.interest_cover >= 5)
  if (d.current_ratio != null) addFs(d.current_ratio >= 1.3)
  const fsRatio = fsN ? fsScore / fsN : null
  const financialClass =
    !hasBS ? { label: 'Not assessed', tone: 'neutral', basis: 'Balance sheet not yet sourced' }
    : fsRatio == null ? { label: 'Not assessed', tone: 'neutral', basis: 'Insufficient data' }
    : fsRatio >= 0.75 ? { label: 'Financially strong', tone: 'good', basis: strengthBasis(d) }
    : fsRatio >= 0.45 ? { label: 'Financially average', tone: 'ok', basis: strengthBasis(d) }
    :                   { label: 'Financially weak', tone: 'bad', basis: strengthBasis(d) }

  // risk: red-flag severity + leverage
  const hasRisk = flags.some(f => f.sev === 'risk')
  const watchN = flags.filter(f => f.sev === 'watch').length
  const riskClass =
    hasRisk || (d.de != null && d.de > 1.5) ? { label: 'High risk', tone: 'bad', basis: `${flags.length} flag(s), D/E ${d.de ?? '—'}` }
    : watchN >= 2 ? { label: 'Moderate risk', tone: 'ok', basis: `${watchN} watch item(s)` }
    : (hasBS && hasCF && flags.length === 0) ? { label: 'Low risk', tone: 'good', basis: 'No arithmetic red flags' }
    : { label: 'Moderate risk', tone: 'ok', basis: flags.length ? `${flags.length} flag(s)` : 'Limited data' }

  // moat / competitive advantage is qualitative → GATED, never guessed.
  const moatClass = { label: 'Requires sourcing', tone: 'neutral', basis: 'Needs business & industry disclosures' }

  // -- executive summary -----------------------------------------------------
  const verdictBits = [financialClass.label, growthClass.label].filter(x => x !== 'Not assessed').map(x => x.toLowerCase())
  const verdictLine = latest
    ? `${name} screens as a ${verdictBits.join(', ')} business with ${riskClass.label.toLowerCase()}, on ${basisUsed} ${years}-year primary-source financials${financialClass.label === 'Not assessed' ? ' (financial strength pending its balance sheet)' : ''}.`
    : `No filed financials available for ${name} yet.`
  const scoreLine = sc.overall != null
    ? `FinanceDigest quality score ${sc.overall}/10 · ${sc.confidence} confidence (${sc.scoredCount || 0} of 5 pillars scored).`
    : 'Not enough data to score.'

  const execBullets = []
  if (g.rev_cagr_5 != null) execBullets.push(`Revenue compounded ${g.rev_cagr_5}% a year over 5 years${g.pat_cagr_5 != null ? `; profit ${g.pat_cagr_5}%` : ''}.`)
  else if (g.rev_yoy != null) execBullets.push(`Revenue grew ${g.rev_yoy}% in the latest year.`)
  if (d.roce_pct != null) execBullets.push(`Returns on capital are ${qual(d.roce_pct, 25, 12)} — ROCE ${d.roce_pct}%, net margin ${d.npm_pct ?? '—'}%.`)
  if (d.cash_conv != null) execBullets.push(`${d.cash_conv}% of reported profit converted into operating cash — ${qual(d.cash_conv, 85, 60)} cash backing.`)
  if (d.net_cash != null) execBullets.push(d.net_cash > 0 ? `Net cash of ₹${Math.round(d.net_cash).toLocaleString('en-IN')} cr — no solvency risk.` : `Net debt of ₹${Math.round(-d.net_cash).toLocaleString('en-IN')} cr.`)
  if (val?.pe != null) execBullets.push(`At ₹${price?.price}, trades at ${val.pe}× trailing earnings${val.pb ? `, ${val.pb}× book` : ''}.`)

  const execGaps = gapList({ hasBS, hasCF, flags })
  // Honest staleness note: headline basis may lag the latest filed (standalone) year.
  const fyNum = (l) => { const m = /FY\s*'?(\d{2,4})/.exec(l || ''); if (!m) return 0; const y = +m[1]; return y < 100 ? 2000 + y : y }
  const stdA = analysis?.standalone?.annual || []
  const stdLatest = stdA.length ? stdA[stdA.length - 1].fiscal_label : null
  if (stdLatest && latest?.fiscal_label && fyNum(stdLatest) > fyNum(latest.fiscal_label))
    execGaps.unshift(`Headline figures are ${basisUsed} through ${latest.fiscal_label}; later years (through ${stdLatest}, standalone P&L filed) await the integrated-XBRL parser — not shown rather than mixed in.`)
  const scc = shareCountCaveat(annual, latest); if (scc) execGaps.push(scc)

  // -- financial dashboard tiles --------------------------------------------
  const tiles = [
    metric('Revenue (latest)', d.revenue, '₹cr', 'neutral', 'reported'),
    metric('Revenue CAGR 5y', g.rev_cagr_5, '%', toneBy(g.rev_cagr_5, 15, 6), 'derived'),
    metric('Net margin', d.npm_pct, '%', toneBy(d.npm_pct, 15, 8), 'derived'),
    metric('ROCE', d.roce_pct, '%', toneBy(d.roce_pct, 25, 12), 'derived'),
    metric('ROE', d.roe_pct, '%', toneBy(d.roe_pct, 18, 12), 'derived'),
    metric('Debt / equity', d.de, '×', toneBy(d.de, 0.3, 1, 'low'), 'derived'),
    metric('Cash conversion', d.cash_conv, '%', toneBy(d.cash_conv, 85, 60), 'derived'),
    metric('Free cash flow', d.fcf, '₹cr', toneBy(d.fcf, 1, 0), 'derived'),
  ]

  // -- detailed sections -----------------------------------------------------
  const sections = {
    revenue: section('Revenue', [
      metric('Latest revenue', d.revenue, '₹cr', 'neutral', 'reported'),
      metric('YoY growth', g.rev_yoy, '%', toneBy(g.rev_yoy, 12, 4), 'derived'),
      metric('3-yr CAGR', g.rev_cagr_3, '%', toneBy(g.rev_cagr_3, 15, 6), 'derived'),
      metric('5-yr CAGR', g.rev_cagr_5, '%', toneBy(g.rev_cagr_5, 15, 6), 'derived'),
      metric('Revenue / cash check', d.ocf_margin, '% OCF margin', 'neutral', 'derived', 'Is revenue turning into cash?'),
    ], revenueTakeaways(g, d), series, 'revenue'),

    profitability: section('Profitability', [
      metric('Gross margin', d.gross_margin, '%', toneBy(d.gross_margin, 40, 20), 'derived'),
      metric('EBITDA margin', d.opm_pct, '%', toneBy(d.opm_pct, 20, 12), 'derived'),
      metric('EBIT margin', d.ebit_margin, '%', toneBy(d.ebit_margin, 18, 10), 'derived'),
      metric('Net margin', d.npm_pct, '%', toneBy(d.npm_pct, 15, 8), 'derived'),
      metric('ROCE', d.roce_pct, '%', toneBy(d.roce_pct, 25, 12), 'derived'),
      metric('ROE', d.roe_pct, '%', toneBy(d.roe_pct, 18, 12), 'derived'),
      metric('ROA', d.roa_pct, '%', toneBy(d.roa_pct, 12, 6), 'derived'),
    ], profitTakeaways(d, annual), series, 'opm_pct'),

    balanceSheet: hasBS ? section('Balance sheet', [
      metric('Total assets', get(latest, 'balance_sheet', 'total_assets'), '₹cr', 'neutral', 'reported'),
      metric('Total equity', d.equity, '₹cr', 'neutral', 'reported'),
      metric('Total debt', d.debt, '₹cr', toneBy(d.debt, 0, 1, 'low'), 'derived'),
      metric('Net cash / (debt)', d.net_cash, '₹cr', toneBy(d.net_cash, 1, 0), 'derived', 'cash + current investments − debt'),
      metric('Cash & investments', d.cash_inv, '₹cr', 'neutral', 'derived', 'incl. non-current'),
      metric('Debt / equity', d.de, '×', toneBy(d.de, 0.3, 1, 'low'), 'derived'),
      metric('Interest cover', d.interest_cover, '×', toneBy(d.interest_cover, 8, 3), 'derived'),
      metric('Current ratio', d.current_ratio, '×', toneBy(d.current_ratio, 1.5, 1), 'derived'),
    ], bsTakeaways(d), series, 'equity')
      : gated('Balance sheet', 'The balance sheet for this company is not yet in our store.', 'BSE Ind-AS XBRL (Layer 2) — standalone + consolidated.'),

    cashFlow: hasCF ? section('Cash flow', [
      metric('Operating cash flow', d.cfo, '₹cr', toneBy(d.cfo, 1, 0), 'reported'),
      metric('CFO / net profit', d.cash_conv, '%', toneBy(d.cash_conv, 85, 60), 'derived', 'Cash quality — profit backed by cash?'),
      metric('Capex', get(latest, 'cash_flow', 'capex'), '₹cr', 'neutral', 'reported'),
      metric('Free cash flow', d.fcf, '₹cr', toneBy(d.fcf, 1, 0), 'derived'),
      metric('FCF margin', d.fcf_margin, '%', toneBy(d.fcf_margin, 12, 5), 'derived'),
      metric('Capex / revenue', d.capex_rev, '%', 'neutral', 'derived'),
    ], cfTakeaways(d), series, 'cfo')
      : gated('Cash flow', 'The cash-flow statement is not yet in our store.', 'BSE Ind-AS XBRL (Layer 2).'),

    workingCapital: hasBS ? section('Working capital', [
      metric('Debtor days', d.debtor_days, 'days', toneBy(d.debtor_days, 45, 90, 'low'), 'derived'),
      metric('Inventory days', null, 'days', 'neutral', 'derived', 'Balance-sheet inventory line not yet parsed'),
      metric('Creditor days', d.payable_days, 'days', 'neutral', 'derived'),
      metric('Cash conversion cycle', d.ccc, 'days', toneBy(d.ccc, 30, 75, 'low'), 'derived'),
      metric('Working-capital days', d.wc_days, 'days', 'neutral', 'derived'),
    ], wcTakeaways(d), series, 'debtor_days')
      : gated('Working capital', 'Needs the balance sheet.', 'BSE Ind-AS XBRL (Layer 2).'),
  }

  // -- valuation -------------------------------------------------------------
  const valuation = val ? {
    kind: 'section',
    title: 'Valuation',
    metrics: [
      metric('Price', price?.price, '₹', 'neutral', 'live'),
      metric('P / E (trailing)', val.pe, '×', 'neutral', 'derived'),
      metric('P / B', val.pb, '×', 'neutral', 'derived'),
      metric('EV / EBITDA', val.evEbitda, '×', 'neutral', 'derived'),
      metric('P / S', val.ps, '×', 'neutral', 'derived'),
      metric('Earnings yield', val.earningsYield, '%', 'neutral', 'derived'),
      metric('FCF yield', val.fcfYield, '%', toneBy(val.fcfYield, 5, 2), 'derived'),
      metric('Market cap', val.marketCap, '₹cr', 'neutral', 'derived'),
    ],
    note: val.note,
    gaps: ['Valuation vs peers and vs the stock’s own history is not shown — that needs a peer set and a historical-multiple series (roadmap). A low multiple alone does not mean cheap.'],
  } : gated('Valuation', 'Needs a live price and filed EPS.', 'Yahoo price feed + filed EPS.')

  // -- 5–10 year history table ----------------------------------------------
  const historyTable = buildHistory(annual)

  // -- SWOT (S/W grounded in numbers; O/T largely gated) ---------------------
  const swot = buildSwot(d, g, flags, { hasBS, hasCF })

  // -- gated qualitative sections -------------------------------------------
  const gatedSections = {
    business: gated('Business overview',
      `What ${name} does, its segments and revenue split, customers and geography.`,
      'Annual-report MD&A (PDF) + segment XBRL. ' + (sector ? `Sector on file: ${sector}.` : '')),
    governance: gated('Management & governance',
      'Promoter holding & pledge, related-party transactions, auditor qualifications, remuneration.',
      'BSE XBRL — shareholding (SHP), related-party (RPT), board outcomes (Reg30). Next data layer.'),
    industry: gated('Industry & competitive position',
      'Competitors, market share, pricing power, barriers to entry.',
      'No structured primary source — requires curated industry data. High hallucination risk; kept empty until sourced.'),
    growthOpps: gated('Growth opportunities',
      'Capacity expansion, new products, geographies, M&A, policy tailwinds.',
      'Annual-report & investor-presentation narrative (PDF).'),
    guidance: gated('Guidance vs delivery',
      'Management’s past targets vs what was actually delivered.',
      'Concall transcripts & guidance history. Not in filings in structured form.'),
  }

  return {
    meta: {
      ticker, name, sector, basisUsed, asOf: latest?.fiscal_label || asOf || null,
      years, source: source || null,
      price: price ? { value: price.price, changePct: price.changePct, currency: price.currency } : null,
      generatedAt: new Date().toISOString(),
      coverage: { pnl: !!latest, balanceSheet: hasBS, cashFlow: hasCF, consolidated: (analysis?.consolidated?.annual?.length || 0) > 0 },
    },
    execSummary: { verdictLine, scoreLine, bullets: execBullets, gaps: execGaps },
    classifications: { financialStrength: financialClass, growth: growthClass, moat: moatClass, risk: riskClass },
    dashboard: { tiles, scorecard: sc },
    sections,
    redFlags: flags,
    valuation,
    historyTable,
    swot,
    gatedSections,
  }
}

// ---- helpers ----------------------------------------------------------------
function get(row, stmt, key) { const v = row?.[stmt]?.[key]; return typeof v === 'number' && isFinite(v) ? v : null }
function qual(v, good, ok) { return v == null ? 'unknown' : v >= good ? 'excellent' : v >= ok ? 'healthy' : 'weak' }

function strengthBasis(d) {
  const bits = []
  if (d.net_cash != null) bits.push(d.net_cash > 0 ? 'net cash' : 'net debt')
  if (d.de != null) bits.push(`D/E ${d.de}`)
  if (d.cash_conv != null) bits.push(`${d.cash_conv}% cash conversion`)
  return bits.join(' · ') || 'from balance sheet'
}

function section(title, metrics, takeaways, series, chartKey) {
  return { kind: 'section', title, metrics, takeaways, chart: buildChart(series, chartKey) }
}
function gated(title, missing, sourceLine) {
  return { kind: 'gated', title, missing, sourceLine }
}

// chart: pull a per-year series of one derived (or raw revenue) value.
function buildChart(series, key) {
  const annual = series?.annual || []
  if (annual.length < 2) return null
  const pts = annual.map(a => ({
    label: a.fiscal_label || (a.period_end || '').slice(0, 4),
    value: key === 'revenue' ? (a.d?.revenue ?? null)
         : key === 'cfo' ? (a.d?.cfo ?? null)
         : (a.d?.[key] ?? null),
  })).filter(p => p.value != null)
  if (pts.length < 2) return null
  return { key, points: pts }
}

function revenueTakeaways(g, d) {
  const t = []
  if (g.rev_cagr_5 != null && g.pat_cagr_5 != null)
    t.push(g.pat_cagr_5 >= g.rev_cagr_5 ? `Profit (${g.pat_cagr_5}%) compounded at least as fast as revenue (${g.rev_cagr_5}%) over 5 years — operating leverage is intact.` : `Profit (${g.pat_cagr_5}%) grew slower than revenue (${g.rev_cagr_5}%) over 5 years — margins have given ground.`)
  if (d.ocf_margin != null && d.npm_pct != null)
    t.push(`Operating cash flow is ${d.ocf_margin}% of revenue vs a ${d.npm_pct}% net margin — a quick check that sales become cash, not just receivables.`)
  return t
}
function profitTakeaways(d, annual) {
  const t = []
  if (d.roce_pct != null) t.push(`ROCE of ${d.roce_pct}% measures how much operating profit the business earns on every rupee of capital (equity + debt). ${d.roce_pct >= 25 ? 'Above ~25% marks a genuinely high-quality, capital-light business.' : d.roce_pct >= 12 ? 'Around the cost of capital — acceptable but not exceptional.' : 'Below the cost of capital — the business is struggling to create value.'}`)
  if (d.roe_pct != null && d.roce_pct != null && d.roe_pct > d.roce_pct + 3) t.push(`ROE (${d.roe_pct}%) sits above ROCE (${d.roce_pct}%) — leverage is amplifying equity returns; check it is not masking thin operating returns.`)
  const opms = (annual || []).map(a => a.d?.opm_pct).filter(x => x != null)
  if (opms.length >= 3) { const lo = Math.min(...opms), hi = Math.max(...opms); t.push(`EBITDA margin has ranged ${lo}–${hi}% across ${opms.length} years — ${hi - lo <= 3 ? 'remarkably stable, a sign of pricing power.' : 'variable, so margins are cyclical or under pressure.'}`) }
  return t
}
function bsTakeaways(d) {
  const t = []
  if (d.net_cash != null) t.push(d.net_cash > 0 ? `Net cash of ₹${Math.round(d.net_cash).toLocaleString('en-IN')} cr (cash + liquid investments, after debt)${d.cash_inv != null ? `, and ₹${Math.round(d.cash_inv).toLocaleString('en-IN')} cr of cash & total investments` : ''} — a fortress balance sheet that can self-fund growth and withstand shocks.` : `Net debt of ₹${Math.round(-d.net_cash).toLocaleString('en-IN')} cr (debt beyond cash + liquid investments); debt/equity ${d.de ?? '—'}.`)
  if (d.interest_cover != null) t.push(`Operating profit covers interest ${d.interest_cover}× — ${d.interest_cover >= 8 ? 'debt servicing is a non-issue.' : d.interest_cover >= 3 ? 'adequate but worth watching.' : 'thin; earnings shocks could strain repayments.'}`)
  if (d.current_ratio != null) t.push(`Current ratio ${d.current_ratio}× — short-term assets ${d.current_ratio >= 1.3 ? 'comfortably cover' : d.current_ratio >= 1 ? 'just cover' : 'do not cover'} short-term dues.`)
  return t
}
function cfTakeaways(d) {
  const t = []
  if (d.cash_conv != null) t.push(`Over the year, ₹${d.cash_conv} of operating cash came in for every ₹100 of reported net profit. ${d.cash_conv >= 85 ? 'Profits are fully cash-backed — the hallmark of clean accounting.' : d.cash_conv >= 60 ? 'Reasonable, though some profit is tied up in working capital.' : 'A gap this wide between profit and cash is a forensic warning sign — investigate receivables and one-offs.'}`)
  if (d.fcf != null) t.push(d.fcf > 0 ? `After capex, the business threw off ₹${Math.round(d.fcf).toLocaleString('en-IN')} cr of free cash — money genuinely available to owners.` : `Free cash flow was negative (₹${Math.round(d.fcf).toLocaleString('en-IN')} cr) — growth is consuming more cash than operations produce.`)
  return t
}
function wcTakeaways(d) {
  const t = []
  if (d.debtor_days != null) t.push(`Customers take about ${d.debtor_days} days to pay (debtor days). ${d.debtor_days <= 45 ? 'Fast collection — low risk of bad debts.' : d.debtor_days <= 90 ? 'Typical for B2B.' : 'Slow — watch for collection or channel-stuffing risk.'}`)
  if (d.ccc != null) t.push(`The cash conversion cycle is ${d.ccc} days — the gap between paying suppliers and collecting from customers. ${d.ccc <= 0 ? 'Negative: suppliers effectively fund the business.' : d.ccc <= 45 ? 'Tight working-capital needs.' : 'Capital is tied up in the operating cycle.'}`)
  return t
}

function gapList({ hasBS, hasCF, flags }) {
  const gaps = []
  if (!hasBS) gaps.push('Balance sheet not yet sourced for this company.')
  if (!hasCF) gaps.push('Cash-flow statement not yet sourced.')
  gaps.push('Business model, competitors, management guidance and governance are not yet sourced — see the roadmap cards below. We show "—" rather than guess.')
  return gaps
}

function buildHistory(annual) {
  const cols = [
    ['Revenue', r => r.d.revenue, '₹cr'],
    ['EBITDA', r => r.d.ebitda, '₹cr'],
    ['EBITDA %', r => r.d.opm_pct, '%'],
    ['EBIT', r => r.d.ebit, '₹cr'],
    ['Net profit', r => r.d.net_profit, '₹cr'],
    ['EPS', r => r.d.eps, '₹'],
    ['Total debt', r => r.d.debt, '₹cr'],
    ['Cash+inv', r => (r.balance_sheet ? (num(r.balance_sheet.cash) ?? 0) + (num(r.balance_sheet.current_investments) ?? 0) + (num(r.balance_sheet.noncurrent_investments) ?? 0) : null), '₹cr'],
    ['CFO', r => r.d.cfo, '₹cr'],
    ['FCF', r => r.d.fcf, '₹cr'],
    ['ROCE %', r => r.d.roce_pct, '%'],
    ['ROE %', r => r.d.roe_pct, '%'],
    ['Debtor days', r => r.d.debtor_days, 'd'],
  ]
  return {
    periods: annual.map(a => a.fiscal_label || (a.period_end || '').slice(0, 7)),
    rows: cols.map(([label, fn, unit]) => ({ label, unit, values: annual.map(a => { const v = fn(a); return typeof v === 'number' && isFinite(v) ? v : null }) })),
  }
  function num(x) { return typeof x === 'number' && isFinite(x) ? x : null }
}

function buildSwot(d, g, flags, { hasBS, hasCF }) {
  const S = [], W = [], O = [], T = []
  if (d.roce_pct != null && d.roce_pct >= 25) S.push(`Exceptional returns on capital (ROCE ${d.roce_pct}%).`)
  if (d.net_cash != null && d.net_cash > 0) S.push(`Net-cash balance sheet (₹${Math.round(d.net_cash).toLocaleString('en-IN')} cr).`)
  if (d.cash_conv != null && d.cash_conv >= 85) S.push(`Profits are fully cash-backed (${d.cash_conv}% conversion).`)
  if (g.rev_cagr_5 != null && g.rev_cagr_5 >= 15) S.push(`Strong revenue compounding (${g.rev_cagr_5}% 5-yr CAGR).`)
  if (d.npm_pct != null && d.npm_pct >= 15) S.push(`High net margin (${d.npm_pct}%).`)

  for (const f of flags) W.push(`${f.h}: ${f.w}`)
  if (g.rev_cagr_5 != null && g.pat_cagr_5 != null && g.pat_cagr_5 < g.rev_cagr_5 - 2)
    W.push(`Profit has compounded slower than revenue (${g.pat_cagr_5}% vs ${g.rev_cagr_5}% over 5 yrs) — margins have compressed.`)
  if (g.rev_cagr_5 != null && g.rev_cagr_5 < 6) W.push(`Sluggish growth (${g.rev_cagr_5}% 5-yr revenue CAGR).`)
  if (d.cash_conv != null && d.cash_conv < 60) W.push(`Weak cash conversion (${d.cash_conv}%).`)
  if (!hasBS) W.push('Balance sheet not yet sourced — financial-strength view incomplete.')

  O.push({ gated: true, text: 'Capacity/geography/product expansion & policy tailwinds — require annual-report and investor-presentation sourcing.' })
  T.push({ gated: true, text: 'Competitive intensity, customer concentration and regulation — require industry data not in the financials.' })
  if (d.opm_pct != null) { /* a data-driven threat if margins sliding handled via flags */ }

  return { strengths: S, weaknesses: W, opportunities: O, threats: T }
}

// ============================================================================
// BANK report (RBI-format) — same shapes the viewer renders, bank-flavoured.
// ============================================================================
function buildBankReportModel({ company, price, analysis, asOf, source, series, annual, latest, d, g, sc, val, flags, name, ticker, sector, hasBS, hasCF, years, basisUsed }) {
  const rc = g.rev_cagr_5 ?? g.rev_cagr_3
  const growthClass = rc == null ? { label: 'Not enough history', tone: 'neutral', basis: `${years} yr(s) of data` }
    : rc >= 16 ? { label: 'High growth', tone: 'good', basis: `Interest income ${rc}% CAGR` }
    : rc >= 10 ? { label: 'Moderate growth', tone: 'ok', basis: `Interest income ${rc}% CAGR` }
    : { label: 'Low growth', tone: 'bad', basis: `Interest income ${rc}% CAGR` }

  let s = 0, nn = 0; const add = (ok) => { if (ok != null) { s += ok ? 1 : 0; nn++ } }
  if (d.roa_pct != null) add(d.roa_pct >= 1.2)
  if (d.roe_pct != null) add(d.roe_pct >= 14)
  if (d.gnpa_pct != null) add(d.gnpa_pct <= 3)
  if (d.cost_income_pct != null) add(d.cost_income_pct <= 50)
  const r = nn ? s / nn : null
  const sBasis = [d.roa_pct != null ? `ROA ${d.roa_pct}%` : null, d.gnpa_pct != null ? `GNPA ${d.gnpa_pct}%` : (d.roe_pct != null ? `ROE ${d.roe_pct}%` : null)].filter(Boolean).join(' · ') || 'from bank metrics'
  const financialClass = !hasBS ? { label: 'Not assessed', tone: 'neutral', basis: 'Balance sheet not yet sourced' }
    : r == null ? { label: 'Not assessed', tone: 'neutral', basis: 'Insufficient data' }
    : r >= 0.75 ? { label: 'Financially strong', tone: 'good', basis: sBasis }
    : r >= 0.45 ? { label: 'Financially average', tone: 'ok', basis: sBasis }
    : { label: 'Financially weak', tone: 'bad', basis: sBasis }

  const hasRisk = flags.some(f => f.sev === 'risk'), watchN = flags.filter(f => f.sev === 'watch').length
  const riskClass = (hasRisk || (d.gnpa_pct != null && d.gnpa_pct > 5)) ? { label: 'High risk', tone: 'bad', basis: d.gnpa_pct != null ? `GNPA ${d.gnpa_pct}%` : `${flags.length} flag(s)` }
    : watchN >= 2 ? { label: 'Moderate risk', tone: 'ok', basis: `${watchN} watch item(s)` }
    : (hasBS && flags.length === 0) ? { label: 'Low risk', tone: 'good', basis: 'No red flags; sound metrics' }
    : { label: 'Moderate risk', tone: 'ok', basis: flags.length ? `${flags.length} flag(s)` : 'Limited data' }
  const moatClass = { label: 'Requires sourcing', tone: 'neutral', basis: 'Needs franchise / CASA / market-share data' }

  const bankAdj = [financialClass.label, growthClass.label].filter(x => x !== 'Not assessed').map(x => x.toLowerCase())
  const verdictLine = latest
    ? `${name} screens as a ${bankAdj.join(', ')} bank with ${riskClass.label.toLowerCase()}, on ${basisUsed} ${years}-year primary-source financials${financialClass.label === 'Not assessed' ? ' (financial strength pending its balance sheet)' : ''}.`
    : `No filed financials for ${name} yet.`
  const scoreLine = sc.overall != null ? `FinanceDigest quality score ${sc.overall}/10 · ${sc.confidence} confidence (${sc.scoredCount || 0} of 5 pillars scored).` : 'Not enough data to score.'

  const bullets = []
  if (g.rev_cagr_5 != null) bullets.push(`Interest income compounded ${g.rev_cagr_5}% a year over 5 years${g.pat_cagr_5 != null ? `; profit ${g.pat_cagr_5}%` : ''}.`)
  if (d.roa_pct != null) bullets.push(`Returns are ${qual(d.roa_pct, 1.6, 1)} — ROA ${d.roa_pct}%, ROE ${d.roe_pct ?? '—'}%.`)
  if (d.nii != null && d.total_assets != null) bullets.push(`Net interest margin ~${d.nim_pct}% (NII ₹${Math.round(d.nii).toLocaleString('en-IN')} cr on ₹${Math.round(d.total_assets).toLocaleString('en-IN')} cr of assets).`)
  if (d.gnpa_pct != null) bullets.push(`Gross NPAs at ${d.gnpa_pct}% of advances.`)
  else if (d.deposits != null && d.advances != null) bullets.push(`Deposits ₹${Math.round(d.deposits).toLocaleString('en-IN')} cr fund ₹${Math.round(d.advances).toLocaleString('en-IN')} cr of advances (credit-deposit ${d.cd_ratio != null ? Math.round(d.cd_ratio * 100) + '%' : '—'}).`)
  if (val?.pe != null) bullets.push(`At ₹${price?.price}, trades at ${val.pe}× trailing earnings${val.pb ? `, ${val.pb}× book` : ''}.`)

  const gaps = []
  if (!hasBS) gaps.push('Balance sheet not yet sourced.')
  if (d.gnpa_pct == null) gaps.push('Asset-quality ratios (GNPA/NNPA) were not in the filing parsed — shown as "—", never estimated.')
  gaps.push('CASA mix, capital adequacy (CRAR), business model, management and competitors are not yet sourced — see the roadmap cards. We show "—" rather than guess.')
  const fyNum = (l) => { const m = /FY\s*'?(\d{2,4})/.exec(l || ''); if (!m) return 0; const y = +m[1]; return y < 100 ? 2000 + y : y }
  const stdA = analysis?.standalone?.annual || []
  const stdLatest = stdA.length ? stdA[stdA.length - 1].fiscal_label : null
  if (stdLatest && latest?.fiscal_label && fyNum(stdLatest) > fyNum(latest.fiscal_label))
    gaps.unshift(`Headline snapshot (with balance sheet) is ${basisUsed} ${latest.fiscal_label}; P&L is filed through ${stdLatest} and shows in the trend charts.`)
  const sccBank = shareCountCaveat(annual, latest); if (sccBank) gaps.push(sccBank)

  const tiles = [
    metric('Total income', d.total_income, '₹cr', 'neutral', 'reported'),
    metric('Net interest income', d.nii, '₹cr', 'neutral', 'derived'),
    metric('NIM (approx)', d.nim_pct, '%', toneBy(d.nim_pct, 3.2, 2.5), 'derived'),
    metric('ROA', d.roa_pct, '%', toneBy(d.roa_pct, 1.5, 1), 'derived'),
    metric('ROE', d.roe_pct, '%', toneBy(d.roe_pct, 16, 12), 'derived'),
    metric('Gross NPA', d.gnpa_pct, '%', toneBy(d.gnpa_pct, 2, 4, 'low'), 'derived'),
    metric('Cost-to-income', d.cost_income_pct, '%', toneBy(d.cost_income_pct, 45, 55, 'low'), 'derived'),
    metric('Net profit', d.net_profit, '₹cr', 'neutral', 'reported'),
  ]

  const sections = {
    income: section('Income & margins', [
      metric('Interest earned', d.interest_earned, '₹cr', 'neutral', 'reported'),
      metric('Interest expended', d.interest_expended, '₹cr', 'neutral', 'reported'),
      metric('Net interest income', d.nii, '₹cr', 'neutral', 'derived'),
      metric('NIM (NII / assets, approx)', d.nim_pct, '%', toneBy(d.nim_pct, 3.2, 2.5), 'derived', 'earning-asset average not disclosed'),
      metric('Other income', d.other_income, '₹cr', 'neutral', 'reported'),
      metric('Cost-to-income', d.cost_income_pct, '%', toneBy(d.cost_income_pct, 45, 55, 'low'), 'derived'),
    ], bankIncomeTakeaways(d), series, 'nii'),
    returns: section('Profitability & returns', [
      metric('Operating profit (pre-provision)', d.ppop, '₹cr', 'neutral', 'reported'),
      metric('Provisions', d.provisions, '₹cr', toneBy(d.provisions, 0, 1, 'low'), 'reported'),
      metric('Net profit', d.net_profit, '₹cr', 'neutral', 'reported'),
      metric('ROA', d.roa_pct, '%', toneBy(d.roa_pct, 1.5, 1), 'derived'),
      metric('ROE', d.roe_pct, '%', toneBy(d.roe_pct, 16, 12), 'derived'),
      metric('Net margin (on total income)', d.npm_pct, '%', toneBy(d.npm_pct, 18, 10), 'derived'),
      metric('EPS', d.eps, '₹', 'neutral', 'reported'),
    ], bankReturnsTakeaways(d), series, 'roa_pct'),
    assetQuality: (d.gnpa_pct != null || d.nnpa_pct != null) ? section('Asset quality', [
      metric('Gross NPA', d.gnpa, '₹cr', 'neutral', 'reported'),
      metric('Net NPA', d.nnpa, '₹cr', 'neutral', 'reported'),
      metric('Gross NPA %', d.gnpa_pct, '%', toneBy(d.gnpa_pct, 2, 4, 'low'), 'derived'),
      metric('Net NPA %', d.nnpa_pct, '%', toneBy(d.nnpa_pct, 0.6, 1.2, 'low'), 'derived'),
      metric('Provisions / pre-prov profit', d.provisions_ppop, '%', toneBy(d.provisions_ppop, 15, 35, 'low'), 'derived'),
    ], bankAssetQualityTakeaways(d), series, 'gnpa_pct')
      : gated('Asset quality', 'Gross/net NPA ratios were not in the consolidated filing parsed.', 'BSE standalone bank results / investor presentation.'),
    balanceSheet: hasBS ? section('Balance sheet (bank)', [
      metric('Deposits', d.deposits, '₹cr', 'neutral', 'reported'),
      metric('Advances (loans)', d.advances, '₹cr', 'neutral', 'reported'),
      metric('Credit-deposit ratio', d.cd_ratio, '×', toneBy(d.cd_ratio, 0.9, 1.05, 'low'), 'derived'),
      metric('Investments', d.investments, '₹cr', 'neutral', 'reported'),
      metric('Total assets', d.total_assets, '₹cr', 'neutral', 'reported'),
      metric('Net worth (equity)', d.equity, '₹cr', 'neutral', 'reported'),
      metric('Borrowings (ex-deposits)', d.borrowings, '₹cr', 'neutral', 'reported'),
    ], bankBsTakeaways(d), series, 'advances')
      : gated('Balance sheet (bank)', 'Not yet sourced.', 'BSE Banking XBRL (Layer 2).'),
  }

  const valuation = val ? {
    kind: 'section', title: 'Valuation',
    metrics: [
      metric('Price', price?.price, '₹', 'neutral', 'live'),
      metric('P / E (trailing)', val.pe, '×', 'neutral', 'derived'),
      metric('P / B', val.pb, '×', 'neutral', 'derived'),
      metric('Earnings yield', val.earningsYield, '%', 'neutral', 'derived'),
      metric('Market cap', val.marketCap, '₹cr', 'neutral', 'derived'),
    ],
    note: val.note,
    gaps: ['For a bank, price-to-book against ROE is the key lens — but peer and own-history comparison needs a bank peer set (roadmap). EV/EBITDA is not meaningful for a bank and is omitted.'],
  } : gated('Valuation', 'Needs a live price and filed EPS.', 'Yahoo price feed + filed EPS.')

  return {
    meta: {
      ticker, name, sector, basisUsed, asOf: latest?.fiscal_label || asOf || null,
      years, source: source || null, kind: 'bank',
      price: price ? { value: price.price, changePct: price.changePct, currency: price.currency } : null,
      generatedAt: new Date().toISOString(),
      coverage: { pnl: !!latest, balanceSheet: hasBS, cashFlow: hasCF, consolidated: (analysis?.consolidated?.annual?.length || 0) > 0 },
    },
    execSummary: { verdictLine, scoreLine, bullets, gaps },
    classifications: { financialStrength: financialClass, growth: growthClass, moat: moatClass, risk: riskClass },
    dashboard: { tiles, scorecard: sc },
    sections,
    redFlags: flags,
    valuation,
    historyTable: buildBankHistory(annual),
    swot: buildBankSwot(d, g, flags, { hasBS }),
    gatedSections: {
      business: gated('Business overview', `What ${name} does, its franchise, deposit mix and loan book.`, 'Annual-report MD&A (PDF) + segment XBRL. ' + (sector ? `Sector on file: ${sector}.` : '')),
      governance: gated('Management & governance', 'Promoter/parent holding, related-party transactions, board, remuneration.', 'BSE XBRL — shareholding (SHP), related-party (RPT). Next data layer.'),
      franchise: gated('Franchise & capital', 'CASA ratio, capital adequacy (CRAR), branch & customer base, market share.', 'RBI/bank disclosures & investor presentation — not in the results XBRL.'),
      industry: gated('Industry & competitive position', 'Peer banks, market share, rate-cycle positioning.', 'Curated banking data — high hallucination risk; kept empty until sourced.'),
      guidance: gated('Guidance vs delivery', 'Management growth / margin / credit-cost guidance vs delivery.', 'Concall transcripts & guidance history.'),
    },
  }
}

function bankIncomeTakeaways(d) {
  const t = []
  if (d.nii != null && d.nim_pct != null) t.push(`Net interest income — what the bank earns on loans minus what it pays on deposits — is ₹${Math.round(d.nii).toLocaleString('en-IN')} cr, about ${d.nim_pct}% of assets. (Banks quote NIM on earning assets, so the true margin is a touch higher.)`)
  if (d.cost_income_pct != null) t.push(`Cost-to-income of ${d.cost_income_pct}% means that share of operating income goes to running the bank. ${d.cost_income_pct <= 45 ? 'Efficient.' : d.cost_income_pct <= 55 ? 'Reasonable.' : 'On the higher side — room to improve operating leverage.'}`)
  return t
}
function bankReturnsTakeaways(d) {
  const t = []
  if (d.roa_pct != null) t.push(`Return on assets of ${d.roa_pct}% is the cleanest gauge of a bank's profitability. ${d.roa_pct >= 1.5 ? 'Above ~1.5% marks a top-tier bank.' : d.roa_pct >= 1 ? 'Around 1% is healthy.' : 'Below 1% is sub-par.'}`)
  if (d.roe_pct != null) t.push(`ROE of ${d.roe_pct}% is the return earned on shareholders' net worth.`)
  if (d.provisions_ppop != null) t.push(`Provisions absorbed ${d.provisions_ppop}% of pre-provision operating profit — ${d.provisions_ppop <= 20 ? 'a light credit-cost year.' : d.provisions_ppop <= 40 ? 'a normal credit cost.' : 'a heavy credit-cost year, worth watching.'}`)
  return t
}
function bankAssetQualityTakeaways(d) {
  const t = []
  if (d.gnpa_pct != null) t.push(`Gross NPAs are ${d.gnpa_pct}% of advances — the slice of the loan book that has stopped performing. ${d.gnpa_pct <= 2 ? 'Very clean.' : d.gnpa_pct <= 4 ? 'Within comfort.' : 'Elevated — a drag on returns.'}`)
  if (d.nnpa_pct != null) t.push(`Net NPAs (after provisions) are ${d.nnpa_pct}% — what remains unprovided against. Lower is better.`)
  return t
}
function bankBsTakeaways(d) {
  const t = []
  if (d.cd_ratio != null) t.push(`The bank lends about ₹${Math.round(d.cd_ratio * 100)} for every ₹100 of deposits (credit-deposit ratio). ${d.cd_ratio <= 0.9 ? 'Comfortable funding headroom.' : d.cd_ratio <= 1.05 ? 'Fully lent — typical.' : 'Above 100% — leaning on borrowings beyond deposits.'}`)
  if (d.deposits != null && d.advances != null) t.push(`A ₹${Math.round(d.deposits).toLocaleString('en-IN')} cr deposit base funds a ₹${Math.round(d.advances).toLocaleString('en-IN')} cr loan book — the deposit franchise is a bank's core moat.`)
  return t
}
function buildBankHistory(annual) {
  const cols = [
    ['Total income', r => r.d.total_income, '₹cr'],
    ['Net int. income', r => r.d.nii, '₹cr'],
    ['Pre-prov profit', r => r.d.ppop, '₹cr'],
    ['Provisions', r => r.d.provisions, '₹cr'],
    ['Net profit', r => r.d.net_profit, '₹cr'],
    ['EPS', r => r.d.eps, '₹'],
    ['ROA %', r => r.d.roa_pct, '%'],
    ['ROE %', r => r.d.roe_pct, '%'],
    ['NIM %', r => r.d.nim_pct, '%'],
    ['GNPA %', r => r.d.gnpa_pct, '%'],
    ['Deposits', r => r.d.deposits, '₹cr'],
    ['Advances', r => r.d.advances, '₹cr'],
  ]
  return {
    periods: annual.map(a => a.fiscal_label || (a.period_end || '').slice(0, 7)),
    rows: cols.map(([label, fn, unit]) => ({ label, unit, values: annual.map(a => { const v = fn(a); return typeof v === 'number' && isFinite(v) ? v : null }) })),
  }
}
function buildBankSwot(d, g, flags, { hasBS }) {
  const S = [], W = [], O = [], T = []
  if (d.roa_pct != null && d.roa_pct >= 1.5) S.push(`Top-tier profitability (ROA ${d.roa_pct}%).`)
  if (d.gnpa_pct != null && d.gnpa_pct <= 2) S.push(`Very clean loan book (GNPA ${d.gnpa_pct}%).`)
  if (d.cost_income_pct != null && d.cost_income_pct <= 45) S.push(`Efficient (cost-to-income ${d.cost_income_pct}%).`)
  if (g.rev_cagr_5 != null && g.rev_cagr_5 >= 16) S.push(`Strong interest-income growth (${g.rev_cagr_5}% 5-yr CAGR).`)
  if (d.roe_pct != null && d.roe_pct >= 16) S.push(`High ROE (${d.roe_pct}%).`)
  for (const f of flags) W.push(`${f.h}: ${f.w}`)
  if (d.cost_income_pct != null && d.cost_income_pct > 55) W.push(`High cost-to-income (${d.cost_income_pct}%).`)
  if (!hasBS) W.push('Balance sheet not yet sourced.')
  O.push({ gated: true, text: 'Deposit-franchise growth, cross-sell, digital & geographic expansion — require disclosures beyond the results.' })
  T.push({ gated: true, text: 'Credit cycle, interest-rate moves, competition and regulation — require industry data not in the financials.' })
  return { strengths: S, weaknesses: W, opportunities: O, threats: T }
}

// Detect a bonus/split/merger between the snapshot year and the latest filed year
// (implied shares = net profit ÷ EPS). Without it, an EPS history like 87.9→48.4 reads
// as an earnings crash when it's really a 1:1 bonus. We disclose; we don't silently adjust.
function shareCountCaveat(annual, snap) {
  if (!annual?.length || !snap) return null
  const impl = a => (a?.d?.net_profit != null && a?.d?.eps) ? a.d.net_profit / a.d.eps : null
  const trueLatest = annual[annual.length - 1]
  const sCur = impl(trueLatest), sSnap = impl(snap)
  if (!sCur || !sSnap) return null
  const r = sCur / sSnap
  if (r < 1.25 && r > 0.8) return null
  const pc = Math.round((r - 1) * 100)
  return `Share count is ~${pc > 0 ? '+' : ''}${pc}% vs the ${snap.fiscal_label} snapshot (a bonus, split, merger or share issue) — so per-share history (EPS, book value) isn't directly comparable across that change, though totals (profit, income) are. P/E and P/B are computed on the current share count.`
}
