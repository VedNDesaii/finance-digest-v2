'use client'
// Company research page — the real, DB-backed version of the Infosys mock.
// Reads /api/company (primary-source statements + live price + computed
// analysis) and renders it with the app's design tokens so it themes natively.
// Every figure is labelled by provenance; nothing is fabricated.
import { useEffect, useState, Fragment } from 'react'
import { useParams } from 'next/navigation'
import CompanySearch from '../CompanySearch'
import Link from 'next/link'
import { PNL_FIELDS, BS_FIELDS, BANK_BS_FIELDS, NBFC_BS_FIELDS, INSURER_PL_FIELDS, INSURER_BS_FIELDS, CF_FIELDS } from '../../../lib/research'
import TradingViewChart from '../../../components/TradingViewChart'
import AssumptionsPanel from '../../../components/AssumptionsPanel'

const money = (v) => (v == null ? '—' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }))
const signed = (v, d = 1) => (v == null ? '—' : (v >= 0 ? '+' : '') + v.toFixed(d))
const pctTxt = (v) => (v == null ? '—' : v.toFixed(1) + '%')

// ── full ratio catalogue ──────────────────────────────────────────────────
// Per-year groups read from y.d[key] (computed in lib/research.js derive()).
// The Valuation group (keys prefixed 'v:') reads from the live `val` object and
// renders as current-value chips. Every key here is selectable in the UI.
const RATIO_GROUPS = [
  { title: 'Profitability & margins', rows: [
    ['gross_margin', 'Gross margin', '%'], ['opm_pct', 'Operating margin (EBITDA)', '%'],
    ['ebit_margin', 'EBIT margin', '%'], ['pbt_margin', 'Pre-tax margin', '%'],
    ['npm_pct', 'Net profit margin', '%'], ['tax_rate', 'Effective tax rate', '%'],
  ] },
  { title: 'Returns on capital', rows: [
    ['roe_pct', 'Return on equity (ROE)', '%'], ['roce_pct', 'Return on capital employed (ROCE)', '%'],
    ['roa_pct', 'Return on assets (ROA)', '%'], ['roic_pct', 'Return on invested capital (ROIC)', '%'],
  ] },
  { title: 'Leverage & solvency', rows: [
    ['de', 'Debt / equity', 'x'], ['net_de', 'Net debt / equity', 'x'], ['debt_ebitda', 'Debt / EBITDA', 'x'],
    ['net_debt_ebitda', 'Net debt / EBITDA', 'x'], ['interest_cover', 'Interest coverage', 'x'],
    ['fin_leverage', 'Financial leverage (assets/equity)', 'x'],
  ] },
  { title: 'Liquidity', rows: [
    ['current_ratio', 'Current ratio', 'x'], ['quick_ratio', 'Quick ratio', 'x'], ['cash_ratio', 'Cash ratio', 'x'],
  ] },
  { title: 'Efficiency & working capital', rows: [
    ['asset_turnover', 'Asset turnover', 'x'], ['fixed_asset_turnover', 'Fixed-asset turnover', 'x'],
    ['debtor_days', 'Debtor days (DSO)', 'd'], ['payable_days', 'Payable days (DPO)', 'd'],
    ['ccc', 'Cash conversion cycle', 'd'], ['wc_days', 'Working-capital days', 'd'], ['wc_turnover', 'Working-capital turnover', 'x'],
  ] },
  { title: 'Cash generation', rows: [
    ['cash_conv', 'Cash conversion (CFO / PAT)', '%'], ['ocf_margin', 'Operating cash flow margin', '%'],
    ['fcf_margin', 'Free cash flow margin', '%'], ['fcf_cfo', 'FCF / CFO', '%'],
    ['capex_rev', 'Capex / revenue', '%'], ['capex_dep', 'Capex / depreciation', 'x'], ['cfo_debt', 'CFO / debt', 'x'],
  ] },
  { title: 'Per share', rows: [
    ['eps', 'Earnings per share (diluted)', '₹'], ['bvps', 'Book value per share', '₹'],
    ['cash_ps', 'Cash + investments per share', '₹'], ['fcf_ps', 'Free cash flow per share', '₹'],
    ['rev_ps', 'Revenue per share', '₹'],
  ] },
]
const VAL_GROUP = { title: 'Valuation (current)', point: true, rows: [
  ['v:marketCap', 'Market cap', '₹cr'], ['v:ev', 'Enterprise value', '₹cr'],
  ['v:pe', 'P / E (trailing)', 'x'], ['v:pb', 'P / B', 'x'], ['v:ps', 'P / S', 'x'],
  ['v:evEbitda', 'EV / EBITDA', 'x'], ['v:evEbit', 'EV / EBIT', 'x'], ['v:evSales', 'EV / Sales', 'x'],
  ['v:peg', 'PEG', 'x'], ['v:earningsYield', 'Earnings yield', '%'], ['v:fcfYield', 'FCF yield', '%'],
  ['v:divYield', 'Dividend yield', '%'], ['v:eps', 'EPS (diluted)', '₹'], ['v:bvps', 'Book value / share', '₹'],
] }
const ALL_GROUPS = [...RATIO_GROUPS, VAL_GROUP]
// a sensible starter selection (user can change + it persists)
const DEFAULT_RATIOS = [
  'opm_pct', 'npm_pct', 'roe_pct', 'roce_pct', 'roa_pct', 'de', 'interest_cover',
  'current_ratio', 'debtor_days', 'ccc', 'cash_conv', 'fcf_margin', 'eps', 'bvps',
  'v:marketCap', 'v:pe', 'v:pb', 'v:evEbitda', 'v:earningsYield',
]
const fmtRatio = (v, unit) => {
  if (v == null) return '—'
  if (unit === '%') return v.toFixed(1) + '%'
  if (unit === 'x') return (+v).toFixed(2).replace(/\.00$/, '') + '×'
  if (unit === 'd') return Math.round(v) + 'd'
  if (unit === '₹') return '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 })
  if (unit === '₹cr') return '₹' + money(v) + ' cr'
  return String(v)
}

const SCORE_COLOR = (s) => (s == null ? 'var(--text-muted)' : s >= 7.5 ? 'var(--up)' : s >= 5 ? 'var(--watch)' : 'var(--down)')
const SEV = { risk: { c: 'var(--down)', b: 'var(--down-bg)', t: 'Risk' }, watch: { c: 'var(--watch)', b: 'var(--watch-bg)', t: 'Watch' }, info: { c: 'var(--accent)', b: 'var(--accent-light)', t: 'Note' } }

// ── "how was this calculated?" tooltips ─────────────────────────────────────
// Every ratio gets its generic formula; the important ones ALSO show the worked
// calculation with this company-year's actual reported numbers. Nothing invented.
const LABEL = Object.fromEntries(ALL_GROUPS.flatMap(g => g.rows.map(([k, l]) => [k, l])))
const FORMULA = {
  gross_margin: '(Revenue − cost of materials) ÷ revenue', opm_pct: 'EBITDA ÷ revenue (EBITDA excludes other income)',
  ebit_margin: 'EBIT ÷ revenue', pbt_margin: 'Profit before tax ÷ revenue', npm_pct: 'Net profit ÷ revenue',
  tax_rate: 'Tax expense ÷ profit before tax', roe_pct: 'Net profit ÷ shareholders’ equity',
  roce_pct: 'EBIT ÷ capital employed (equity + debt)', roa_pct: 'Net profit ÷ total assets',
  roic_pct: 'NOPAT ÷ capital employed · NOPAT = EBIT × (1 − tax rate)', de: 'Total debt ÷ equity',
  net_de: '(Debt − cash & liquid investments) ÷ equity', debt_ebitda: 'Total debt ÷ EBITDA',
  net_debt_ebitda: 'Net debt ÷ EBITDA', interest_cover: 'EBIT ÷ finance cost', fin_leverage: 'Total assets ÷ equity',
  current_ratio: 'Current assets ÷ current liabilities', quick_ratio: '(Current assets − inventory) ÷ current liabilities',
  cash_ratio: '(Cash + current investments) ÷ current liabilities', asset_turnover: 'Revenue ÷ total assets',
  fixed_asset_turnover: 'Revenue ÷ net fixed assets (PP&E)', debtor_days: 'Trade receivables ÷ revenue × 365',
  payable_days: 'Trade payables ÷ total expenses × 365', ccc: 'Receivable days − payable days (how long cash is tied up)',
  wc_days: 'Working capital ÷ revenue × 365', wc_turnover: 'Revenue ÷ working capital',
  cash_conv: 'Operating cash flow ÷ net profit', ocf_margin: 'Operating cash flow ÷ revenue',
  fcf_margin: 'Free cash flow ÷ revenue · FCF = CFO − capex', fcf_cfo: 'Free cash flow ÷ operating cash flow',
  capex_rev: 'Capex ÷ revenue', capex_dep: 'Capex ÷ depreciation', cfo_debt: 'Operating cash flow ÷ total debt',
  eps: 'Net profit ÷ shares outstanding', bvps: 'Shareholders’ equity ÷ shares',
  cash_ps: '(Cash + investments) ÷ shares', fcf_ps: 'Free cash flow ÷ shares', rev_ps: 'Revenue ÷ shares',
  'v:marketCap': 'Price × shares outstanding', 'v:ev': 'Market cap − net cash (or + net debt)',
  'v:pe': 'Price ÷ trailing EPS', 'v:pb': 'Market cap ÷ shareholders’ equity', 'v:ps': 'Market cap ÷ revenue',
  'v:evEbitda': 'Enterprise value ÷ EBITDA', 'v:evEbit': 'Enterprise value ÷ EBIT', 'v:evSales': 'Enterprise value ÷ revenue',
  'v:peg': 'P/E ÷ profit-growth %', 'v:earningsYield': 'Net profit ÷ market cap (= 1 ÷ P/E)',
  'v:fcfYield': 'Free cash flow ÷ market cap', 'v:divYield': 'Dividend per share ÷ price',
  'v:eps': 'Net profit ÷ shares (trailing)', 'v:bvps': 'Shareholders’ equity ÷ shares',
}
const crT = (v) => (v == null ? '—' : '₹' + Number(v).toLocaleString('en-IN', { maximumFractionDigits: 0 }) + 'cr')
// worked calc from a year's reported numbers (y.pnl / y.balance_sheet / y.d); null → formula only
function worked(k, y) {
  const p = y.pnl || {}, b = y.balance_sheet || {}, d = y.d || {}
  switch (k) {
    case 'roe_pct': return p.net_profit != null && b.total_equity != null ? `${crT(p.net_profit)} ÷ ${crT(b.total_equity)} = ${pctTxt(d.roe_pct)}` : null
    case 'npm_pct': return p.net_profit != null && p.revenue != null ? `${crT(p.net_profit)} ÷ ${crT(p.revenue)} = ${pctTxt(d.npm_pct)}` : null
    case 'opm_pct': return d.ebitda != null && p.revenue != null ? `EBITDA ${crT(d.ebitda)} ÷ ${crT(p.revenue)} = ${pctTxt(d.opm_pct)}` : null
    case 'ebit_margin': return d.ebit != null && p.revenue != null ? `EBIT ${crT(d.ebit)} ÷ ${crT(p.revenue)} = ${pctTxt(d.ebit_margin)}` : null
    case 'roce_pct': return d.ebit != null && d.equity != null ? `EBIT ${crT(d.ebit)} ÷ capital ${crT((d.equity || 0) + (d.debt || 0))} = ${pctTxt(d.roce_pct)}` : null
    case 'roa_pct': return p.net_profit != null && b.total_assets != null ? `${crT(p.net_profit)} ÷ ${crT(b.total_assets)} = ${pctTxt(d.roa_pct)}` : null
    case 'interest_cover': return d.ebit != null && p.finance_cost ? `EBIT ${crT(d.ebit)} ÷ ${crT(p.finance_cost)} = ${fmtRatio(d.interest_cover, 'x')}` : null
    case 'de': return d.debt != null && d.equity != null ? `${crT(d.debt)} ÷ ${crT(d.equity)} = ${fmtRatio(d.de, 'x')}` : null
    case 'net_de': return d.net_debt != null && d.equity != null ? `net debt ${crT(d.net_debt)} ÷ ${crT(d.equity)} = ${fmtRatio(d.net_de, 'x')}` : null
    case 'cash_conv': return d.cfo != null && p.net_profit != null ? `CFO ${crT(d.cfo)} ÷ PAT ${crT(p.net_profit)} = ${pctTxt(d.cash_conv)}` : null
    case 'ocf_margin': return d.cfo != null && p.revenue != null ? `CFO ${crT(d.cfo)} ÷ ${crT(p.revenue)} = ${pctTxt(d.ocf_margin)}` : null
    case 'fcf_margin': return d.fcf != null && p.revenue != null ? `FCF ${crT(d.fcf)} ÷ ${crT(p.revenue)} = ${pctTxt(d.fcf_margin)}` : null
    case 'current_ratio': return b.total_current_assets != null && b.total_current_liab != null ? `${crT(b.total_current_assets)} ÷ ${crT(b.total_current_liab)} = ${fmtRatio(d.current_ratio, 'x')}` : null
    case 'debtor_days': return b.trade_receivables != null && p.revenue != null ? `${crT(b.trade_receivables)} ÷ ${crT(p.revenue)} × 365 = ${d.debtor_days}d` : null
    case 'payable_days': return b.trade_payables != null && p.total_expenses != null ? `${crT(b.trade_payables)} ÷ ${crT(p.total_expenses)} × 365 = ${d.payable_days}d` : null
    case 'ccc': return d.ccc != null ? `${d.debtor_days ?? '—'}d receivables − ${d.payable_days ?? 0}d payables = ${d.ccc}d` : null
    case 'tax_rate': return p.tax != null && p.pbt != null ? `${crT(p.tax)} ÷ ${crT(p.pbt)} = ${pctTxt(d.tax_rate)}` : null
    case 'eps': return d.eps != null ? `net profit ÷ shares = ₹${d.eps}` : null
    case 'bvps': return d.bvps != null ? `equity ÷ shares = ₹${d.bvps}` : null
    default: return null
  }
}
const tipVal = (k, y) => `<span class="ff">${y.fiscal_label} · ${LABEL[k] || k}</span>${FORMULA[k] || ''}${worked(k, y) ? `<br>${worked(k, y)}` : ''}`
const tipLabel = (k) => `<span class="ff">${LABEL[k] || k}</span>${FORMULA[k] || 'Computed from reported figures.'}`
// floating tooltip element (lazily created, follows cursor) — matches the mock
let _tip = null
function showTip(e, html) {
  if (typeof document === 'undefined') return
  if (!_tip) { _tip = document.createElement('div'); _tip.className = 'fdtip'; document.body.appendChild(_tip) }
  _tip.innerHTML = html; _tip.style.opacity = '1'; moveTip(e)
}
function moveTip(e) { if (_tip) { _tip.style.left = Math.min(e.clientX + 14, window.innerWidth - 312) + 'px'; _tip.style.top = Math.min(e.clientY + 16, window.innerHeight - 120) + 'px' } }
function hideTip() { if (_tip) _tip.style.opacity = '0' }
// rank-shade a ratio cell across the years shown (greener = better year), mock-style.
const LOWER_BETTER = new Set(['de', 'net_de', 'debt_ebitda', 'net_debt_ebitda', 'tax_rate', 'debtor_days', 'payable_days', 'ccc', 'wc_days', 'capex_rev', 'v:pe', 'v:pb', 'v:ps', 'v:evEbitda', 'v:evEbit', 'v:evSales', 'v:peg'])
function shadeYear(k, val, years) {
  if (val == null) return 'transparent'
  const xs = years.map(y => y.d?.[k]).filter(v => v != null)
  if (xs.length < 2) return 'transparent'
  const min = Math.min(...xs), max = Math.max(...xs)
  if (max === min) return 'transparent'
  let t = (val - min) / (max - min)
  if (LOWER_BETTER.has(k)) t = 1 - t
  const a = Math.round(Math.abs(t - 0.5) * 2 * 14)  // up to 14% alpha at extremes
  return `color-mix(in srgb, var(${t >= 0.5 ? '--up' : '--down'}) ${a}%, transparent)`
}
// rank-shade a value against an arbitrary array (peer column), direction-aware
function shadeRank(k, val, xs) {
  const vals = (xs || []).filter(v => v != null)
  if (val == null || vals.length < 2) return 'transparent'
  const min = Math.min(...vals), max = Math.max(...vals)
  if (max === min) return 'transparent'
  let t = (val - min) / (max - min)
  if (LOWER_BETTER.has(k)) t = 1 - t
  const a = Math.round(Math.abs(t - 0.5) * 2 * 16)
  return `color-mix(in srgb, var(${t >= 0.5 ? '--up' : '--down'}) ${a}%, transparent)`
}

// ── plain-English definitions for every statement line item ──────────────────
// Hover any P&L / balance-sheet / cash-flow line to learn what it means.
const DEFS = {
  // P&L
  revenue: 'Money earned from the core business (sales of goods or services), before any other income.',
  other_income: 'Non-operating income — interest, dividends, treasury gains — not from the main business.',
  total_income: 'Revenue from operations + other income.',
  material_cost: 'Cost of raw materials consumed in making the product.',
  purchases: 'Cost of finished goods bought for resale (stock-in-trade).',
  inventory_change: 'Change in stock of finished / work-in-progress goods during the year.',
  employee_cost: 'Salaries, wages, bonuses and benefits paid to staff.',
  other_expenses: 'Operating costs not shown separately — rent, power, travel, subcontractors, etc.',
  total_expenses: 'All operating costs added up, before tax and exceptional items.',
  depreciation: 'Non-cash charge spreading an asset’s cost over its useful life.',
  finance_cost: 'Interest paid on borrowings and lease liabilities.',
  pbt_before_exceptional: 'Profit before tax, excluding one-off exceptional items.',
  exceptional: 'One-off gains or losses (asset sale, impairment, settlement) outside normal operations.',
  pbt: 'Profit before tax — what’s left after all expenses but before income tax.',
  current_tax: 'Income tax payable on this year’s taxable profit.',
  deferred_tax: 'Tax effect of timing differences — accrued now, not paid this year.',
  tax: 'Total income-tax expense (current + deferred).',
  net_profit: 'The bottom line — profit after all costs and taxes, attributable to shareholders.',
  eps_basic: 'Net profit ÷ weighted-average shares outstanding.',
  eps_diluted: 'EPS assuming all convertible instruments (options, etc.) were exercised.',
  // Balance sheet
  ppe: 'Property, plant & equipment — land, buildings, machinery (net of depreciation).',
  rou_assets: 'Right-of-use assets — leased assets capitalised on the balance sheet.',
  cwip: 'Capital work-in-progress — assets being built, not yet in use.',
  goodwill: 'Premium paid over fair value in past acquisitions.',
  noncurrent_investments: 'Long-term investments — stakes in subsidiaries, bonds, strategic holdings.',
  noncurrent_fin_assets: 'Other long-term financial assets (deposits, loans given).',
  deferred_tax_assets: 'Future tax savings from timing differences, recognised as an asset.',
  other_noncurrent_assets: 'Other long-term assets not shown separately.',
  total_noncurrent_assets: 'All assets expected to be held beyond one year.',
  current_investments: 'Liquid investments expected to convert to cash within a year.',
  trade_receivables: 'Money owed by customers for goods / services already delivered.',
  cash: 'Cash and cash equivalents on hand and in banks.',
  current_fin_assets: 'Other short-term financial assets.',
  other_current_assets: 'Other assets expected to be used or realised within a year.',
  total_current_assets: 'All assets expected to turn to cash within one year.',
  total_assets: 'Everything the company owns.',
  equity_capital: 'Face value of shares issued (paid-up share capital).',
  other_equity: 'Accumulated reserves and retained earnings.',
  total_equity: 'Shareholders’ funds — share capital + reserves (the net worth).',
  noncurrent_lease: 'Long-term lease liabilities.',
  borrowings: 'Interest-bearing debt — loans and bonds.',
  other_noncurrent_liab: 'Other long-term obligations.',
  total_noncurrent_liab: 'All obligations due beyond one year.',
  current_lease: 'Lease liabilities due within a year.',
  trade_payables: 'Money owed to suppliers for goods / services received.',
  other_current_liab: 'Other obligations due within a year.',
  provisions: 'Amounts set aside for known future liabilities (warranties, disputes).',
  total_current_liab: 'All obligations due within one year.',
  total_equity_liab: 'Equity + all liabilities (equals total assets).',
  // Cash flow
  cfo: 'Cash generated by day-to-day operations — the quality check on reported profit.',
  cfi: 'Cash spent on / received from investments and assets.',
  cff: 'Cash from financing — borrowings, repayments, dividends, buybacks.',
  net_change: 'Net increase or decrease in cash during the year.',
  opening_cash: 'Cash at the start of the year.',
  closing_cash: 'Cash at the end of the year.',
  capex: 'Capital expenditure — cash spent buying PP&E and intangible assets.',
}
const stmtTipLabel = (k, label) => `<span class="ff">${label}</span>${DEFS[k] || 'Reported figure, as filed by the company.'}`
const stmtTipVal = (k, label, y, v) => `<span class="ff">${y.fiscal_label} · ${label}</span>${DEFS[k] ? DEFS[k] + '<br>' : ''}${v == null ? 'Not reported for this year.' : 'Reported, as filed · ₹' + money(v) + ' cr'}`

// ── Health check (plain-language pillar ratings) ─────────────────────────────
const healthWord = (s) => s == null ? { word: 'No data', color: 'var(--text-muted)' }
  : s >= 7.5 ? { word: 'Green', color: 'var(--up)' } : s >= 5 ? { word: 'Amber', color: 'var(--watch)' } : { word: 'Red', color: 'var(--down)' }
// one plain sentence per pillar, derived from the stored numbers (never fabricated)
function plainPillar(key, g, d, p) {
  switch (key) {
    case 'growth': {
      const c = g.rev_cagr_5 ?? g.rev_cagr_3
      if (c == null) return 'Not enough reported years to judge the growth trend.'
      const pace = c >= 15 ? 'growing fast' : c >= 8 ? 'growing steadily' : c >= 3 ? 'growing slowly' : 'barely growing'
      const prof = g.pat_cagr_5 ?? g.pat_cagr_3
      const vs = prof == null ? '' : prof >= c - 1 ? '; profit has kept pace' : prof < c - 5 ? '; profit is lagging revenue' : ''
      return `Revenue is ${pace} (~${c}%/yr over ${g.years} yrs)${vs}.`
    }
    case 'profitability':
      if (d.is_insurer) { // an insurer earns on equity; ROA is tiny by nature (policyholder assets dominate)
        const lead = `ROE ${d.roe_pct ?? '—'}% — ${d.roe_pct >= 16 ? 'strong returns for an insurer' : d.roe_pct >= 10 ? 'decent returns' : 'modest returns'}.`
        return d.roa_pct != null ? `${lead} (ROA looks tiny — ${d.roa_pct}% — because the balance sheet is mostly policyholders’ money.)` : lead
      }
      if (d.roce_pct != null)
        return `Operating margin ${d.opm_pct ?? '—'}%, ROE ${d.roe_pct ?? '—'}%, ROCE ${d.roce_pct}% — ${d.roce_pct >= 25 ? 'high returns on capital' : d.roce_pct >= 12 ? 'decent returns' : 'thin returns on capital'}.`
      if (d.roa_pct != null) // banks & NBFCs earn on assets, not capital employed — ROA is the headline
        return `ROA ${d.roa_pct}%, ROE ${d.roe_pct ?? '—'}% — ${d.roa_pct >= 1.8 ? 'strong returns for a lender' : d.roa_pct >= 1 ? 'decent returns' : 'thin returns'}.`
      return 'Balance sheet needed to judge returns on capital.'
    case 'leverage': // NBFCs / HFCs — gearing is the headline, not a red flag by itself
      return d.de != null
        ? `Geared ${d.de}× (debt/equity)${d.de >= 8 ? ' — running hot for a lender' : d.de <= 4 ? ' — conservatively funded' : ''}.`
        : 'Balance sheet needed to judge leverage.'
    case 'solvency': // life insurers — capital adequacy vs the 1.5× regulatory floor
      return d.solvency != null
        ? `Solvency ${d.solvency}× — ${d.solvency >= 2 ? 'a comfortable buffer' : d.solvency >= 1.7 ? 'an adequate buffer' : 'a thin buffer'} above the 1.5× regulatory floor.`
        : 'Solvency ratio not in the filing.'
    case 'underwriting': // general insurers — combined ratio (claims + expenses as % of premium)
      return d.combined_ratio_pct != null
        ? `Combined ratio ${d.combined_ratio_pct}% — ${d.combined_ratio_pct <= 100 ? 'the book makes an underwriting profit before investment income' : 'claims and expenses exceed premiums, so underwriting runs at a loss and profit leans on investment income'}.`
        : 'Combined ratio not in the filing.'
    case 'balance':
      return d.de != null
        ? `${d.net_cash > 0 ? 'Sits on net cash' : 'Carries net debt'}; debt/equity ${d.de}${d.de <= 0.3 ? ' — a strong balance sheet' : d.de >= 1 ? ' — leverage worth watching' : ''}.`
        : 'Balance sheet needed to judge financial strength.'
    case 'cash':
      return d.cash_conv != null
        ? `Turns ${d.cash_conv}% of profit into operating cash${d.cash_conv >= 85 ? ' — high-quality earnings' : d.cash_conv < 60 ? ' — profits aren’t fully cash-backed' : ''}.`
        : 'Cash-flow statement needed to judge cash quality.'
    default: return p?.detail || ''
  }
}
// ── "What changed — and why" (deterministic YoY, latest vs prior year) ────────
function whatChanged(years, g) {
  if (years.length < 2) return []
  const L = years[years.length - 1], P = years[years.length - 2]
  const lp = L.pnl || {}, pp = P.pnl || {}, ld = L.d || {}, pd = P.d || {}
  const rel = (a, b) => (a != null && b) ? (a - b) / Math.abs(b) * 100 : null
  const out = []
  let d = rel(lp.revenue, pp.revenue)
  if (d != null) out.push({ h: `Revenue ${d >= 0 ? 'rose' : 'fell'} ${Math.abs(d).toFixed(1)}%`, w: `₹${money(pp.revenue)} → ₹${money(lp.revenue)} cr in ${L.fiscal_label}.` })
  d = rel(lp.net_profit, pp.net_profit)
  if (d != null) {
    const vs = (g.pat_yoy != null && g.rev_yoy != null) ? (g.pat_yoy < g.rev_yoy - 3 ? ' — slower than revenue, so net margin slipped' : g.pat_yoy > g.rev_yoy + 3 ? ' — faster than revenue, so net margin widened' : '') : ''
    out.push({ h: `Net profit ${d >= 0 ? 'rose' : 'fell'} ${Math.abs(d).toFixed(1)}%`, w: `to ₹${money(lp.net_profit)} cr${vs}.` })
  }
  if (ld.opm_pct != null && pd.opm_pct != null && Math.abs(ld.opm_pct - pd.opm_pct) >= 0.5) {
    const m = ld.opm_pct - pd.opm_pct
    out.push({ h: `Operating margin ${m >= 0 ? 'expanded' : 'compressed'} ${Math.abs(m).toFixed(1)} pts`, w: `${pd.opm_pct}% → ${ld.opm_pct}%.` })
  }
  if (ld.de != null && pd.de != null && Math.abs(ld.de - pd.de) >= 0.05)
    out.push({ h: `Leverage ${ld.de > pd.de ? 'rose' : 'eased'}`, w: `debt/equity ${pd.de} → ${ld.de}.` })
  if (ld.cash_conv != null && pd.cash_conv != null && Math.abs(ld.cash_conv - pd.cash_conv) >= 5)
    out.push({ h: `Cash conversion ${ld.cash_conv > pd.cash_conv ? 'improved' : 'weakened'}`, w: `${pd.cash_conv}% → ${ld.cash_conv}% of profit turned to cash.` })
  return out
}

// ── Peers & ratios (sector comparison, price-free fundamentals) ──────────────
const PEER_COLS = [
  { k: 'revenue', label: 'Revenue', full: 'Revenue from operations', tip: 'Latest full-year revenue (₹ crore).', fmt: v => v == null ? '—' : money(v) },
  { k: 'rev_cagr', label: 'Rev CAGR', full: 'Revenue CAGR', tip: 'Compound annual revenue growth (5y, else 3y).', fmt: v => pctTxt(v) },
  { k: 'opm_pct', label: 'OPM', fmt: v => pctTxt(v) },
  { k: 'npm_pct', label: 'Net margin', fmt: v => pctTxt(v) },
  { k: 'roe_pct', label: 'ROE', fmt: v => pctTxt(v) },
  { k: 'roce_pct', label: 'ROCE', fmt: v => pctTxt(v) },
  { k: 'de', label: 'D/E', fmt: v => v == null ? '—' : fmtRatio(v, 'x') },
  { k: 'interest_cover', label: 'Int cover', fmt: v => v == null ? '—' : fmtRatio(v, 'x') },
  { k: 'ccc', label: 'CCC', fmt: v => v == null ? '—' : Math.round(v) + 'd' },
  { k: 'cash_conv', label: 'Cash conv', fmt: v => pctTxt(v) },
]
function PeerTable({ peers }) {
  if (peers == null) return <div className="note">Loading peers…</div>
  if (!peers.length || (peers.length === 1 && peers[0]?.isSelf)) return <div className="note">No sector peers with reported financials yet — they’ll appear here as more companies are ingested.</div>
  const colVals = {}
  for (const c of PEER_COLS) colVals[c.k] = peers.map(p => p[c.k])
  return (
    <div className="scrollx">
      <table className="dt peers">
        <thead><tr>
          <th>Company</th>
          {PEER_COLS.map(c => (
            <th key={c.k} className="tip"
              onMouseEnter={e => showTip(e, `<span class="ff">${c.full || LABEL[c.k] || c.label}</span>${c.tip || FORMULA[c.k] || ''}`)}
              onMouseMove={moveTip} onMouseLeave={hideTip}>{c.label}</th>
          ))}
        </tr></thead>
        <tbody>
          {peers.map(p => (
            <tr key={p.ticker} className={p.isSelf ? 'selfrow' : ''}>
              <td className="pname">
                {p.isSelf ? <b>{p.name}</b> : <a href={`/company/${p.ticker}`}>{p.name}</a>}
                <span className="ptk">{p.ticker} · {p.fiscal_label}</span>
              </td>
              {PEER_COLS.map(c => (
                <td key={c.k} className="tip" style={{ background: shadeRank(c.k, p[c.k], colVals[c.k]) }}
                  onMouseEnter={e => showTip(e, `<span class="ff">${p.name}</span>${c.full || LABEL[c.k] || c.label} · ${c.fmt(p[c.k])} · ${p.fiscal_label}`)}
                  onMouseMove={moveTip} onMouseLeave={hideTip}>{c.fmt(p[c.k])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── In the news (company-matched recent articles) ────────────────────────────
const NCAT = {
  'indian-markets': 'Indian Markets', 'us-markets': 'US Markets', 'global-economy': 'Global',
  'macro-policy': 'Economy & Policy', 'banking-finance': 'Deals & Banking', 'investment-banking': 'Deals & Banking',
  'technology-it': 'Technology', 'pharma-health': 'Pharma', 'auto-ev': 'Auto & EV', 'energy-oil': 'Energy',
  'metals-mining': 'Metals', 'infrastructure': 'Infrastructure', 'fmcg-consumer': 'FMCG', 'renewables': 'Renewables',
  'real-estate': 'Real Estate', 'telecom-media': 'Telecom', 'crypto': 'Crypto',
}
const deEnt = (s) => (s || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&rsquo;/g, '’').replace(/&nbsp;/g, ' ')
function ago(iso) {
  if (!iso) return ''
  const d = (Date.now() - new Date(iso).getTime()) / 86400000
  if (d < 1) return 'today'; if (d < 2) return 'yesterday'
  if (d < 14) return `${Math.floor(d)}d ago`; if (d < 60) return `${Math.floor(d / 7)}w ago`
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}
function NewsList({ news }) {
  if (news == null) return <div className="note">Loading news…</div>
  if (!news.length) return <div className="note">No recent articles mention this company yet.</div>
  return (
    <div className="nwrap">
      {news.map(a => {
        const title = deEnt(a.title || a.headline || 'Untitled')
        const ex = deEnt(a.investor_take || a.simplified_article || '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim()
        return (
          <a className="ncard" key={a.id} href={`/article/${a.id}`}>
            <div className="nmeta">{a._rel === 'company' && <span className="ntag">● in the news</span>}{NCAT[a.category] || a.category || 'News'} · {ago(a.created_at)}{a.source ? ` · ${a.source}` : ''}</div>
            <div className="ntitle">{title}</div>
            {ex && <div className="nex">{ex.length > 160 ? ex.slice(0, 157).trimEnd() + '…' : ex}</div>}
          </a>
        )
      })}
    </div>
  )
}

export default function CompanyPage() {
  const { ticker } = useParams()
  const [data, setData] = useState(null)
  const [err, setErr] = useState(null)
  const [tab, setTab] = useState('overview')
  const [anaView, setAnaView] = useState('ratios')       // Analysis tab: 'ratios' | 'assumptions'
  const [assumpSeen, setAssumpSeen] = useState(false)    // mount the Assumptions panel only once opened
  const [open, setOpen] = useState(() => new Set())
  const toggle = (key) => setOpen(s => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n })
  const [sel, setSel] = useState(() => new Set(DEFAULT_RATIOS))
  const [showPicker, setShowPicker] = useState(false)
  const [peers, setPeers] = useState(null)
  const [news, setNews] = useState(null)
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem('fd_ratios')); if (Array.isArray(s)) setSel(new Set(s)) } catch { } }, [])
  useEffect(() => { try { localStorage.setItem('fd_ratios', JSON.stringify([...sel])) } catch { } }, [sel])
  const toggleRatio = (k) => setSel(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })

  useEffect(() => {
    let alive = true
    setData(null); setErr(null); setPeers(null); setNews(null)
    fetch(`/api/company?ticker=${encodeURIComponent(ticker)}`)
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => { if (!alive) return; ok ? setData(j) : setErr(j?.error || 'Failed to load.') })
      .catch(() => alive && setErr('Network error.'))
    // peers + news load in parallel and never block the page
    fetch(`/api/peers?ticker=${encodeURIComponent(ticker)}`)
      .then(r => r.json()).then(j => { if (alive) setPeers(j?.peers || []) }).catch(() => alive && setPeers([]))
    fetch(`/api/company-news?ticker=${encodeURIComponent(ticker)}`)
      .then(r => r.json()).then(j => { if (alive) setNews(j?.news || []) }).catch(() => alive && setNews([]))
    return () => { alive = false }
  }, [ticker])

  if (err) return <Shell><div className="state">{err}</div></Shell>
  if (!data) return <Shell><div className="state">Loading {String(ticker).toUpperCase()}…</div></Shell>

  const { company, price, analysis, source } = data
  // Mirror the basis research.js actually analysed (analysis.basisUsed) so the
  // statements, narrative and scorecard all describe the same entity — e.g. a
  // lender whose consolidated is a Yahoo "slim" series with no loan book is
  // analysed (and shown) from its primary-source standalone statements.
  const series = analysis.basisUsed === 'standalone'
    ? (analysis.standalone?.annual?.length ? analysis.standalone : analysis.consolidated)
    : (analysis.consolidated?.annual?.length ? analysis.consolidated : analysis.standalone)
  const years = series.annual || []
  const latest = years[years.length - 1]
  const sc = analysis.scorecard, g = analysis.growth, val = analysis.valuation
  const up = price?.change >= 0
  // TradingView symbol for the price chart. Indian *equities* only embed from
  // BSE in TradingView's free widget (NSE equities return "symbol not available"),
  // so use the BSE listing, keyed by the (shared) ticker.
  const tvSym = (company?.nse_symbol || company?.bse_symbol) ? 'BSE:' + (company.nse_symbol || company.bse_symbol) : null

  const rowsFor = (fields, picker) => fields.filter(([k]) => years.some(y => picker(y) && picker(y)[k] != null))
  // Life insurers file a premium/benefits two-account P&L and an investment-led
  // balance sheet — pick their dictionaries when premium/benefits are present.
  const isInsurer = years.some(y => y.pnl?.benefits_paid != null || y.pnl?.solvency_ratio != null)
  const pnlRows = rowsFor(isInsurer ? INSURER_PL_FIELDS : PNL_FIELDS, y => y.pnl)
  const bsYears = years.filter(y => y.balance_sheet)
  // lenders & insurers file a different balance sheet — pick the line-item dictionary that fits the data
  const bsDict = isInsurer ? INSURER_BS_FIELDS
    : bsYears.some(y => y.balance_sheet?.loans != null) ? NBFC_BS_FIELDS
    : bsYears.some(y => y.balance_sheet?.advances != null) ? BANK_BS_FIELDS
    : BS_FIELDS
  const cfYears = years.filter(y => y.cash_flow)
  const KEY_ROWS = new Set(['revenue', 'net_profit', 'total_assets', 'total_equity', 'total_equity_liab', 'cfo', 'closing_cash'])

  const StmtTable = ({ cols, fields, picker, unitNote, stmt }) => {
    const bd = (y, k) => (Array.isArray(y.breakdown?.[k]) ? y.breakdown[k] : [])
    const hasBD = (k) => cols.some(y => bd(y, k).length > 0)
    const children = (k) => { // union of sub-line labels, latest filing's order first
      const seen = new Map()
      for (let i = cols.length - 1; i >= 0; i--) for (const it of bd(cols[i], k)) if (!seen.has(it.label)) seen.set(it.label, it)
      return [...seen.values()]
    }
    return (
      <div className="scrollx">
        <table className="dt">
          <thead><tr><th>₹ crore{unitNote ? ` · ${unitNote}` : ''}</th>{cols.map(y => <th key={y.period_end}>{y.fiscal_label}</th>)}</tr></thead>
          <tbody>
            {fields.flatMap(([k, label]) => {
              const expand = hasBD(k)
              const key = `${stmt}:${k}`
              const isOpen = expand && open.has(key)
              const out = [
                <tr key={k} className={`${KEY_ROWS.has(k) ? 'hl' : ''}${expand ? ' par' : ''}`} onClick={expand ? () => toggle(key) : undefined}>
                  <td className="tip" onMouseEnter={e => showTip(e, stmtTipLabel(k, label))} onMouseMove={moveTip} onMouseLeave={hideTip}>{expand && <span className="exp">{isOpen ? '▾' : '▸'}</span>}{label}</td>
                  {cols.map(y => <td key={y.period_end} className="tip" onMouseEnter={e => showTip(e, stmtTipVal(k, label, y, picker(y)?.[k]))} onMouseMove={moveTip} onMouseLeave={hideTip}>{money(picker(y)?.[k])}</td>)}
                </tr>,
              ]
              if (isOpen) for (const c of children(k)) {
                const numeric = cols.some(y => { const it = bd(y, k).find(x => x.label === c.label); return it && it.value != null })
                out.push(numeric ? (
                  <tr key={`${k}::${c.label}`} className="sub">
                    <td className="child">{c.label}</td>
                    {cols.map(y => { const it = bd(y, k).find(x => x.label === c.label); return <td key={y.period_end}>{money(it?.value)}</td> })}
                  </tr>
                ) : (
                  <tr key={`${k}::${c.label}`} className="sub">
                    <td className="child">{c.label}</td>
                    <td className="notecell" colSpan={cols.length}>{c.note || '—'}</td>
                  </tr>
                ))
              }
              return out
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <Shell>
      {/* header */}
      <div className="hdr">
        <div>
          <div className="nm">{company?.name || ticker}</div>
          <div className="sub">{company?.nse_symbol || ticker} · BSE {company?.bse_code || '—'} · {company?.sector || '—'}
            {company?.listed_year ? ` · listed ${company.listed_year}` : ''}</div>
        </div>
        {price && (
          <div className="px">
            <div className="p">₹{money(price.price)}</div>
            <div className="c" style={{ color: up ? 'var(--up)' : 'var(--down)' }}>{signed(price.change, 2)} ({signed(price.changePct, 2)}%)</div>
            <div className="t">live · Yahoo</div>
          </div>
        )}
      </div>

      {/* price chart — TradingView */}
      {tvSym && (
        <div className="panel">
          <div className="subh">Price chart <span className="unit">live · TradingView</span></div>
          <div style={{ height: 360, width: '100%' }}>
            <TradingViewChart symbol={tvSym} name={company?.name} />
          </div>
          <a href={`https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSym)}`} target="_blank" rel="noopener noreferrer"
            style={{ display: 'block', textAlign: 'right', marginTop: 8, color: 'var(--accent)', textDecoration: 'none', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
            Open on TradingView ↗
          </a>
        </div>
      )}

      {/* health check — plain-language pillar ratings (mock style, no single score) */}
      <div className="panel hc">
        <div className="hch">
          <div className="hct">Health check <span className="hcq">— is this business healthy?</span></div>
          <div className="hcs">{sc.pillars.filter(p => p.score != null).length} pillars · rated from the stored numbers · {sc.confidence} confidence</div>
        </div>
        <div className="hcgrid">
          {sc.pillars.map(p => {
            const w = healthWord(p.score)
            return (
              <div className="hcp" key={p.key} onMouseEnter={e => showTip(e, `<span class="ff">${p.label}</span>${p.score == null ? 'Not enough data to rate this pillar.' : 'Rated ' + p.score + '/10 from the reported figures. Green ≥ 7.5 · Amber ≥ 5 · Red below.'}`)} onMouseMove={moveTip} onMouseLeave={hideTip}>
                <div className="hcpl"><span className="hcdot" style={{ background: w.color }} />{p.label}</div>
                <div className="hcword" style={{ color: w.color }}>{w.word}</div>
                <div className="hcsent">{plainPillar(p.key, g, latest?.d || {}, p)}</div>
                {p.detail && <div className="hcmetric">{p.detail}</div>}
              </div>
            )
          })}
        </div>
      </div>

      {/* tabs */}
      <div className="tabs">
        {['overview', 'financials', 'analysis'].map(t =>
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>

      {tab === 'overview' && (() => {
        const changes = whatChanged(years, g)
        const prev = years[years.length - 2]
        return (
          <>
            <div className="grid2">
              <div className="panel">
                <div className="ph">What changed — and why {prev && <span className="unit">{latest?.fiscal_label} vs {prev.fiscal_label}</span>}</div>
                {changes.length === 0 && <div className="note">Not enough reported years to compare.</div>}
                {changes.map((c, i) => (<div className="chg" key={i}><b>{c.h}</b> — {c.w}</div>))}
                <div className="note">Year-on-year moves, computed from the reported statements.</div>
              </div>
              <div className="panel">
                <div className="ph">Red flags &amp; what to watch</div>
                {analysis.redFlags.length === 0 && <div className="note oknote">✓ No red flags in the reported history — nothing material to watch.</div>}
                {analysis.redFlags.map((f, i) => (
                  <div className="flag" key={i}>
                    <span className="ftag" style={{ color: SEV[f.sev].c, background: SEV[f.sev].b }}>{SEV[f.sev].t}</span>
                    <div><b>{f.h}.</b> {f.w}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className="panel">
              <div className="ph">Revenue &amp; profit trend <span className="unit">₹ crore · rev CAGR {pctTxt(g.rev_cagr_5 ?? g.rev_cagr_3)} · profit CAGR {pctTxt(g.pat_cagr_5 ?? g.pat_cagr_3)} ({g.years}y)</span></div>
              <TrendBars years={years} />
            </div>
            <div className="panel">
              <div className="ph">In the news{news?.length ? <span className="unit">{news.some(n => n._rel === 'company') ? `coverage of ${company?.name?.split(/\s+/)[0] || 'this company'} + sector` : `recent ${company?.sector || 'sector'} news`}</span> : null}</div>
              <NewsList news={news} />
            </div>
          </>
        )
      })()}

      {tab === 'financials' && (
        <>
          <div className="panel"><div className="ph">Profit &amp; loss · {series === analysis.consolidated ? 'Consolidated' : 'Standalone'} <Prov /><span className="unit">tap a ▸ row to see its breakdown</span></div>
            <StmtTable cols={years} fields={pnlRows} picker={y => y.pnl} stmt="pnl" /></div>
          {bsYears.length > 0 && <div className="panel"><div className="ph">Balance sheet <Prov /></div>
            <StmtTable cols={bsYears} fields={rowsFor(bsDict, y => y.balance_sheet)} picker={y => y.balance_sheet} stmt="bs" /></div>}
          {cfYears.length > 0 && <div className="panel"><div className="ph">Cash flow <Prov /></div>
            <StmtTable cols={cfYears} fields={rowsFor(CF_FIELDS, y => y.cash_flow)} picker={y => y.cash_flow} stmt="cf" /></div>}
          {bsYears.length < years.length && <div className="note pad">Balance sheet &amp; cash flow for earlier years are being ingested from annual filings.</div>}
        </>
      )}

      {tab === 'analysis' && (() => {
        const selYear = RATIO_GROUPS.map(gp => ({ title: gp.title, rows: gp.rows.filter(([k]) => sel.has(k)) })).filter(g => g.rows.length)
        const selVal = VAL_GROUP.rows.filter(([k]) => sel.has(k))
        const allKeys = ALL_GROUPS.flatMap(g => g.rows.map(r => r[0]))
        const peerCount = (peers || []).filter(p => !p.isSelf).length
        return (
          <>
            <div className="anatoggle">
              <button className={anaView === 'ratios' ? 'on' : ''} onClick={() => setAnaView('ratios')}>Ratios</button>
              <button className={anaView === 'assumptions' ? 'on' : ''} onClick={() => { setAnaView('assumptions'); setAssumpSeen(true) }}>Assumptions</button>
            </div>
            {anaView === 'ratios' && (<>
            <div className="panel">
              <div className="ph">Peers &amp; ratios{peerCount ? <span className="unit">{company?.sector || ''} · vs {peerCount} sector {peerCount === 1 ? 'peer' : 'peers'} · green = best, red = worst</span> : null}</div>
              <PeerTable peers={peers} />
              {peerCount > 0 && <div className="note">Same-sector companies with reported financials, rank-shaded per column. Click a peer to open it. Valuation multiples (P/E, EV/EBITDA) coming once a price snapshot is stored.</div>}
            </div>
            <div className="panel">
              <div className="ph">Ratios <span className="unit">Derived ◐ · {sel.size} of {allKeys.length} shown</span>
                <button className="rbtn" onClick={() => setShowPicker(v => !v)}>{showPicker ? 'Done' : 'Customize ▾'}</button>
              </div>
              {showPicker && (
                <div className="rpick">
                  <div className="rpact">
                    <button onClick={() => setSel(new Set(allKeys))}>Select all</button>
                    <button onClick={() => setSel(new Set(DEFAULT_RATIOS))}>Default</button>
                    <button onClick={() => setSel(new Set())}>Clear</button>
                    <span className="rpnote">Tap any ratio to show/hide it. Your selection is saved on this device.</span>
                  </div>
                  {ALL_GROUPS.map(gp => (
                    <div className="pg" key={gp.title}>
                      <div className="pgt">{gp.title}</div>
                      <div className="pgc">
                        {gp.rows.map(([k, label]) => (
                          <button key={k} className={`rc${sel.has(k) ? ' on' : ''}`} onClick={() => toggleRatio(k)}>{label}</button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {selYear.length > 0 && (
                <div className="scrollx"><table className="dt">
                  <thead><tr><th>Ratio</th>{years.map(y => <th key={y.period_end}>{y.fiscal_label}</th>)}</tr></thead>
                  <tbody>
                    {selYear.map(gp => (
                      <Fragment key={gp.title}>
                        <tr className="grp"><td colSpan={years.length + 1}>{gp.title}</td></tr>
                        {gp.rows.map(([k, label, unit]) => (
                          <tr key={k}>
                            <td className="tip" onMouseEnter={e => showTip(e, tipLabel(k))} onMouseMove={moveTip} onMouseLeave={hideTip}>{label}</td>
                            {years.map(y => (
                              <td key={y.period_end} className="tip" style={{ background: shadeYear(k, y.d?.[k], years) }}
                                onMouseEnter={e => showTip(e, tipVal(k, y))} onMouseMove={moveTip} onMouseLeave={hideTip}>
                                {fmtRatio(y.d?.[k], unit)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table></div>
              )}
              {selVal.length > 0 && (<>
                <div className="subh">Valuation <span className="unit">live price × reported fundamentals</span></div>
                <div className="chips">{selVal.map(([k, label, unit]) => <Chip key={k} l={label} v={fmtRatio(val?.[k.slice(2)], unit)} />)}</div>
              </>)}
              {selYear.length === 0 && selVal.length === 0 && (
                <div className="note">No ratios selected — tap <b>Customize</b> to pick from all {allKeys.length} ratios.</div>
              )}
              <div className="note">Balance-sheet &amp; cash-flow ratios read "—" for years not yet ingested. Each ratio is computed only where its inputs were reported — nothing is estimated.</div>
            </div>
            </>)}
            {assumpSeen && (
              <div style={{ display: anaView === 'assumptions' ? 'block' : 'none' }}>
                <AssumptionsPanel ticker={ticker} name={company?.name} sector={company?.sector} />
              </div>
            )}
          </>
        )
      })()}

      <div className="footer">
        Statements: primary source — as filed by the company / audited results · {source === 'seed' ? 'bootstrap seed' : source} ·
        Price: Yahoo (live) · Ratios &amp; scores are computed (Derived) · Information &amp; education, not investment advice.
      </div>
    </Shell>
  )
}

function Prov() { return <span className="prov">● Reported · as filed</span> }
function Chip({ l, v, good }) {
  const col = good == null ? 'var(--text-primary)' : good >= 0 ? 'var(--up)' : 'var(--down)'
  return <div className="chip"><div className="cl">{l}</div><div className="cv" style={{ color: col }}>{v}</div></div>
}
function TrendBars({ years }) {
  const vals = years.map(y => ({ fy: y.fiscal_label, rev: y.pnl?.revenue ?? 0, pat: y.pnl?.net_profit ?? 0 }))
  const max = Math.max(1, ...vals.map(v => v.rev))
  return (
    <div className="trend">
      {vals.map(v => (
        <div className="tcol" key={v.fy}>
          <div className="tbars">
            <span className="tb rev" style={{ height: `${(v.rev / max) * 100}%` }} title={`Revenue ₹${money(v.rev)} cr`} />
            <span className="tb pat" style={{ height: `${(v.pat / max) * 100}%` }} title={`Profit ₹${money(v.pat)} cr`} />
          </div>
          <div className="tfy">{v.fy}</div>
        </div>
      ))}
      <div className="tlegend"><span><i className="rev" />Revenue</span><span><i className="pat" />Net profit</span></div>
    </div>
  )
}

function Shell({ children }) {
  return (
    <div className="research">
      <div className="rtop">
        <Link href="/company" className="rbrand">FinanceDigest <span>Research</span></Link>
        <CompanySearch />
      </div>
      {children}
      <style jsx global>{`
        .research{max-width:1000px;margin:0 auto;padding:20px 16px 60px;font-family:var(--font-ui);color:var(--text-primary);}
        .research .rtop{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:20px;padding-bottom:14px;border-bottom:1px solid var(--border-main);}
        .research .rbrand{font-family:var(--font-display);font-weight:800;font-size:16px;color:var(--text-primary);text-decoration:none;white-space:nowrap;}
        .research .rbrand span{color:var(--accent);}
        @media(max-width:560px){.research .rtop{flex-direction:column;align-items:stretch;}}
        .research .state{padding:80px 0;text-align:center;color:var(--text-secondary);font-size:15px;}
        .research .hdr{display:flex;justify-content:space-between;align-items:flex-start;gap:16px;margin-bottom:16px;}
        .research .nm{font-family:var(--font-display);font-size:30px;font-weight:700;letter-spacing:-.01em;line-height:1.1;}
        .research .sub{font-size:12.5px;color:var(--text-secondary);margin-top:5px;font-family:var(--font-mono);}
        .research .px{text-align:right;white-space:nowrap;}
        .research .px .p{font-size:24px;font-weight:700;font-family:var(--font-mono);}
        .research .px .c{font-size:13px;font-weight:600;}
        .research .px .t{font-size:10px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.05em;margin-top:2px;}
        .research .panel{background:var(--bg-card);border:1px solid var(--border-main);border-radius:var(--radius-card);padding:16px 18px;margin-bottom:14px;box-shadow:var(--shadow-card);}
        .research .ph{font-family:var(--font-ui);font-weight:700;font-size:13px;letter-spacing:.02em;margin-bottom:12px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
        .research .unit,.research .prov{font-weight:500;font-size:10px;color:var(--text-muted);font-family:var(--font-mono);text-transform:none;letter-spacing:0;}
        .research .prov{color:var(--up);}
        .research .sccard{display:flex;gap:20px;align-items:center;}
        .research .ring{flex:0 0 auto;width:84px;height:84px;border-radius:50%;display:flex;align-items:baseline;justify-content:center;background:conic-gradient(var(--ringcol) calc(var(--p,0)*1%),var(--bg-gist) 0);position:relative;}
        .research .ring::after{content:'';position:absolute;inset:7px;border-radius:50%;background:var(--bg-card);}
        .research .ring .rv{position:relative;z-index:1;font-size:30px;font-weight:800;font-family:var(--font-mono);color:var(--ringcol);}
        .research .ring .rl{position:relative;z-index:1;font-size:12px;color:var(--text-muted);margin-left:1px;align-self:flex-end;margin-bottom:14px;}
        .research .scmeta{flex:1;min-width:0;}
        .research .sct{font-weight:700;font-size:13px;margin-bottom:10px;display:flex;align-items:center;gap:8px;}
        .research .conf{font-size:10px;font-weight:600;padding:2px 7px;border-radius:100px;text-transform:uppercase;letter-spacing:.04em;}
        .research .conf.high{background:var(--up-bg);color:var(--up);} .research .conf.medium{background:var(--watch-bg);color:var(--watch);}
        .research .conf.low,.research .conf.none{background:var(--bg-gist);color:var(--text-muted);}
        .research .pillars{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px 18px;}
        .research .pillar .pl{font-size:11px;font-weight:600;color:var(--text-secondary);}
        .research .pbar{height:5px;border-radius:3px;background:var(--bg-gist);margin:4px 0;overflow:hidden;}
        .research .pbar span{display:block;height:100%;border-radius:3px;}
        .research .pillar .pd{font-size:10.5px;color:var(--text-muted);}
        .research .hch{margin-bottom:14px;}
        .research .hct{font-family:var(--font-display);font-weight:700;font-size:18px;letter-spacing:-.01em;}
        .research .hcq{font-family:var(--font-ui);font-weight:500;font-size:14px;color:var(--text-secondary);}
        .research .hcs{font-size:11px;color:var(--text-muted);font-family:var(--font-mono);margin-top:3px;}
        .research .hcgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(195px,1fr));gap:16px 18px;}
        .research .hcp{border-left:2px solid var(--border-main);padding-left:12px;cursor:help;}
        .research .hcpl{display:flex;align-items:center;gap:7px;font-size:10.5px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:.04em;}
        .research .hcdot{width:8px;height:8px;border-radius:50%;flex:0 0 auto;}
        .research .hcword{font-family:var(--font-display);font-weight:700;font-size:19px;margin:2px 0 5px;line-height:1;}
        .research .hcsent{font-size:12.5px;color:var(--text-primary);line-height:1.5;}
        .research .hcmetric{font-size:10.5px;color:var(--text-muted);font-family:var(--font-mono);margin-top:6px;}
        .research .chg{font-size:12.5px;line-height:1.55;color:var(--text-secondary);margin-bottom:8px;padding-bottom:8px;border-bottom:1px solid var(--border-light);}
        .research .chg:last-of-type{border-bottom:none;margin-bottom:0;}
        .research .chg b{color:var(--text-primary);font-weight:700;}
        .research .oknote{color:var(--up);}
        /* peers & ratios */
        .research .dt.peers td.pname{min-width:168px;}
        .research .pname a{color:var(--accent);text-decoration:none;font-weight:600;}
        .research .pname a:hover{text-decoration:underline;}
        .research .pname b{font-weight:800;color:var(--text-primary);}
        .research .ptk{display:block;font-size:10px;color:var(--text-muted);font-family:var(--font-mono);margin-top:1px;}
        .research .dt.peers tr.selfrow td{font-weight:700;}
        .research .dt.peers tr.selfrow td:first-child{box-shadow:inset 3px 0 0 var(--accent);}
        /* in the news */
        .research .nwrap{display:flex;flex-direction:column;}
        .research .ncard{display:block;padding:12px 10px;border-radius:10px;text-decoration:none;color:inherit;border-bottom:1px solid var(--border-light);transition:background .12s;}
        .research .ncard:last-child{border-bottom:none;}
        .research .ncard:hover{background:var(--bg-gist);}
        .research .nmeta{font-size:10.5px;color:var(--text-muted);font-family:var(--font-mono);text-transform:uppercase;letter-spacing:.03em;margin-bottom:3px;}
        .research .ntag{color:var(--accent);font-weight:700;margin-right:7px;}
        .research .ntitle{font-family:var(--font-display);font-weight:600;font-size:15px;line-height:1.3;color:var(--text-primary);letter-spacing:-.01em;}
        .research .nex{font-size:12.5px;color:var(--text-secondary);line-height:1.5;margin-top:4px;}
        .research .tabs{display:flex;gap:6px;margin:4px 0 14px;}
        .research .tabs button{border:1px solid var(--border-main);background:var(--bg-card);color:var(--text-secondary);padding:7px 16px;border-radius:100px;font-size:13px;font-weight:600;cursor:pointer;font-family:var(--font-ui);}
        .research .tabs button.on{background:var(--accent);color:#fff;border-color:var(--accent);}
        .research .grid2{display:grid;grid-template-columns:1fr 1fr;gap:14px;}
        @media(max-width:720px){.research .grid2{grid-template-columns:1fr;}.research .hdr{flex-direction:column;}.research .px{text-align:left;}}
        .research .chips{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;}
        .research .chip{background:var(--bg-gist);border-radius:var(--radius-sm);padding:10px 12px;}
        .research .chip .cl{font-size:10.5px;color:var(--text-muted);text-transform:uppercase;letter-spacing:.04em;}
        .research .chip .cv{font-size:19px;font-weight:700;font-family:var(--font-mono);margin-top:3px;}
        .research .note{font-size:11.5px;color:var(--text-muted);margin-top:10px;line-height:1.5;}
        .research .note.pad{padding:2px 2px 0;}
        .research .flag{display:flex;gap:9px;align-items:flex-start;font-size:12.5px;line-height:1.5;color:var(--text-secondary);margin-bottom:9px;}
        .research .flag b{color:var(--text-primary);}
        .research .ftag{flex:0 0 auto;font-size:9.5px;font-weight:700;padding:2px 7px;border-radius:5px;text-transform:uppercase;letter-spacing:.04em;margin-top:1px;}
        .research .scrollx{overflow-x:auto;margin:0 -4px;}
        .research .dt{width:100%;border-collapse:collapse;font-size:12.5px;font-family:var(--font-mono);}
        .research .dt th,.research .dt td{padding:6px 10px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--border-light);}
        .research .dt th:first-child,.research .dt td:first-child{text-align:left;position:sticky;left:0;background:var(--bg-card);font-family:var(--font-ui);min-width:160px;}
        .research .dt thead th{color:var(--text-muted);font-weight:600;font-size:11px;border-bottom:1px solid var(--border-main);}
        .research .dt tr.hl td{background:var(--up-bg);font-weight:700;}
        .research .dt tr.hl td:first-child{background:var(--up-bg);}
        .research .dt tr.par td:first-child{cursor:pointer;user-select:none;}
        .research .dt tr.par:hover td{background:var(--bg-gist);}
        .research .dt tr.par.hl:hover td{background:var(--up-bg);filter:brightness(.97);}
        .research .dt .exp{display:inline-block;width:15px;color:var(--text-muted);font-size:9px;vertical-align:middle;}
        .research .dt tr.sub td{background:var(--bg-gist);color:var(--text-secondary);font-size:12px;}
        .research .dt tr.sub td.child{padding-left:30px;font-family:var(--font-ui);font-weight:500;color:var(--text-secondary);background:var(--bg-gist);min-width:160px;}
        .research .dt tr.sub td.notecell{text-align:left;font-family:var(--font-ui);font-style:italic;color:var(--text-muted);font-size:11.5px;white-space:normal;}
        .research .dt tr.grp td{background:var(--bg-gist);font-family:var(--font-ui);font-weight:700;font-size:10.5px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-secondary);text-align:left;padding:9px 10px 7px;border-bottom:1px solid var(--border-main);}
        .research .dt td.tip{cursor:help;}
        .fdtip{position:fixed;z-index:2000;max-width:312px;background:var(--text-primary);color:var(--bg-card);font-family:var(--font-mono);font-size:11px;line-height:1.55;padding:9px 11px;border-radius:7px;box-shadow:0 8px 28px rgba(0,0,0,.28);opacity:0;transition:opacity .12s;pointer-events:none;}
        .fdtip .ff{display:block;color:var(--accent);font-size:9px;letter-spacing:.06em;text-transform:uppercase;margin-bottom:4px;}
        .research .ph .rbtn{margin-left:auto;border:1px solid var(--border-main);background:var(--bg-card);color:var(--accent);font-family:var(--font-ui);font-weight:700;font-size:11px;padding:4px 11px;border-radius:100px;cursor:pointer;}
        .research .rpick{background:var(--bg-gist);border:1px solid var(--border-light);border-radius:var(--radius-sm);padding:12px;margin-bottom:12px;}
        .research .rpact{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:10px;}
        .research .rpact button{border:1px solid var(--border-main);background:var(--bg-card);color:var(--text-secondary);font-family:var(--font-ui);font-weight:600;font-size:11px;padding:4px 10px;border-radius:100px;cursor:pointer;}
        .research .rpnote{font-size:10.5px;color:var(--text-muted);margin-left:2px;}
        .research .pg{margin-bottom:9px;}
        .research .pgt{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);margin-bottom:5px;}
        .research .pgc{display:flex;flex-wrap:wrap;gap:5px;}
        .research .rc{border:1px solid var(--border-main);background:var(--bg-card);color:var(--text-secondary);font-family:var(--font-ui);font-size:11px;padding:4px 9px;border-radius:7px;cursor:pointer;line-height:1.3;}
        .research .rc.on{background:var(--accent);color:#fff;border-color:var(--accent);}
        .research .subh{font-family:var(--font-ui);font-weight:700;font-size:12.5px;margin:16px 0 9px;color:var(--text-primary);display:flex;align-items:center;gap:8px;}
        .research .trend{display:flex;align-items:flex-end;gap:10px;height:170px;position:relative;padding-top:10px;}
        .research .tcol{flex:1;display:flex;flex-direction:column;align-items:center;height:100%;justify-content:flex-end;}
        .research .tbars{flex:1;display:flex;align-items:flex-end;gap:3px;width:100%;justify-content:center;}
        .research .tb{width:34%;border-radius:3px 3px 0 0;min-height:2px;}
        .research .tb.rev{background:var(--accent);} .research .tb.pat{background:var(--up);}
        .research .tfy{font-size:10px;color:var(--text-muted);margin-top:6px;font-family:var(--font-mono);}
        .research .tlegend{position:absolute;top:-2px;right:0;display:flex;gap:12px;font-size:10.5px;color:var(--text-secondary);}
        .research .tlegend i{display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:4px;vertical-align:middle;}
        .research .tlegend i.rev{background:var(--accent);} .research .tlegend i.pat{background:var(--up);}
        .research .anatoggle{display:flex;gap:20px;margin-bottom:14px;border-bottom:1px solid var(--border-main);}
        .research .anatoggle button{background:none;border:none;padding:0 0 10px;font-family:var(--font-ui);font-weight:600;font-size:14px;color:var(--text-muted);cursor:pointer;border-bottom:2px solid transparent;margin-bottom:-1px;}
        .research .anatoggle button:hover{color:var(--text-secondary);}
        .research .anatoggle button.on{color:var(--text-primary);border-bottom-color:var(--accent);}
        .research .footer{font-size:10.5px;color:var(--text-muted);line-height:1.6;margin-top:18px;border-top:1px solid var(--border-light);padding-top:12px;}
      `}</style>
    </div>
  )
}
