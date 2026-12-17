'use client'
// Company research page — the real, DB-backed version of the Infosys mock.
// Reads /api/company (primary-source statements + live price + computed
// analysis) and renders it with the app's design tokens so it themes natively.
// Every figure is labelled by provenance; nothing is fabricated.
import { useEffect, useState, Fragment } from 'react'
import { useParams } from 'next/navigation'
import { PNL_FIELDS, BS_FIELDS, CF_FIELDS } from '../../../lib/research'
import TradingViewChart from '../../../components/TradingViewChart'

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
  'current_ratio', 'debtor_days', 'cash_conv', 'fcf_margin', 'eps', 'bvps',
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

export default function CompanyPage() {
  const { ticker } = useParams()
  const [data, setData] = useState(null)
  const [err, setErr] = useState(null)
  const [tab, setTab] = useState('overview')
  const [open, setOpen] = useState(() => new Set())
  const toggle = (key) => setOpen(s => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n })
  const [sel, setSel] = useState(() => new Set(DEFAULT_RATIOS))
  const [showPicker, setShowPicker] = useState(false)
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem('fd_ratios')); if (Array.isArray(s)) setSel(new Set(s)) } catch { } }, [])
  useEffect(() => { try { localStorage.setItem('fd_ratios', JSON.stringify([...sel])) } catch { } }, [sel])
  const toggleRatio = (k) => setSel(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n })

  useEffect(() => {
    let alive = true
    setData(null); setErr(null)
    fetch(`/api/company?ticker=${encodeURIComponent(ticker)}`)
      .then(r => r.json().then(j => ({ ok: r.ok, j })))
      .then(({ ok, j }) => { if (!alive) return; ok ? setData(j) : setErr(j?.error || 'Failed to load.') })
      .catch(() => alive && setErr('Network error.'))
    return () => { alive = false }
  }, [ticker])

  if (err) return <Shell><div className="state">{err}</div></Shell>
  if (!data) return <Shell><div className="state">Loading {String(ticker).toUpperCase()}…</div></Shell>

  const { company, price, analysis, source } = data
  const series = analysis.consolidated?.annual?.length ? analysis.consolidated : analysis.standalone
  const years = series.annual || []
  const latest = years[years.length - 1]
  const sc = analysis.scorecard, g = analysis.growth, val = analysis.valuation
  const up = price?.change >= 0
  // TradingView symbol for the price chart. Indian *equities* only embed from
  // BSE in TradingView's free widget (NSE equities return "symbol not available"),
  // so use the BSE listing, keyed by the (shared) ticker.
  const tvSym = (company?.nse_symbol || company?.bse_symbol) ? 'BSE:' + (company.nse_symbol || company.bse_symbol) : null

  const rowsFor = (fields, picker) => fields.filter(([k]) => years.some(y => picker(y) && picker(y)[k] != null))
  const pnlRows = rowsFor(PNL_FIELDS, y => y.pnl)
  const bsYears = years.filter(y => y.balance_sheet)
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
                  <td>{expand && <span className="exp">{isOpen ? '▾' : '▸'}</span>}{label}</td>
                  {cols.map(y => <td key={y.period_end}>{money(picker(y)?.[k])}</td>)}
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

      {/* scorecard strip */}
      <div className="panel sccard">
        <div className="ring" style={{ '--ringcol': SCORE_COLOR(sc.overall), '--p': (sc.overall || 0) * 10 }}>
          <div className="rv">{sc.overall ?? '—'}</div><div className="rl">/10</div>
        </div>
        <div className="scmeta">
          <div className="sct">Financial strength <span className={`conf ${sc.confidence}`}>{sc.confidence} confidence</span></div>
          <div className="pillars">
            {sc.pillars.map(p => (
              <div className="pillar" key={p.key}>
                <div className="pl">{p.label}</div>
                <div className="pbar"><span style={{ width: `${(p.score || 0) * 10}%`, background: SCORE_COLOR(p.score) }} /></div>
                <div className="pd">{p.score == null ? 'insufficient data' : p.detail}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* tabs */}
      <div className="tabs">
        {['overview', 'financials', 'analysis'].map(t =>
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}
      </div>

      {tab === 'overview' && (
        <>
          <div className="grid2">
            <div className="panel">
              <div className="ph">Growth</div>
              <div className="chips">
                <Chip l="Revenue CAGR (5y)" v={pctTxt(g.rev_cagr_5)} good={g.rev_cagr_5} />
                <Chip l="Profit CAGR (5y)" v={pctTxt(g.pat_cagr_5)} good={g.pat_cagr_5} />
                <Chip l="Revenue YoY" v={pctTxt(g.rev_yoy)} good={g.rev_yoy} />
                <Chip l="Profit YoY" v={pctTxt(g.pat_yoy)} good={g.pat_yoy} />
              </div>
              <div className="note">Compounded over {g.years} reported years.</div>
            </div>
            <div className="panel">
              <div className="ph">Quality & risks</div>
              {analysis.redFlags.length === 0 && <div className="note">No red flags detected in the reported history.</div>}
              {analysis.redFlags.map((f, i) => (
                <div className="flag" key={i}>
                  <span className="ftag" style={{ color: SEV[f.sev].c, background: SEV[f.sev].b }}>{SEV[f.sev].t}</span>
                  <div><b>{f.h}.</b> {f.w}</div>
                </div>
              ))}
            </div>
          </div>
          <div className="panel">
            <div className="ph">Revenue &amp; profit trend <span className="unit">₹ crore</span></div>
            <TrendBars years={years} />
          </div>
        </>
      )}

      {tab === 'financials' && (
        <>
          <div className="panel"><div className="ph">Profit &amp; loss · {series === analysis.consolidated ? 'Consolidated' : 'Standalone'} <Prov /><span className="unit">tap a ▸ row to see its breakdown</span></div>
            <StmtTable cols={years} fields={pnlRows} picker={y => y.pnl} stmt="pnl" /></div>
          {bsYears.length > 0 && <div className="panel"><div className="ph">Balance sheet <Prov /></div>
            <StmtTable cols={bsYears} fields={rowsFor(BS_FIELDS, y => y.balance_sheet)} picker={y => y.balance_sheet} stmt="bs" /></div>}
          {cfYears.length > 0 && <div className="panel"><div className="ph">Cash flow <Prov /></div>
            <StmtTable cols={cfYears} fields={rowsFor(CF_FIELDS, y => y.cash_flow)} picker={y => y.cash_flow} stmt="cf" /></div>}
          {bsYears.length < years.length && <div className="note pad">Balance sheet &amp; cash flow for earlier years are being ingested from annual filings.</div>}
        </>
      )}

      {tab === 'analysis' && (() => {
        const selYear = RATIO_GROUPS.map(gp => ({ title: gp.title, rows: gp.rows.filter(([k]) => sel.has(k)) })).filter(g => g.rows.length)
        const selVal = VAL_GROUP.rows.filter(([k]) => sel.has(k))
        const allKeys = ALL_GROUPS.flatMap(g => g.rows.map(r => r[0]))
        return (
          <>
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
                          <tr key={k}><td>{label}</td>{years.map(y => <td key={y.period_end}>{fmtRatio(y.d?.[k], unit)}</td>)}</tr>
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
          </>
        )
      })()}

      <div className="footer">
        Statements: primary source — as filed by the company (BSE) / audited results · {source === 'seed' ? 'bootstrap seed' : source} ·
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
      {children}
      <style jsx global>{`
        .research{max-width:1000px;margin:0 auto;padding:20px 16px 60px;font-family:var(--font-ui);color:var(--text-primary);}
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
        .research .footer{font-size:10.5px;color:var(--text-muted);line-height:1.6;margin-top:18px;border-top:1px solid var(--border-light);padding-top:12px;}
      `}</style>
    </div>
  )
}
