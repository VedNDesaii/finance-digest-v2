// ============================================================================
// BSE Ind-AS financial-results XBRL parser — Layer 2 (balance sheet + cash flow
// + consolidated), the depth the P&L-only BSE result page can't give.
//
// Handles every BSE results serialization:
//   - older in-bse-fin taxonomy (2020-03-31): Main_Ind_As (general), Banking_
//     (banks), NBFC_ (NBFCs/HFCs) — plain XBRL <in-bse-fin:Tag …>rupees</…>.
//   - newer in-capmkt taxonomy (2026-01-31) "Integrated_Finance" family:
//       · _NBFC / IFNBFC            → plain XBRL <in-capmkt:Tag …>rupees</…>
//       · _Ind_As / IFIndAs         → inline XBRL <ix:nonFraction name='in-capmkt:Tag'
//                                       scale='7' …>display</ix:nonFraction> (value ×10^scale)
// Both taxonomies reuse the same local tag names, so the maps below are shared.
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
  Inventories: 'inventories',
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

// --- NBFC / HFC (financial-company) balance sheet: no current/noncurrent split,
// a flat "financial assets / liabilities" format. Debt comes in several lines
// (debt securities + bank borrowings + subordinated + deposits) → summed to total_debt.
const NBFC_BS_MAP = {
  CashAndCashEquivalents: 'cash',
  BankBalanceOtherThanCashAndCashEquivalents: 'bank_balance',
  Loans: 'loans',
  Investments: 'investments',
  PropertyPlantAndEquipment: 'ppe',
  Goodwill: 'goodwill',
  Assets: 'total_assets',
  EquityShareCapital: 'equity_capital',
  OtherEquity: 'other_equity',
  Equity: 'total_equity',
  DebtSecurities: 'debt_securities',
  Borrowings: 'borrowings',
  SubordinatedLiabilities: 'subordinated_liab',
  Deposits: 'deposits',
  Provisions: 'provisions',
  EquityAndLiabilities: 'total_equity_liab',
}

// --- Life insurers (SEBI "IFLI" taxonomy IntegratedFinance_LI, in-capmkt ns):
// a two-account structure — Policyholders' Revenue A/c + Shareholders' P&L. We
// surface the headline line items. GrossPremiumIncome is stored as `revenue` so
// the generic growth/valuation engine reads premium as the topline.
const INSURER_PL_MAP = {
  GrossPremiumIncome: 'revenue',                 // gross written premium (UI: "Gross premium")
  IncomeFromInvestmentsNet: 'investment_income',
  Income: 'total_income',                        // policyholders' revenue-account total income
  BenefitsPaidNet: 'benefits_paid',              // claims & benefits
  Commission: 'commission',
  ExpensesOfManagement: 'opex',
  ChangeInActuarialLiability: 'change_actuarial',
  Expenses: 'total_expenses',
  NetSurplusDeficit: 'surplus',
  ProfitLossBeforeTax: 'pbt',                    // shareholders' account
  ProfitLossAfterTaxAndExtraordinaryItems: 'net_profit',
}
// Insurers file a single "Basic & Diluted" EPS (per-share — raw, not ÷1e7).
const INSURER_EPS_MAP = [
  ['BasicAndDilutedEPSAfterExtraordinaryItemsNetOfTaxExpenseForThePeriodNotToBeAnnualized', 'eps_basic'],
  ['BasicAndDilutedEPSBeforeExtraordinaryItemsNetOfTaxExpenseForThePeriodNotToBeAnnualized', 'eps_basic'],
]
// Regulatory/efficiency ratios are filed as RATIOS, not rupees → read raw (no ÷1e7).
const INSURER_RATIO_MAP = {
  SolvencyRatio: 'solvency_ratio',               // e.g. 2.30 (×) — regulatory floor 1.50
  ExpensesOfManagementRatio: 'expense_ratio',    // fraction, e.g. 0.186 = 18.6%
}
// Balance sheet (instant): investments ARE the AUM; equity = share capital + reserves.
const INSURER_BS_MAP = {
  Investments: 'investments',                    // total AUM (shareholders + policyholders + linked)
  InvestmentsShareholdersFund: 'investments_sh',
  InvestmentsPolicyholders: 'investments_ph',
  AssetsHeldToCoverLinkedLiabilities: 'linked_assets',
  FixedAssets: 'ppe',
  Assets: 'total_assets',
  ShareCapital: 'equity_capital',
  ReservesAndSurplus: 'other_equity',
  FundsForFutureAppropriation: 'ffa',            // policyholders' funds for future appropriation
}

// --- General insurers (SEBI "IFGI" taxonomy IntegratedFinance_GI, in-capmkt ns;
// older filings use the in-bse-fin "GI_" serialization with IDENTICAL local names,
// so one map set parses both). GI files a Revenue (policyholders') account + a P&L
// (shareholders') account over a Sources/Application-of-Funds balance sheet.
// GrossPremiumsWritten is the topline → stored as `revenue` so the generic
// growth/valuation engine reads premium as the topline (mirrors life-insurer IFLI).
// Net incurred claims are stored as `benefits_paid` to reuse the insurer
// "claims & benefits" UI row.
const GI_PL_MAP = {
  GrossPremiumsWritten: 'revenue',               // gross written premium (UI: "Gross premium")
  NetPremiumWritten: 'net_premium',
  PremiumEarned: 'premium_earned',               // net earned premium
  IncomeFromInvestmentsNet: 'investment_income',
  OperatingIncome: 'total_income',
  IncurredClaims: 'benefits_paid',               // net incurred claims (reuses insurer UI row)
  CommissionsAndBrokerageNet: 'commission',
  OperatingExpenses: 'opex',
  UnderwritingProfitOrLoss: 'underwriting_profit',
  ProfitOrLossBeforeTax: 'pbt',                  // shareholders' account
  ProfitLossAfterTax: 'net_profit',
  ProvisionForTax: 'tax',
}
// GI efficiency ratios are filed as RATIOS, not rupees → read raw (no ÷1e7).
// NB: the GI `SolvencyRatio` fact is NOT the life-insurer solvency margin (it files
// as ~0.04, not the ~2× regulatory ratio) — incomparable, so deliberately NOT mapped.
// The combined ratio (<1 = underwriting profit) is the real GI health metric.
const GI_RATIO_MAP = {
  CombinedRatio: 'combined_ratio',               // claims ratio + expense ratio; <1 = underwriting profit
  ExpensesOfManagementRatio: 'expense_ratio',    // fraction, e.g. 0.011 = 1.1%
}
// Balance sheet (instant): GI "Sources/Application of Funds" format. Investments are
// the float; net worth = share capital + reserves (the fair-value-change reserve is a
// separate, unrealized line and is excluded — the standard book-value view).
const GI_BS_MAP = {
  Investments: 'investments',
  InvestmentsShareholders: 'investments_sh',
  InvestmentsPolicyholders: 'investments_ph',
  CashAndBankBalances: 'cash',
  FixedAssets: 'ppe',
  ShareCapital: 'equity_capital',
  ReservesAndSurplus: 'other_equity',
  // NB: the GI "Assets"/"Application of Funds" line is NET of current liabilities
  // (not gross total assets — it can even fall below equity, as for ICICIGI), so it
  // is deliberately NOT mapped to total_assets. `investments` carries the size here.
}

const CF_MAP = {
  CashFlowsFromUsedInOperatingActivities: 'cfo',
  CashFlowsFromUsedInInvestingActivities: 'cfi',
  CashFlowsFromUsedInFinancingActivities: 'cff',
  IncreaseDecreaseInCashAndCashEquivalents: 'net_change',
  CashAndCashEquivalentsCashFlowStatement: 'closing_cash',
  DividendsPaidClassifiedAsFinancingActivities: 'dividends',
}

const toNum = (s) => { if (s == null) return null; const n = parseFloat(String(s).replace(/,/g, '').trim()); return isFinite(n) ? n : null }
const CR = 1e7 // rupees → ₹ crore

function fyLabel(endDate) {
  // Label by the calendar year the period ends in: 31 Mar 2026 → FY26 (Indian
  // March-year filers) and 31 Dec 2025 → FY25 (calendar/Dec-year filers, e.g. ABB).
  // (The old +1 for non-March ends over-counted Dec filers by a year.)
  const m = /^(\d{4})-\d{2}-/.exec(endDate || '')
  return m ? 'FY' + String(m[1]).slice(-2) : null
}

// Parse <xbrli:context> blocks → { id: {inst, sd, ed, hasDim} }.
// Tolerates the inline-XBRL form too: <xbrli:context id='OneD' xmlns:xbrli='…'>
// (single quotes + attributes after the id); plain .xml uses <xbrli:context id="…">.
function parseContexts(text) {
  const ctx = {}
  for (const m of text.matchAll(/<(?:xbrli:)?context id=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
    const id = m[1], b = m[2]
    const pick = (tag) => (b.match(new RegExp('<(?:xbrli:)?' + tag + '>([^<]+)<')) || [])[1] || null
    ctx[id] = {
      inst: pick('instant'),
      sd: pick('startDate'),
      ed: pick('endDate'),
      hasDim: /explicitMember/.test(b),
    }
  }
  return ctx
}

// Index every fact → map "localName|contextRef" = signed numeric, stored as the
// raw value (rupees for monetary, per-share for EPS); ÷CR is applied at read time.
// Covers all three serializations:
//   · plain in-bse-fin / in-capmkt  → <ns:Tag contextRef …>value</ns:Tag>
//   · inline XBRL                   → <ix:nonFraction name='ns:Tag' scale='S' …>display</ix:nonFraction>
// scale (iXBRL only) multiplies by 10^S; it is absent on plain filings (→ ×1),
// so the proven in-bse-fin behaviour is unchanged.
function parseFacts(text) {
  const facts = {}
  const put = (name, attrs, raw) => {
    if (!name) return
    if (/xsi:nil=['"]true['"]/.test(attrs)) return
    const cm = attrs.match(/contextRef=['"]([^'"]+)['"]/)
    if (!cm) return
    let v = toNum(raw)
    if (v == null) return
    const sc = attrs.match(/\bscale=['"](-?\d+)['"]/)
    if (sc) v *= Math.pow(10, +sc[1])
    if (/sign=['"]-['"]/.test(attrs)) v = -v
    facts[`${name}|${cm[1]}`] = v
  }
  let m
  // plain XBRL facts — in-bse-fin (older) and in-capmkt (Integrated_Finance) share local names
  const reP = /<(?:in-bse-fin|in-capmkt):([A-Za-z0-9]+)\b([^>]*)>([^<]*)<\/(?:in-bse-fin|in-capmkt):\1>/g
  while ((m = reP.exec(text))) put(m[1], m[2], m[3])
  // inline XBRL facts — <ix:nonFraction name='ns:Local' …>display</ix:nonFraction>
  const reI = /<ix:nonFraction\b([^>]*)>([^<]*)<\/ix:nonFraction>/g
  while ((m = reI.exec(text))) {
    const nm = m[1].match(/name=['"][\w-]+:([A-Za-z0-9]+)['"]/)
    if (nm) put(nm[1], m[1], m[2])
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
  // SEBI results convention (NSE filings, and BSE quarterly/integrated): the full-year
  // column is contextRef "FourD" and the balance-sheet instant is "OneI" — identified by
  // NAME, not dates. Older NSE instances mis-stamp FourD as a 90-day period (so the date
  // scan above misses it) or omit the base context definition entirely (facts still
  // reference it). Fall back to the convention only when the date scan found nothing, so
  // the proven BSE Main_Ind_As / Integrated_Finance path is unchanged. We only ever feed
  // this parser the annual (March/Q4) filing, where FourD == the full year.
  const refUsed = (id) => { const suf = '|' + id; for (const k in facts) if (k.endsWith(suf)) return true; return false }
  if (!annualCtx && refUsed('FourD')) annualCtx = 'FourD'
  if (!bsCtx && refUsed('OneI')) bsCtx = 'OneI'

  const headBasis = (text.match(/NatureOfReportStandaloneConsolidated[^>]*>([^<]+)</) || [])[1]
  const basis = opts.basis || (headBasis ? headBasis.trim().toLowerCase() : 'standalone')
  // period end: a real context's date wins; else the caller's hint (older NSE instances
  // omit the base context definition, so the date is only in the filing list).
  const period_end = (bsCtx && ctx[bsCtx] && ctx[bsCtx].inst) || (annualCtx && ctx[annualCtx] && ctx[annualCtx].ed) || opts.periodEnd || null

  const g = (tag, c) => { const v = facts[`${tag}|${c}`]; return v == null ? null : +(v / CR).toFixed(2) }
  const sum = (tags, c) => { let s = null; for (const t of tags) { const v = facts[`${t}|${c}`]; if (v != null) s = (s || 0) + v } return s == null ? null : +(s / CR).toFixed(2) }

  // Detection from parsed facts (namespace-agnostic — works across in-bse-fin & in-capmkt):
  const has = (tag) => { for (const k in facts) if (k.startsWith(tag + '|')) return true; return false }
  const hasAt = (tag, c) => c != null && facts[`${tag}|${c}`] != null
  // Banks file the RBI schedule (InterestEarned topline, no RevenueFromOperations) — a
  // different vocabulary that must NOT flow through the generic maps. NBFCs carry
  // InterestEarned too but as a *component* of RevenueFromOperations, so the extra
  // RevenueFromOperations guard keeps them off the bank path.
  // Life insurers file the IRDAI two-account schedule — GrossPremiumIncome /
  // BenefitsPaidNet exist in no other taxonomy, so this is unambiguous and is
  // checked first (an insurer also carries Investments/InterestEarned that would
  // otherwise trip the bank/NBFC tests).
  // Life insurers file the IFLI schedule (GrossPremiumIncome/BenefitsPaidNet);
  // general insurers file the IFGI / old GI_ schedule (GrossPremiumsWritten /
  // IncurredClaims / UnderwritingProfitOrLoss) — all taxonomy-unique, so detection
  // is unambiguous. Both are kind:'insurer' but use different P&L/BS maps.
  const isGenInsurer = has('GrossPremiumsWritten') || has('IncurredClaims') || has('UnderwritingProfitOrLoss')
  const isLifeInsurer = has('GrossPremiumIncome') || has('BenefitsPaidNet')
  const isInsurer = isLifeInsurer || isGenInsurer
  const isBank = !isInsurer && has('InterestEarned') && !has('RevenueFromOperations')
  // NBFC / HFC: RevenueFromOperations present but a flat financial balance sheet
  // (no current/noncurrent split) → its own BS map, general P&L/CF maps.
  const isNbfcBS = !isInsurer && !isBank && !hasAt('NoncurrentAssets', bsCtx) && !hasAt('CurrentAssets', bsCtx) &&
    (hasAt('Loans', bsCtx) || hasAt('DebtSecurities', bsCtx) || hasAt('FinancialLiabilities', bsCtx))

  // P&L (annual duration)
  const pnl = {}
  if (annualCtx) {
    const PL = isGenInsurer ? GI_PL_MAP : isInsurer ? INSURER_PL_MAP : isBank ? BANK_PL_MAP : PL_MAP
    for (const [tag, key] of Object.entries(PL)) { const v = g(tag, annualCtx); if (v != null && !(key in pnl)) pnl[key] = v }
    if (isInsurer) {
      // net profit / tax fall back to the before-extraordinary / component tags.
      if (pnl.net_profit == null) { const np = g('ProfitLossAfterTaxBeforeExtraordinaryItems', annualCtx); if (np != null) pnl.net_profit = np }
      if (pnl.tax == null) { const tx = g('ProvisionsForTaxes', annualCtx) ?? g('ProvisionForTax', annualCtx) ?? sum(['CurrentTaxes', 'DefferedTaxes'], annualCtx); if (tx != null) pnl.tax = tx }
      // regulatory/efficiency ratios are ratios, not rupees → read raw (no ÷CR),
      // from the annual duration ctx or, failing that, the balance-sheet instant.
      for (const [tag, key] of Object.entries(isGenInsurer ? GI_RATIO_MAP : INSURER_RATIO_MAP)) {
        const v = facts[`${tag}|${annualCtx}`] ?? (bsCtx ? facts[`${tag}|${bsCtx}`] : null)
        if (v != null) pnl[key] = v
      }
    } else if (isBank) {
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
      if (isNbfcBS) {
        const ii = g('InterestEarned', annualCtx); if (ii != null) pnl.interest_income = ii
        const fee = g('FeesAndCommissionIncome', annualCtx); if (fee != null) pnl.fee_income = fee
      }
    }
    // 0 = BSE placeholder for an unreported per-share figure → treat as absent.
    const EPS = isInsurer ? INSURER_EPS_MAP : isBank ? BANK_EPS_MAP : EPS_MAP
    for (const [tag, key] of EPS) { if (!(key in pnl)) { const v = facts[`${tag}|${annualCtx}`]; if (v != null && v !== 0) pnl[key] = v } }
  }

  // Balance sheet (instant)
  const balance_sheet = {}
  if (bsCtx) {
    if (isInsurer) {
      for (const [tag, key] of Object.entries(isGenInsurer ? GI_BS_MAP : INSURER_BS_MAP)) { const v = g(tag, bsCtx); if (v != null) balance_sheet[key] = v }
      // shareholders' funds = share capital + reserves (the insurer's net worth).
      if (balance_sheet.equity_capital != null || balance_sheet.other_equity != null)
        balance_sheet.total_equity = +((balance_sheet.equity_capital || 0) + (balance_sheet.other_equity || 0)).toFixed(2)
    } else if (isBank) {
      for (const [tag, key] of Object.entries(BANK_BS_MAP)) { const v = g(tag, bsCtx); if (v != null) balance_sheet[key] = v }
      const cash = sum(['CashAndBalancesWithReserveBankOfIndia', 'BalancesWithBanksAndMoneyAtCallAndShortNotice'], bsCtx); if (cash != null) balance_sheet.cash = cash
      if (balance_sheet.equity_capital != null || balance_sheet.other_equity != null)
        balance_sheet.total_equity = +((balance_sheet.equity_capital || 0) + (balance_sheet.other_equity || 0)).toFixed(2)
    } else if (isNbfcBS) {
      for (const [tag, key] of Object.entries(NBFC_BS_MAP)) { const v = g(tag, bsCtx); if (v != null) balance_sheet[key] = v }
      // total debt = debt securities + bank/other borrowings + subordinated + deposits
      const debt = sum(['DebtSecurities', 'Borrowings', 'SubordinatedLiabilities', 'Deposits'], bsCtx)
      if (debt != null) balance_sheet.total_debt = debt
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

  // Full rows need a balance sheet or cash flow. Pre-2021 NSE quarterly filings carry
  // only the P&L (no BS/CF existed in that taxonomy) — opts.allowPnlOnly keeps those so
  // the revenue/profit trend reaches back to FY2019; they render with "—" for the rest.
  const ok = pnl.revenue != null && period_end != null &&
    (opts.allowPnlOnly || Object.keys(balance_sheet).length > 0 || Object.keys(cash_flow).length > 0)
  return {
    basis,
    period_type: 'annual',
    period_end,
    fiscal_label: fyLabel(period_end),
    kind: isInsurer ? 'insurer' : isBank ? 'bank' : (isNbfcBS ? 'nbfc' : 'general'),
    currency: 'INR', unit: 'cr',
    pnl, balance_sheet, cash_flow,
    audited: /WhetherResultsAreAuditedOrUnaudited[^>]*>\s*Audited/i.test(text) || /<in-bse-fin:WhetherResultsAreAuditedOrUnaudited[^>]*>Audited/i.test(text),
    as_filed: true, source: opts.source || 'BSE-XBRL', source_url: opts.source_url || null,
    _ok: ok,
  }
}

module.exports = { parseXbrl, PL_MAP, BS_MAP, NBFC_BS_MAP, INSURER_PL_MAP, INSURER_BS_MAP, GI_PL_MAP, GI_BS_MAP, CF_MAP }
