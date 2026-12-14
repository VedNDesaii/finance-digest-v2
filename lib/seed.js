// ============================================================================
// Bootstrap seed — real, PRIMARY-SOURCE figures so the research page renders
// before the Playwright ingestion job has populated Supabase. The API route
// uses this only as a fallback when the DB has no rows for a ticker.
//
// Infosys (INFY / BSE 500209): FY22–FY26 standalone P&L read directly from BSE
// result filings ("as furnished by the company"), each cross-checked to the
// rupee against Infosys's audited results. FY25 & FY26 balance sheet + cash flow
// are from Infosys's audited standalone results (infosys.com). All ₹ crore.
//
// `breakdown` holds the real line-item bifurcations BSE discloses: the FY22–FY24
// "other expenses" split (sub-contractors / software / travel / etc.) that is
// otherwise collapsed. Revenue-by-segment/geography is reported only in the
// consolidated annual report (image-only PDF) and is flagged "ingesting" rather
// than fabricated. Nothing here is estimated.
// ============================================================================

const INFY_COMPANY = {
  ticker: 'INFY', name: 'Infosys Ltd', nse_symbol: 'INFY', bse_code: '500209',
  isin: 'INE009A01021', sector: 'IT', industry: 'Information Technology Services',
  bse_slug: 'infosys-ltd', face_value: 5, incorporated: 1981, listed_year: 1993,
}

const u = (period_end, fiscal_label, pnl, balance_sheet = null, cash_flow = null, breakdown = null) => ({
  ticker: 'INFY', basis: 'standalone', period_type: 'annual',
  period_end, fiscal_label, currency: 'INR', unit: 'cr',
  pnl, balance_sheet, cash_flow, breakdown, audited: true, as_filed: true, source: 'BSE',
  source_url: `https://www.bseindia.com/stock-share-price/infosys-ltd/infy/500209/financials-results/`,
})

// revenue segment/geography lives only in the consolidated annual report (PDF) → flagged, not faked
const REV_BD = [{ label: 'By business segment & geography', note: 'Reported in the consolidated annual report — ingestion in progress' }]
// "other expenses" sub-split as disclosed in the BSE filing (₹ cr); sums to other_expenses
const oexp = (subcon, software, travel, comm, consult, other) => [
  { label: 'Cost of technical sub-contractors', value: subcon },
  { label: 'Cost of software packages & others', value: software },
  { label: 'Travel expenses', value: travel },
  { label: 'Communication expenses', value: comm },
  { label: 'Consultancy & professional charges', value: consult },
  { label: 'Other', value: other },
]

const INFY_ROWS = [
  u('2022-03-31', 'FY22', {
    revenue: 103940, other_income: 3224, total_income: 107164,
    employee_cost: 51664, depreciation: 2429, finance_cost: 128, other_expenses: 24448,
    total_expenses: 78669, pbt_before_exceptional: 28495, pbt: 28495,
    current_tax: 6960, deferred_tax: 300, tax: 7260, net_profit: 21235,
    eps_basic: 50.27, eps_diluted: 50.21,
  }, null, null, { revenue: REV_BD, other_expenses: oexp(16298, 2985, 731, 433, 1511, 2490) }),
  u('2023-03-31', 'FY23', {
    revenue: 124014, other_income: 3859, total_income: 127873,
    employee_cost: 62764, depreciation: 2753, finance_cost: 157, other_expenses: 30556,
    total_expenses: 96230, pbt_before_exceptional: 31643, pbt: 31643,
    current_tax: 8167, deferred_tax: 208, tax: 8375, net_profit: 23268,
    eps_basic: 55.48, eps_diluted: 55.42,
  }, null, null, { revenue: REV_BD, other_expenses: oexp(19096, 5214, 1227, 502, 1236, 3281) }),
  u('2024-03-31', 'FY24', {
    revenue: 128933, other_income: 7417, total_income: 136350,
    employee_cost: 65139, depreciation: 2944, finance_cost: 277, other_expenses: 32037,
    total_expenses: 100397, pbt_before_exceptional: 35953, pbt: 35953,
    current_tax: 7306, deferred_tax: 1413, tax: 8719, net_profit: 27234,
    eps_basic: 65.62, eps_diluted: 65.56,
  }, null, null, { revenue: REV_BD, other_expenses: oexp(18638, 6891, 1372, 489, 1059, 3588) }),
  u('2025-03-31', 'FY25', {
    revenue: 136592, other_income: 4782, total_income: 141374,
    employee_cost: 67466, depreciation: 2619, finance_cost: 221, other_expenses: 35627,
    total_expenses: 105933, pbt_before_exceptional: 35441, pbt: 35441,
    current_tax: 10836, deferred_tax: -963, tax: 9873, net_profit: 25568,
    eps_basic: 61.58, eps_diluted: 61.46,
  }, {
    ppe: 10070, rou_assets: 3078, cwip: 778, goodwill: 211, noncurrent_investments: 27371,
    noncurrent_fin_assets: 2376, deferred_tax_assets: 497, other_noncurrent_assets: 3387,
    total_noncurrent_assets: 47768, current_investments: 11147, trade_receivables: 26413,
    cash: 14265, current_fin_assets: 12776, other_current_assets: 12567,
    total_current_assets: 77168, total_assets: 124936, equity_capital: 2076, other_equity: 85256,
    total_equity: 87332, noncurrent_lease: 2694, other_noncurrent_liab: 3148, total_noncurrent_liab: 5842,
    current_lease: 765, trade_payables: 2728, other_current_liab: 27276, provisions: 993,
    total_current_liab: 31762, total_equity_liab: 124936,
  }, {
    cfo: 29409, cfi: -1956, cff: -21379, net_change: 6074, opening_cash: 8191, closing_cash: 14265, capex: 1587,
  }, { revenue: REV_BD }),
  u('2026-03-31', 'FY26', {
    revenue: 148819, other_income: 6491, total_income: 155310,
    employee_cost: 73239, depreciation: 2394, finance_cost: 207, other_expenses: 39567,
    total_expenses: 115407, pbt_before_exceptional: 39903, exceptional: -1146, pbt: 38757,
    current_tax: 10459, deferred_tax: -913, tax: 9546, net_profit: 29211,
    eps_basic: 70.87, eps_diluted: 70.78,
  }, {
    ppe: 10774, rou_assets: 2851, cwip: 512, goodwill: 211, noncurrent_investments: 26036,
    noncurrent_fin_assets: 1840, deferred_tax_assets: 1347, other_noncurrent_assets: 2689,
    total_noncurrent_assets: 46260, current_investments: 12039, trade_receivables: 30337,
    cash: 8727, current_fin_assets: 14959, other_current_assets: 14369,
    total_current_assets: 80431, total_assets: 126691, equity_capital: 2027, other_equity: 78847,
    total_equity: 80874, noncurrent_lease: 2815, other_noncurrent_liab: 3365, total_noncurrent_liab: 6180,
    current_lease: 934, trade_payables: 3539, other_current_liab: 34100, provisions: 1064,
    total_current_liab: 39637, total_equity_liab: 126691,
  }, {
    cfo: 28164, cfi: 4085, cff: -37787, net_change: -5538, opening_cash: 14265, closing_cash: 8727, capex: 2170,
  }, { revenue: REV_BD }),
]

const SEED = { INFY: { company: INFY_COMPANY, rows: INFY_ROWS } }

export function getSeed(ticker) {
  return SEED[String(ticker || '').toUpperCase()] || null
}
export function seededTickers() { return Object.keys(SEED) }
