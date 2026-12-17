// ============================================================================
// BSE result-page parser — the core transform every company runs through.
//
// Input: the plain text of a BSE "results" page
//   (https://www.bseindia.com/corporates/results?Code=<scrip>&qtr=<id>&RType=D|c&Typ=A|Q&Qname=<yr>)
// Output: one normalized period row { basis, period_type, period_end, fiscal_label,
//   currency, unit:'cr', pnl:{...normalized keys matching lib/research.js PNL_FIELDS} }
//
// BSE serves amounts in ₹ MILLION → we divide by 10 to store ₹ crore.
// Expense lines are shown negative on BSE; we store them as positive magnitudes
// (matching the seed + PNL_FIELDS convention). Signed lines (exceptional,
// deferred tax, net profit) keep their sign. Nothing is inferred or filled —
// a line BSE doesn't carry is simply absent (→ null downstream, "—" in the UI).
// ============================================================================

// [ BSE label (matched at line start, case-insensitive), normalized key, kind ]
// kind: 'income' = positive /10 · 'expense' = abs /10 (BSE shows expenses negative) ·
//       'signed' = keep sign /10 · 'tax' = flip sign /10 (BSE: charge −, credit +; we store
//       tax as a positive expense so current+deferred=tax and net=pbt−tax) · 'eps' = as-is
const PNL_MAP = [
  ['Net Sales/Revenue From Operations', 'revenue', 'income'],
  ['Other Income', 'other_income', 'income'],
  ['Total Income', 'total_income', 'income'],
  ['Cost of Materials Consumed', 'material_cost', 'expense'],
  ['Purchases of stock-in-trade', 'purchases', 'expense'],
  ['Changes in inventories', 'inventory_change', 'signed'],
  ['Employee benefit expense', 'employee_cost', 'expense'],
  ['Depreciation and amortisation expense', 'depreciation', 'expense'],
  ['Finance Costs', 'finance_cost', 'expense'],
  ['Other Expenses', 'other_expenses', 'expense'],
  ['Expenditure', 'total_expenses', 'expense'],
  ['Profit after Interest but before Exceptional Items', 'pbt_before_exceptional', 'signed'],
  ['Exceptional Item', 'exceptional', 'signed'],
  ['Profit (+)/ Loss (-) from Ordinary Activities before Tax', 'pbt', 'signed'],
  ['Current tax', 'current_tax', 'tax'],
  ['Deferred tax', 'deferred_tax', 'tax'],
  ['Tax', 'tax', 'tax'],
  ['Net Profit', 'net_profit', 'signed'],
]

// Banks/NBFCs file a different P&L schedule on BSE. Map their lines onto the same
// normalized keys where it's meaningful (interest earned = topline revenue,
// interest expended = finance cost), plus bank-specific ones (provisions).
const BANK_MAP = [
  ['Interest Earned/Net Income from sales/services', 'revenue', 'income'],
  ['Other Income', 'other_income', 'income'],
  ['Total Income', 'total_income', 'income'],
  ['Interest Expended', 'finance_cost', 'expense'],
  ['Employee Cost', 'employee_cost', 'expense'],
  ['Other operating expenses', 'other_expenses', 'expense'],
  ['Total Expenditure for Banks', 'total_expenses', 'expense'],
  ['Operating Profit Before Provisions and Contingencies', 'operating_profit', 'signed'],
  ['Provisions (other than tax) and Contingencies', 'provisions', 'expense'],
  ['Profit (+)/ Loss (-) from Ordinary Activities before Tax', 'pbt', 'signed'],
  ['Current tax', 'current_tax', 'tax'],
  ['Deferred tax', 'deferred_tax', 'tax'],
  ['Tax', 'tax', 'tax'],
  ['Net Profit', 'net_profit', 'signed'],
]

// EPS labels vary by filer (continuing-ops vs extraordinary-items wording). Tried in
// order, first present wins per key — prefer the as-reported (after-extraordinary) EPS.
const EPS_LABELS = [
  ['Basic EPS after Extraordinary items', 'eps_basic', 'eps'],
  ['Diluted EPS after Extraordinary items', 'eps_diluted', 'eps'],
  ['Basic EPS before Extraordinary items', 'eps_basic', 'eps'],
  ['Diluted EPS before Extraordinary items', 'eps_diluted', 'eps'],
  ['Basic EPS for continuing operation', 'eps_basic', 'eps'],
  ['Diluted EPS for continuing operation', 'eps_diluted', 'eps'],
  ['Basic EPS', 'eps_basic', 'eps'],
  ['Diluted EPS', 'eps_diluted', 'eps'],
]

const toNum = (s) => {
  if (s == null) return null
  const n = parseFloat(String(s).replace(/,/g, '').trim())
  return isFinite(n) ? n : null
}

// Pull the numeric amount that follows a given label on its line.
function amountFor(lines, label) {
  const want = label.toLowerCase()
  for (const raw of lines) {
    const line = raw.trim()
    if (line.toLowerCase().startsWith(want)) {
      // the rest of the line after the label should hold the number(s); take the first
      const rest = line.slice(label.length)
      const m = rest.match(/-?[\d,]+(?:\.\d+)?/)
      if (m) return toNum(m[0])
    }
  }
  return null
}

const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' }
// "31-Mar-26" → "2026-03-31"; FY label from the end date (Apr–Mar fiscal year)
function parseEndDate(lines) {
  for (const raw of lines) {
    const m = raw.match(/Date End\s*[:\t ]*\s*(\d{2})-([A-Za-z]{3})-(\d{2})/)
    if (m) {
      const [, dd, mon, yy] = m
      const mm = MONTHS[mon.toLowerCase()]
      const yyyy = '20' + yy
      return { period_end: `${yyyy}-${mm}-${dd}`, fiscal_label: 'FY' + yy }
    }
  }
  return { period_end: null, fiscal_label: null }
}

/**
 * Parse one BSE result page's text into a normalized period row.
 * @param text  page text (from get_page_text / Playwright innerText)
 * @param opts  { basis:'standalone'|'consolidated', period_type:'annual'|'quarterly', source_url }
 */
function parseBseResult(text, opts = {}) {
  const lines = String(text || '').split('\n')
  const headerBasis = /Consolidated Results/i.test(text) ? 'consolidated'
    : /Standalone Results/i.test(text) ? 'standalone' : null
  const basis = opts.basis || headerBasis || 'standalone'
  const { period_end, fiscal_label } = parseEndDate(lines)

  // Banks/NBFCs file a different schedule — detect and use the banking map.
  const isBank = /Interest Earned|Total Expenditure for Banks|Interest Expended/i.test(text)
  const MAP = (isBank ? BANK_MAP : PNL_MAP).concat(EPS_LABELS)

  const pnl = {}
  for (const [label, key, kind] of MAP) {
    if (key in pnl) continue
    const v = amountFor(lines, label)
    if (v == null) continue
    if (kind === 'eps') pnl[key] = v
    else if (kind === 'income') pnl[key] = +(Math.abs(v) / 10).toFixed(2)
    else if (kind === 'expense') pnl[key] = +(Math.abs(v) / 10).toFixed(2)
    else if (kind === 'tax') pnl[key] = +(-v / 10).toFixed(2) // flip BSE tax sign
    else pnl[key] = +(v / 10).toFixed(2) // signed
  }

  const ok = pnl.revenue != null && pnl.net_profit != null && period_end != null
  return {
    basis,
    period_type: opts.period_type || 'annual',
    period_end, fiscal_label,
    currency: 'INR', unit: 'cr',
    kind: isBank ? 'bank' : 'general',
    pnl,
    audited: /Audited/i.test(text),
    as_filed: true, source: 'BSE', source_url: opts.source_url || null,
    _ok: ok, // false → caller should log a parse miss, never write a half-row silently
  }
}

module.exports = { parseBseResult, PNL_MAP, BANK_MAP }
