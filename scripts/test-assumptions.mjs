// Run: node --test scripts/test-assumptions.mjs   (Node 22.7 or newer)
import test from 'node:test'
import assert from 'node:assert/strict'
import { analyze } from '../lib/research.js'
import { getSeed } from '../lib/seed.js'
import { buildAssumptions, pickSeries, betaFrom, chooseBeta, pickRatio, cagrByDate } from '../lib/assumptions.js'
import { MACRO as M, staleInputs } from '../lib/macroInputs.js'
import { inputsFor, INDUSTRY_BETA } from '../lib/companyInputs.js'
import { MANUAL } from '../lib/assumptionGuide.js'

const y = (n, pnl, bs = null, cf = null) => ({ ticker: 'T', basis: 'consolidated', period_type: 'annual', period_end: `20${n}-03-31`, fiscal_label: `FY${n}`, pnl, balance_sheet: bs, cash_flow: cf })
const near = (a, b, t = 0.02) => assert.ok(Math.abs(a - b) <= t, `${a} is not ${b}`)
const run = (rows, extra = {}) => { const s = analyze(rows, null); const a = s.consolidated.annual.length ? s.consolidated.annual : s.standalone.annual; return buildAssumptions({ annual: a, macro: M, ...extra }) }
const row = (o, id) => o.rows.find((x) => x.id === id)
const revs = (list) => list.map(([n, v]) => y(n, { revenue: v }))

// Infosys consolidated, Rs crore (annual report 2025-26; Ind AS statements in the April 2026 SEC 6-K)
const INFY = [...revs([[22, 121641], [23, 146767], [24, 153670]]),
  y(25, { revenue: 162990, other_income: 3600, employee_cost: 85950, depreciation: 4812, finance_cost: 416, other_expenses: 37804, total_expenses: 128982, pbt_before_exceptional: 37608, pbt: 37608, tax: 10858, net_profit: 26750, eps_basic: 64.50 },
    { trade_receivables: 31158, cash: 24455, current_investments: 12482, noncurrent_investments: 11059, total_equity: 96203, noncurrent_lease: 5772, current_lease: 2455, trade_payables: 4164 }, { cfo: 35694, capex: 2237, dividends: 20287 }),
  y(26, { revenue: 178650, other_income: 4322, employee_cost: 95094, depreciation: 4902, finance_cost: 416, other_expenses: 41276, total_expenses: 141688, pbt_before_exceptional: 41284, exceptional: -1289, pbt: 39995, tax: 10521, net_profit: 29474, eps_basic: 71.58 },
    { trade_receivables: 35234, cash: 22201, current_investments: 12950, noncurrent_investments: 8930, total_equity: 93297, noncurrent_lease: 6016, current_lease: 3160, trade_payables: 4744 }, { cfo: 33986, capex: 2727, dividends: 18653 })]
const INPUTS = { ...inputsFor('INFY', 'consolidated', 'FY26'), beta: chooseBeta(null, INDUSTRY_BETA.IT, '') }

test('Infosys with guidance matches the worked example', () => {
  const o = run(INFY, { inputs: INPUTS, marketCap: 507192 })
  const g = row(o, 'rev_growth')
  assert.deepEqual(g.path, [7.9, 4.92, 4.94, 4.96, 4.98]); near(g.low, 7.37); near(g.high, 8.43)
  for (const [id, v] of [['ebit_margin', 21], ['employee_pct', 52.98], ['other_pct', 23.17], ['capex_pct', 1.45], ['dso', 70.88], ['dpo', 41.08], ['payout', 69.56], ['tax_rate', 28.17], ['rf', 5.33], ['beta', 0.97], ['ke', 12.22], ['kd', 7.85], ['wacc', 12.11], ['terminal_g', 5], ['terminal_reinvest', 16.87]]) near(row(o, id).value, v)
  near(row(o, 'ebit_margin').value + row(o, 'employee_pct').value + row(o, 'dep_pct').value + row(o, 'other_pct').value, 100, 0.03)
  assert.equal(o.warnings.length, 0)
  for (const x of o.rows.filter((x) => x.value != null)) { assert.ok(x.why, `${x.id} has no reason`); assert.ok(x.method, `${x.id} has no method`); assert.ok(x.sources.length && x.sources.every((q) => q.label), `${x.id} has no source`) }
})
test('guidance is used only for the right basis and year', () => {
  assert.deepEqual(inputsFor('INFY', 'standalone', 'FY26'), {}); assert.deepEqual(inputsFor('INFY', 'consolidated', 'FY27'), {}); assert.deepEqual(inputsFor('TCS', 'consolidated', 'FY26'), {})
})
test('old data and old macro inputs are flagged', () => {
  const o = buildAssumptions({ annual: analyze(revs([[22, 90], [23, 100], [24, 110]]), null).consolidated.annual, macro: M, today: '2026-12-28' })
  assert.ok(o.warnings.some((w) => /FY24/.test(w))); assert.equal(staleInputs(M, '2026-12-28').length, 0); assert.ok(staleInputs(M, '2027-02-28').length >= 2)
})
test('filings only: median of anchors, fading to terminal growth', () => {
  const g = row(run(INFY), 'rev_growth')
  near(g.value, 9.61); near(g.low, 6.77); near(g.high, 10.09); assert.deepEqual(g.path, [9.61, 8.69, 7.76, 6.84, 5.92])
})
test('standalone seed in the repo runs', () => near(row(run(getSeed('INFY').rows), 'rev_growth').value, 8.95))
test('standalone is used when consolidated data is older', () => {
  const st = [23, 24, 25, 26].map((n) => ({ ...y(n, { revenue: n }), basis: 'standalone' })), co = [22, 23, 24].map((n) => y(n, { revenue: n }))
  const p = pickSeries(analyze([...st, ...co], null)); assert.equal(p.basis, 'standalone'); assert.match(p.note, /FY24/)
  assert.equal(pickSeries(analyze([...st, ...co, y(25, { revenue: 25 }), y(26, { revenue: 26 })], null)).basis, 'consolidated')
})
test('under 3 years: no default is invented', () => {
  const o = run(revs([[25, 100], [26, 110]])); assert.equal(row(o, 'rev_growth').value, null); assert.ok(o.warnings.some((w) => /At least 3/.test(w)))
})
test('a missing year is annualised by date, not by position', () => near(cagrByDate({ v: 100, end: '2023-03-31' }, { v: 121, end: '2025-03-31' }).g, 10))
test('merger-size jump is flagged', () => assert.ok(run(revs([[23, 100], [24, 110], [25, 230], [26, 250]])).warnings.some((w) => /FY25/.test(w))))
test('fast grower: 10-year horizon, fade starts at the 25% cap', () => {
  const o = run(revs([[23, 100], [24, 140], [25, 196], [26, 274.4]])); assert.equal(o.horizon, 10); near(row(o, 'rev_growth').path[0], 25); near(row(o, 'rev_growth').high, 40)
})
test('trend uses the latest year, noise uses the average', () => {
  const h = (a) => a.map((v) => ({ v })); near(pickRatio(h([10, 12, 14])).value, 14); near(pickRatio(h([10, 14, 12])).value, 12)
})
test('beta recovers a known slope', () => {
  const ix = [100], st = [100]; for (let i = 0; i < 60; i++) { const m = Math.sin(i * 1.7) * 0.05; ix.push(ix[i] * (1 + m)); st.push(st[i] * (1 + 1.5 * m)) }
  const b = betaFrom(st, ix); near(b.raw, 1.5, 0.01); near(b.adjusted, 1.34, 0.01); assert.equal(betaFrom(st.slice(0, 20), ix.slice(0, 20)), null)
  assert.equal(chooseBeta({ adjusted: 1.1, r2: 0.1, n: 60 }, INDUSTRY_BETA.IT, 'Nifty 500').unlevered, 0.96); assert.equal(chooseBeta({ adjusted: 1.1, r2: 0.4, n: 60 }, INDUSTRY_BETA.IT, 'Nifty 500').value, 1.1)
})
test('bank gets bank drivers and no WACC', () => {
  const bank = (n, k) => y(n, { revenue: 80 * k, finance_cost: 45 * k, other_income: 12 * k, total_income: 92 * k, total_expenses: 65 * k, operating_profit: 27 * k, provisions: 5 * k, pbt: 22 * k, tax: 5.5 * k, net_profit: 16.5 * k, eps_basic: 10 }, { total_assets: 1000 * k, advances: 600 * k, deposits: 750 * k, total_equity: 110 * k })
  const o = run([bank(23, 1), bank(24, 1.1), bank(25, 1.21), bank(26, 1.331)])
  assert.equal(o.kind, 'bank'); near(row(o, 'loan_growth').value, 10); near(row(o, 'nim').value, 3.5); near(row(o, 'credit_cost').value, 0.83); assert.equal(row(o, 'wacc'), undefined)
})
test('the manual list is complete', () => { assert.equal(MANUAL.length, 9); MANUAL.forEach((m) => assert.ok(m.how && m.why && m.source, m.label)) })
