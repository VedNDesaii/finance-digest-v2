'use client'
import { useState, useEffect, useRef } from 'react'
import { sectorOf, sectorKB, baseSymbol, TAG, SECTOR_COLORS } from '../lib/sectors'

const NEWS_TYPE_BADGE = {
  earnings:   { label: 'Earnings',   color: 'var(--accent)', bg: 'rgba(91,134,255,0.12)'  },
  regulatory: { label: 'Regulatory', color: '#60a5fa', bg: 'rgba(96,165,250,0.12)'  },
  management: { label: 'Management', color: '#a78bfa', bg: 'rgba(167,139,250,0.12)' },
  analyst:    { label: 'Analyst',    color: '#34d399', bg: 'rgba(52,211,153,0.12)'  },
  macro:      { label: 'Macro',      color: '#fb923c', bg: 'rgba(251,146,60,0.12)'  },
  other:      { label: 'News',       color: '#9a8e7e', bg: 'rgba(154,142,126,0.12)' },
}

// ── helpers ──────────────────────────────────────────────────────────────────
function fmtPrice(p, currency) {
  if (!p) return '—'
  const sym = currency === 'INR' ? '₹' : '$'
  return `${sym}${Number(p).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
}

function fmtPct(p) {
  const n = parseFloat(p)
  if (isNaN(n)) return '—'
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`
}

function inr(n) { return '₹' + Math.round(n).toLocaleString('en-IN') }
function pctTxt(p) { return `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}%` }
// Keep acronym sectors upper-case (IT, FMCG); lower-case the rest for prose.
function secLc(k) { return /^[A-Z0-9&]{2,}$/.test(k) ? k : k.toLowerCase() }

// ── CSV parse — flexible broker export reader ──────────────────────────────────
// Handles Zerodha / Groww / Angel One / Upstox headers; falls back to positional
// (symbol, qty, avg). Strips ₹, commas and quotes; drops junk rows.
export function parsePortfolioCSV(text) {
  const lines = String(text || '').split(/\r?\n/).filter(l => l.trim())
  if (!lines.length) return []
  const rows = lines.map(l => l.split(',').map(c => c.trim().replace(/^"|"$/g, '')))
  const head = rows[0].map(c => c.toLowerCase())
  let si = -1, qi = -1, ai = -1
  head.forEach((c, i) => {
    if (si < 0 && /(symbol|tradingsymbol|instrument|stock|scrip|name)/.test(c)) si = i
    if (qi < 0 && /(qty|quantity|shares|units|holding)/.test(c)) qi = i
    if (ai < 0 && /(avg|average|buy|cost|price)/.test(c)) ai = i
  })
  let start
  if (si >= 0 && qi >= 0 && ai >= 0) { start = 1 } else { si = 0; qi = 1; ai = 2; start = 0 }
  const out = []
  for (let r = start; r < rows.length; r++) {
    const row = rows[r]
    if (row.length < Math.max(si, qi, ai) + 1) continue
    const s = (row[si] || '').toUpperCase().replace(/[^A-Z0-9 &.\-]/g, '').trim()
    const q = parseFloat((row[qi] || '').replace(/[^0-9.\-]/g, ''))
    const a = parseFloat((row[ai] || '').replace(/[^0-9.\-]/g, ''))
    if (s && q > 0 && a > 0) out.push({ symbol: s, quantity: q, buyPrice: a })
  }
  return out
}

// Paste a holdings list copied from any broker app. One holding per line, in
// SYMBOL · QTY · BUY-PRICE order; separators can be commas, tabs or spaces.
// Extra trailing columns (LTP, P&L…) are ignored — we take the first two numbers.
export function parseHoldingsText(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const out = []
  for (const line of lines) {
    const parts = line.replace(/[,\t|]+/g, ' ').split(/\s+/).filter(Boolean)
    if (parts.length < 3) continue
    const symIdx = parts.findIndex(p => /[A-Za-z]/.test(p))
    if (symIdx < 0) continue
    const symbol = parts[symIdx].toUpperCase().replace(/[^A-Z0-9&.\-]/g, '')
    const nums = parts.slice(symIdx + 1)
      .map(p => parseFloat(p.replace(/[^0-9.\-]/g, '')))
      .filter(n => !isNaN(n) && n > 0)
    if (!symbol || nums.length < 2) continue
    out.push({ symbol, quantity: nums[0], buyPrice: nums[1] })
  }
  return out
}

// ── PortfolioBriefing — the sector-aware "your portfolio is the lens" engine ──
// Computed live from holdings × live prices × the one-time sector knowledge base.
function BriefCard({ title, children, accent }) {
  return (
    <div style={{
      background: '#1e1a15',
      border: `1px solid ${accent ? 'rgba(91,134,255,0.3)' : 'rgba(255,255,255,0.07)'}`,
      borderRadius: '14px', padding: '16px 18px', marginBottom: '12px',
    }}>
      <p style={{ margin: '0 0 12px', fontSize: '10px', fontWeight: '700', letterSpacing: '0.09em', textTransform: 'uppercase', color: accent ? 'var(--accent)' : '#6b6055', fontFamily: 'sans-serif' }}>{title}</p>
      {children}
    </div>
  )
}

function PortfolioBriefing({ stocks, priceData }) {
  // Only holdings with a live price and a quantity contribute to the value view.
  const held = stocks
    .map(s => {
      const pd = priceData?.[s.ticker]
      const price = pd?.price
      const qty = s.quantity
      if (!price || !qty) return null
      const value = price * qty
      const cost = s.buyPrice ? s.buyPrice * qty : null
      const pnl = cost != null ? value - cost : null
      const day = pd?.changePct != null ? parseFloat(pd.changePct) : null
      // Prefer the live Yahoo-derived sector; fall back to the static map, then Other.
      const sector = pd?.sector || sectorOf(s.ticker)
      return { ...s, price, qty, value, cost, pnl, day, sector, base: baseSymbol(s.ticker) }
    })
    .filter(Boolean)

  if (held.length === 0) return null

  const totalVal = held.reduce((a, h) => a + h.value, 0)
  const withCost = held.filter(h => h.cost != null)
  const totalCost = withCost.reduce((a, h) => a + h.cost, 0)
  const totalPnl = withCost.reduce((a, h) => a + h.pnl, 0)
  const pnlPct = totalCost > 0 ? (totalPnl / totalCost) * 100 : null

  // group by sector
  const secMap = {}
  held.forEach(h => {
    if (!secMap[h.sector]) secMap[h.sector] = { val: 0, names: [], dayNum: 0, dayDen: 0 }
    const g = secMap[h.sector]
    g.val += h.value
    g.names.push(h.base)
    if (h.day != null) { g.dayNum += h.day * h.value; g.dayDen += h.value } // value-weighted live move
  })
  const sectors = Object.keys(secMap).map(k => ({
    k, val: secMap[k].val, pct: (secMap[k].val / totalVal) * 100,
    names: secMap[k].names, day: secMap[k].dayDen > 0 ? secMap[k].dayNum / secMap[k].dayDen : null,
  })).sort((a, b) => b.val - a.val)

  const color = {}
  sectors.forEach((s, i) => { color[s.k] = SECTOR_COLORS[i % SECTOR_COLORS.length] })
  const top = sectors[0]
  const topNames = top.names.slice(0, 2).join(', ')

  // tilt headline + narrative
  let tilt, narr
  // "a" vs "an" — for acronyms, go by the spoken first letter (FMCG → "an eff…", IT → "an").
  const article = (w) => {
    if (/^[A-Z0-9&]{2,}$/.test(w)) return 'AEFHILMNORSX'.includes(w[0]) ? 'an' : 'a'
    return /^[aeiou]/i.test(w) ? 'an' : 'a'
  }
  if (top.pct >= 50) {
    tilt = `You're ${article(top.k)} ${top.k}-tilted investor`
    narr = <><b>{top.pct >= 66 ? 'Two-thirds' : 'More than half'} of your money is in {top.k}</b> ({topNames}){sectors[1] ? <>, with {secLc(sectors[1].k)} ({sectors[1].names[0]}) next</> : ''}. So <b>{top.k} sentiment drives your day-to-day swings</b>.</>
  } else if (top.pct >= 35) {
    tilt = `${top.k}-heavy, but spread out`
    narr = <>Your biggest bet is <b>{top.k} at {Math.round(top.pct)}%</b> ({topNames}){sectors[1] ? <>, balanced by {secLc(sectors[1].k)} ({Math.round(sectors[1].pct)}%)</> : ''}. No single sector fully controls your returns.</>
  } else {
    tilt = 'A diversified portfolio'
    narr = <>Your money is spread across <b>{sectors.length} sectors</b>, led by {top.k} at {Math.round(top.pct)}%. That cushions you from any one sector's bad day.</>
  }

  const S = {
    row: { display: 'grid', gridTemplateColumns: '84px 1fr auto', gap: '2px 10px', alignItems: 'start', padding: '9px 0', borderTop: '1px solid rgba(255,255,255,0.05)' },
    nm: { fontSize: '13px', fontWeight: 600, color: '#fff', fontFamily: 'sans-serif' },
    ds: { fontSize: '12px', lineHeight: 1.42, color: '#9a8e7e', fontFamily: 'sans-serif' },
    pc: { fontFamily: 'sans-serif', fontSize: '12.5px', fontWeight: 600, textAlign: 'right' },
  }

  return (
    <div style={{ marginBottom: '20px' }}>
      {/* Explained */}
      <BriefCard title="Your portfolio, explained" accent>
        <p style={{ margin: '0 0 10px', fontFamily: "'Georgia',serif", fontSize: '19px', fontWeight: 700, color: '#fff', letterSpacing: '-0.01em' }}>{tilt}</p>
        <div style={{ height: '10px', borderRadius: '5px', overflow: 'hidden', display: 'flex', marginBottom: '9px' }}>
          {sectors.map(s => <div key={s.k} style={{ width: `${s.pct}%`, background: color[s.k], height: '100%' }} />)}
        </div>
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', fontFamily: 'sans-serif', fontSize: '11px', color: '#9a8e7e', marginBottom: '12px' }}>
          {sectors.map(s => (
            <span key={s.k}><span style={{ display: 'inline-block', width: '8px', height: '8px', borderRadius: '2px', marginRight: '5px', background: color[s.k], verticalAlign: 'middle' }} /><b style={{ color: '#e8ddd0' }}>{s.k} {Math.round(s.pct)}%</b></span>
          ))}
        </div>
        <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.55, color: '#e8ddd0', fontFamily: 'sans-serif' }}>{narr}</p>
      </BriefCard>

      {/* Sector pulse — live, value-weighted move of YOUR holdings per sector */}
      <BriefCard title="Sector pulse · your holdings today">
        {sectors.map((s, i) => {
          const kb = sectorKB(s.k)
          const mine = s.k === top.k ? ' Your biggest exposure.' : ''
          return (
            <div key={s.k} style={{ ...S.row, ...(i === 0 ? { borderTop: 'none', paddingTop: 0 } : {}) }}>
              <span style={S.nm}>{s.k}</span>
              <span style={S.ds}>{kb.blurb}{mine}</span>
              <span style={{ ...S.pc, color: s.day == null ? '#6b6055' : s.day >= 0 ? 'var(--up)' : 'var(--down)' }}>{s.day == null ? '—' : pctTxt(s.day)}</span>
            </div>
          )
        })}
      </BriefCard>

      {/* Ripple effects — how market drivers reach your top sectors */}
      <BriefCard title="Ripple effects · how it reaches you">
        {sectors.slice(0, 3).flatMap(s => {
          const kb = sectorKB(s.k)
          const hold = secMap[s.k].names.slice(0, 2).join('·')
          return kb.ripple.map((ch, j) => (
            <div key={s.k + j} style={{ padding: '9px 0', borderTop: (j === 0 && s.k === sectors[0].k) ? 'none' : '1px solid rgba(255,255,255,0.05)' }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '5px', marginBottom: '6px' }}>
                <span style={pill('#2a241d', '#e8ddd0')}>{ch.f}</span>
                <span style={{ color: '#6b6055', fontSize: '12px' }}>→</span>
                <span style={ch.dir === 'up' ? pill('var(--up-bg)', 'var(--up)') : pill('var(--down-bg)', 'var(--down)')}>{s.k}</span>
                <span style={{ color: '#6b6055', fontSize: '12px' }}>→</span>
                <span style={pill('rgba(91,134,255,0.14)', 'var(--accent)')}>{hold}</span>
              </div>
              <p style={{ margin: 0, fontSize: '12px', lineHeight: 1.45, color: '#9a8e7e', fontFamily: 'sans-serif' }}>{ch.ex}</p>
            </div>
          ))
        })}
      </BriefCard>

      {/* What to look out for · and why */}
      <BriefCard title="What to look out for · and why">
        {sectors.map((s, si) => {
          const kb = sectorKB(s.k)
          return (
            <div key={s.k} style={{ padding: '11px 0', borderTop: si === 0 ? 'none' : '1px solid rgba(255,255,255,0.05)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: '8px' }}>
                <span style={{ fontFamily: "'Georgia',serif", fontSize: '15px', fontWeight: 700, color: '#fff' }}>{s.k}</span>
                <span style={{ fontFamily: 'sans-serif', fontSize: '10px', color: '#6b6055' }}>{Math.round(s.pct)}% · {secMap[s.k].names.slice(0, 2).join(', ')}</span>
              </div>
              {kb.watch.map((it, j) => {
                const t = TAG[it.t] || TAG.watch
                return (
                  <div key={j} style={{ padding: '8px 0' }}>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '5px' }}>
                      <span style={{ fontFamily: 'sans-serif', fontSize: '9px', fontWeight: 700, letterSpacing: '0.04em', padding: '3px 7px', borderRadius: '6px', color: t.color, background: t.bg, flexShrink: 0 }}>{t.label}</span>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#e8ddd0', fontFamily: 'sans-serif', lineHeight: 1.25 }}>{it.h}</span>
                    </div>
                    <p style={{ margin: 0, fontSize: '12px', lineHeight: 1.5, color: '#9a8e7e', fontFamily: 'sans-serif', borderLeft: '2px solid rgba(255,255,255,0.08)', paddingLeft: '10px' }}><b style={{ color: '#c9bfb0' }}>Why:</b> {it.w}</p>
                    {it.c && <p style={{ margin: '5px 0 0', fontFamily: 'sans-serif', fontSize: '10.5px', color: 'var(--accent)', paddingLeft: '12px' }}>{it.c}</p>}
                  </div>
                )
              })}
            </div>
          )
        })}
        {sectorKB(top.k).learn && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '9px', background: 'rgba(91,134,255,0.08)', border: '1px solid rgba(91,134,255,0.25)', borderRadius: '10px', padding: '11px', marginTop: '10px', fontSize: '12.5px', color: '#e8ddd0', fontFamily: 'sans-serif' }}>
            <span>📘</span><span>New to these sectors? <b>{sectorKB(top.k).learn}</b></span><span style={{ marginLeft: 'auto', color: 'var(--accent)', fontWeight: 700 }}>→</span>
          </div>
        )}
      </BriefCard>
    </div>
  )
}
function pill(bg, color) {
  return { fontFamily: 'sans-serif', fontSize: '10.5px', fontWeight: 600, padding: '4px 8px', borderRadius: '6px', whiteSpace: 'nowrap', background: bg, color }
}

// ── StockSearch ───────────────────────────────────────────────────────────────
function StockSearch({ onSelect, onCancel, existingStocks }) {
  const [query, setQuery]             = useState('')
  const [results, setResults]         = useState([])
  const [loading, setLoading]         = useState(false)
  const [highlighted, setHighlighted] = useState(0)
  const inputRef  = useRef(null)
  const debounceRef = useRef(null)

  useEffect(() => { inputRef.current?.focus() }, [])

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)

    if (query.trim().length === 0) {
      setResults([])
      setLoading(false)
      return
    }

    setLoading(true)
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch('/api/stock-search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: query.trim() }),
        })
        const data = await res.json()
        const filtered = (data.results || []).filter(s => !existingStocks.includes(s.ticker))
        setResults(filtered)
        setHighlighted(0)
      } catch (e) {
        setResults([])
      } finally {
        setLoading(false)
      }
    }, 300)

    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query])

  function handleKey(e) {
    if (e.key === 'ArrowDown')  { setHighlighted(h => Math.min(h + 1, results.length - 1)); e.preventDefault() }
    if (e.key === 'ArrowUp')    { setHighlighted(h => Math.max(h - 1, 0)); e.preventDefault() }
    if (e.key === 'Enter' && results[highlighted]) { onSelect(results[highlighted]); e.preventDefault() }
    if (e.key === 'Escape') onCancel()
  }

  return (
    <div style={{ animation: 'fadeIn 0.15s ease' }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: '10px',
        background: '#1e1a15', border: '1px solid rgba(91,134,255,0.4)',
        borderRadius: (results.length > 0 || loading || query.length > 0) ? '12px 12px 0 0' : '12px',
        padding: '11px 14px',
      }}>
        <span style={{ color: '#6b6055', fontSize: '14px' }}>🔍</span>
        <input ref={inputRef} value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={handleKey}
          placeholder="Search any NSE, BSE, or global stock..."
          style={{ flex: 1, background: 'none', border: 'none', outline: 'none', color: '#fff', fontFamily: 'sans-serif', fontSize: '14px' }}
        />
        {loading && (
          <div style={{ width: '14px', height: '14px', border: '2px solid rgba(91,134,255,0.2)', borderTop: '2px solid var(--accent)', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
        )}
        <button onClick={onCancel} style={{ background: 'none', border: 'none', color: '#9a8e7e', fontFamily: 'sans-serif', fontSize: '13px', cursor: 'pointer', padding: 0 }}>Cancel</button>
      </div>

      {results.length > 0 && (
        <div style={{ background: '#1e1a15', border: '1px solid rgba(91,134,255,0.4)', borderTop: '1px solid rgba(255,255,255,0.04)', borderRadius: '0 0 12px 12px', overflow: 'hidden' }}>
          {results.map((s, i) => (
            <div key={s.ticker} onClick={() => onSelect(s)} style={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
              padding: '11px 14px', cursor: 'pointer',
              background: i === highlighted ? 'rgba(91,134,255,0.1)' : 'transparent',
              borderBottom: i < results.length - 1 ? '1px solid rgba(255,255,255,0.03)' : 'none',
            }} onMouseEnter={() => setHighlighted(i)}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{ width: '34px', height: '34px', borderRadius: '8px', background: 'rgba(91,134,255,0.1)', border: '1px solid rgba(91,134,255,0.15)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', fontWeight: '800', color: 'var(--accent)', fontFamily: 'sans-serif', flexShrink: 0 }}>
                  {s.ticker.slice(0, 2)}
                </div>
                <div>
                  <p style={{ margin: 0, fontSize: '13px', fontWeight: '600', color: '#fff', fontFamily: 'sans-serif' }}>{s.ticker}</p>
                  <p style={{ margin: 0, fontSize: '11px', color: '#6b6055', fontFamily: 'sans-serif' }}>{s.name}</p>
                </div>
              </div>
              <span style={{ fontSize: '10px', color: '#9a8e7e', fontFamily: 'sans-serif', background: 'rgba(255,255,255,0.06)', padding: '2px 7px', borderRadius: '6px', fontWeight: '600' }}>{s.exchange}</span>
            </div>
          ))}
        </div>
      )}

      {!loading && query.length > 0 && results.length === 0 && (
        <div style={{ background: '#1e1a15', border: '1px solid rgba(91,134,255,0.2)', borderTop: 'none', borderRadius: '0 0 12px 12px', padding: '14px', textAlign: 'center', color: '#6b6055', fontFamily: 'sans-serif', fontSize: '13px' }}>
          No results for "{query}"
        </div>
      )}
    </div>
  )
}

// ── BuyDetailsForm ────────────────────────────────────────────────────────────
function BuyDetailsForm({ stock, onConfirm, onSkip }) {
  const [buyPrice, setBuyPrice]   = useState('')
  const [quantity, setQuantity]   = useState('')

  const currencySymbol = (stock.exchange === 'NSE' || stock.exchange === 'BSE') ? '₹' : '$'

  return (
    <div style={{
      background: '#1e1a15', border: '1px solid rgba(91,134,255,0.3)',
      borderRadius: '14px', padding: '20px', animation: 'fadeIn 0.2s ease',
    }}>
      <p style={{ margin: '0 0 4px', fontSize: '14px', fontWeight: '700', color: '#fff', fontFamily: 'sans-serif' }}>
        Added <span style={{ color: 'var(--accent)' }}>{stock.ticker}</span>
      </p>
      <p style={{ margin: '0 0 16px', fontSize: '12px', color: '#6b6055', fontFamily: 'sans-serif' }}>
        Add avg price & quantity to track your returns vs Nifty 50 (optional)
      </p>
      <div style={{ display: 'flex', gap: '10px', marginBottom: '12px' }}>
        <div style={{ flex: 1 }}>
          <label style={{ fontSize: '10px', fontWeight: '700', color: '#9a8e7e', fontFamily: 'sans-serif', letterSpacing: '0.08em', display: 'block', marginBottom: '6px' }}>
            AVG PRICE ({currencySymbol})
          </label>
          <input
            type="number" value={buyPrice}
            onChange={e => setBuyPrice(e.target.value)}
            placeholder={currencySymbol === '₹' ? 'e.g. 2450' : 'e.g. 185'}
            style={{
              width: '100%', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: '8px', padding: '8px 12px', color: '#fff',
              fontFamily: 'sans-serif', fontSize: '14px', outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        </div>
        <div style={{ flex: 1 }}>
          <label style={{ fontSize: '10px', fontWeight: '700', color: '#9a8e7e', fontFamily: 'sans-serif', letterSpacing: '0.08em', display: 'block', marginBottom: '6px' }}>
            QUANTITY
          </label>
          <input
            type="number" value={quantity}
            onChange={e => setQuantity(e.target.value)}
            placeholder="e.g. 10"
            style={{
              width: '100%', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)',
              borderRadius: '8px', padding: '8px 12px', color: '#fff',
              fontFamily: 'sans-serif', fontSize: '14px', outline: 'none',
              boxSizing: 'border-box',
            }}
          />
        </div>
      </div>
      <div style={{ display: 'flex', gap: '8px' }}>
        <button onClick={() => onConfirm(buyPrice ? parseFloat(buyPrice) : null, quantity ? parseFloat(quantity) : null)} style={{
          flex: 1, padding: '9px', borderRadius: '8px', border: 'none',
          background: 'var(--accent)', color: '#1A1410', fontFamily: 'sans-serif',
          fontSize: '13px', fontWeight: '700', cursor: 'pointer',
        }}>
          {buyPrice ? 'Save & Track' : 'Add Without Price'}
        </button>
        <button onClick={onSkip} style={{
          padding: '9px 16px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)',
          background: 'transparent', color: '#9a8e7e', fontFamily: 'sans-serif',
          fontSize: '13px', cursor: 'pointer',
        }}>
          Skip
        </button>
      </div>
    </div>
  )
}

// ── NiftyBanner ───────────────────────────────────────────────────────────────
function NiftyBanner({ stocks, priceData }) {
  const trackedStocks = stocks.filter(s => s.buyPrice && s.quantity && priceData[s.ticker])

  if (trackedStocks.length === 0) {
    return (
      <div style={{
        background: 'rgba(91,134,255,0.06)', border: '1px solid rgba(91,134,255,0.15)',
        borderRadius: '14px', padding: '16px 20px', marginBottom: '20px',
        display: 'flex', alignItems: 'center', gap: '12px',
      }}>
        <span style={{ fontSize: '24px' }}>📊</span>
        <div>
          <p style={{ margin: 0, fontSize: '13px', fontWeight: '600', color: 'var(--accent)', fontFamily: 'sans-serif' }}>
            Track your returns vs Nifty 50
          </p>
          <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#6b6055', fontFamily: 'sans-serif' }}>
            Add avg price & quantity to any stock to see how you compare
          </p>
        </div>
      </div>
    )
  }

  // Calculate portfolio totals
  let totalInvested = 0
  let totalCurrent  = 0

  trackedStocks.forEach(s => {
    const pd = priceData[s.ticker]
    if (!pd?.price) return
    totalInvested += s.buyPrice * s.quantity
    totalCurrent  += pd.price * s.quantity
  })

  const portfolioReturn = totalInvested > 0
    ? ((totalCurrent - totalInvested) / totalInvested) * 100
    : 0

  // Get Nifty return from indices API
  const niftyPct = priceData['NIFTY']?.changePct ?? null
  const diff     = niftyPct !== null ? portfolioReturn - parseFloat(niftyPct) : null

  const isWinning = diff !== null && diff > 0
  const currency  = (trackedStocks[0]?.exchange === 'NSE' || trackedStocks[0]?.exchange === 'BSE') ? '₹' : '$'
  const pnl       = totalCurrent - totalInvested

  return (
    <div style={{
      background: isWinning ? 'rgba(22,163,74,0.08)' : 'rgba(248,113,113,0.06)',
      border: `1px solid ${isWinning ? 'rgba(22,163,74,0.25)' : 'rgba(248,113,113,0.2)'}`,
      borderRadius: '14px', padding: '20px', marginBottom: '20px',
    }}>
      {/* Top row */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: '16px' }}>
        <div>
          <p style={{ margin: '0 0 2px', fontSize: '10px', fontWeight: '700', letterSpacing: '0.1em', color: '#6b6055', fontFamily: 'sans-serif', textTransform: 'uppercase' }}>
            Portfolio Value
          </p>
          <p style={{ margin: 0, fontSize: '22px', fontWeight: '700', color: '#fff', fontFamily: 'sans-serif' }}>
            {currency}{totalCurrent.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </p>
          <p style={{ margin: '3px 0 0', fontSize: '12px', color: '#6b6055', fontFamily: 'sans-serif' }}>
            Invested: {currency}{totalInvested.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </p>
        </div>
        <div style={{ textAlign: 'right' }}>
          <p style={{ margin: '0 0 2px', fontSize: '10px', fontWeight: '700', letterSpacing: '0.1em', color: '#6b6055', fontFamily: 'sans-serif', textTransform: 'uppercase' }}>
            Total Return
          </p>
          <p style={{ margin: 0, fontSize: '22px', fontWeight: '700', fontFamily: 'sans-serif',
            color: portfolioReturn >= 0 ? 'var(--up)' : 'var(--down)' }}>
            {portfolioReturn >= 0 ? '+' : ''}{portfolioReturn.toFixed(2)}%
          </p>
          <p style={{ margin: '3px 0 0', fontSize: '12px', fontFamily: 'sans-serif',
            color: pnl >= 0 ? 'var(--up)' : 'var(--down)' }}>
            {pnl >= 0 ? '+' : '−'}{currency}{Math.abs(pnl).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
          </p>
        </div>
      </div>

      {/* Nifty comparison */}
      {diff !== null && (
        <div style={{
          background: 'rgba(0,0,0,0.2)', borderRadius: '10px', padding: '12px 16px',
          display: 'flex', alignItems: 'center', gap: '10px',
        }}>
          <span style={{ fontSize: '20px' }}>{isWinning ? '🎉' : '📉'}</span>
          <div style={{ flex: 1 }}>
            <p style={{ margin: 0, fontSize: '13px', fontWeight: '700', fontFamily: 'sans-serif',
              color: isWinning ? 'var(--up)' : 'var(--down)' }}>
              {isWinning
                ? `Beating Nifty 50 by ${Math.abs(diff).toFixed(2)}%`
                : `Underperforming Nifty 50 by ${Math.abs(diff).toFixed(2)}%`}
            </p>
            <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#6b6055', fontFamily: 'sans-serif' }}>
              Your return: {portfolioReturn >= 0 ? '+' : ''}{portfolioReturn.toFixed(2)}% · Nifty 50: {parseFloat(niftyPct) >= 0 ? '+' : ''}{parseFloat(niftyPct).toFixed(2)}%
            </p>
          </div>
        </div>
      )}

      <p style={{ margin: '10px 0 0', fontSize: '10px', color: '#4a3f35', fontFamily: 'sans-serif', textAlign: 'center' }}>
        {trackedStocks.length} of {stocks.length} stocks tracked · Based on overall returns since avg price
      </p>
    </div>
  )
}

// ── StockCard ─────────────────────────────────────────────────────────────────
function StockCard({ stock, onRemove, onEdit, forceRefresh, priceData }) {
  const [news, setNews]       = useState(null)
  const [loading, setLoading] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [editing, setEditing] = useState(false)
  const [eQty, setEQty]       = useState(stock.quantity ?? '')
  const [eBuy, setEBuy]       = useState(stock.buyPrice ?? '')
  const fetchedAt = useRef(null)

  function saveEdit() {
    onEdit({ quantity: eQty ? parseFloat(eQty) : null, buyPrice: eBuy ? parseFloat(eBuy) : null })
    setEditing(false)
  }

  useEffect(() => { if (forceRefresh) fetchNews(true) }, [forceRefresh])

  async function fetchNews(force = false) {
    if (news && !force) {
      const age = Date.now() - fetchedAt.current
      if (age < 24 * 60 * 60 * 1000) { setExpanded(e => !e); return }
    }
    setLoading(true); setExpanded(true); setNews(null)
    try {
      const res = await fetch('/api/portfolio', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ticker: stock.ticker, name: stock.name, exchange: stock.exchange }),
      })
      const data = await res.json()
      fetchedAt.current = Date.now()
      setNews(data.error ? { error: data.error } : data)
    } catch (e) { setNews({ error: 'Could not fetch news.' }) }
    setLoading(false)
  }

  const pd        = priceData?.[stock.ticker]
  const hasBuy    = stock.buyPrice && stock.quantity
  const pnl       = hasBuy && pd?.price ? (pd.price - stock.buyPrice) * stock.quantity : null
  const pnlPct    = hasBuy && pd?.price ? ((pd.price - stock.buyPrice) / stock.buyPrice) * 100 : null
  const currency  = (stock.exchange === 'NSE' || stock.exchange === 'BSE') ? '₹' : '$'

  return (
    <div style={{
      background: '#1e1a15', border: '1px solid rgba(91,134,255,0.12)',
      borderRadius: '14px', overflow: 'hidden', transition: 'border-color 0.2s',
    }}
      onMouseEnter={e => e.currentTarget.style.borderColor = 'rgba(91,134,255,0.35)'}
      onMouseLeave={e => e.currentTarget.style.borderColor = 'rgba(91,134,255,0.12)'}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', cursor: 'pointer' }}
        onClick={() => fetchNews(false)}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'linear-gradient(135deg, rgba(91,134,255,0.25), rgba(91,134,255,0.08))', border: '1px solid rgba(91,134,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', fontWeight: '800', color: 'var(--accent)', fontFamily: 'sans-serif', flexShrink: 0 }}>
            {stock.ticker.slice(0, 2)}
          </div>
          <div>
            <p style={{ margin: 0, fontSize: '15px', fontWeight: '600', color: '#fff', fontFamily: 'sans-serif' }}>{stock.ticker}</p>
            <p style={{ margin: 0, fontSize: '11px', color: '#6b6055', fontFamily: 'sans-serif', marginTop: '2px' }}>{stock.name} · {stock.exchange}</p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          {/* Live price + P&L */}
          {pd?.price && (
            <div style={{ textAlign: 'right' }}>
              <p style={{ margin: 0, fontSize: '14px', fontWeight: '700', color: '#fff', fontFamily: 'sans-serif' }}>
                {fmtPrice(pd.price, pd.currency)}
              </p>
              <p style={{ margin: 0, fontSize: '11px', fontFamily: 'sans-serif',
                color: parseFloat(pd.changePct) >= 0 ? 'var(--up)' : 'var(--down)' }}>
                {fmtPct(pd.changePct)} today
              </p>
            </div>
          )}
          {pnl !== null && (
            <div style={{ textAlign: 'right' }}>
              <p style={{ margin: 0, fontSize: '12px', fontWeight: '700', fontFamily: 'sans-serif',
                color: pnl >= 0 ? 'var(--up)' : 'var(--down)' }}>
                {pnl >= 0 ? '+' : ''}{currency}{Math.abs(pnl).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
              </p>
              <p style={{ margin: 0, fontSize: '10px', color: '#6b6055', fontFamily: 'sans-serif' }}>
                {pnlPct >= 0 ? '+' : ''}{pnlPct.toFixed(2)}% return
              </p>
            </div>
          )}

          {loading
            ? <div style={{ width: '18px', height: '18px', border: '2px solid rgba(91,134,255,0.2)', borderTop: '2px solid var(--accent)', borderRadius: '50%', animation: 'spin 0.7s linear infinite' }} />
            : <span style={{ color: '#9a8e7e', fontSize: '12px', transform: expanded ? 'rotate(180deg)' : 'rotate(0)', transition: 'transform 0.2s', display: 'inline-block' }}>▼</span>
          }
          <button onClick={e => { e.stopPropagation(); fetchNews(true) }} style={{ background: 'none', border: 'none', color: '#9a8e7e', cursor: 'pointer', fontSize: '16px', lineHeight: 1, padding: 0 }}
            onMouseEnter={e => e.target.style.color = 'var(--accent)'}
            onMouseLeave={e => e.target.style.color = '#9a8e7e'}>↻</button>
          <button onClick={e => { e.stopPropagation(); setEQty(stock.quantity ?? ''); setEBuy(stock.buyPrice ?? ''); setEditing(v => !v) }} style={{ background: 'none', border: 'none', color: editing ? 'var(--accent)' : '#9a8e7e', cursor: 'pointer', fontSize: '14px', lineHeight: 1, padding: 0 }}
            onMouseEnter={e => e.target.style.color = 'var(--accent)'}
            onMouseLeave={e => e.target.style.color = editing ? 'var(--accent)' : '#9a8e7e'}>✎</button>
          <button onClick={e => { e.stopPropagation(); onRemove() }} style={{ background: 'none', border: 'none', color: '#9a8e7e', cursor: 'pointer', fontSize: '18px', lineHeight: 1, padding: 0 }}
            onMouseEnter={e => e.target.style.color = '#f87171'}
            onMouseLeave={e => e.target.style.color = '#9a8e7e'}>×</button>
        </div>
      </div>

      {editing && (
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', padding: '14px 20px', display: 'flex', alignItems: 'flex-end', gap: '10px', flexWrap: 'wrap', animation: 'fadeIn 0.2s ease' }}>
          <div>
            <label style={{ fontSize: '9px', fontWeight: 700, color: '#9a8e7e', fontFamily: 'sans-serif', letterSpacing: '0.08em', display: 'block', marginBottom: '5px' }}>QUANTITY</label>
            <input type="number" value={eQty} onChange={e => setEQty(e.target.value)} placeholder="e.g. 10"
              style={{ width: '90px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px', padding: '8px 10px', color: '#fff', fontFamily: 'sans-serif', fontSize: '13px', outline: 'none', boxSizing: 'border-box' }} />
          </div>
          <div>
            <label style={{ fontSize: '9px', fontWeight: 700, color: '#9a8e7e', fontFamily: 'sans-serif', letterSpacing: '0.08em', display: 'block', marginBottom: '5px' }}>AVG PRICE ({(stock.exchange === 'NSE' || stock.exchange === 'BSE') ? '₹' : '$'})</label>
            <input type="number" value={eBuy} onChange={e => setEBuy(e.target.value)} placeholder="e.g. 2450"
              style={{ width: '110px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', borderRadius: '8px', padding: '8px 10px', color: '#fff', fontFamily: 'sans-serif', fontSize: '13px', outline: 'none', boxSizing: 'border-box' }} />
          </div>
          <button onClick={saveEdit} style={{ padding: '9px 16px', borderRadius: '8px', border: 'none', background: 'var(--accent)', color: '#fff', fontFamily: 'sans-serif', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}>Save</button>
          <button onClick={() => setEditing(false)} style={{ padding: '9px 14px', borderRadius: '8px', border: '1px solid rgba(255,255,255,0.1)', background: 'transparent', color: '#9a8e7e', fontFamily: 'sans-serif', fontSize: '13px', cursor: 'pointer' }}>Cancel</button>
        </div>
      )}

      {expanded && (
        <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', padding: '18px 20px 20px', animation: 'fadeIn 0.2s ease' }}>
          {news?.error ? (
            <p style={{ color: '#f87171', fontFamily: 'sans-serif', fontSize: '13px', margin: 0 }}>{news.error}</p>
          ) : news ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {news.price_summary && (
                <p style={{ margin: 0, fontSize: '13px', color: 'var(--accent)', fontFamily: 'sans-serif', fontWeight: '600' }}>
                  {news.price_summary}
                </p>
              )}
              {!news.has_news || news.news_items?.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '20px 0' }}>
                  <p style={{ fontSize: '22px', margin: '0 0 8px' }}>📭</p>
                  <p style={{ color: '#6b6055', fontFamily: 'sans-serif', fontSize: '13px', margin: 0 }}>
                    No significant news for {stock.ticker} in the last 24 hours.
                  </p>
                </div>
              ) : (
                news.news_items.map((item, i) => {
                  const badge = NEWS_TYPE_BADGE[item.type] || NEWS_TYPE_BADGE.other
                  return (
                    <div key={i} style={{ background: 'rgba(255,255,255,0.03)', borderRadius: '10px', padding: '14px 16px', border: '1px solid rgba(255,255,255,0.05)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                        <span style={{ fontSize: '10px', fontWeight: '700', letterSpacing: '0.08em', textTransform: 'uppercase', color: badge.color, background: badge.bg, padding: '2px 8px', borderRadius: '20px', fontFamily: 'sans-serif' }}>
                          {badge.label}
                        </span>
                        {item.source && <span style={{ fontSize: '10px', color: '#4a3f35', fontFamily: 'sans-serif' }}>{item.source}</span>}
                      </div>
                      <p style={{ margin: '0 0 6px', fontSize: '13px', fontWeight: '600', color: '#e8ddd0', fontFamily: 'sans-serif', lineHeight: '1.4' }}>{item.headline}</p>
                      <p style={{ margin: 0, fontSize: '12px', color: '#9a8e7e', fontFamily: 'sans-serif', lineHeight: '1.6' }}>{item.detail}</p>
                    </div>
                  )
                })
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

// ── Main component ────────────────────────────────────────────────────────────
export default function MyPortfolio() {
  const [stocks, setStocks]             = useState([])
  const [searching, setSearching]       = useState(false)
  const [pendingStock, setPendingStock] = useState(null)
  const [refreshKey, setRefreshKey]     = useState(0)
  const [refreshing, setRefreshing]     = useState(false)
  const [priceData, setPriceData]       = useState({})

  useEffect(() => {
    const saved = localStorage.getItem('fd_portfolio')
    if (saved) {
      const parsed = JSON.parse(saved)
      setStocks(parsed)
      fetchAllPrices(parsed)
    }
  }, [])

  async function fetchAllPrices(stockList) {
    // Fetch Nifty 50 from indices API
    try {
      const res  = await fetch('/api/indices')
      const data = await res.json()
      setPriceData(prev => ({
        ...prev,
        NIFTY: { changePct: data?.nifty?.pct, price: data?.nifty?.price },
      }))
    } catch (e) {}

    // Fetch each stock price
    for (const s of stockList) {
      try {
        const res  = await fetch('/api/stock-price', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ticker: s.ticker, exchange: s.exchange }),
        })
        const data = await res.json()
        if (!data.error) {
          setPriceData(prev => ({ ...prev, [s.ticker]: data }))
        }
      } catch (e) {}
    }
  }

  const [csvMsg, setCsvMsg] = useState(null)
  const [showPaste, setShowPaste] = useState(false)
  const [pasteText, setPasteText] = useState('')
  const fileRef = useRef(null)

  function saveStocks(updated) {
    setStocks(updated)
    localStorage.setItem('fd_portfolio', JSON.stringify(updated))
  }

  // Merge parsed rows ({symbol, quantity, buyPrice}) into holdings — update
  // existing, add new. Symbols are assumed NSE (.NS), the common case in India.
  function importRows(rows, sourceLabel) {
    if (!rows.length) {
      setCsvMsg({ ok: false, text: 'Couldn\'t read any holdings. Use SYMBOL, QTY, BUY-PRICE — one per line.' })
      return
    }
    const byTicker = {}
    stocks.forEach(s => { byTicker[s.ticker] = { ...s } })
    rows.forEach(r => {
      const ticker = r.symbol.includes('.') ? r.symbol : r.symbol + '.NS'
      byTicker[ticker] = { ticker, name: r.symbol, exchange: 'NSE', buyPrice: r.buyPrice, quantity: r.quantity }
    })
    const merged = Object.values(byTicker)
    saveStocks(merged)
    fetchAllPrices(merged)
    setCsvMsg({ ok: true, text: `Imported ${rows.length} holding${rows.length > 1 ? 's' : ''}${sourceLabel ? ' from ' + sourceLabel : ''}.` })
  }

  function handleCSV(file) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      let rows = []
      try { rows = parsePortfolioCSV(String(reader.result || '')) } catch (e) { rows = [] }
      importRows(rows, file.name)
    }
    reader.onerror = () => setCsvMsg({ ok: false, text: 'Could not read that file.' })
    reader.readAsText(file)
  }

  function handlePaste() {
    let rows = []
    try { rows = parseHoldingsText(pasteText) } catch (e) { rows = [] }
    importRows(rows, null)
    if (rows.length) { setPasteText(''); setShowPaste(false) }
  }

  function handleSearchSelect(s) {
    setSearching(false)
    setPendingStock(s)
  }

  function confirmAdd(buyPrice, quantity) {
    if (!pendingStock) return
    const entry = { ...pendingStock, buyPrice, quantity }
    const updated = [...stocks, entry]
    saveStocks(updated)
    fetchAllPrices([entry])
    setPendingStock(null)
  }

  function removeStock(ticker) {
    saveStocks(stocks.filter(x => x.ticker !== ticker))
    setPriceData(prev => { const n = { ...prev }; delete n[ticker]; return n })
  }

  function editStock(ticker, patch) {
    saveStocks(stocks.map(s => s.ticker === ticker ? { ...s, ...patch } : s))
  }

  function clearAll() {
    if (!window.confirm('Remove all holdings from this device? This can\'t be undone.')) return
    saveStocks([])
    setPriceData({})
    setCsvMsg(null)
  }

  async function refreshAll() {
    setRefreshing(true)
    setRefreshKey(k => k + 1)
    await fetchAllPrices(stocks)
    await new Promise(r => setTimeout(r, 500))
    setRefreshing(false)
  }

  return (
    <div style={{ maxWidth: '680px', margin: '0 auto', padding: '32px 24px 64px' }}>
      <style>{`
        @keyframes spin    { to { transform: rotate(360deg) } }
        @keyframes fadeIn  { from { opacity: 0; transform: translateY(-6px) } to { opacity: 1; transform: translateY(0) } }
      `}</style>

      {/* Header */}
      <div style={{ marginBottom: '24px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
          <h2 style={{ margin: 0, fontSize: '22px', fontWeight: '700', color: '#fff', fontFamily: "'Georgia', serif", letterSpacing: '-0.02em' }}>
            My <span style={{ color: 'var(--accent)' }}>Portfolio</span>
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {stocks.length > 0 && (
              <button onClick={refreshAll} style={{
                display: 'flex', alignItems: 'center', gap: '6px',
                background: 'rgba(91,134,255,0.1)', border: '1px solid rgba(91,134,255,0.25)',
                borderRadius: '20px', padding: '5px 12px', cursor: 'pointer',
                color: 'var(--accent)', fontFamily: 'sans-serif', fontSize: '12px', fontWeight: '600',
              }}>
                <span style={{ display: 'inline-block', animation: refreshing ? 'spin 0.7s linear infinite' : 'none', fontSize: '14px' }}>↻</span>
                Refresh All
              </button>
            )}
            {stocks.length > 0 && (
              <button onClick={clearAll} style={{
                background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.25)',
                borderRadius: '20px', padding: '5px 12px', cursor: 'pointer',
                color: '#f87171', fontFamily: 'sans-serif', fontSize: '12px', fontWeight: '600',
              }}>Clear all</button>
            )}
            <span style={{ fontSize: '11px', color: '#6b6055', fontFamily: 'sans-serif', background: 'rgba(91,134,255,0.1)', padding: '3px 10px', borderRadius: '20px', border: '1px solid rgba(91,134,255,0.15)' }}>
              {stocks.length} {stocks.length === 1 ? 'stock' : 'stocks'}
            </span>
          </div>
        </div>
        <p style={{ margin: 0, fontSize: '12px', color: '#6b6055', fontFamily: 'sans-serif' }}>
          Track your holdings and see how you compare to Nifty 50
        </p>
      </div>

      <div style={{ height: '1px', background: 'linear-gradient(90deg, var(--accent)44, transparent)', marginBottom: '20px' }} />

      {/* CSV import */}
      <div style={{ marginBottom: '16px' }}>
        <input ref={fileRef} type="file" accept=".csv,text/csv" style={{ display: 'none' }}
          onChange={e => { handleCSV(e.target.files?.[0]); e.target.value = '' }} />
        <button onClick={() => fileRef.current?.click()} style={{
          display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
          padding: '11px 16px', background: 'rgba(91,134,255,0.06)',
          border: '1px dashed rgba(91,134,255,0.3)', borderRadius: '12px',
          cursor: 'pointer', color: 'var(--accent)', fontFamily: 'sans-serif', fontSize: '13px', fontWeight: 600,
        }}>
          <span style={{ fontSize: '16px', lineHeight: 1 }}>⬆</span>
          <span>Import holdings from a broker CSV</span>
          <span style={{ marginLeft: 'auto', fontSize: '11px', color: '#6b6055', fontWeight: 400 }}>Zerodha · Groww · Angel · Upstox</span>
        </button>
        {/* Bulk paste — one step, works for any broker */}
        <button onClick={() => setShowPaste(v => !v)} style={{
          display: 'block', margin: '8px 2px 0', background: 'none', border: 'none',
          color: 'var(--accent)', fontFamily: 'sans-serif', fontSize: '12px', fontWeight: 600, cursor: 'pointer', padding: 0,
        }}>
          {showPaste ? '✕ Cancel paste' : '⌨ …or paste a list of holdings'}
        </button>
        {showPaste && (
          <div style={{ marginTop: '8px' }}>
            <textarea value={pasteText} onChange={e => setPasteText(e.target.value)} rows={5}
              placeholder={'Paste from your broker app — one per line:\nTCS 12 3490\nINFY 20 1820\nHDFCBANK, 25, 1600'}
              style={{
                width: '100%', boxSizing: 'border-box', background: 'rgba(255,255,255,0.04)',
                border: '1px solid rgba(91,134,255,0.3)', borderRadius: '10px', padding: '10px 12px',
                color: '#fff', fontFamily: 'monospace', fontSize: '13px', outline: 'none', resize: 'vertical',
              }} />
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '8px' }}>
              <button onClick={handlePaste} disabled={!pasteText.trim()} style={{
                padding: '8px 16px', borderRadius: '8px', border: 'none',
                background: pasteText.trim() ? 'var(--accent)' : 'rgba(91,134,255,0.3)',
                color: '#fff', fontFamily: 'sans-serif', fontSize: '13px', fontWeight: 700,
                cursor: pasteText.trim() ? 'pointer' : 'default',
              }}>Add holdings</button>
              <span style={{ fontSize: '10.5px', color: '#6b6055', fontFamily: 'sans-serif' }}>Order: symbol · quantity · avg price</span>
            </div>
          </div>
        )}
        {csvMsg && (
          <p style={{ margin: '8px 2px 0', fontSize: '11.5px', fontFamily: 'sans-serif', color: csvMsg.ok ? 'var(--up)' : 'var(--down)' }}>{csvMsg.text}</p>
        )}
        <p style={{ margin: '6px 2px 0', fontSize: '10.5px', fontFamily: 'sans-serif', color: '#4a3f35' }}>
          🔒 Stored only on your device — your holdings never leave your browser.
        </p>
      </div>

      {/* Personalised briefing — your portfolio as the lens */}
      <PortfolioBriefing stocks={stocks} priceData={priceData} />

      {/* Nifty comparison banner */}
      <NiftyBanner stocks={stocks} priceData={priceData} />

      {/* Stock list */}
      {stocks.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '16px' }}>
          {stocks.map(s => (
            <StockCard
              key={s.ticker} stock={s}
              onRemove={() => removeStock(s.ticker)}
              onEdit={(patch) => editStock(s.ticker, patch)}
              forceRefresh={refreshKey > 0 ? refreshKey : null}
              priceData={priceData}
            />
          ))}
        </div>
      )}

      {/* Buy details form */}
      {pendingStock && (
        <div style={{ marginBottom: '12px' }}>
          <BuyDetailsForm
            stock={pendingStock}
            onConfirm={confirmAdd}
            onSkip={() => { confirmAdd(null, null) }}
          />
        </div>
      )}

      {/* Search */}
      {searching ? (
        <StockSearch onSelect={handleSearchSelect} onCancel={() => setSearching(false)} existingStocks={stocks.map(s => s.ticker)} />
      ) : !pendingStock && (
        <button onClick={() => setSearching(true)} style={{
          display: 'flex', alignItems: 'center', gap: '8px', width: '100%',
          padding: '12px 16px', background: 'transparent',
          border: '1px dashed rgba(91,134,255,0.25)', borderRadius: '12px',
          cursor: 'pointer', color: '#9a8e7e', fontFamily: 'sans-serif', fontSize: '13px',
          transition: 'all 0.2s',
        }}
          onMouseEnter={e => { e.currentTarget.style.borderColor = 'rgba(91,134,255,0.5)'; e.currentTarget.style.color = 'var(--accent)'; e.currentTarget.style.background = 'rgba(91,134,255,0.05)' }}
          onMouseLeave={e => { e.currentTarget.style.borderColor = 'rgba(91,134,255,0.25)'; e.currentTarget.style.color = '#9a8e7e'; e.currentTarget.style.background = 'transparent' }}
        >
          <span style={{ fontSize: '18px', lineHeight: 1 }}>+</span>
          <span>Add a stock</span>
        </button>
      )}

      <p style={{ fontSize: '11px', color: '#4a3f35', fontFamily: 'sans-serif', textAlign: 'center', marginTop: '24px' }}>
        Prices from Yahoo Finance · Not financial advice
      </p>
    </div>
  )
}