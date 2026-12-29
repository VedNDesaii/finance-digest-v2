// ============================================================================
// Research engine — the reasoning layer that turns primary-source statements
// into metrics, a health scorecard, red flags and valuation-in-context.
//
// PURE functions only (no I/O). Everything is null-safe and degrades honestly:
// if an input line item wasn't reported, the derived metric is `null` and the
// UI shows "—" / "insufficient data". We NEVER zero-fill or fabricate a value,
// and we never present a derived figure as a reported one (derived metrics are
// labelled Derived in the UI).
//
// Units: all statement values are ₹ crore unless a row says otherwise.
// ============================================================================

// ---- normalized line-item dictionaries (keys stored in the JSONB blobs) -----
// label = how the UI prints it; the ORDER here is the statement display order.
export const PNL_FIELDS = [
  ['revenue',                'Revenue from operations'],
  ['other_income',           'Other income'],
  ['total_income',           'Total income'],
  ['material_cost',          'Cost of materials consumed'],
  ['purchases',              'Purchases of stock-in-trade'],
  ['inventory_change',       'Changes in inventories'],
  ['employee_cost',          'Employee benefit expense'],
  ['other_expenses',         'Other expenses'],
  ['total_expenses',         'Total expenses'],
  ['depreciation',           'Depreciation & amortisation'],
  ['finance_cost',           'Finance costs'],
  ['pbt_before_exceptional', 'Profit before exceptional items & tax'],
  ['exceptional',            'Exceptional items'],
  ['pbt',                    'Profit before tax'],
  ['current_tax',            'Current tax'],
  ['deferred_tax',           'Deferred tax'],
  ['tax',                    'Total tax expense'],
  ['net_profit',             'Net profit for the period'],
  ['eps_basic',              'Basic EPS (₹)'],
  ['eps_diluted',            'Diluted EPS (₹)'],
]

export const BS_FIELDS = [
  ['ppe',                    'Property, plant & equipment'],
  ['rou_assets',             'Right-of-use assets'],
  ['cwip',                   'Capital work-in-progress'],
  ['goodwill',               'Goodwill'],
  ['noncurrent_investments', 'Non-current investments'],
  ['noncurrent_fin_assets',  'Non-current financial assets'],
  ['deferred_tax_assets',    'Deferred tax assets (net)'],
  ['other_noncurrent_assets','Other non-current assets'],
  ['total_noncurrent_assets','Total non-current assets'],
  ['current_investments',    'Current investments'],
  ['inventories',            'Inventories'],
  ['trade_receivables',      'Trade receivables'],
  ['cash',                   'Cash & cash equivalents'],
  ['current_fin_assets',     'Other current financial assets'],
  ['other_current_assets',   'Other current assets'],
  ['total_current_assets',   'Total current assets'],
  ['total_assets',           'Total assets'],
  ['equity_capital',         'Equity share capital'],
  ['other_equity',           'Other equity (reserves)'],
  ['total_equity',           'Total equity'],
  ['noncurrent_lease',       'Lease liabilities (non-current)'],
  ['borrowings',             'Borrowings'],
  ['other_noncurrent_liab',  'Other non-current liabilities'],
  ['total_noncurrent_liab',  'Total non-current liabilities'],
  ['current_lease',          'Lease liabilities (current)'],
  ['trade_payables',         'Trade payables'],
  ['other_current_liab',     'Other current liabilities'],
  ['provisions',             'Provisions'],
  ['total_current_liab',     'Total current liabilities'],
  ['total_equity_liab',      'Total equity & liabilities'],
]

// Lenders file a different balance sheet (a loan book, not a working-capital cycle).
// rowsFor() in the page filters by presence, so it picks the dictionary that fits the data:
// loans ⇒ NBFC, advances ⇒ bank, else the general BS_FIELDS above.
export const NBFC_BS_FIELDS = [
  ['cash',              'Cash & cash equivalents'],
  ['bank_balance',      'Bank balances (other than cash)'],
  ['loans',             'Loans'],
  ['investments',       'Investments'],
  ['ppe',               'Property, plant & equipment'],
  ['goodwill',          'Goodwill'],
  ['total_assets',      'Total assets'],
  ['equity_capital',    'Equity share capital'],
  ['other_equity',      'Other equity (reserves)'],
  ['total_equity',      'Total equity'],
  ['debt_securities',   'Debt securities'],
  ['borrowings',        'Borrowings (other than debt securities)'],
  ['subordinated_liab', 'Subordinated liabilities'],
  ['deposits',          'Deposits'],
  ['total_debt',        'Total borrowings'],
  ['provisions',        'Provisions'],
  ['total_equity_liab', 'Total equity & liabilities'],
]

export const BANK_BS_FIELDS = [
  ['cash',              'Cash & balances with RBI'],
  ['investments',       'Investments'],
  ['advances',          'Advances (loans)'],
  ['ppe',               'Fixed assets'],
  ['other_assets',      'Other assets'],
  ['total_assets',      'Total assets'],
  ['equity_capital',    'Share capital'],
  ['other_equity',      'Reserves & surplus'],
  ['total_equity',      'Total equity'],
  ['deposits',          'Deposits'],
  ['borrowings',        'Borrowings'],
  ['other_liab',        'Other liabilities & provisions'],
  ['total_equity_liab', 'Total capital & liabilities'],
]

// Life insurers file a two-account schedule (Policyholders' Revenue A/c +
// Shareholders' P&L). The page picks this P&L dictionary when premium/benefits
// are present, and the BS dictionary below when investments dominate the assets.
export const INSURER_PL_FIELDS = [
  ['revenue',           'Gross premium income'],
  ['investment_income', 'Income from investments (net)'],
  ['total_income',      'Total income'],
  ['benefits_paid',     'Benefits paid (net)'],
  ['commission',        'Commission'],
  ['opex',              'Expenses of management'],
  ['change_actuarial',  'Change in actuarial liability'],
  ['total_expenses',    'Total expenses'],
  ['surplus',           'Surplus / (deficit)'],
  ['pbt',               'Profit before tax (shareholders)'],
  ['tax',               'Tax expense'],
  ['net_profit',        'Net profit for the period'],
  ['eps_basic',         'Basic & diluted EPS (₹)'],
]

export const INSURER_BS_FIELDS = [
  ['investments',    'Investments (total AUM)'],
  ['investments_sh', '— Shareholders’ funds'],
  ['investments_ph', '— Policyholders’ funds'],
  ['linked_assets',  '— Assets for linked liabilities'],
  ['ppe',            'Fixed assets'],
  ['total_assets',   'Total assets'],
  ['equity_capital', 'Share capital'],
  ['other_equity',   'Reserves & surplus'],
  ['total_equity',   'Shareholders’ funds'],
  ['ffa',            'Funds for future appropriation'],
]

export const CF_FIELDS = [
  ['cfo',          'Net cash from operating activities'],
  ['cfi',          'Net cash from / (used in) investing'],
  ['cff',          'Net cash used in financing'],
  ['net_change',   'Net increase / (decrease) in cash'],
  ['opening_cash', 'Cash at start of year'],
  ['closing_cash', 'Cash at end of year'],
  ['capex',        'Purchase of PP&E & intangibles'],
  ['dividends',    'Dividends paid'],
]

// ---- small numeric helpers --------------------------------------------------
export const num = (x) => (typeof x === 'number' && isFinite(x) ? x : null)
const get = (obj, k) => (obj ? num(obj[k]) : null)
const round = (x, d = 2) => (x == null ? null : +x.toFixed(d))
const safeDiv = (a, b) => (a == null || b == null || b === 0 ? null : a / b)
const pct = (a, b) => { const r = safeDiv(a, b); return r == null ? null : round(r * 100, 1) }

// CAGR from first→last over n years; needs same-sign positive endpoints.
export function cagr(first, last, years) {
  if (first == null || last == null || years <= 0) return null
  if (first <= 0 || last <= 0) return null
  return round((Math.pow(last / first, 1 / years) - 1) * 100, 1)
}

// ---- per-period derived metrics --------------------------------------------
// EBIT = operating earnings (excludes other income + exceptionals).
// EBITDA margin ("OPM") excludes other income, matching how Indian investors read it.
export function derive(row) {
  const p = row?.pnl || {}, b = row?.balance_sheet || {}, c = row?.cash_flow || {}
  // Insurers (life or general): premium topline, claims/benefits, a regulatory
  // schedule unlike any lender or operating company. Checked first (an insurer's
  // huge investment book would otherwise look bank/NBFC-ish). General insurers are
  // flagged by the combined ratio; life insurers by the solvency margin.
  if (p.benefits_paid != null || p.solvency_ratio != null || p.combined_ratio != null) return deriveInsurer(p, b, c)
  // Lenders are a different animal — no working-capital cycle; debt is the raw material.
  // Banks (RBI schedule): advances + pre-provision operating profit. NBFCs/HFCs also
  // carry a deposits line (often 0), so key the bank test off advances/operating_profit,
  // NOT deposits — otherwise a deposits:0 NBFC would be mis-read as a bank.
  if (p.operating_profit != null || b.advances != null) return deriveBank(p, b, c)
  // NBFC / HFC: a loan book + aggregated borrowings (total_debt), no RBI schedule.
  if (b.loans != null || b.total_debt != null) return deriveNbfc(p, b, c)
  const revenue = get(p, 'revenue')
  const otherInc = get(p, 'other_income')
  const finCost = get(p, 'finance_cost')
  const dep = get(p, 'depreciation')
  const pbtBefEx = get(p, 'pbt_before_exceptional') ?? get(p, 'pbt')
  const netProfit = get(p, 'net_profit')

  // EBIT excluding other income: start from PBT(before exceptional), add back
  // finance cost, strip out other (non-operating) income.
  let ebit = null
  if (pbtBefEx != null) ebit = pbtBefEx + (finCost || 0) - (otherInc || 0)
  const ebitda = ebit == null ? null : ebit + (dep || 0)

  const totalDebt = (get(b, 'borrowings') || 0) + (get(b, 'noncurrent_lease') || 0) + (get(b, 'current_lease') || 0)
  const equity = get(b, 'total_equity')
  const capEmployed = equity == null ? null : equity + totalDebt
  const cfo = get(c, 'cfo')
  const capex = get(c, 'capex')

  const pbt = get(p, 'pbt') ?? pbtBefEx
  const tax = get(p, 'tax')
  const totalAssets = get(b, 'total_assets')
  const curAssets = get(b, 'total_current_assets')
  const curLiab = get(b, 'total_current_liab')
  const receiv = get(b, 'trade_receivables')
  const ppe = get(b, 'ppe')
  const tradePay = get(b, 'trade_payables')
  const cash = get(b, 'cash')
  const curInv = get(b, 'current_investments')
  const invest = (curInv || 0) + (get(b, 'noncurrent_investments') || 0) // all investments (context only)
  // Net-debt convention: offset debt with cash + CURRENT (liquid) investments only.
  // Non-current investments are often strategic stakes (e.g. holdcos) and must NOT
  // be netted — doing so understated net debt badly for conglomerates.
  const liquidInvest = (curInv || 0)
  const totalExp = get(p, 'total_expenses')
  const epsB = get(p, 'eps_basic')
  const epsD = get(p, 'eps_diluted')
  const sharesCr = (netProfit != null && epsB) ? safeDiv(netProfit, epsB) : null // crore shares (wtd avg)
  const fcfVal = (cfo == null) ? null : round(cfo - Math.abs(capex || 0))
  const cogs = (get(p, 'material_cost') || 0) + (get(p, 'purchases') || 0)
  const haveNet = (cash != null) || (curInv != null) || (totalDebt > 0)
  const netDebt = haveNet ? round(totalDebt - ((cash || 0) + liquidInvest)) : null
  const taxFrac = safeDiv(tax, pbt)
  const nopat = (ebit != null && taxFrac != null) ? ebit * (1 - taxFrac) : null
  const wc = (curAssets != null && curLiab != null) ? curAssets - curLiab : null
  const debtorDays = (receiv != null && revenue) ? round(safeDiv(receiv, revenue) * 365, 0) : null
  const payableDays = (tradePay != null && totalExp) ? round(safeDiv(tradePay, totalExp) * 365, 0) : null

  return {
    revenue, net_profit: netProfit, ebit, ebitda, cfo,
    debt: round(totalDebt), equity: round(equity),
    net_debt: netDebt, receivables: receiv, fcf: fcfVal,
    shares_cr: sharesCr == null ? null : round(sharesCr, 1),
    net_cash: haveNet ? round((cash || 0) + liquidInvest - totalDebt) : null,
    cash_inv: (cash != null || invest > 0) ? round((cash || 0) + invest) : null, // cash + ALL investments (incl. non-current) — context metric, not net debt
    // — margins —
    gross_margin: cogs > 0 ? pct(revenue - cogs, revenue) : null,
    opm_pct: pct(ebitda, revenue),           // EBITDA margin
    ebit_margin: pct(ebit, revenue),         // operating (EBIT) margin
    pbt_margin: pct(pbt, revenue),
    npm_pct: pct(netProfit, revenue),        // net margin
    tax_rate: pct(tax, pbt),                 // effective tax rate
    // — returns on capital —
    roe_pct: pct(netProfit, equity),         // on year-end equity (approx)
    roce_pct: pct(ebit, capEmployed),        // EBIT / (equity + debt)
    roa_pct: pct(netProfit, totalAssets),
    roic_pct: pct(nopat, capEmployed),       // NOPAT / capital employed
    // — leverage & solvency —
    de: equity ? round(safeDiv(totalDebt, equity), 2) : null,
    net_de: (equity && netDebt != null) ? round(safeDiv(netDebt, equity), 2) : null,
    debt_ebitda: round(safeDiv(totalDebt, ebitda), 2),
    net_debt_ebitda: (netDebt != null) ? round(safeDiv(netDebt, ebitda), 2) : null,
    interest_cover: finCost ? round(safeDiv(ebit, finCost), 1) : null,
    fin_leverage: (equity && totalAssets != null) ? round(safeDiv(totalAssets, equity), 2) : null,
    // — liquidity —
    current_ratio: round(safeDiv(curAssets, curLiab), 2),
    quick_ratio: round(safeDiv(curAssets == null ? null : curAssets - (get(b, 'inventories') || 0), curLiab), 2), // current assets less inventories
    cash_ratio: (cash != null) ? round(safeDiv(cash + (curInv || 0), curLiab), 2) : null,
    // — efficiency / working capital —
    asset_turnover: round(safeDiv(revenue, totalAssets), 2),
    fixed_asset_turnover: round(safeDiv(revenue, ppe), 2),
    debtor_days: debtorDays,
    payable_days: payableDays,
    ccc: (debtorDays != null) ? round(debtorDays - (payableDays || 0)) : null,
    wc_days: (wc != null && revenue) ? round(safeDiv(wc, revenue) * 365, 0) : null,
    wc_turnover: (wc) ? round(safeDiv(revenue, wc), 2) : null,
    // — cash generation —
    cash_conv: pct(cfo, netProfit),          // CFO / PAT — cash quality
    ocf_margin: pct(cfo, revenue),
    fcf_margin: pct(fcfVal, revenue),
    fcf_cfo: pct(fcfVal, cfo),
    capex_rev: (capex != null) ? pct(Math.abs(capex), revenue) : null,
    capex_dep: (capex != null && dep) ? round(safeDiv(Math.abs(capex), dep), 2) : null,
    cfo_debt: (totalDebt > 0) ? round(safeDiv(cfo, totalDebt), 2) : null,
    // — per share —
    eps: epsD || epsB || null, // diluted preferred, but XBRL sometimes carries a placeholder 0 diluted → fall back to basic
    bvps: (equity != null && sharesCr) ? round(safeDiv(equity, sharesCr), 1) : null,
    cash_ps: (cash != null && sharesCr) ? round(safeDiv(cash + invest, sharesCr), 1) : null,
    fcf_ps: (fcfVal != null && sharesCr) ? round(safeDiv(fcfVal, sharesCr), 1) : null,
    rev_ps: (revenue != null && sharesCr) ? round(safeDiv(revenue, sharesCr), 1) : null,
  }
}

// ---- per-period derived metrics — BANKS (RBI format) -----------------------
// Interest earned = topline (revenue); interest expended = finance cost; total
// expenditure (ex-provisions) = total_expenses. We compute bank-appropriate
// metrics (NII, NIM, ROA, cost-to-income, asset quality, CD ratio) and null out
// the generic ones (D/E, working capital, net cash) that don't apply to a bank.
function deriveBank(p, b, c) {
  const intEarned = get(p, 'revenue')        // interest earned
  const intExp = get(p, 'finance_cost')      // interest expended
  const otherInc = get(p, 'other_income')
  const totalIncome = get(p, 'total_income') ?? ((intEarned != null || otherInc != null) ? (intEarned || 0) + (otherInc || 0) : null)
  const totalExp = get(p, 'total_expenses')  // interest expended + operating expenses
  const ppop = get(p, 'operating_profit')
  const provisions = get(p, 'provisions')
  const netProfit = get(p, 'net_profit')
  const pbt = get(p, 'pbt')
  const tax = get(p, 'tax')
  const epsB = get(p, 'eps_basic'), epsD = get(p, 'eps_diluted')
  const equity = get(b, 'total_equity')
  const totalAssets = get(b, 'total_assets')
  const deposits = get(b, 'deposits'), advances = get(b, 'advances')
  const investments = get(b, 'investments'), borrowings = get(b, 'borrowings'), cash = get(b, 'cash')
  const gnpa = get(p, 'gnpa'), nnpa = get(p, 'nnpa')
  const cfo = get(c, 'cfo')
  const nii = (intEarned != null && intExp != null) ? round(intEarned - intExp) : null
  const opex = (totalExp != null && intExp != null) ? round(totalExp - intExp) : null
  const opIncome = (nii != null || otherInc != null) ? round((nii || 0) + (otherInc || 0)) : null // net total income
  const sharesCr = (netProfit != null && epsB) ? safeDiv(netProfit, epsB) : null
  return {
    is_bank: true,
    revenue: intEarned, total_income: totalIncome, net_profit: netProfit,
    interest_earned: intEarned, interest_expended: intExp, nii, other_income: otherInc,
    opex, operating_income: opIncome, ppop: round(ppop), provisions: round(provisions), pbt, tax,
    equity: round(equity), total_assets: round(totalAssets),
    deposits: round(deposits), advances: round(advances), investments: round(investments),
    borrowings: round(borrowings), cash: round(cash), debt: round(borrowings),
    gnpa, nnpa,
    cfo, receivables: null, fcf: null,
    shares_cr: sharesCr == null ? null : round(sharesCr, 1),
    // — bank margins / returns —
    nim_pct: pct(nii, totalAssets),            // NII / total assets (approx; earning-asset avg not disclosed)
    npm_pct: pct(netProfit, totalIncome),      // net margin on total income
    roa_pct: pct(netProfit, totalAssets),      // return on assets — the headline bank return
    roe_pct: pct(netProfit, equity),
    cost_income_pct: pct(opex, opIncome),
    provisions_ppop: pct(provisions, ppop),
    cd_ratio: (advances != null && deposits) ? round(safeDiv(advances, deposits), 2) : null,
    gnpa_pct: (gnpa != null && advances) ? pct(gnpa, advances + gnpa) : null, // on (approx) gross advances
    nnpa_pct: (nnpa != null && advances) ? pct(nnpa, advances) : null,
    tax_rate: pct(tax, pbt),
    // — per share —
    eps: epsD || epsB || null,
    bvps: (equity != null && sharesCr) ? round(safeDiv(equity, sharesCr), 1) : null,
    // — generic fields that DON'T apply to a bank → null (UI shows "—" / omits) —
    ebit: null, ebitda: null, de: null, net_debt: null, net_cash: null, cash_inv: null,
    current_ratio: null, quick_ratio: null, roce_pct: null, roic_pct: null,
    debtor_days: null, payable_days: null, ccc: null, wc_days: null, wc_turnover: null,
    interest_cover: null, debt_ebitda: null, fcf_margin: null, fcf_cfo: null,
    cash_conv: null, opm_pct: null, ebit_margin: null, gross_margin: null, pbt_margin: pct(pbt, totalIncome),
    capex_rev: null, asset_turnover: pct(totalIncome, totalAssets), fixed_asset_turnover: null,
    ocf_margin: pct(cfo, totalIncome),
  }
}

// ---- per-period derived metrics — NBFCs / HFCs (lenders) --------------------
// A financing company: the loan book is the asset, borrowings the raw material.
// Headline metrics are ROA/ROE, net interest margin (spread) and LEVERAGE (D/E) —
// the last is nulled by the bank path but is the single most important NBFC number.
// Working-capital, EBITDA and current-ratio metrics don't apply → nulled.
function deriveNbfc(p, b, c) {
  const revenue = get(p, 'revenue')
  const intInc = get(p, 'interest_income') ?? revenue  // interest income = a lender's topline
  const intExp = get(p, 'finance_cost')
  const otherInc = get(p, 'other_income')
  const totalIncome = get(p, 'total_income') ?? ((revenue != null || otherInc != null) ? (revenue || 0) + (otherInc || 0) : null)
  const netProfit = get(p, 'net_profit')
  const pbt = get(p, 'pbt'), tax = get(p, 'tax')
  const empCost = get(p, 'employee_cost'), otherExp = get(p, 'other_expenses'), dep = get(p, 'depreciation')
  const totalExp = get(p, 'total_expenses')
  const epsB = get(p, 'eps_basic'), epsD = get(p, 'eps_diluted')
  const equity = get(b, 'total_equity')
  const totalAssets = get(b, 'total_assets')
  const loans = get(b, 'loans'), borrowings = get(b, 'borrowings'), cash = get(b, 'cash')
  const totalDebt = get(b, 'total_debt')
    ?? (((get(b, 'borrowings') || 0) + (get(b, 'debt_securities') || 0) + (get(b, 'subordinated_liab') || 0) + (get(b, 'deposits') || 0)) || null)
  const cfo = get(c, 'cfo')
  const nii = (intInc != null && intExp != null) ? round(intInc - intExp) : null
  // operating expense: explicit opex lines if present, else total expenses minus funding cost
  let opex = null
  if (empCost != null || otherExp != null || dep != null) opex = round((empCost || 0) + (otherExp || 0) + (dep || 0))
  else if (totalExp != null && intExp != null) opex = round(totalExp - intExp)
  const opIncome = (nii != null || otherInc != null) ? round((nii || 0) + (otherInc || 0)) : null  // net total income
  const sharesCr = (netProfit != null && epsB) ? safeDiv(netProfit, epsB) : null
  return {
    is_nbfc: true,
    revenue, total_income: totalIncome, net_profit: netProfit,
    interest_income: intInc, interest_expended: intExp, nii, other_income: otherInc,
    opex, operating_income: opIncome, pbt, tax,
    equity: round(equity), total_assets: round(totalAssets), loans: round(loans),
    debt: round(totalDebt), borrowings: round(borrowings), cash: round(cash),
    cfo, receivables: null, fcf: null,
    shares_cr: sharesCr == null ? null : round(sharesCr, 1),
    // — returns —
    roa_pct: pct(netProfit, totalAssets),        // the headline NBFC return
    roe_pct: pct(netProfit, equity),
    nim_pct: pct(nii, totalAssets),              // spread on assets (approx; avg earning assets not disclosed)
    npm_pct: pct(netProfit, totalIncome),
    cost_income_pct: (opex != null && opIncome) ? pct(opex, opIncome) : null,
    tax_rate: pct(tax, pbt),
    // — leverage (the NBFC headline, nulled by the bank path) —
    de: equity ? round(safeDiv(totalDebt, equity), 2) : null,
    fin_leverage: (equity && totalAssets != null) ? round(safeDiv(totalAssets, equity), 2) : null,
    // CFO-as-cash-quality doesn't apply to a lender: a GROWING loan book makes CFO
    // deeply negative under Ind AS (disbursements are an operating outflow), so these
    // would read as alarming when they just reflect growth. Nulled → UI shows "—".
    cfo_debt: null, cash_conv: null, ocf_margin: null,
    // — per share —
    eps: epsD || epsB || null,
    bvps: (equity != null && sharesCr) ? round(safeDiv(equity, sharesCr), 1) : null,
    pbt_margin: pct(pbt, totalIncome),
    asset_turnover: pct(totalIncome, totalAssets),
    // — metrics that don't apply to a lender → null (UI shows "—" / omits) —
    ebit: null, ebitda: null, net_debt: null, net_cash: null, cash_inv: null,
    current_ratio: null, quick_ratio: null, roce_pct: null, roic_pct: null,
    debtor_days: null, payable_days: null, ccc: null, wc_days: null, wc_turnover: null,
    interest_cover: null, debt_ebitda: null, fcf_margin: null, fcf_cfo: null,
    opm_pct: null, ebit_margin: null, gross_margin: null,
    capex_rev: null, fixed_asset_turnover: null,
  }
}

// ---- per-period derived metrics — LIFE INSURERS (IRDAI two-account format) ---
// An insurer's economics are unlike a lender's: premium is the topline, the
// balance sheet is dominated by policyholder investments (the AUM), and the key
// gauges are ROE, the regulatory SOLVENCY ratio (capital adequacy, floor 1.5×)
// and the EXPENSE ratio — both filed directly by the company. EBITDA / working-
// capital / debt-equity / cash-conversion don't apply to an insurer → nulled.
function deriveInsurer(p, b, c) {
  const premium = get(p, 'revenue')              // gross written premium (stored as revenue)
  const investmentIncome = get(p, 'investment_income')
  const totalIncome = get(p, 'total_income')
  const benefits = get(p, 'benefits_paid')
  const commission = get(p, 'commission')
  const opex = get(p, 'opex')
  const netProfit = get(p, 'net_profit')
  const pbt = get(p, 'pbt'), tax = get(p, 'tax')
  const surplus = get(p, 'surplus')
  const epsB = get(p, 'eps_basic'), epsD = get(p, 'eps_diluted')
  const solvency = get(p, 'solvency_ratio')      // × (raw from filing, e.g. 2.30) — life insurers
  const combined = get(p, 'combined_ratio')      // fraction (raw, e.g. 1.10) — general insurers
  const expRatio = get(p, 'expense_ratio')       // fraction (raw, e.g. 0.199)
  const equity = get(b, 'total_equity')          // shareholders' funds (net worth)
  const totalAssets = get(b, 'total_assets')
  const aum = get(b, 'investments')              // total investments = the AUM
  const sharesCr = (netProfit != null && epsB) ? safeDiv(netProfit, epsB) : null
  return {
    is_insurer: true,
    revenue: premium, premium, total_income: totalIncome, net_profit: netProfit,
    investment_income: investmentIncome, benefits_paid: round(benefits),
    commission: round(commission), opex: round(opex), surplus: round(surplus),
    pbt, tax,
    equity: round(equity), total_assets: round(totalAssets), aum: round(aum),
    cfo: get(c, 'cfo'), receivables: null, fcf: null,
    shares_cr: sharesCr == null ? null : round(sharesCr, 1),
    // — returns & margins —
    roe_pct: pct(netProfit, equity),             // the headline insurer return
    roa_pct: pct(netProfit, totalAssets),        // very low (huge balance sheet) — context only
    npm_pct: pct(netProfit, totalIncome),        // profit margin on total income
    pat_margin_premium: pct(netProfit, premium), // profit per ₹ of premium
    claims_ratio: pct(benefits, premium),        // benefits paid as % of premium
    commission_ratio: pct(commission, premium),
    // — regulatory / efficiency gauges (filed directly, not derived) —
    is_general_insurer: combined != null,         // general (not life) insurer → combined ratio is the health metric
    solvency: (combined != null || (solvency != null && solvency < 1)) ? null : solvency, // life insurers only: a general insurer uses the combined ratio, and any sub-1× "solvency" is below the 1.5× regulatory floor → a non-comparable/garbage fact, not a real margin → ignore it

    combined_ratio_pct: combined == null ? null : round(combined * 100, 1), // <100% = underwriting profit (general insurers)
    expense_ratio_pct: expRatio == null ? null : round(expRatio * 100, 1),
    tax_rate: pct(tax, pbt),
    // — per share —
    eps: epsD || epsB || null,
    bvps: (equity != null && sharesCr) ? round(safeDiv(equity, sharesCr), 1) : null,
    pbt_margin: pct(pbt, totalIncome),
    asset_turnover: pct(totalIncome, totalAssets),
    // — metrics that don't apply to an insurer → null (UI shows "—" / omits) —
    ebit: null, ebitda: null, de: null, net_debt: null, net_cash: null, cash_inv: null,
    current_ratio: null, quick_ratio: null, roce_pct: null, roic_pct: null, nim_pct: null,
    debtor_days: null, payable_days: null, ccc: null, wc_days: null, wc_turnover: null,
    interest_cover: null, debt_ebitda: null, fcf_margin: null, fcf_cfo: null,
    cfo_debt: null, cash_conv: null, ocf_margin: null,
    opm_pct: null, ebit_margin: null, gross_margin: null,
    capex_rev: null, fixed_asset_turnover: null, cost_income_pct: null,
  }
}

// ---- time series ------------------------------------------------------------
// rows: raw DB rows for one basis. Returns annual & quarterly, sorted oldest→newest,
// each entry = { period_end, fiscal_label, ...raw, d:<derived> }.
export function buildSeries(rows = []) {
  const byType = { annual: [], quarterly: [] }
  for (const r of rows) {
    if (!byType[r.period_type]) continue
    byType[r.period_type].push({ ...r, d: derive(r) })
  }
  for (const k of Object.keys(byType)) {
    byType[k].sort((a, b) => new Date(a.period_end) - new Date(b.period_end))
  }
  return byType
}

// ---- growth summary ---------------------------------------------------------
export function growth(annual = []) {
  const withRev = annual.filter(a => get(a.pnl, 'revenue') != null)
  const withPat = annual.filter(a => get(a.pnl, 'net_profit') != null)
  const span = (arr, field, years) => {
    if (arr.length < 2) return null
    const last = arr[arr.length - 1]
    const idx = arr.length - 1 - years
    if (idx < 0) return null
    return cagr(get(arr[idx].pnl, field), get(last.pnl, field), years)
  }
  const yoy = (arr, field) => {
    if (arr.length < 2) return null
    const a = get(arr[arr.length - 2].pnl, field), b = get(arr[arr.length - 1].pnl, field)
    return pct(b == null || a == null ? null : b - a, a)
  }
  return {
    years: withRev.length,
    rev_cagr_3: span(withRev, 'revenue', 3), rev_cagr_5: span(withRev, 'revenue', 5), rev_cagr_10: span(withRev, 'revenue', 10),
    pat_cagr_3: span(withPat, 'net_profit', 3), pat_cagr_5: span(withPat, 'net_profit', 5), pat_cagr_10: span(withPat, 'net_profit', 10),
    rev_yoy: yoy(withRev, 'revenue'), pat_yoy: yoy(withPat, 'net_profit'),
  }
}

// ---- scorecard: 5 pillars, each 1–10, honest about missing data ------------
// Scoring is threshold-based and intentionally transparent. A pillar with no
// data returns score:null and is excluded from the overall average.
const clamp = (x, lo = 1, hi = 10) => Math.max(lo, Math.min(hi, x))
const band = (v, cuts) => { // cuts ascending → score 2..10
  if (v == null) return null
  let s = 2; for (const [t, sc] of cuts) if (v >= t) s = sc; return clamp(s)
}

// latest annual row that has a balance sheet — the freshest COMPLETE snapshot.
// P&L-only tail years (FY25/26 from Layer-1) must not null out balance-sheet metrics.
function snapshotRow(annual) {
  for (let i = annual.length - 1; i >= 0; i--) if (annual[i]?.balance_sheet) return annual[i]
  return annual[annual.length - 1] || null
}

export function scorecard(series) {
  const annual = series.annual || []
  const latest = snapshotRow(annual)
  if (!latest) return { overall: null, confidence: 'none', pillars: [] }
  if (latest.d?.is_insurer) return scorecardInsurer(series)
  if (latest.d?.is_bank) return scorecardBank(series)
  if (latest.d?.is_nbfc) return scorecardNbfc(series)
  const g = growth(annual)
  const d = latest.d

  const pillars = []
  // 1) Growth
  pillars.push({ key: 'growth', label: 'Growth', score: band(g.rev_cagr_5 ?? g.rev_cagr_3, [[0,2],[6,4],[10,6],[15,8],[22,10]]),
    detail: g.rev_cagr_5 != null ? `Revenue ${g.rev_cagr_5}% CAGR (5y)` : g.rev_cagr_3 != null ? `Revenue ${g.rev_cagr_3}% CAGR (3y)` : 'Not enough years' })
  // 2) Profitability
  pillars.push({ key: 'profitability', label: 'Profitability', score: band(d.roce_pct, [[0,2],[12,4],[18,6],[25,8],[35,10]]),
    detail: d.roce_pct != null ? `ROCE ${d.roce_pct}%, net margin ${d.npm_pct ?? '—'}%` : 'Balance sheet needed' })
  // 3) Balance-sheet strength
  pillars.push({ key: 'balance', label: 'Balance sheet', score: (d.de == null ? null : band(-d.de, [[-2,2],[-1,4],[-0.5,6],[-0.1,8],[0,10]])),
    detail: d.de != null ? `Debt/equity ${d.de}${d.net_cash > 0 ? ', net cash' : ''}` : 'Balance sheet needed' })
  // 4) Cash generation
  pillars.push({ key: 'cash', label: 'Cash generation', score: band(d.cash_conv, [[0,2],[50,4],[70,6],[85,8],[100,10]]),
    detail: d.cash_conv != null ? `Converts ${d.cash_conv}% of profit to cash` : 'Cash flow needed' })
  // 5) Consistency (margin stability across available years)
  const npms = annual.map(a => a.d.npm_pct).filter(x => x != null)
  let consistency = null
  if (npms.length >= 3) {
    const mean = npms.reduce((s, x) => s + x, 0) / npms.length
    const sd = Math.sqrt(npms.reduce((s, x) => s + (x - mean) ** 2, 0) / npms.length)
    consistency = band(-(sd), [[-8,2],[-5,4],[-3,6],[-1.5,8],[-0.6,10]])
  }
  pillars.push({ key: 'consistency', label: 'Consistency', score: consistency,
    detail: consistency != null ? `Margins steady across ${npms.length} yrs` : 'Need 3+ years' })

  const scored = pillars.filter(p => p.score != null)
  // need ≥3 scored pillars for a headline score — don't claim a confident number off 1–2 metrics
  const overall = scored.length >= 3 ? round(scored.reduce((s, p) => s + p.score, 0) / scored.length, 1) : null
  // confidence from data completeness
  const hasBS = !!latest.balance_sheet, hasCF = !!latest.cash_flow
  const confidence = overall == null ? 'none'
    : (g.years >= 7 && hasBS && hasCF) ? 'high'
    : (g.years >= 4 && (hasBS || hasCF)) ? 'medium' : 'low'
  return { overall, confidence, pillars, scoredCount: scored.length }
}

// ---- scorecard: BANKS (RBI format) — growth, ROA, efficiency, asset quality --
function scorecardBank(series) {
  const annual = series.annual || []
  const latest = snapshotRow(annual)
  const g = growth(annual)
  const d = latest.d
  const pillars = []
  pillars.push({ key: 'growth', label: 'Growth', score: band(g.rev_cagr_5 ?? g.rev_cagr_3, [[0, 2], [8, 4], [12, 6], [16, 8], [22, 10]]),
    detail: g.rev_cagr_5 != null ? `Interest income ${g.rev_cagr_5}% CAGR (5y)` : g.rev_cagr_3 != null ? `Interest income ${g.rev_cagr_3}% CAGR (3y)` : 'Not enough years' })
  pillars.push({ key: 'profitability', label: 'Profitability (ROA)', score: band(d.roa_pct, [[0, 2], [0.8, 4], [1.2, 6], [1.6, 8], [2, 10]]),
    detail: d.roa_pct != null ? `ROA ${d.roa_pct}%, ROE ${d.roe_pct ?? '—'}%` : 'Balance sheet needed' })
  pillars.push({ key: 'efficiency', label: 'Efficiency', score: (d.cost_income_pct == null ? null : band(-d.cost_income_pct, [[-70, 2], [-55, 4], [-48, 6], [-42, 8], [-38, 10]])),
    detail: d.cost_income_pct != null ? `Cost-to-income ${d.cost_income_pct}%` : 'Opex split needed' })
  pillars.push({ key: 'asset_quality', label: 'Asset quality', score: ((d.gnpa_pct == null && d.nnpa_pct == null) ? null : band(-(d.gnpa_pct ?? (d.nnpa_pct * 3)), [[-8, 2], [-5, 4], [-3, 6], [-2, 8], [-1, 10]])),
    detail: d.gnpa_pct != null ? `Gross NPA ${d.gnpa_pct}%` : d.nnpa_pct != null ? `Net NPA ${d.nnpa_pct}%` : 'Not in filing' })
  const roas = annual.map(a => a.d.roa_pct).filter(x => x != null)
  let consistency = null
  if (roas.length >= 3) { const mean = roas.reduce((s, x) => s + x, 0) / roas.length; const sd = Math.sqrt(roas.reduce((s, x) => s + (x - mean) ** 2, 0) / roas.length); consistency = band(-sd, [[-0.6, 2], [-0.4, 4], [-0.25, 6], [-0.15, 8], [-0.08, 10]]) }
  pillars.push({ key: 'consistency', label: 'Consistency', score: consistency, detail: consistency != null ? `ROA steady across ${roas.length} yrs` : 'Need 3+ years' })
  const scored = pillars.filter(p => p.score != null)
  const overall = scored.length >= 3 ? round(scored.reduce((s, p) => s + p.score, 0) / scored.length, 1) : null
  const hasBS = !!latest.balance_sheet
  const confidence = overall == null ? 'none' : (g.years >= 7 && hasBS) ? 'high' : (g.years >= 4 && hasBS) ? 'medium' : 'low'
  return { overall, confidence, pillars, scoredCount: scored.length }
}

// ---- scorecard: NBFCs / HFCs — growth, ROA, leverage/capital, consistency ----
function scorecardNbfc(series) {
  const annual = series.annual || []
  const latest = snapshotRow(annual)
  const g = growth(annual)
  const d = latest.d
  const pillars = []
  pillars.push({ key: 'growth', label: 'Growth', score: band(g.rev_cagr_5 ?? g.rev_cagr_3, [[0, 2], [10, 4], [15, 6], [20, 8], [28, 10]]),
    detail: g.rev_cagr_5 != null ? `Income ${g.rev_cagr_5}% CAGR (5y)` : g.rev_cagr_3 != null ? `Income ${g.rev_cagr_3}% CAGR (3y)` : 'Not enough years' })
  pillars.push({ key: 'profitability', label: 'Profitability (ROA)', score: band(d.roa_pct, [[0, 2], [1.3, 4], [1.8, 6], [2.5, 8], [3.3, 10]]),
    detail: d.roa_pct != null ? `ROA ${d.roa_pct}%, ROE ${d.roe_pct ?? '—'}%` : 'Balance sheet needed' })
  pillars.push({ key: 'leverage', label: 'Leverage / capital', score: (d.de == null ? null : band(-d.de, [[-11, 2], [-9, 4], [-7, 6], [-5, 8], [-3.5, 10]])),
    detail: d.de != null ? `Debt/equity ${d.de}× (gearing)` : 'Balance sheet needed' })
  const roas = annual.map(a => a.d.roa_pct).filter(x => x != null)
  let consistency = null
  if (roas.length >= 3) { const mean = roas.reduce((s, x) => s + x, 0) / roas.length; const sd = Math.sqrt(roas.reduce((s, x) => s + (x - mean) ** 2, 0) / roas.length); consistency = band(-sd, [[-1.2, 2], [-0.8, 4], [-0.5, 6], [-0.3, 8], [-0.15, 10]]) }
  pillars.push({ key: 'consistency', label: 'Consistency', score: consistency, detail: consistency != null ? `ROA steady across ${roas.length} yrs` : 'Need 3+ years' })
  const scored = pillars.filter(p => p.score != null)
  const overall = scored.length >= 3 ? round(scored.reduce((s, p) => s + p.score, 0) / scored.length, 1) : null
  const hasBS = !!latest.balance_sheet, hasCF = !!latest.cash_flow
  const confidence = overall == null ? 'none' : (g.years >= 7 && hasBS && hasCF) ? 'high' : (g.years >= 4 && hasBS) ? 'medium' : 'low'
  return { overall, confidence, pillars, scoredCount: scored.length }
}

// ---- scorecard: LIFE INSURERS — growth, ROE, solvency, efficiency, consistency
function scorecardInsurer(series) {
  const annual = series.annual || []
  const latest = snapshotRow(annual)
  const g = growth(annual)   // revenue == premium → rev_cagr is the premium CAGR
  const d = latest.d
  const pillars = []
  pillars.push({ key: 'growth', label: 'Growth', score: band(g.rev_cagr_5 ?? g.rev_cagr_3, [[0, 2], [8, 4], [12, 6], [18, 8], [25, 10]]),
    detail: g.rev_cagr_5 != null ? `Premium ${g.rev_cagr_5}% CAGR (5y)` : g.rev_cagr_3 != null ? `Premium ${g.rev_cagr_3}% CAGR (3y)` : 'Not enough years' })
  pillars.push({ key: 'profitability', label: 'Profitability (ROE)', score: band(d.roe_pct, [[0, 2], [8, 4], [12, 6], [16, 8], [20, 10]]),
    detail: d.roe_pct != null ? `ROE ${d.roe_pct}%, net margin ${d.npm_pct ?? '—'}%` : 'Balance sheet needed' })
  if (d.is_general_insurer) // general insurers: underwriting result (combined ratio) is the health metric, not the life solvency margin
    pillars.push({ key: 'underwriting', label: 'Underwriting', score: (d.combined_ratio_pct == null ? null : band(-d.combined_ratio_pct, [[-120, 2], [-112, 4], [-105, 6], [-100, 8], [-95, 10]])),
      detail: d.combined_ratio_pct != null ? `Combined ratio ${d.combined_ratio_pct}% (under 100% = underwriting profit)` : 'Not in filing' })
  else
    pillars.push({ key: 'solvency', label: 'Solvency', score: (d.solvency == null ? null : band(d.solvency, [[1.5, 2], [1.7, 4], [1.9, 6], [2.1, 8], [2.4, 10]])),
      detail: d.solvency != null ? `Solvency ${d.solvency}× (regulatory floor 1.5×)` : 'Not in filing' })
  pillars.push({ key: 'efficiency', label: 'Efficiency', score: (d.expense_ratio_pct == null ? null : band(-d.expense_ratio_pct, [[-25, 2], [-20, 4], [-16, 6], [-13, 8], [-10, 10]])),
    detail: d.expense_ratio_pct != null ? `Expense ratio ${d.expense_ratio_pct}% of premium` : 'Not in filing' })
  const roes = annual.map(a => a.d.roe_pct).filter(x => x != null)
  let consistency = null
  if (roes.length >= 3) { const mean = roes.reduce((s, x) => s + x, 0) / roes.length; const sd = Math.sqrt(roes.reduce((s, x) => s + (x - mean) ** 2, 0) / roes.length); consistency = band(-sd, [[-6, 2], [-4, 4], [-2.5, 6], [-1.5, 8], [-0.8, 10]]) }
  pillars.push({ key: 'consistency', label: 'Consistency', score: consistency, detail: consistency != null ? `ROE steady across ${roes.length} yrs` : 'Need 3+ years' })
  const scored = pillars.filter(p => p.score != null)
  const overall = scored.length >= 3 ? round(scored.reduce((s, p) => s + p.score, 0) / scored.length, 1) : null
  const hasBS = !!latest.balance_sheet
  const confidence = overall == null ? 'none' : (g.years >= 7 && hasBS) ? 'high' : (g.years >= 4 && hasBS) ? 'medium' : 'low'
  return { overall, confidence, pillars, scoredCount: scored.length }
}

// ---- red flags: LIFE INSURERS ----------------------------------------------
// Capital adequacy (solvency) is the thing that kills an insurer, so we flag a
// thin or eroding buffer, plus compressing returns and rising costs.
function redFlagsInsurer(series) {
  const a = series.annual || []
  const flags = []
  if (a.length < 3) return flags
  const last = a[a.length - 1], prev = a[a.length - 2], prev2 = a[a.length - 3]
  const g = growth(a)
  if (last.d.solvency != null && last.d.solvency < 1.6)
    flags.push({ sev: 'risk', h: 'Solvency near the floor', w: `Solvency is ${last.d.solvency}× — close to the 1.5× regulatory minimum, leaving little capital buffer.` })
  const s = [prev2, prev, last].map(x => x.d.solvency)
  if (s.every(x => x != null) && s[0] > s[1] && s[1] > s[2] && s[2] < 2)
    flags.push({ sev: 'watch', h: 'Solvency eroding', w: `Solvency slipped three years running (${s[0]}× → ${s[2]}×) — capital is thinning relative to risk.` })
  if (last.d.is_general_insurer && last.d.combined_ratio_pct != null && last.d.combined_ratio_pct > 110)
    flags.push({ sev: 'watch', h: 'Underwriting at a loss', w: `Combined ratio is ${last.d.combined_ratio_pct}% — claims and expenses exceed premiums, so the underwriting book loses money (profit then leans on investment income).` })
  const r = [prev2, prev, last].map(x => x.d.roe_pct)
  if (r.every(x => x != null) && r[0] > r[1] && r[1] > r[2])
    flags.push({ sev: 'watch', h: 'Returns compressing', w: `Return on equity slipped three years running (${r[0]}% → ${r[2]}%).` })
  if (last.d.expense_ratio_pct != null && prev.d.expense_ratio_pct != null && last.d.expense_ratio_pct > prev.d.expense_ratio_pct + 2)
    flags.push({ sev: 'info', h: 'Costs rising', w: `Expense ratio climbed to ${last.d.expense_ratio_pct}% of premium — management costs are outpacing premium growth.` })
  if (g.rev_yoy != null && g.rev_yoy < 0)
    flags.push({ sev: 'watch', h: 'Premium shrinking', w: `Gross premium fell ${Math.abs(g.rev_yoy)}% — the top line is contracting.` })
  return flags
}

// ---- red flags: BANKS -------------------------------------------------------
function redFlagsBank(series) {
  const a = series.annual || []
  const flags = []
  if (a.length < 3) return flags
  const last = a[a.length - 1], prev = a[a.length - 2], prev2 = a[a.length - 3]
  if (last.d.gnpa_pct != null && prev.d.gnpa_pct != null && last.d.gnpa_pct > prev.d.gnpa_pct + 0.5)
    flags.push({ sev: 'risk', h: 'Asset quality deteriorating', w: `Gross NPAs rose to ${last.d.gnpa_pct}% of advances — more loans are souring.` })
  else if (last.d.gnpa_pct != null && last.d.gnpa_pct > 5)
    flags.push({ sev: 'watch', h: 'Elevated bad loans', w: `Gross NPAs are ${last.d.gnpa_pct}% of advances — above the ~3% comfort zone.` })
  const n = [prev2, prev, last].map(x => x.d.nim_pct)
  if (n.every(x => x != null) && n[0] > n[1] && n[1] > n[2])
    flags.push({ sev: 'watch', h: 'Margin compression', w: `Net interest margin slipped three years running (${n[0]}% → ${n[2]}%).` })
  if (last.d.roa_pct != null && last.d.roa_pct < 0.8)
    flags.push({ sev: 'watch', h: 'Sub-par returns', w: `ROA of ${last.d.roa_pct}% is below the ~1% that marks a healthy bank.` })
  if (last.d.cost_income_pct != null && last.d.cost_income_pct > 60)
    flags.push({ sev: 'info', h: 'High cost-to-income', w: `${last.d.cost_income_pct}% of operating income goes to costs — efficiency lags best-in-class (~40%).` })
  if (last.d.cd_ratio != null && last.d.cd_ratio > 1.05)
    flags.push({ sev: 'info', h: 'Stretched credit-deposit ratio', w: `Advances are ${Math.round(last.d.cd_ratio * 100)}% of deposits — limited room to lend without more funding.` })
  return flags
}

// ---- red flags: NBFCs / HFCs ------------------------------------------------
// NBFCs run levered by design, so we flag a sharp RISE in gearing, not the level.
function redFlagsNbfc(series) {
  const a = series.annual || []
  const flags = []
  if (a.length < 3) return flags
  const last = a[a.length - 1], prev = a[a.length - 2], prev2 = a[a.length - 3]
  const g = growth(a)
  if (last.d.de != null && prev.d.de != null && last.d.de > prev.d.de + 1 && last.d.de > 7)
    flags.push({ sev: 'risk', h: 'Leverage climbing', w: `Debt/equity rose to ${last.d.de}× — the balance sheet is gearing up and funding risk is rising.` })
  const r = [prev2, prev, last].map(x => x.d.roa_pct)
  if (r.every(x => x != null) && r[0] > r[1] && r[1] > r[2])
    flags.push({ sev: 'watch', h: 'Returns compressing', w: `Return on assets slipped three years running (${r[0]}% → ${r[2]}%).` })
  const n = [prev2, prev, last].map(x => x.d.nim_pct)
  if (n.every(x => x != null) && n[0] > n[1] && n[1] > n[2])
    flags.push({ sev: 'watch', h: 'Spread narrowing', w: `Net interest margin fell three years running (${n[0]}% → ${n[2]}%) — funding costs are biting.` })
  if (g.rev_yoy != null && g.pat_yoy != null && g.pat_yoy < g.rev_yoy - 8)
    flags.push({ sev: 'watch', h: 'Profit lagging income', w: `Income grew ${g.rev_yoy}% but profit only ${g.pat_yoy}% — margins or credit costs are pressuring earnings.` })
  return flags
}

// ---- red flags: computed, each with a plain-language "why" ------------------
export function redFlags(series) {
  const a = series.annual || []
  if (a.length && a[a.length - 1].d?.is_insurer) return redFlagsInsurer(series)
  if (a.length && a[a.length - 1].d?.is_bank) return redFlagsBank(series)
  if (a.length && a[a.length - 1].d?.is_nbfc) return redFlagsNbfc(series)
  const flags = []
  if (a.length < 3) return flags
  const last = a[a.length - 1], prev = a[a.length - 2], prev2 = a[a.length - 3]

  // margin squeeze: profit growing slower than revenue (latest YoY)
  const g = growth(a)
  if (g.rev_yoy != null && g.pat_yoy != null && g.pat_yoy < g.rev_yoy - 5)
    flags.push({ sev: 'watch', h: 'Profit lagging revenue', w: `Revenue grew ${g.rev_yoy}% but profit only ${g.pat_yoy}% — margins are under pressure.` })

  // margins declining 2 straight years
  const m = [prev2, prev, last].map(x => x.d.opm_pct)
  if (m.every(x => x != null) && m[0] > m[1] && m[1] > m[2])
    flags.push({ sev: 'watch', h: 'Operating margin sliding', w: `EBITDA margin fell three years running (${m[0]}% → ${m[2]}%).` })

  // rising leverage
  if (last.d.de != null && prev.d.de != null && last.d.de > 1 && last.d.de > prev.d.de)
    flags.push({ sev: 'risk', h: 'Debt rising', w: `Debt/equity is ${last.d.de} and climbing — financial risk is increasing.` })

  // weak cash conversion
  if (last.d.cash_conv != null && last.d.cash_conv < 60)
    flags.push({ sev: 'watch', h: 'Weak cash conversion', w: `Only ${last.d.cash_conv}% of profit turned into operating cash — profits aren't fully backed by cash.` })

  // receivables growing much faster than revenue
  if (last.d.receivables != null && prev.d.receivables != null && g.rev_yoy != null) {
    const recG = pct(last.d.receivables - prev.d.receivables, prev.d.receivables)
    if (recG != null && recG > g.rev_yoy + 15)
      flags.push({ sev: 'watch', h: 'Receivables outpacing sales', w: `Money owed by customers grew ${recG}% vs sales ${g.rev_yoy}% — watch collection quality.` })
  }

  // large exceptional item
  const exc = get(last.pnl, 'exceptional'), pbt = get(last.pnl, 'pbt')
  if (exc != null && pbt && Math.abs(exc) / Math.abs(pbt) > 0.1)
    flags.push({ sev: 'info', h: 'Large one-off item', w: `An exceptional item of ₹${Math.abs(round(exc))} cr distorts the latest profit — look at the underlying number.` })

  return flags
}

// ---- valuation in context ---------------------------------------------------
// priceInfo: { price, marketCap } (live). Uses latest EPS + equity for P/E, P/B.
export function valuation(priceInfo, series) {
  const annual = series.annual || []
  const latest = annual[annual.length - 1]        // freshest P&L — trailing EPS
  const snap = snapshotRow(annual)                 // latest COMPLETE year — book value / EV
  if (!latest || !priceInfo?.price) return null
  const eps = get(latest.pnl, 'eps_diluted') || get(latest.pnl, 'eps_basic') // skip placeholder-0 diluted
  const epsB = get(latest.pnl, 'eps_basic')
  const np = get(latest.pnl, 'net_profit')
  const d = latest.d || {}
  const sd = snap?.d || {}
  const pe = eps && eps > 0 ? round(priceInfo.price / eps, 1) : null
  const earningsYield = pe ? round(100 / pe, 1) : null
  const sharesCr = (np != null && epsB) ? np / epsB : null           // crore shares (wtd avg)
  const marketCap = sharesCr ? round(priceInfo.price * sharesCr) : null // ₹ cr
  // P/B on the CURRENT share base (bonus/split-robust): marketCap / snapshot equity.
  // Using sd.bvps directly would divide today's price by the snapshot YEAR's per-share
  // book — wrong after a bonus/split changed the share count (e.g. HDFC's FY26 1:1 bonus).
  const snapEquity = sd.equity ?? null
  const pb = (snapEquity != null && snapEquity > 0 && marketCap != null) ? round(marketCap / snapEquity, 1) : null
  const bvps = (snapEquity != null && sharesCr) ? round(safeDiv(snapEquity, sharesCr), 1) : (sd.bvps ?? null)
  const ev = (marketCap != null && sd.net_cash != null) ? marketCap - sd.net_cash : null // net-cash → EV < mcap
  const evEbitda = (ev != null && sd.ebitda) ? round(safeDiv(ev, sd.ebitda), 1) : null
  const evEbit = (ev != null && sd.ebit) ? round(safeDiv(ev, sd.ebit), 1) : null
  const ps = (marketCap != null && d.revenue) ? round(safeDiv(marketCap, d.revenue), 1) : null
  const evSales = (ev != null && sd.revenue) ? round(safeDiv(ev, sd.revenue), 1) : null
  const fcfYield = (sd.fcf != null && marketCap) ? pct(sd.fcf, marketCap) : null
  const g = growth(annual)
  const patG = g.pat_cagr_3 ?? g.pat_cagr_5 ?? g.pat_yoy
  const peg = (pe && patG && patG > 0) ? round(pe / patG, 2) : null
  return { pe, earningsYield, eps, marketCap, ev, pb, ps, evEbitda, evEbit, evSales, peg, fcfYield, bvps, divYield: null,
    note: pe == null ? 'EPS not available for a P/E.' : `At ₹${priceInfo.price}, the stock trades at ${pe}× trailing earnings (${earningsYield}% earnings yield)${pb ? `, ${pb}× book` : ''}.` }
}

// ---- top-level: assemble everything the page needs --------------------------
export function analyze(rows, priceInfo) {
  const standalone = buildSeries(rows.filter(r => r.basis === 'standalone'))
  const consolidated = buildSeries(rows.filter(r => r.basis === 'consolidated'))
  // Kind of a series = its latest annual derived row (buildSeries sorts oldest→newest).
  const latestD = (s) => (s.annual.length ? s.annual[s.annual.length - 1].d : null)
  const isBank = !!(latestD(standalone)?.is_bank || latestD(consolidated)?.is_bank)
  // An NBFC/HFC is a lender whose balance sheet carries a loan book. Detect it
  // across BOTH bases: a Yahoo/"slim" consolidated row drops the loan book, so a
  // lender can read as a plain company on consolidated while standalone still
  // shows it correctly (e.g. BAJAJHFL — Yahoo consolidated, BSE standalone).
  const isNbfc = !!(latestD(standalone)?.is_nbfc || latestD(consolidated)?.is_nbfc)
  // Banks: prefer STANDALONE — the clean banking entity. Consolidated folds in
  // insurance/AMC/NBFC subsidiaries that distort NIM, cost-to-income & asset quality.
  // Lenders (NBFC/HFC): keep consolidated when it is itself a real lender series
  // (Indian convention, usually deeper history), but fall back to standalone when
  // consolidated lacks the loan book — otherwise the page mis-routes to the generic
  // template and prints nonsense lender metrics (e.g. -777% cash conversion).
  // Everyone else (general, insurer): prefer consolidated (Indian convention).
  let primary
  if (isBank) {
    primary = standalone.annual.length ? standalone : consolidated
  } else if (isNbfc) {
    const consIsLender = !!latestD(consolidated)?.is_nbfc
    primary = (consIsLender && consolidated.annual.length) ? consolidated
            : standalone.annual.length ? standalone
            : consolidated
  } else {
    primary = consolidated.annual.length ? consolidated : standalone
  }
  const basisUsed = (primary === standalone) ? 'standalone' : 'consolidated'
  return {
    basisUsed,
    standalone, consolidated,
    growth: growth(primary.annual),
    scorecard: scorecard(primary),
    redFlags: redFlags(primary),
    valuation: valuation(priceInfo, primary),
  }
}
