// ============================================================================
// BSE Ind-AS financial-results XBRL parser — Layer 2 (balance sheet + cash flow
// + consolidated), the depth the P&L-only BSE result page can't give.
//
// Input: the text of a BSE "Main_Ind_As_<scrip>_<ts>.xml" instance document
//   (taxonomy http://www.bseindia.com/xbrl/fin/2020-03-31/in-bse-fin).
// Output: one normalized period row { basis, period_end, fiscal_label, pnl,
//   balance_sheet, cash_flow } with keys matching lib/research.js FIELD maps.
//
// Context model (verified against Infosys FY24, exact to the rupee):
//   - annual P&L + cash flow  → the 12-month DURATION context (no dimension)
//   - balance sheet           → the latest INSTANT context (no dimension)
// Monetary facts are in rupees → ÷1e7 for ₹ crore. EPS is per-share (no scaling).
// A line the filing doesn't carry is simply absent (→ null downstream, "—" in UI).
// Nothing is inferred or fabricated.
// ============================================================================

const PL_MAP = {
  RevenueFromOperations: 'revenue',
  OtherIncome: 'other_income',
  Income: 'total_income',
  CostOfMaterialsConsumed: 'material_cost',
  PurchasesOfStockInTrade: 'purchases',
  ChangesInInventoriesOfFinishedGoodsWorkInProgressAndStockInTrade: 'inventory_change',
  EmployeeBenefitExpense: 'employee_cost',
  FinanceCosts: 'finance_cost',
  DepreciationDepletionAndAmortisationExpense: 'depreciation',
  OtherExpenses: 'other_expenses',
  Expenses: 'total_expenses',
  ProfitBeforeExceptionalItemsAndTax: 'pbt_before_exceptional',
  ExceptionalItemsBeforeTax: 'exceptional',
  ProfitBeforeTax: 'pbt',
  CurrentTax: 'current_tax',
  DeferredTax: 'deferred_tax',
  TaxExpense: 'tax',
  ProfitLossForPeriod: 'net_profit',
}

// EPS tags (per-share — NOT divided by 1e7). Tried in order, first present wins.
const EPS_MAP = [
  ['BasicEarningsLossPerShareFromContinuingAndDiscontinuedOperations', 'eps_basic'],
  ['DilutedEarningsLossPerShareFromContinuingAndDiscontinuedOperations', 'eps_diluted'],
  ['BasicEarningsLossPerShareFromContinuingOperations', 'eps_basic'],
  ['DilutedEarningsLossPerShareFromContinuingOperations', 'eps_diluted'],
]

// --- Banking (RBI-format) XBRL: same in-bse-fin namespace, different vocabulary.
// Keys align with the non-bank P&L where meaningful (interest earned = topline
// revenue; interest expended = finance cost; total expenditure ex-provisions =
// total_expenses) plus bank-specific ones, matching lib/bseParse.js BANK_MAP.
const BANK_PL_MAP = {
  InterestEarned: 'revenue',
  OtherIncome: 'other_income',
  Income: 'total_income',
  InterestExpended: 'finance_cost',
  ExpenditureExcludingProvisionsAndContingencies: 'total_expenses',
  OperatingProfitBeforeProvisionAndContingencies: 'operating_profit',
  ProvisionsOtherThanTaxAndContingencies: 'provisions',
  ProfitLossFromOrdinaryActivitiesBeforeTax: 'pbt',
  ProfitBeforeExtraordinaryItemsAndTax: 'pbt',
  TaxExpense: 'tax',
}
const BANK_EPS_MAP = [
  ['BasicEarningsPerShareAfterExtraordinaryItems', 'eps_basic'],
  ['DilutedEarningsPerShareAfterExtraordinaryItems', 'eps_diluted'],
  ['BasicEarningsPerShareBeforeExtraordinaryItems', 'eps_basic'],
  ['DilutedEarningsPerShareBeforeExtraordinaryItems', 'eps_diluted'],
]
const BANK_BS_MAP = {
  Capital: 'equity_capital',
  ReservesAndSurplus: 'other_equity',
  Deposits: 'deposits',
  Borrowings: 'borrowings',
  OtherLiabilitiesAndProvisions: 'other_liab',
  CapitalAndLiabilities: 'total_equity_liab',
  Investments: 'investments',
  Advances: 'advances',
  FixedAssets: 'ppe',
  OtherAssets: 'other_assets',
  Assets: 'total_assets',
}

const BS_MAP = {
  PropertyPlantAndEquipment: 'ppe',
  RightofuseAssets: 'rou_assets',
  CapitalWorkInProgress: 'cwip',
  Goodwill: 'goodwill',
  NoncurrentInvestments: 'noncurrent_investments',
  NoncurrentFinancialAssets: 'noncurrent_fin_assets',
  DeferredTaxAssetsNet: 'deferred_tax_assets',
  OtherNoncurrentAssets: 'other_noncurrent_assets',
  NoncurrentAssets: 'total_noncurrent_assets',
  CurrentInvestments: 'current_investments',
  TradeReceivablesCurrent: 'trade_receivables',
  CashAndCashEquivalents: 'cash',
  OtherCurrentFinancialAssets: 'current_fin_assets',
  OtherCurrentAssets: 'other_current_assets',
  CurrentAssets: 'total_current_assets',
  Assets: 'total_assets',
  EquityShareCapital: 'equity_capital',
  OtherEquity: 'other_equity',
  Equity: 'total_equity',
  OtherNoncurrentLiabilities: 'other_noncurrent_liab',
  NoncurrentLiabilities: 'total_noncurrent_liab',
  TradePayablesCurrent: 'trade_payables',
  OtherCurrentLiabilities: 'other_current_liab',
  CurrentLiabilities: 'total_current_liab',
  EquityAndLiabilities: 'total_equity_liab',
}

const CF_MAP = {
  CashFlowsFromUsedInOperatingActivities: 'cfo',
  CashFlowsFromUsedInInvestingActivities: 'cfi',
  CashFlowsFromUsedInFinancingActivities: 'cff',
  IncreaseDecreaseInCashAndCashEquivalents: 'net_change',
  CashAndCashEquivalentsCashFlowStatement: 'closing_cash',
}

const toNum = (s) => { if (s == null) return null; const n = parseFloat(String(s).replace(/,/g, '').trim()); return isFinite(n) ? n : null }
const CR = 1e7 // rupees → ₹ crore

function fyLabel(endDate) {
  // fiscal year ends 31 Mar → FY = end year (e.g. 2024-03-31 → FY24)
  const m = /^(\d{4})-(\d{2})-/.exec(endDate || '')
  if (!m) return null
  let yr = +m[1]
  if (+m[2] <= 3) { /* Jan-Mar: already the FY end year */ } else { yr += 1 }
  return 'FY' + String(yr).slice(-2)
}

// Parse <xbrli:context> blocks → { id: {inst, sd, ed, hasDim} }
function parseContexts(text) {
  const ctx = {}
  for (const m of text.matchAll(/<xbrli:context id="([^"]+)">([\s\S]*?)<\/xbrli:context>/g)) {
    const id = m[1], b = m[2]
    ctx[id] = {
      inst: (b.match(/<xbrli:instant>([^<]+)</) || [])[1] || null,
      sd: (b.match(/<xbrli:startDate>([^<]+)</) || [])[1] || null,
      ed: (b.match(/<xbrli:endDate>([^<]+)</) || [])[1] || null,
      hasDim: /xbrldi:explicitMember/.test(b),
    }
  }
  return ctx
}

// Index every fact → map "localName|contextRef" = signed numeric (raw rupees / per-share)
function parseFacts(text) {
  const facts = {}
  const re = /<in-bse-fin:([A-Za-z0-9]+)\b([^>]*)>([^<]*)<\/in-bse-fin:\1>/g
  let m
  while ((m = re.exec(text))) {
    const tag = m[1], attrs = m[2], raw = m[3]
    const cm = attrs.match(/contextRef="([^"]+)"/)
    if (!cm) continue
    if (/xsi:nil="true"/.test(attrs)) continue
    let v = toNum(raw)
    if (v == null) continue
    if (/sign="-"/.test(attrs)) v = -v
    facts[`${tag}|${cm[1]}`] = v
  }
  return facts
}

/**
 * Parse a BSE Main_Ind_As XBRL instance into a normalized annual period row.
 * @param text  the .xml text
 * @param opts  { basis:'standalone'|'consolidated', source_url }
 */
function parseXbrl(text, opts = {}) {
  const ctx = parseContexts(text)
  const facts = parseFacts(text)

  // choose the annual 12-month duration context + the latest balance-sheet instant
  let annualCtx = null, bsCtx = null
  for (const [id, c] of Object.entries(ctx)) {
    if (c.hasDim) continue
    if (c.sd && c.ed) {
      const days = (new Date(c.ed) - new Date(c.sd)) / 86400000
      if (days > 300 && (!annualCtx || c.ed > ctx[annualCtx].ed)) annualCtx = id
    }
    if (c.inst && (!bsCtx || c.inst > ctx[bsCtx].inst)) bsCtx = id
  }

  const headBasis = (text.match(/NatureOfReportStandaloneConsolidated[^>]*>([^<]+)</) || [])[1]
  const basis = opts.basis || (headBasis ? headBasis.trim().toLowerCase() : 'standalone')
  const period_end = (bsCtx && ctx[bsCtx].inst) || (annualCtx && ctx[annualCtx].ed) || null

  const g = (tag, c) => { const v = facts[`${tag}|${c}`]; return v == null ? null : +(v / CR).toFixed(2) }
  const sum = (tags, c) => { let s = null; for (const t of tags) { const v = facts[`${t}|${c}`]; if (v != null) s = (s || 0) + v } return s == null ? null : +(s / CR).toFixed(2) }

  // Banks file RBI-format results (InterestEarned, Deposits, Advances…) — a
  // different vocabulary that must NOT flow through the generic maps.
  const isBank = /<in-bse-fin:InterestEarned\b/.test(text)

  // P&L (annual duration)
  const pnl = {}
  if (annualCtx) {
    const PL = isBank ? BANK_PL_MAP : PL_MAP
    for (const [tag, key] of Object.entries(PL)) { const v = g(tag, annualCtx); if (v != null && !(key in pnl)) pnl[key] = v }
    if (isBank) {
      // consolidated net profit = after minority interest & share of associates when present
      const np = g('ProfitLossAfterTaxesMinorityInterestAndShareOfProfitLossOfAssociates', annualCtx)
        ?? g('ProfitLossForThePeriod', annualCtx) ?? g('ProfitLossFromOrdinaryActivitiesAfterTax', annualCtx)
      if (np != null) pnl.net_profit = np
      // asset quality (monetary; 0/absent → skip). May sit in the annual or the instant context.
      for (const [tag, key] of [['GrossNonPerformingAssets', 'gnpa'], ['NonPerformingAssets', 'nnpa']]) {
        const v = g(tag, annualCtx) ?? (bsCtx ? g(tag, bsCtx) : null); if (v) pnl[key] = v
      }
    } else {
      const np = g('ProfitLossForPeriod', annualCtx); if (np != null) pnl.net_profit = np
    }
    // 0 = BSE placeholder for an unreported per-share figure → treat as absent.
    const EPS = isBank ? BANK_EPS_MAP : EPS_MAP
    for (const [tag, key] of EPS) { if (!(key in pnl)) { const v = facts[`${tag}|${annualCtx}`]; if (v != null && v !== 0) pnl[key] = v } }
  }

  // Balance sheet (instant)
  const balance_sheet = {}
  if (bsCtx) {
    if (isBank) {
      for (const [tag, key] of Object.entries(BANK_BS_MAP)) { const v = g(tag, bsCtx); if (v != null) balance_sheet[key] = v }
      const cash = sum(['CashAndBalancesWithReserveBankOfIndia', 'BalancesWithBanksAndMoneyAtCallAndShortNotice'], bsCtx); if (cash != null) balance_sheet.cash = cash
      if (balance_sheet.equity_capital != null || balance_sheet.other_equity != null)
        balance_sheet.total_equity = +((balance_sheet.equity_capital || 0) + (balance_sheet.other_equity || 0)).toFixed(2)
    } else {
      for (const [tag, key] of Object.entries(BS_MAP)) { const v = g(tag, bsCtx); if (v != null) balance_sheet[key] = v }
      const borrow = sum(['BorrowingsNoncurrent', 'BorrowingsCurrent'], bsCtx); if (borrow != null) balance_sheet.borrowings = borrow
      const prov = sum(['ProvisionsCurrent', 'ProvisionsNoncurrent'], bsCtx); if (prov != null) balance_sheet.provisions = prov
      const ncl = sum(['LeaseLiabilitiesNoncurrent', 'FinanceLeaseLiabilitiesNoncurrent'], bsCtx); if (ncl != null) balance_sheet.noncurrent_lease = ncl
      const cl = sum(['LeaseLiabilitiesCurrent', 'FinanceLeaseLiabilitiesCurrent'], bsCtx); if (cl != null) balance_sheet.current_lease = cl
    }
  }

  // Cash flow (annual duration)
  const cash_flow = {}
  if (annualCtx) {
    for (const [tag, key] of Object.entries(CF_MAP)) { const v = g(tag, annualCtx); if (v != null) cash_flow[key] = v }
    if (!isBank) {
      const capex = sum(['PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities', 'PurchaseOfIntangibleAssetsClassifiedAsInvestingActivities', 'PurchaseOfIntangibleAssetsUnderDevelopment'], annualCtx)
      if (capex != null) cash_flow.capex = capex
    }
    if (cash_flow.closing_cash != null && cash_flow.net_change != null) cash_flow.opening_cash = +(cash_flow.closing_cash - cash_flow.net_change).toFixed(2)
  }

  const ok = pnl.revenue != null && period_end != null && (Object.keys(balance_sheet).length > 0 || Object.keys(cash_flow).length > 0)
  return {
    basis,
    period_type: 'annual',
    period_end,
    fiscal_label: fyLabel(period_end),
    kind: isBank ? 'bank' : 'general',
    currency: 'INR', unit: 'cr',
    pnl, balance_sheet, cash_flow,
    audited: /WhetherResultsAreAuditedOrUnaudited[^>]*>\s*Audited/i.test(text) || /<in-bse-fin:WhetherResultsAreAuditedOrUnaudited[^>]*>Audited/i.test(text),
    as_filed: true, source: 'BSE-XBRL', source_url: opts.source_url || null,
    _ok: ok,
  }
}

module.exports = { parseXbrl, PL_MAP, BS_MAP, CF_MAP }
