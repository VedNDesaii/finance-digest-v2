'use client'
// Analysis > Assumptions view. Renders the model-assumption rows from
// /api/assumptions (every number computed by a fixed rule in lib/assumptions.js —
// no AI writes a figure) plus the nine judgement-only rows from lib/assumptionGuide.
// Reuses the page's global .dt / tr.grp / tr.par / tr.sub table styles.
import { useEffect, useState, Fragment } from 'react'
import { MANUAL, REVENUE_DRIVER } from '../lib/assumptionGuide'

const CONF = { high: 'High', medium: 'Medium', low: 'Low' }
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)
const nf = (d) => new Intl.NumberFormat('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d })

function fmt(value, unit) {
  if (value == null || !isFinite(value)) return '—'
  if (unit === 'days') return nf(0).format(value)
  if (unit === 'x') return nf(2).format(value) + '×'
  if (unit === 'crore') return nf(1).format(value) + ' crore'
  return nf(1).format(value) + '%' // %, % of revenue, % of profit, % of NOPAT
}

// Forecast FY labels continue from asOf: FY26 → FY27, FY28, …
function forecastYears(asOf, n) {
  const m = /FY(\d+)/.exec(asOf || '')
  if (!m) return Array.from({ length: n }, (_, i) => `Y${i + 1}`)
  const base = Number(m[1])
  return Array.from({ length: n }, (_, i) => `FY${String(base + 1 + i).padStart(2, '0')}`)
}
// The last three filed FY labels, from asOf.
function histYears(asOf) {
  const m = /FY(\d+)/.exec(asOf || '')
  if (!m) return []
  const base = Number(m[1])
  return [base - 2, base - 1, base].map((y) => `FY${String(y).padStart(2, '0')}`)
}

export default function AssumptionsPanel({ ticker, name, sector }) {
  const [d, setD] = useState(null)
  const [err, setErr] = useState(null)
  const [open, setOpen] = useState(() => new Set(['rev_growth'])) // revenue growth open by default
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    fetch(`/api/assumptions?ticker=${encodeURIComponent(ticker)}`)
      .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
      .then(({ ok, j }) => { if (alive) ok ? setD(j) : setErr(j?.error || 'Could not load assumptions.') })
      .catch(() => { if (alive) setErr('Could not load assumptions.') })
    return () => { alive = false }
  }, [ticker])

  if (err) return <div className="panel"><div className="note">{err}</div></div>
  if (!d) return <div className="panel"><div className="note">Loading assumptions…</div></div>

  const isBank = d.kind === 'bank'
  const hy = histYears(d.asOf)
  const fy = forecastYears(d.asOf, d.horizon || 5)
  const NCOLS = hy.length + 4 // Assumption + history + Use + Range + Confidence
  const toggle = (id) => setOpen((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })

  // Group the engine rows in the order they arrive.
  const groups = []
  for (const row of (d.rows || [])) {
    let g = groups.find((x) => x.group === row.group)
    if (!g) { g = { group: row.group, rows: [] }; groups.push(g) }
    g.rows.push(row)
  }

  // Judgement-only rows. Banks drop the volume/price, fixed-asset, working-capital and exit-multiple lines.
  const manual = isBank
    ? MANUAL.filter((m) => m.group !== 'Fixed assets' && m.group !== 'Working capital' && m.label !== 'Volume and price' && m.label !== 'Exit multiple')
    : MANUAL

  const driverKey = sector && (REVENUE_DRIVER[sector] ? sector
    : Object.keys(REVENUE_DRIVER).find((k) => k.toLowerCase() === String(sector).toLowerCase()))
  const driver = !isBank && driverKey ? REVENUE_DRIVER[driverKey] : null

  const copyTsv = () => {
    const cols = ['Group', 'Assumption', 'Unit', ...hy, ...fy, 'Low', 'High', 'Method', 'Why', 'Sources']
    const out = [cols.join('\t')]
    for (const row of (d.rows || [])) {
      const h = hy.map((y) => { const x = row.history?.find((p) => p.fy === y); return x ? x.v : '' })
      const f = fy.map((_, i) => (row.path ? (row.path[i] ?? '') : (row.value ?? '')))
      const src = (row.sources || []).map((s) => s.label + (s.asOf ? ` (${s.asOf})` : '')).join('; ')
      const clean = (t) => String(t || '').replace(/[\t\n]+/g, ' ')
      out.push([row.group, row.label, row.unit, ...h, ...f, row.low ?? '', row.high ?? '', clean(row.method), clean(row.why), clean(src)].join('\t'))
    }
    try { navigator.clipboard?.writeText(out.join('\n')); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* clipboard blocked */ }
  }

  const srcList = (sources) => (sources || []).map((s, i) => (
    <Fragment key={i}>{i > 0 ? ' · ' : ''}
      {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a> : <span>{s.label}</span>}
      {s.asOf ? ` (${s.asOf})` : ''}
    </Fragment>
  ))

  return (
    <div className="panel apnl">
      <div className="ph">Model assumptions
        <button className="rbtn" onClick={copyTsv}>{copied ? 'Copied' : 'Copy for Excel'}</button>
      </div>
      <div className="asub">{(name || ticker)} · {cap(d.basis)} · from {d.asOf || '—'} filings · {d.horizon || 5}-year forecast</div>
      <div className="note">Starting inputs for building a model, calculated from filed results and official data. They are not a forecast, a target price or advice.</div>
      {(d.warnings || []).map((w, i) => <div key={i} className="awarn">! {w}</div>)}

      <div className="scrollx"><table className="dt apt">
        <thead><tr>
          <th>Assumption</th>
          {hy.map((y) => <th key={y} className="ahist">{y}</th>)}
          <th>Use</th>
          <th className="arng">Range</th>
          <th className="aconf">Confidence</th>
        </tr></thead>
        <tbody>
          {groups.map((g) => (
            <Fragment key={g.group}>
              <tr className="grp"><td colSpan={NCOLS}>{g.group}</td></tr>
              {g.group === 'Revenue' && driver && (
                <tr className="sub"><td className="notecell" colSpan={NCOLS}>For {driverKey}, build revenue from: {driver}</td></tr>
              )}
              {g.rows.map((row) => {
                const missing = row.value == null
                const hasDetail = (row.path && row.path.length) || (row.math && row.math.length) || row.why || (row.sources && row.sources.length) || missing
                const isOpen = open.has(row.id)
                return (
                  <Fragment key={row.id}>
                    <tr className={'par' + (missing ? ' amiss' : '')}>
                      <td>
                        {hasDetail
                          ? <button type="button" className="arowbtn" aria-expanded={isOpen} onClick={() => toggle(row.id)}>{row.label}</button>
                          : <span>{row.label}</span>}
                      </td>
                      {missing ? (<>
                        {hy.map((y) => <td key={y} className="ahist">—</td>)}
                        <td colSpan={3} className="amisscell">Not in our data yet</td>
                      </>) : (<>
                        {hy.map((y) => { const x = row.history?.find((p) => p.fy === y); return <td key={y} className="ahist">{x ? fmt(x.v, row.unit) : ''}</td> })}
                        <td className="ause">{fmt(row.value, row.unit)}</td>
                        <td className="arng">{row.low != null && row.high != null ? `${fmt(row.low, row.unit)} to ${fmt(row.high, row.unit)}` : '—'}</td>
                        <td className="aconf">{CONF[row.confidence] || '—'}</td>
                      </>)}
                    </tr>
                    {isOpen && (
                      <tr className="sub"><td colSpan={NCOLS} className="adetail">
                        <div className="amob">
                          {!missing && hy.map((y) => { const x = row.history?.find((p) => p.fy === y); return x ? <span key={y}>{y} {fmt(x.v, row.unit)}</span> : null })}
                          {!missing && <span>Range {row.low != null && row.high != null ? `${fmt(row.low, row.unit)}–${fmt(row.high, row.unit)}` : '—'}</span>}
                          {!missing && <span>{CONF[row.confidence]}</span>}
                        </div>
                        {missing && <div className="arow"><span className="alab">Why blank</span><span>{row.method}</span></div>}
                        {row.path && row.path.length > 0 && (
                          <div className="arow"><span className="alab">Path</span>
                            <span className="apath">{row.path.map((v, i) => <span key={i} className="apcell">{fy[i]} {fmt(v, row.unit)}</span>)}</span>
                          </div>
                        )}
                        {row.math && row.math.length > 0 && (
                          <div className="arow"><span className="alab">Maths</span>
                            <span className="amlines">{row.math.map((m, i) => <span key={i}>{m}</span>)}</span>
                          </div>
                        )}
                        {row.why && <div className="arow"><span className="alab">Why</span><span>{row.why}</span></div>}
                        {row.sources && row.sources.length > 0 && <div className="arow"><span className="alab">Sources</span><span>{srcList(row.sources)}</span></div>}
                      </td></tr>
                    )}
                  </Fragment>
                )
              })}
            </Fragment>
          ))}

          <tr className="grp"><td colSpan={NCOLS}>Set these yourself</td></tr>
          {manual.map((m, idx) => {
            const id = 'm' + idx, isOpen = open.has(id)
            return (
              <Fragment key={id}>
                <tr className="par">
                  <td><button type="button" className="arowbtn" aria-expanded={isOpen} onClick={() => toggle(id)}>{m.label}</button></td>
                  <td colSpan={NCOLS - 2} className="mhow">{m.how}</td>
                  <td className="aconf">Judge</td>
                </tr>
                {isOpen && (
                  <tr className="sub"><td colSpan={NCOLS} className="adetail">
                    <div className="arow"><span className="alab">Why</span><span>{m.why}</span></div>
                    <div className="arow"><span className="alab">Source</span><span>{m.url ? <a href={m.url} target="_blank" rel="noopener noreferrer">{m.source}</a> : m.source}</span></div>
                  </td></tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table></div>
      <div className="note">Every number here is set by a fixed rule from filed statements and official market data — no language model writes or changes a figure. The nine “set these yourself” lines need your own judgement.</div>

      <style jsx>{`
        .apnl .asub{font-family:var(--font-mono);font-size:12px;color:var(--text-secondary);margin:-2px 0 8px;}
        .apnl .arowbtn{display:block;width:100%;text-align:left;background:none;border:none;padding:0;margin:0;font:inherit;color:inherit;cursor:pointer;}
        .apnl .arowbtn:hover{text-decoration:underline;}
        .apnl .arowbtn:focus-visible{outline:2px solid var(--accent);outline-offset:1px;border-radius:3px;}
        .apnl .awarn{font-size:11.5px;color:var(--down);background:var(--down-bg);border-radius:var(--radius-sm,8px);padding:7px 10px;margin:8px 0 2px;line-height:1.45;font-family:var(--font-ui);}
        .apnl .ause{font-weight:700;color:var(--text-primary);}
        .apnl .amisscell{text-align:left;font-family:var(--font-ui);color:var(--text-muted);font-style:italic;}
        .apnl tr.amiss td:first-child{color:var(--text-muted);}
        .apnl .mhow{text-align:left;font-family:var(--font-ui);color:var(--text-secondary);white-space:normal;font-size:12px;}
        .apnl .adetail{text-align:left;white-space:normal;padding:4px 10px 12px 30px;}
        .apnl .arow{display:flex;gap:10px;align-items:flex-start;padding:5px 0;border-top:1px solid var(--border-light);font-family:var(--font-ui);font-size:12px;color:var(--text-secondary);line-height:1.5;}
        .apnl .arow:first-child{border-top:none;}
        .apnl .alab{flex:0 0 66px;font-size:10px;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);font-weight:700;padding-top:1px;}
        .apnl .apath{display:flex;flex-wrap:wrap;gap:6px;}
        .apnl .apcell{font-family:var(--font-mono);font-size:11.5px;background:var(--bg-card);border:1px solid var(--border-light);border-radius:6px;padding:2px 8px;}
        .apnl .amlines{display:flex;flex-direction:column;gap:2px;font-family:var(--font-mono);font-size:11.5px;color:var(--text-primary);}
        .apnl .asrc a,.apnl .arow a{color:var(--accent);text-decoration:none;}
        .apnl .arow a:hover{text-decoration:underline;}
        .apnl .amob{display:none;}
        @media(max-width:720px){
          .apnl .ahist,.apnl .arng,.apnl .aconf{display:none;}
          .apnl .amob{display:flex;flex-wrap:wrap;gap:12px;font-family:var(--font-mono);font-size:11px;color:var(--text-secondary);padding-bottom:6px;}
          .apnl .alab{flex-basis:52px;}
        }
      `}</style>
    </div>
  )
}
