// ============================================================================
// Assumptions engine: turns filed history + official macro inputs into the
// starting assumptions of a financial model, each with its maths, reason,
// range and sources.
//
// PURE functions only (no I/O, no AI). Same contract as lib/research.js:
//   - a driver whose inputs were not filed is returned with value: null
//   - nothing is zero-filled, guessed or written by a language model
//   - every row carries `math` (the actual numbers used) and `sources`
// Percentages are in % points (7.2 means 7.2%). Statement values are Rs crore.
// ============================================================================

const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null)
const r = (x, d = 2) => (x == null ? null : +x.toFixed(d))
const div = (a, b) => (a == null || b == null || b === 0 ? null : a / b)
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null)
const median = (a) => {
  if (!a.length) return null
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}
const f = (x, d = 1) => (x == null ? '—' : x.toFixed(d))
const cr = (x) => (x == null ? '—' : Math.round(x).toLocaleString('en-IN'))
const years = (a, b) => (new Date(b) - new Date(a)) / (365.25 * 864e5)

export const RULES = {
  minYears: 3,          // fewer filed years than this: show history, no default
  growthCap: 25,        // no fade starts above 25% a year
  longHorizonAbove: 15, // growth above 15%: forecast 10 years, otherwise 5
  breakYoY: 60,         // a year above +60% or below -40% is a structural break
  breakYoYDown: -40,
  trendTol: 1,          // % points: a 3-year one-way move bigger than this is a trend
  taxFloor: 15, taxCeil: 35,
}

// Plain-language reason shown under each row. Fixed text, written once.
export const WHY = {
  rev_growth_history: 'No company guidance is on file for these figures, so the median of three growth rates is used. One unusual year cannot set the number.',
  rev_growth_guidance: 'Management can see its order book, so its own guidance is the best guide to the first year. Later years fade because competition and size slow every company down.',
  ebit_margin: 'Guidance is used if the company gives it. Otherwise the 3-year average smooths out one good or bad year.',
  material_pct: 'Material cost moves with sales. The average avoids building in one year of unusual input prices.',
  employee_pct: 'Staff cost follows the size of the business, so it is set as a share of revenue.',
  dep_pct: 'Assets wear out at a steady pace. For a detailed model, replace this with an asset schedule.',
  other_pct: 'This is the balancing line, so the costs and the margin always add up to 100% of revenue.',
  capex_pct: 'Capex is uneven from year to year, so the average is used and never the latest year alone.',
  dso: 'How long customers take to pay. A company-specific habit that changes slowly.',
  dio: 'How long stock sits before it is sold. It decides how much cash growth ties up.',
  dpo: 'How long the company takes to pay suppliers. Salaries and depreciation are left out because they are not owed to suppliers.',
  other_income_yield: 'Capped at the government bond yield, because one-off gains inside other income rarely repeat.',
  payout: 'Boards try to keep dividends steady, so past payout is a fair guide.',
  shares: 'No new shares or buybacks are assumed unless the company has announced them.',
  tax_rate: 'Tax breaks and one-off credits run out, so the rate moves from the recent average to the statutory rate.',
  rf: 'The G-sec yield includes a small premium for the risk that India defaults. The India equity premium already covers that risk, so it is removed here.',
  erp: 'The extra return investors want for holding Indian shares instead of a risk-free bond.',
  beta: 'How strongly the share price moves with the market. Above 1 means it swings more than the market.',
  ke: 'The return shareholders need for taking this risk.',
  kd: 'What the company would pay to borrow in rupees today, so it cannot be lower than the cheapest bank lending rate.',
  wacc: 'The blended cost of money, weighted by market values because investors price the company at market value.',
  terminal_g: 'No company can outgrow the economy forever, so the long-run rate stays below the risk-free rate.',
  terminal_reinvest: 'Growth has to be paid for. High returns attract rivals, so the long-run return sits halfway between today and WACC.',
  loan_growth: 'Loans are what a bank earns on, so loan growth replaces revenue growth.',
  nim: 'The gap between what the bank earns on assets and pays on deposits. It moves with RBI rates.',
  cost_income: 'Shows how much of each rupee of income goes on running the bank.',
  credit_cost: 'Money set aside for bad loans. The average covers good and bad years.',
}

// ---- history helpers --------------------------------------------------------
const pull = (annual, fn) => annual
  .map((y) => ({ fy: y.fiscal_label, end: y.period_end, v: num(fn(y)) }))
  .filter((p) => p.v != null)

// Annualised growth between two filed years, using real dates so a missing year
// in the database cannot distort the rate.
export function cagrByDate(p0, p1) {
  const n = Math.round(years(p0.end, p1.end))
  if (n <= 0 || p0.v <= 0 || p1.v <= 0) return null
  return { n, g: (Math.pow(p1.v / p0.v, 1 / n) - 1) * 100 }
}

// Ratio rule: average of the last 3 filed years. If the 3 years moved one way by
// more than `tol` points, use the latest year: accept the new level, but do not
// extrapolate the trend.
export function pickRatio(h, tol = RULES.trendTol) {
  if (!h.length) return null
  const last = h.slice(-3).map((p) => p.v)
  const up = last.length === 3 && last[0] < last[1] && last[1] < last[2]
  const dn = last.length === 3 && last[0] > last[1] && last[1] > last[2]
  const trending = (up || dn) && Math.abs(last[2] - last[0]) > tol
  const all = h.slice(-5).map((p) => p.v)
  return {
    value: trending ? last[last.length - 1] : mean(last),
    method: trending ? 'latest year (3-year trend, not extrapolated)' : `average of last ${last.length} filed years`,
    low: Math.min(...all), high: Math.max(...all),
  }
}

export const confidenceOf = (nYears, hasGuidance) =>
  nYears >= 5 && hasGuidance ? 'high' : nYears >= 3 ? 'medium' : 'low'

// ---- revenue growth ---------------------------------------------------------
export function growthAnchors(h) {
  if (h.length < 2) return { anchors: [], breaks: [] }
  const last = h[h.length - 1]
  const at = (n) => h.find((p) => Math.round(years(p.end, last.end)) === n)
  const out = []
  const add = (label, p) => { const c = p && cagrByDate(p, last); if (c) out.push({ label, from: p, to: last, ...c }) }
  add('Latest year', at(1))
  add('3-year CAGR', at(3))
  const long = at(5) || at(4)
  if (long) add(`${Math.round(years(long.end, last.end))}-year CAGR`, long)
  const breaks = []
  for (let i = 1; i < h.length; i++) {
    const y = (h[i].v / h[i - 1].v - 1) * 100
    if (y > RULES.breakYoY || y < RULES.breakYoYDown) breaks.push({ fy: h[i].fy, y })
  }
  return { anchors: out, breaks }
}

// guidance: { low, high, basis: 'inr' | 'cc', fxNow, fxBase }
// cc = constant currency. Reported rupee growth = (1 + cc) x (fxNow / fxBase) - 1.
export function toRupeeGrowth(g, basis, fxNow, fxBase) {
  return basis === 'cc' && fxNow && fxBase ? ((1 + g / 100) * (fxNow / fxBase) - 1) * 100 : g
}

export function revenueGrowth(h, inputs, macro, gT) {
  const { anchors, breaks } = growthAnchors(h)
  const base = median(anchors.map((a) => a.g))
  const gd = inputs?.revenueGuidance
  let y1 = base, low = anchors.length ? Math.min(...anchors.map((a) => a.g)) : null
  let high = anchors.length ? Math.max(...anchors.map((a) => a.g)) : null
  let method = 'median of latest-year growth, 3-year CAGR and 5-year (or longest) CAGR'
  if (gd) {
    const c = (g) => toRupeeGrowth(g, gd.basis, gd.fxNow, gd.fxBase)
    low = c(gd.low); high = c(gd.high); y1 = c((gd.low + gd.high) / 2)
    method = gd.basis === 'cc' ? 'midpoint of company guidance, converted to rupees' : 'midpoint of company guidance'
  }
  if (y1 == null) return null
  // Year 2 onwards: exporters use constant-currency growth plus the inflation gap,
  // so a one-off fall in the rupee is not carried forward.
  let y2 = base ?? y1
  if (inputs?.ccGrowthHistory?.length) {
    const infl = (1 + macro.inflationTarget / 100) / (1 + macro.usInflationTarget / 100)
    y2 = ((1 + mean(inputs.ccGrowthHistory) / 100) * infl - 1) * 100
  }
  y2 = Math.min(y2, RULES.growthCap)
  const N = Math.max(y1, y2) > RULES.longHorizonAbove ? 10 : 5
  // Straight-line fade that reaches terminal growth in year N+1. It starts in year 1
  // when history sets year 1, and in year 2 when guidance does.
  const s = gd ? 2 : 1, start = gd ? y2 : Math.min(y1, RULES.growthCap)
  const path = gd ? [y1] : []
  for (let t = s; t <= N; t++) path.push(start - (start - gT) * (t - s) / (N + 1 - s))
  const steps = []
  if (gd) {
    const mid = (gd.low + gd.high) / 2
    steps.push(gd.basis === 'cc'
      ? `Guidance ${f(gd.low)}% to ${f(gd.high)}% in constant currency. (1 + ${f(mid)}%) x (${f(gd.fxNow, 2)} / ${f(gd.fxBase, 2)}) - 1 = ${f(path[0])}%`
      : `Guidance ${f(gd.low)}% to ${f(gd.high)}%, midpoint ${f(mid)}%`)
  } else steps.push(`Median of the anchors = ${f(base)}%`)
  if (inputs?.ccGrowthHistory?.length)
    steps.push(`Year 2: (1 + ${f(mean(inputs.ccGrowthHistory))}% average constant-currency growth) x (1.0${macro.inflationTarget} / 1.0${macro.usInflationTarget}) - 1 = ${f(y2)}%`)
  steps.push(`Then a straight line to ${f(gT)}% terminal growth in year ${N + 1}`)
  return { base, steps, y1: path[0], y2, low, high, N, path, anchors, breaks, method }
}

// ---- discount rate ----------------------------------------------------------
// Rupee risk-free rate = 10-year G-sec yield minus India's default spread. The
// default spread is already inside the India equity risk premium, so leaving it
// in both places counts the same risk twice.
export function riskFree(macro) { return macro.gsec10y - macro.defaultSpread }

// Slope of stock returns on index returns, then Blume's adjustment toward 1.
export function betaFrom(stockCloses, indexCloses) {
  const n = Math.min(stockCloses.length, indexCloses.length)
  if (n < 37) return null // needs at least 36 monthly returns
  const ret = (a) => a.slice(-n).slice(1).map((x, i) => x / a.slice(-n)[i] - 1)
  const s = ret(stockCloses), m = ret(indexCloses)
  const ms = mean(s), mm = mean(m)
  const cov = mean(s.map((x, i) => (x - ms) * (m[i] - mm)))
  const vm = mean(m.map((x) => (x - mm) ** 2)), vs = mean(s.map((x) => (x - ms) ** 2))
  if (!vm || !vs) return null
  const raw = cov / vm
  return { raw: r(raw), adjusted: r(0.67 * raw + 0.33), r2: r((cov * cov) / (vm * vs)), n: n - 1 }
}
// Use the regression when it explains at least 20% of the moves, otherwise the industry beta.
export function chooseBeta(reg, industry, indexName) {
  if (reg && (reg.r2 >= 0.2 || !industry)) return { value: reg.adjusted, method: `${reg.n} monthly returns against ${indexName}, adjusted (R2 ${reg.r2})`, source: { label: `Price history, ${indexName}`, url: null } }
  return industry ? { unlevered: industry.unlevered, method: 'industry beta without debt, adjusted for this company\'s debt', source: industry.source } : null
}
export const relever = (unlevered, taxPct, de) => unlevered * (1 + (1 - taxPct / 100) * de)

// Annual results are due within about 2 months of year end, so 18 months is overdue.
const staleNote = (y, today) => today && years(y.period_end, today) > 1.5
  ? `The latest full year here is ${y.fiscal_label}. Newer results exist, so update the data before using these numbers.` : null

// Consolidated by default (standalone for banks). If the consolidated data in the
// database ends earlier than standalone, use standalone and say so.
export function pickSeries(analysis) {
  const { standalone, consolidated, basisUsed } = analysis
  const end = (s) => (s?.annual?.length ? s.annual[s.annual.length - 1] : null)
  const c = end(consolidated), st = end(standalone)
  if (basisUsed === 'consolidated' && st && c && st.period_end > c.period_end && standalone.annual.length >= RULES.minYears)
    return { basis: 'standalone', annual: standalone.annual, note: `Standalone figures are used because the consolidated data here ends at ${c.fiscal_label}.` }
  return { basis: basisUsed, annual: analysis[basisUsed].annual, note: null }
}

// ---- the full set -----------------------------------------------------------
export function buildAssumptions({ annual = [], macro, inputs = {}, marketCap = null, filing = null, today = null }) {
  const latest = annual[annual.length - 1]
  if (!latest) return { supported: false, reason: 'No filed statements yet.', rows: [], warnings: [] }
  if (latest.d?.is_bank) return bankAssumptions({ annual, macro, inputs, filing, today })

  const rows = [], warnings = []
  const S = (...k) => k.flat().filter(Boolean)
  const filed = filing || { label: 'Company filings', url: null }
  const add = (o) => rows.push({ low: null, high: null, path: null, history: [], math: [], why: WHY[o.id], sources: [filed], ...o,
    value: r(o.value), low: r(o.low ?? null), high: r(o.high ?? null), path: o.path ? o.path.map((x) => r(x)) : null })

  const stale = staleNote(latest, today); if (stale) warnings.push(stale)
  const revH = pull(annual, (y) => y.pnl?.revenue)
  const enough = revH.length >= RULES.minYears
  const rf = riskFree(macro)
  const gT = Math.min(macro.inflationTarget + macro.longRunRealGrowth, rf)
  const pctRev = (fn) => pull(annual, (y) => { const v = fn(y); return v == null ? null : (v / y.pnl?.revenue) * 100 })

  // 1 revenue
  const g = enough ? revenueGrowth(revH, inputs, macro, gT) : null
  const N = g?.N ?? 5
  add({ id: 'rev_growth', group: 'Revenue', label: 'Revenue growth', unit: '%', value: g?.y1, low: g?.low, high: g?.high,
    path: g?.path, method: g?.method ?? 'needs 3 filed years', confidence: confidenceOf(revH.length, !!inputs.revenueGuidance),
    history: revH.slice(1).map((p, i) => ({ fy: p.fy, v: r((p.v / revH[i].v - 1) * 100) })),
    math: g ? [...g.anchors.map((a) => `${a.label}: (${cr(a.to.v)} / ${cr(a.from.v)})^(1/${a.n}) - 1 = ${f(a.g)}%`), ...g.steps] : [],
    why: inputs.revenueGuidance ? WHY.rev_growth_guidance : WHY.rev_growth_history,
    sources: S(filed, inputs.revenueGuidance?.source, inputs.revenueGuidance?.basis === 'cc' ? macro.sources.fx : null, macro.sources.inflation) })
  g?.breaks.forEach((b) => warnings.push(`${b.fy} revenue moved ${f(b.y)}% in one year. Check for a merger, demerger or restatement before using the history.`))

  // 2 operating margin and costs: other expenses is the balancing line, so the P&L always adds to 100%
  const ebitH = pull(annual, (y) => y.d?.ebit == null ? null : (y.d.ebit / y.pnl.revenue) * 100)
  const eb = pickRatio(ebitH), mg = inputs.marginGuidance
  const ebit = mg ? { value: (mg.low + mg.high) / 2, low: mg.low, high: mg.high, method: 'midpoint of company guidance' } : eb
  add({ id: 'ebit_margin', group: 'Costs', label: 'Operating (EBIT) margin', unit: '%', ...ebit, value: ebit?.value ?? null,
    confidence: confidenceOf(ebitH.length, !!mg), history: ebitH.map((p) => ({ fy: p.fy, v: r(p.v) })),
    math: ebitH.slice(-3).map((p) => `${p.fy}: ${f(p.v)}% (before other income and exceptional items)`), sources: S(filed, mg?.source) })
  const line = (id, label, fn) => {
    const h = pctRev(fn), p = pickRatio(h)
    add({ id, group: 'Costs', label, unit: '% of revenue', ...p, value: p?.value ?? null, confidence: confidenceOf(h.length, false),
      history: h.map((x) => ({ fy: x.fy, v: r(x.v) })), method: p?.method ?? 'not reported', math: h.slice(-3).map((x) => `${x.fy}: ${f(x.v)}%`) })
    return p?.value ?? null
  }
  const mat = line('material_pct', 'Material cost', (y) => {
    const k = ['material_cost', 'purchases', 'inventory_change'].map((x) => num(y.pnl?.[x])).filter((v) => v != null)
    return k.length ? k.reduce((s, x) => s + x, 0) : null
  })
  const emp = line('employee_pct', 'Employee cost', (y) => num(y.pnl?.employee_cost))
  const dep = line('dep_pct', 'Depreciation and amortisation', (y) => num(y.pnl?.depreciation))
  if (ebit && dep != null && emp != null) {
    const other = 100 - ebit.value - dep - emp - (mat || 0)
    const oh = pctRev((y) => num(y.pnl?.other_expenses))
    add({ id: 'other_pct', group: 'Costs', label: 'Other expenses (balancing line)', unit: '% of revenue', value: other,
      low: oh.length ? Math.min(...oh.map((p) => p.v)) : null, high: oh.length ? Math.max(...oh.map((p) => p.v)) : null,
      method: '100% minus margin and the other cost lines', confidence: confidenceOf(oh.length, false), history: oh.map((p) => ({ fy: p.fy, v: r(p.v) })),
      math: [`100 - ${f(ebit.value)} - ${f(dep)} - ${f(emp)}${mat ? ` - ${f(mat)}` : ''} = ${f(other)}%`] })
    if (oh.length && (other < Math.min(...oh.map((p) => p.v)) - 2 || other > Math.max(...oh.map((p) => p.v)) + 2))
      warnings.push('Other expenses fall more than 2 points outside their own history. The margin assumption and the cost lines disagree.')
  }

  // 3 fixed assets
  const capH = pctRev((y) => { const c = num(y.cash_flow?.capex); return c == null ? null : Math.abs(c) })
  add({ id: 'capex_pct', group: 'Fixed assets', label: 'Capex', unit: '% of revenue', value: mean(capH.slice(-3).map((p) => p.v)),
    low: capH.length ? Math.min(...capH.map((p) => p.v)) : null, high: capH.length ? Math.max(...capH.map((p) => p.v)) : null,
    method: `average of last ${Math.min(3, capH.length)} filed years (capex is lumpy, so never the latest year alone)`, confidence: confidenceOf(capH.length, false),
    history: capH.map((p) => ({ fy: p.fy, v: r(p.v) })), math: capH.slice(-3).map((p) => `${p.fy}: ${f(p.v, 2)}%`) })

  // 4 working capital
  const wc = (id, label, fn, note) => {
    const h = pull(annual.filter((y) => y.balance_sheet), fn), p = pickRatio(h, 5)
    add({ id, group: 'Working capital', label, unit: 'days', ...p, value: p?.value ?? null, method: p?.method ?? note, confidence: confidenceOf(h.length, false),
      history: h.map((x) => ({ fy: x.fy, v: r(x.v, 0) })), math: h.slice(-3).map((x) => `${x.fy}: ${f(x.v, 0)} days`) })
  }
  const b = (y, k) => num(y.balance_sheet?.[k]), p = (y, k) => num(y.pnl?.[k])
  const matl = (y) => { const k = ['material_cost', 'purchases', 'inventory_change'].map((x) => p(y, x)).filter((v) => v != null); return k.length ? k.reduce((s, x) => s + x, 0) : null }
  wc('dso', 'Debtor days', (y) => { const q = div(b(y, 'trade_receivables'), p(y, 'revenue')); return q == null ? null : q * 365 }, 'not reported')
  wc('dio', 'Inventory days', (y) => { const q = div(b(y, 'inventories'), matl(y)); return q == null ? null : q * 365 }, 'no inventory line in the filing data')
  wc('dpo', 'Creditor days', (y) => {
    const te = p(y, 'total_expenses'); if (te == null) return null
    const base = te - (p(y, 'employee_cost') || 0) - (p(y, 'depreciation') || 0) - (p(y, 'finance_cost') || 0)
    const q = div(b(y, 'trade_payables'), base); return q == null ? null : q * 365
  }, 'not reported')

  // 5 cash and shareholders
  const pool = (y) => b(y, 'cash') == null ? null : b(y, 'cash') + (b(y, 'current_investments') || 0) + (b(y, 'noncurrent_investments') || 0)
  const oiH = annual.map((y, i) => {
    const a = pool(y), a0 = i ? pool(annual[i - 1]) : null, q = a == null ? null : div(p(y, 'other_income'), a0 == null ? a : (a + a0) / 2)
    return { fy: y.fiscal_label, v: q == null ? null : q * 100 }
  }).filter((x) => x.v != null)
  const oi = pickRatio(oiH)
  add({ id: 'other_income_yield', group: 'Cash and shareholders', label: 'Yield on cash and investments', unit: '%', ...oi, value: oi ? Math.min(oi.value, macro.gsec10y) : null,
    method: 'other income / average cash and investments, capped at the 10-year G-sec yield', confidence: confidenceOf(oiH.length, false),
    history: oiH.map((x) => ({ fy: x.fy, v: r(x.v) })), math: oiH.slice(-3).map((x) => `${x.fy}: ${f(x.v)}%`), sources: S(filed, macro.sources.gsec) })
  const poH = pull(annual, (y) => { const c = num(y.cash_flow?.dividends), q = c == null || !(p(y, 'net_profit') > 0) ? null : div(Math.abs(c), p(y, 'net_profit')); return q == null ? null : q * 100 })
  const po = pickRatio(poH, 10)
  add({ id: 'payout', group: 'Cash and shareholders', label: 'Dividend payout', unit: '% of profit', ...po, value: po?.value ?? null, method: po?.method ?? 'dividends paid not in the filing data', confidence: confidenceOf(poH.length, false),
    history: poH.map((x) => ({ fy: x.fy, v: r(x.v) })), math: poH.slice(-3).map((x) => `${x.fy}: ${f(x.v)}%`) })
  add({ id: 'shares', group: 'Cash and shareholders', label: 'Shares outstanding', unit: 'crore', value: latest.d?.shares_cr ?? null, method: 'latest net profit / basic EPS; no new shares or buybacks assumed', confidence: 'medium',
    math: [`${cr(p(latest, 'net_profit'))} / ${f(p(latest, 'eps_basic'), 2)} = ${f(latest.d?.shares_cr)} crore`] })

  // 6 tax: average of recent effective rates, moving in a straight line to the statutory rate
  const taxH = pull(annual, (y) => { const q = div(p(y, 'tax'), p(y, 'pbt')); return q == null || q <= 0 ? null : q * 100 })
  if (inputs.ytdTaxRate) taxH.push({ fy: inputs.ytdTaxRate.label, end: null, v: inputs.ytdTaxRate.value })
  const t0 = taxH.length ? Math.min(RULES.taxCeil, Math.max(RULES.taxFloor, mean(taxH.slice(-3).map((x) => x.v)))) : null
  add({ id: 'tax_rate', group: 'Tax', label: 'Effective tax rate', unit: '%', value: t0, low: Math.min(macro.statutoryTax, ...taxH.map((x) => x.v)), high: Math.max(macro.statutoryTax, ...taxH.map((x) => x.v)),
    path: t0 == null ? null : Array.from({ length: N }, (_, i) => t0 + (macro.statutoryTax - t0) * (i / N)),
    method: 'average of recent effective rates, moving to the statutory rate after the forecast', confidence: confidenceOf(taxH.length, false),
    history: taxH.map((x) => ({ fy: x.fy, v: r(x.v) })), math: taxH.slice(-3).map((x) => `${x.fy}: ${f(x.v)}%`), sources: S(filed, inputs.ytdTaxRate?.source, macro.sources.tax) })

  // 7 discount rate
  const L = [...annual].reverse().find((y) => y.balance_sheet) || latest
  const debtOf = (y) => (b(y, 'borrowings') || 0) + (b(y, 'noncurrent_lease') || 0) + (b(y, 'current_lease') || 0)
  const debt = debtOf(L)
  const de = marketCap ? debt / marketCap : null
  add({ id: 'rf', group: 'Discount rate', label: 'Risk-free rate', unit: '%', value: rf, method: '10-year G-sec yield minus India default spread', confidence: 'high',
    math: [`${f(macro.gsec10y, 2)} - ${f(macro.defaultSpread, 2)} = ${f(rf, 2)}%`], sources: S(macro.sources.gsec, macro.sources.erp) })
  add({ id: 'erp', group: 'Discount rate', label: 'Equity risk premium, India', unit: '%', value: macro.erp, method: 'published estimate', confidence: 'medium',
    math: [`Mature market ${f(macro.matureErp, 2)} + India country risk ${f(macro.countryRisk, 2)} = ${f(macro.erp, 2)}%`], sources: S(macro.sources.erp) })
  const bt = inputs.beta ?? null
  const beta = bt == null ? 1 : bt.unlevered != null ? relever(bt.unlevered, macro.statutoryTax, de ?? 0) : bt.value
  if (bt == null) warnings.push('No beta available, so 1.0 (market risk) is used. Replace it before valuing the company.')
  add({ id: 'beta', group: 'Discount rate', label: 'Beta', unit: 'x', value: beta, method: bt == null ? 'placeholder: market beta' : bt.method, confidence: bt == null ? 'low' : 'medium',
    math: bt?.unlevered != null ? [`${f(bt.unlevered, 2)} x (1 + (1 - ${f(macro.statutoryTax, 2)}%) x ${f((de ?? 0) * 100, 2)}%) = ${f(beta, 2)}`] : [], sources: S(bt?.source) })
  const ke = rf + beta * macro.erp
  add({ id: 'ke', group: 'Discount rate', label: 'Cost of equity', unit: '%', value: ke, method: 'CAPM', confidence: 'medium', math: [`${f(rf, 2)} + ${f(beta, 2)} x ${f(macro.erp, 2)} = ${f(ke, 2)}%`], sources: S(macro.sources.gsec, macro.sources.erp) })
  const withBs = annual.filter((y) => y.balance_sheet), prev = withBs[withBs.length - 2]
  const avgDebt = prev ? (debt + debtOf(prev)) / 2 : debt
  const paid = avgDebt > 0 && p(L, 'finance_cost') != null ? (p(L, 'finance_cost') / avgDebt) * 100 : null
  const kd = Math.max(paid ?? 0, macro.mclr)
  add({ id: 'kd', group: 'Discount rate', label: 'Pre-tax cost of debt', unit: '%', value: kd, method: 'finance cost / average debt, never below the lowest bank MCLR', confidence: 'medium',
    math: [`Paid: ${cr(p(L, 'finance_cost'))} / ${cr(avgDebt)} = ${f(paid, 2)}%; floor ${f(macro.mclr, 2)}%`], sources: S(filed, macro.sources.mclr) })
  let wacc = null
  if (marketCap) {
    const wd = debt / (debt + marketCap)
    wacc = (1 - wd) * ke + wd * kd * (1 - macro.statutoryTax / 100)
    add({ id: 'wacc', group: 'Discount rate', label: 'WACC', unit: '%', value: wacc, method: 'market-value weights', confidence: 'medium',
      math: [`${f((1 - wd) * 100)}% x ${f(ke, 2)} + ${f(wd * 100)}% x ${f(kd, 2)} x (1 - ${f(macro.statutoryTax, 2)}%) = ${f(wacc, 2)}%`] })
  } else warnings.push('No market cap, so WACC weights cannot be set.')

  // 8 terminal value
  add({ id: 'terminal_g', group: 'Terminal value', label: 'Terminal growth', unit: '%', value: gT, method: 'inflation target + 1% real growth, capped at the risk-free rate', confidence: 'medium',
    math: [`min(${f(macro.inflationTarget)} + ${f(macro.longRunRealGrowth)}, ${f(rf, 2)}) = ${f(gT, 2)}%`], sources: S(macro.sources.inflation, macro.sources.terminal) })
  const nopat = L.d?.ebit != null && taxH.length ? L.d.ebit * (1 - div(p(L, 'tax'), p(L, 'pbt'))) : null
  const ic = b(L, 'total_equity') == null ? null : b(L, 'total_equity') + debt - (b(L, 'cash') || 0) - (b(L, 'current_investments') || 0) - (b(L, 'noncurrent_investments') || 0)
  const roic = nopat != null && ic > 0 ? (nopat / ic) * 100 : null
  if (roic != null && wacc != null) {
    const rT = (roic + wacc) / 2
    add({ id: 'terminal_reinvest', group: 'Terminal value', label: 'Terminal reinvestment rate', unit: '% of NOPAT', value: (gT / rT) * 100,
      low: (gT / Math.max(roic, wacc)) * 100, high: (gT / wacc) * 100, method: 'terminal growth / terminal ROIC (halfway between today and WACC)', confidence: 'low',
      math: [`ROIC today ${cr(nopat)} / ${cr(ic)} = ${f(roic)}%; terminal ROIC (${f(roic)} + ${f(wacc)}) / 2 = ${f(rT)}%; ${f(gT)} / ${f(rT)} = ${f((gT / rT) * 100)}%`], sources: S(filed, macro.sources.terminal) })
  }
  if (wacc != null && wacc - gT < 3) warnings.push('WACC is less than 3 points above terminal growth. The terminal value will be extremely sensitive.')
  if (!enough) warnings.push(`Only ${revH.length} filed year(s). At least 3 are needed for a default.`)
  return { supported: true, kind: 'general', horizon: N, rows, warnings, growth: g }
}

// ---- banks: no WACC, no working capital, no capex drivers ---------------------
function bankAssumptions({ annual, macro, inputs, filing, today }) {
  const rows = [], warnings = [], filed = filing || { label: 'Company filings', url: null }
  const rf = riskFree(macro), gT = Math.min(macro.inflationTarget + macro.longRunRealGrowth, rf)
  const stale = staleNote(annual[annual.length - 1], today); if (stale) warnings.push(stale)
  const ratio = (id, label, unit, fn, tol = 0.3) => {
    const h = pull(annual, fn), q = pickRatio(h, tol)
    rows.push({ id, group: 'Bank drivers', label, unit, why: WHY[id], value: r(q?.value ?? null), low: r(q?.low ?? null), high: r(q?.high ?? null), path: null,
      method: q?.method ?? 'not reported', confidence: confidenceOf(h.length, false), history: h.map((x) => ({ fy: x.fy, v: r(x.v) })), math: h.slice(-3).map((x) => `${x.fy}: ${f(x.v, 2)}%`), sources: [filed] })
  }
  const adv = pull(annual, (y) => y.balance_sheet?.advances)
  const g = adv.length >= RULES.minYears ? revenueGrowth(adv, { revenueGuidance: inputs.loanGuidance }, macro, gT) : null
  rows.push({ id: 'loan_growth', why: WHY.loan_growth, group: 'Bank drivers', label: 'Loan growth', unit: '%', value: r(g?.y1 ?? null), low: r(g?.low ?? null), high: r(g?.high ?? null), path: g?.path.map((x) => r(x)) ?? null,
    method: g?.method ?? 'needs 3 balance sheets', confidence: confidenceOf(adv.length, !!inputs.loanGuidance), history: adv.slice(1).map((x, i) => ({ fy: x.fy, v: r((x.v / adv[i].v - 1) * 100) })),
    math: g ? [...g.anchors.map((a) => `${a.label}: ${f(a.g)}%`), ...g.steps] : [], sources: [filed] })
  ratio('nim', 'Net interest margin (on total assets)', '%', (y) => y.d?.nim_pct)
  ratio('cost_income', 'Cost-to-income', '%', (y) => y.d?.cost_income_pct, 2)
  ratio('credit_cost', 'Credit cost', '% of advances', (y) => { const q = div(num(y.pnl?.provisions), num(y.balance_sheet?.advances)); return q == null ? null : q * 100 }, 0.3)
  ratio('tax_rate', 'Effective tax rate', '%', (y) => y.d?.tax_rate, 2)
  const beta = inputs.beta?.value ?? 1
  if (inputs.beta == null) warnings.push('No beta available, so 1.0 (market risk) is used. Replace it before valuing the company.')
  rows.push({ id: 'ke', why: WHY.ke, group: 'Discount rate', label: 'Cost of equity (banks use this, not WACC)', unit: '%', value: r(rf + beta * macro.erp), low: null, high: null, path: null, method: 'CAPM', confidence: 'medium', history: [],
    math: [`${f(rf, 2)} + ${f(beta, 2)} x ${f(macro.erp, 2)} = ${f(rf + beta * macro.erp, 2)}%`], sources: [macro.sources.gsec, macro.sources.erp] })
  return { supported: true, kind: 'bank', horizon: g?.N ?? 5, rows, warnings, growth: g }
}
