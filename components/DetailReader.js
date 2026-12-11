'use client'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import DoubtBox from './DoubtBox'
import ShareButton from './ShareButton'

const CAT_LABEL = {
  'indian-markets': 'Indian Markets', 'us-markets': 'US Markets', 'global-economy': 'Global',
  'macro-policy': 'Economy & Policy', 'banking-finance': 'Deals & Banking',
  'investment-banking': 'Deals & Banking', 'technology-it': 'Technology',
  'pharma-health': 'Pharma', 'auto-ev': 'Auto & EV', 'energy-oil': 'Energy',
  'metals-mining': 'Metals', 'infrastructure': 'Infrastructure', 'fmcg-consumer': 'FMCG',
  'renewables': 'Renewables', 'real-estate': 'Real Estate', 'telecom-media': 'Telecom',
  'crypto': 'Crypto',
}
function senti(a) {
  const s = (a.sentiment || '').toLowerCase()
  if (s === 'bullish') return { cls: 'bull', lbl: 'Positive' }
  if (s === 'bearish') return { cls: 'bear', lbl: 'Negative' }
  return { cls: 'neutral', lbl: 'Neutral' }
}
function decodeEntities(str) {
  return (str || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&rsquo;/g, '’').replace(/&lsquo;/g, '‘').replace(/&nbsp;/g, ' ')
}
function fmtDetailed(raw) {
  return (raw || '').trim().split(/\n\n+/).filter(Boolean).map(p => {
    const m = p.trim().match(/^\*\*(.+?)\*\*\s*(.*)$/s)
    return m ? { label: m[1].replace(/[.:]\s*$/, ''), body: m[2].trim() } : { label: null, body: p.trim() }
  })
}
function safeObj(v) {
  if (!v) return {}
  if (typeof v === 'string') { try { const p = JSON.parse(v); return p && typeof p === 'object' && !Array.isArray(p) ? p : {} } catch { return {} } }
  return typeof v === 'object' && !Array.isArray(v) ? v : {}
}
function safeArr(v) {
  if (!v) return []
  if (typeof v === 'string') { try { const p = JSON.parse(v); return Array.isArray(p) ? p : [] } catch { return [] } }
  return Array.isArray(v) ? v : []
}
function effCls(eff) {
  const e = (eff || '').toLowerCase()
  if (e.startsWith('pos')) return { c: 'pos', lbl: 'Positive' }
  if (e.startsWith('neg')) return { c: 'neg', lbl: 'Negative' }
  return { c: 'mix', lbl: 'Mixed' }
}
function Paras({ text }) {
  return (text || '').split(/\n\n+/).map(s => s.trim()).filter(Boolean).map((p, i) => <p className="para" key={i}>{p}</p>)
}

// ── Visual renderers (data is from the pipeline; never fabricated here) ──
function BeforeAfter({ v }) {
  return (
    <>
      <div className="ba">
        <div className="box"><div className="k">{decodeEntities(v.a_label || 'Before')}</div><div className="v">{decodeEntities(v.a_value || '')}</div></div>
        <div className="arrow">→</div>
        <div className="box new"><div className="k">{decodeEntities(v.b_label || 'After')}</div><div className="v">{decodeEntities(v.b_value || '')}</div></div>
      </div>
      {(v.note || v.source) && <div className="vnote">{[decodeEntities(v.note || ''), v.source ? 'Source: ' + decodeEntities(v.source) : ''].filter(Boolean).join(' · ')}</div>}
    </>
  )
}
function TrendSVG({ v }) {
  const raw = safeArr(v.points)
  const pts = raw.map(p => Number(p && p.y)).filter(n => !isNaN(n))
  if (pts.length < 2) return null
  const lbls = raw.map(p => (p && (p.x ?? '')) + '')
  const W = 320, H = 130, padL = 32, padR = 12, padT = 12, padB = 22
  const min = Math.min(...pts), max = Math.max(...pts), span = (max - min) || 1
  const lo = min - span * 0.15, hi = max + span * 0.15
  const X = i => padL + i * ((W - padL - padR) / (pts.length - 1))
  const Y = val => padT + (1 - (val - lo) / (hi - lo)) * (H - padT - padB)
  return (
    <div className="chart">
      {v.title && <div className="ct">{decodeEntities(v.title)}</div>}
      <div className="cs">{['Source: ' + decodeEntities(v.source || '—'), v.unit || '', decodeEntities(v.note || '')].filter(Boolean).join(' · ')}</div>
      <svg viewBox={`0 0 ${W} ${H}`}>
        {[min, (min + max) / 2, max].map((gv, i) => (
          <g key={'g' + i}>
            <line x1={padL} y1={Y(gv)} x2={W - padR} y2={Y(gv)} stroke="var(--border-main)" />
            <text x="2" y={Y(gv) + 3} fill="var(--text-muted)" fontSize="8" fontFamily="var(--font-mono)">{gv.toFixed(2)}</text>
          </g>
        ))}
        <polyline points={pts.map((val, i) => X(i) + ',' + Y(val)).join(' ')} fill="none" stroke="var(--accent)" strokeWidth="2.4" strokeLinejoin="round" />
        {pts.map((val, i) => {
          const last = i === pts.length - 1
          return (
            <g key={i}>
              <circle cx={X(i)} cy={Y(val)} r={last ? 4.5 : 2.6} fill={last ? 'var(--up)' : 'var(--accent)'} />
              <text x={X(i)} y={H - 7} fill="var(--text-muted)" fontSize="7.5" fontFamily="var(--font-mono)" textAnchor="middle">{lbls[i]}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
function BarsSVG({ v }) {
  const series = safeArr(v.series).map(s => ({ label: (s && s.label) || '', value: Number(s && s.value) })).filter(s => !isNaN(s.value))
  if (!series.length) return null
  const W = 320, H = 130, padL = 8, padR = 8, padT = 16, padB = 20, n = series.length
  const max = Math.max(...series.map(s => s.value)) * 1.12 || 1
  const gap = (W - padL - padR) / n, bw = gap * 0.56
  const fmt = val => val >= 1000 ? (val / 1000).toFixed(val >= 10000 ? 0 : 1) + 'k' : String(val)
  return (
    <div className="chart">
      {v.title && <div className="ct">{decodeEntities(v.title)}</div>}
      <div className="cs">{['Source: ' + decodeEntities(v.source || '—'), v.unit || ''].filter(Boolean).join(' · ')}</div>
      <svg viewBox={`0 0 ${W} ${H}`}>
        {series.map((s, i) => {
          const h = (s.value / max) * (H - padT - padB), x = padL + i * gap + (gap - bw) / 2, y = H - padB - h
          return (
            <g key={i}>
              <rect x={x} y={y} width={bw} height={h} rx="4" fill="var(--accent)" />
              <text x={x + bw / 2} y={y - 5} fill="var(--text-primary)" fontSize="9" fontWeight="600" fontFamily="var(--font-mono)" textAnchor="middle">{fmt(s.value)}</text>
              <text x={x + bw / 2} y={H - 6} fill="var(--text-muted)" fontSize="8" fontFamily="var(--font-mono)" textAnchor="middle">{decodeEntities(s.label)}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
function DealDiagram({ v }) {
  return (
    <>
      <div className="deal">
        <div className="co"><div className="cn">{decodeEntities(v.acquirer || '')}</div><div className="cr">Acquirer</div></div>
        <div className="mid">
          {v.value && <div className="av">{decodeEntities(v.value)}</div>}
          <div className="ar">→</div>
          {v.stake && <div className="as">{decodeEntities(v.stake)}</div>}
        </div>
        <div className="co t"><div className="cn">{decodeEntities(v.target || '')}</div><div className="cr">Target</div></div>
      </div>
      {v.note && <div className="vnote">{decodeEntities(v.note)}</div>}
    </>
  )
}
function TimelineViz({ v }) {
  const items = safeArr(v.events)
  if (!items.length) return null
  return (
    <div className="tl">
      {items.map((it, i) => {
        const live = it.live || i === items.length - 1
        const last = i === items.length - 1
        return (
          <div className={'ti' + (live ? ' live' : '') + (last ? ' last' : '')} key={i}>
            <div className="td">{decodeEntities(it.when || '')}</div>
            <div className="tt">{decodeEntities(it.what || '')}</div>
          </div>
        )
      })}
    </div>
  )
}
const VIZ_LABEL = { before_after: 'The change', trend: 'The trend', bars: 'By the numbers', deal: 'The deal', timeline: 'How it unfolded', invs: 'Who invested' }
function Viz({ v }) {
  if (!v || !v.type) return null
  switch (v.type) {
    case 'before_after': return <BeforeAfter v={v} />
    case 'trend': return <TrendSVG v={v} />
    case 'bars': return <BarsSVG v={v} />
    case 'deal': return <DealDiagram v={v} />
    case 'timeline': return <TimelineViz v={v} />
    case 'invs': return <div className="invs">{safeArr(v.items).map((it, i) => <span className="iv" key={i}>{decodeEntities(typeof it === 'string' ? it : (it.name || ''))}</span>)}</div>
    default: return null
  }
}

function ExploreNumbers({ items }) {
  const [open, setOpen] = useState(-1)
  return (
    <div className="nums">
      {items.map((k, i) => {
        const why = decodeEntities(k.why || '')
        const prev = decodeEntities(k.prev || '')
        const d = (k.dir || '').toLowerCase()
        const dc = d === 'up' ? 'up' : d === 'down' ? 'down' : ''
        const arrow = d === 'up' ? '▲ ' : d === 'down' ? '▼ ' : ''
        const tap = !!why
        return (
          <div className={'ncard' + (open === i ? ' open' : '')} key={i} onClick={() => tap && setOpen(open === i ? -1 : i)} style={{ cursor: tap ? 'pointer' : 'default' }}>
            <div className="nl">{decodeEntities(k.label || '')}</div>
            <div className="nv">{decodeEntities(k.value || '')}</div>
            {k.change && <div className={'nc ' + dc}>{arrow}{decodeEntities(k.change)}</div>}
            {tap && <div className="tap">tap → what it means</div>}
            {why && <div className="nwhy">{prev ? <span className="pv">was {prev} · </span> : null}{why}</div>}
          </div>
        )
      })}
    </div>
  )
}

function StakeholderExplorer({ items }) {
  const [sel, setSel] = useState(0)
  const cur = items[sel] || {}
  const es = effCls(cur.effect)
  return (
    <>
      <div className="seclabel">Who it affects — tap to explore</div>
      <div className="stk">
        {items.map((it, i) => (
          <button key={i} className={i === sel ? 'on' : ''} onClick={() => setSel(i)}>{decodeEntities(it.group || '')}</button>
        ))}
      </div>
      <div className="stkd">
        <span className={'eff ' + es.c}>{es.lbl}</span>
        <div><b>{decodeEntities(cur.group || '')}:</b> {decodeEntities(cur.note || '')}</div>
      </div>
    </>
  )
}

const FDM_CSS = `
.fdm .blk{margin-bottom:16px}
.fdm .qh{font-family:var(--font-display);font-weight:600;font-size:17px;color:var(--text-primary);margin:0 0 7px;letter-spacing:-.005em}
.fdm .para{font-size:14.5px;line-height:1.62;color:var(--text-secondary);margin:0 0 10px}
.fdm .para:last-child{margin-bottom:0}
.fdm .seclabel{font-family:var(--font-mono);font-size:9.5px;letter-spacing:.1em;text-transform:uppercase;color:var(--text-muted);margin:22px 0 10px;padding-top:16px;border-top:1px solid var(--border-main)}
.fdm .seclabel.first{border-top:none;padding-top:0;margin-top:2px}
.fdm .take{background:color-mix(in srgb,var(--accent) 10%,transparent);border:1px solid var(--accent);border-radius:12px;padding:13px 14px;display:flex;gap:10px;align-items:flex-start;margin-top:6px}
.fdm .take .ic{font-size:16px;line-height:1.2}
.fdm .take .lab{font-family:var(--font-mono);font-size:8.5px;letter-spacing:.08em;text-transform:uppercase;color:var(--accent);font-weight:600;display:block;margin-bottom:3px}
.fdm .take .tx{font-size:14px;line-height:1.5;color:var(--text-primary);font-weight:600}
.fdm .ba{display:flex;align-items:stretch;gap:9px;margin:10px 0 4px}
.fdm .ba .box{flex:1;background:var(--bg-card);border:1px solid var(--border-main);border-radius:12px;padding:11px;text-align:center}
.fdm .ba .box.new{border-color:var(--up);background:var(--up-bg)}
.fdm .ba .k{font-family:var(--font-mono);font-size:8px;letter-spacing:.05em;text-transform:uppercase;color:var(--text-muted)}
.fdm .ba .v{font-family:var(--font-display);font-size:26px;font-weight:700;color:var(--text-primary);line-height:1.05;margin-top:4px}
.fdm .ba .arrow{align-self:center;font-size:19px;color:var(--up)}
.fdm .vnote{font-family:var(--font-mono);font-size:9px;color:var(--text-muted);text-align:center;margin:0 0 4px;letter-spacing:.02em}
.fdm .strip{display:flex;gap:7px;margin:10px 0 4px}
.fdm .strip .s{flex:1;background:var(--bg-gist);border:1px solid var(--border-main);border-radius:10px;padding:9px 6px;text-align:center}
.fdm .strip .em{font-family:var(--font-mono);font-size:15px;font-weight:700;line-height:1}
.fdm .strip .sl{font-size:10.5px;color:var(--text-secondary);margin-top:4px;line-height:1.2}
.fdm .nums{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:4px 0 6px}
.fdm .ncard{background:var(--bg-card);border:1px solid var(--border-main);border-radius:11px;padding:10px 11px}
.fdm .ncard .nl{font-family:var(--font-mono);font-size:8.5px;letter-spacing:.05em;text-transform:uppercase;color:var(--text-muted)}
.fdm .ncard .nv{font-family:var(--font-display);font-size:21px;font-weight:700;color:var(--text-primary);margin-top:2px}
.fdm .ncard .nc{font-family:var(--font-mono);font-size:10.5px;font-weight:600;margin-top:3px;color:var(--text-muted)}
.fdm .ncard .nc.up{color:var(--up)} .fdm .ncard .nc.down{color:var(--down)}
.fdm .ncard .nwhy{font-size:11.5px;line-height:1.45;color:var(--text-secondary);margin-top:7px;display:none;border-top:1px solid var(--border-main);padding-top:7px}
.fdm .ncard .nwhy .pv{font-family:var(--font-mono);color:var(--text-muted)}
.fdm .ncard.open .nwhy{display:block}
.fdm .ncard .tap{font-family:var(--font-mono);font-size:8px;color:var(--accent);margin-top:6px}
.fdm .ncard.open .tap{display:none}
.fdm .chart{background:var(--bg-card);border:1px solid var(--border-main);border-radius:12px;padding:12px 12px 8px;margin:4px 0 6px}
.fdm .chart .ct{font-size:12.5px;font-weight:600;color:var(--text-primary);margin-bottom:2px}
.fdm .chart .cs{font-family:var(--font-mono);font-size:9px;color:var(--text-muted);margin-bottom:8px;letter-spacing:.02em}
.fdm .chart svg{width:100%;height:auto;display:block}
.fdm .deal{display:flex;align-items:center;gap:8px;margin:4px 0 6px}
.fdm .deal .co{flex:1;background:var(--bg-card);border:1px solid var(--border-main);border-radius:12px;padding:12px 8px;text-align:center}
.fdm .deal .co.t{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 8%,transparent)}
.fdm .deal .co .cn{font-size:13px;font-weight:700;color:var(--text-primary)}
.fdm .deal .co .cr{font-family:var(--font-mono);font-size:9px;color:var(--text-muted);margin-top:3px}
.fdm .deal .mid{flex:0 0 auto;text-align:center}
.fdm .deal .mid .av{font-family:var(--font-display);font-size:15px;font-weight:700;color:var(--up)}
.fdm .deal .mid .ar{font-size:18px;color:var(--up);line-height:.8}
.fdm .deal .mid .as{font-family:var(--font-mono);font-size:8px;color:var(--text-muted)}
.fdm .invs{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 4px}
.fdm .invs .iv{font-family:var(--font-mono);font-size:10px;padding:5px 9px;border:1px solid var(--border-main);border-radius:16px;background:var(--bg-gist);color:var(--text-secondary)}
.fdm .tl{margin:4px 0 6px;padding-left:6px}
.fdm .tl .ti{position:relative;padding:0 0 14px 20px;border-left:2px solid var(--border-main)}
.fdm .tl .ti.last{border-left-color:transparent;padding-bottom:0}
.fdm .tl .ti:before{content:'';position:absolute;left:-6px;top:2px;width:10px;height:10px;border-radius:50%;background:var(--border-main);border:2px solid var(--bg-page)}
.fdm .tl .ti.live:before{background:var(--accent)}
.fdm .tl .td{font-family:var(--font-mono);font-size:9px;color:var(--text-muted);letter-spacing:.03em}
.fdm .tl .tt{font-size:12px;color:var(--text-primary);line-height:1.4;margin-top:2px}
.fdm .stk{display:flex;flex-wrap:wrap;gap:7px;margin:4px 0 8px}
.fdm .stk button{font-family:var(--font-ui);font-size:12px;font-weight:600;padding:8px 11px;border:1px solid var(--border-main);border-radius:20px;background:var(--bg-card);color:var(--text-secondary);cursor:pointer}
.fdm .stk button.on{border-color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,transparent);color:var(--accent)}
.fdm .stkd{font-size:13px;line-height:1.55;color:var(--text-secondary);background:var(--bg-gist);border:1px solid var(--border-main);border-radius:11px;padding:12px}
.fdm .stkd b{color:var(--text-primary);font-weight:600}
.fdm .stkd .eff{font-family:var(--font-mono);font-size:9px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;display:inline-block;margin-bottom:5px;padding:2px 7px;border-radius:5px}
.fdm .eff.pos{color:var(--up);background:var(--up-bg)} .fdm .eff.neg{color:var(--down);background:var(--down-bg)} .fdm .eff.mix{color:var(--neutral);background:var(--bg-gist)}
.fdm .persp{display:flex;gap:9px;margin:4px 0 6px}
.fdm .persp .col{flex:1;background:var(--bg-card);border:1px solid var(--border-main);border-radius:11px;padding:11px}
.fdm .persp .pl{font-family:var(--font-mono);font-size:8.5px;letter-spacing:.05em;text-transform:uppercase;margin-bottom:5px;font-weight:600}
.fdm .persp .col.a .pl{color:var(--down)} .fdm .persp .col.b .pl{color:var(--up)}
.fdm .persp .pt{font-size:11.5px;line-height:1.48;color:var(--text-secondary)}
.fdm .kv{display:flex;gap:10px;padding:8px 0;border-top:1px solid var(--border-main);font-size:12.5px;line-height:1.45}
.fdm .kv.first{border-top:none;padding-top:2px}
.fdm .kv .d{font-family:var(--font-mono);font-size:9.5px;font-weight:600;color:var(--accent);flex:0 0 72px;padding-top:1px}
.fdm .kv .x{color:var(--text-secondary)}
.fdm .gloss{margin:4px 0 6px}
.fdm .gloss .gl{padding:9px 0;border-top:1px solid var(--border-main)}
.fdm .gloss .gl:first-child{border-top:none}
.fdm .gloss .gl b{color:var(--accent);font-size:13px}
.fdm .gloss .gl span{display:block;font-size:12.5px;color:var(--text-secondary);margin-top:2px;line-height:1.5}
.fdm .disc{font-family:var(--font-mono);font-size:9px;line-height:1.6;color:var(--text-muted);letter-spacing:.02em;border-top:1px solid var(--border-main);padding-top:12px;margin:18px 0 4px}
@keyframes fd2SlideUp { from { transform: translateY(100%) } to { transform: translateY(0) } }
`

export default function DetailReader({ article, dark, open, onClose }) {
  const [mounted, setMounted] = useState(false)
  const [mode, setMode] = useState('simple')
  const [showHow, setShowHow] = useState(false)
  useEffect(() => setMounted(true), [])
  useEffect(() => { if (open) setMode('simple') }, [open, article && article.id])
  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKey = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey) }
  }, [open, onClose])

  if (!open || !mounted) return null

  const source = ((article.source || '').split('|').pop() || '').trim() || 'Finance Digest'
  const cat = CAT_LABEL[article.category] || 'Markets'
  const s = senti(article)
  const time = (() => { try { return new Date(article.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) } catch { return '' } })()
  const dateStr = (() => { try { return new Date(article.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) } catch { return '' } })()

  // Legacy fields (Analytical fallback + Simple-mode fallbacks)
  const simplified = decodeEntities((article.simplified_article || '').trim())
  const why = decodeEntities((article.investor_take || '').trim())
  const background = decodeEntities((article.background || '').trim())
  const picture = decodeEntities((article.detailed_article || '').trim())
  const impact = decodeEntities((article.market_impact || '').trim())
  const means = decodeEntities((article.what_this_means || '').trim())
  const glossary = Array.isArray(article.glossary) ? article.glossary : []
  const concepts = Array.isArray(article.concepts) ? article.concepts : []
  const impactBars = Array.isArray(article.impact_bars) ? article.impact_bars : []
  const stat = (article.stat || '').trim()
  const statLbl = (article.stat_label || '').trim()
  const keyNumbers = (Array.isArray(article.key_numbers) ? article.key_numbers : []).slice(0, 4)
  const howItWorks = Array.isArray(article.how_it_works) ? article.how_it_works : []
  const impColor = s.cls === 'bull' ? 'var(--up)' : s.cls === 'bear' ? 'var(--down)' : 'var(--neutral)'
  const impBg = s.cls === 'bull' ? 'var(--up-bg)' : s.cls === 'bear' ? 'var(--down-bg)' : 'var(--bg-gist)'

  // Two-mode content (jsonb columns) with graceful fallback to legacy fields
  const sm = safeObj(article.simple)
  const an = safeObj(article.analytical)
  const viz = safeArr(article.viz)
  const simpWhat = decodeEntities(sm.what_happened || '') || simplified
  const simpWhy = decodeEntities(sm.why_important || '') || why
  const simpMeans = decodeEntities(sm.what_it_means || '') || means
  const simpTake = decodeEntities(sm.key_takeaway || '')
  const anFull = decodeEntities(an.full_story || '')
  const anBg = decodeEntities(an.background || '') || background
  const anBreakdown = safeArr(an.breakdown)
  const anStake = safeArr(an.stakeholders)
  const anImpl = safeArr(an.implications)
  const anPersp = safeObj(an.perspectives)
  const anNext = safeArr(an.whats_next)
  const anBigger = decodeEntities(an.bigger_picture || '')
  const anFinal = decodeEntities(an.final_assessment || '')
  const hasAnalytical = !!(anFull || anBreakdown.length || anStake.length || anImpl.length)
  const firstBA = viz.find(v => v && v.type === 'before_after')

  const KeyTerms = () => (glossary.length > 0 || concepts.length > 0) ? (
    <>
      <div className="seclabel">Key terms</div>
      <div className="gloss">
        {glossary.map((g, i) => (
          <div className="gl" key={'g' + i}><b>{decodeEntities(g.word || g.term)}</b><span>{decodeEntities(g.meaning || g.definition)}</span></div>
        ))}
        {concepts.map((c, i) => {
          const use = decodeEntities(c.in_news || c.usage || c.example || c.applied || '')
          return (
            <div className="gl" key={'c' + i}>
              <b>{decodeEntities(c.name || c.concept || c.word || '')}</b>
              <span>{decodeEntities(c.explanation || c.meaning || c.definition || '')}{use ? ' — ' + use : ''}</span>
            </div>
          )
        })}
      </div>
    </>
  ) : null

  return createPortal((
    <div className="fd2" style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'var(--bg-page)', display: 'flex', flexDirection: 'column', animation: 'fd2SlideUp 0.3s ease', fontFamily: 'var(--font-ui)' }}>
      <div style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: '10px', borderBottom: '1px solid var(--border-main)', background: 'var(--bg-card)', flexShrink: 0 }}>
        <button onClick={onClose} aria-label="Back" style={{ width: '34px', height: '34px', borderRadius: '10px', border: '1px solid var(--border-main)', background: 'var(--bg-card)', color: 'var(--text-primary)', cursor: 'pointer', fontSize: '17px', display: 'grid', placeItems: 'center' }}>‹</button>
        <span style={{ fontFamily: 'var(--font-mono)', fontSize: '10.5px', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent)', fontWeight: 600 }}>{mode === 'simple' ? 'Quick read' : 'Full analysis'}</span>
        <span style={{ marginLeft: 'auto', fontFamily: 'var(--font-mono)', fontSize: '10.5px', color: 'var(--text-muted)' }}>{source}</span>
        {article.id != null && <ShareButton url={`https://financedigest.xyz/article/${article.id}`} title={decodeEntities(article.headline || article.title)} compact />}
      </div>

      <div className="fd2-rbody" style={{ flex: 1, overflowY: 'auto', WebkitOverflowScrolling: 'touch', padding: '18px 18px 44px' }}>
        <div className="fdm" style={{ maxWidth: '680px', margin: '0 auto' }}>
          <div className="fd2-chips">
            <span className="fd2-chip sec">{cat}</span>
            <span className={'fd2-chip ' + s.cls}>{s.lbl}</span>
          </div>
          <h1>{decodeEntities(article.headline || article.title)}</h1>
          <div className="fd2-rmeta">
            <span>{source}</span>{(dateStr || time) && <span>{[dateStr, time].filter(Boolean).join(', ')}{time ? ' · IST' : ''}</span>}<span>AI-assisted</span>
          </div>

          {/* Simple ⇄ Analytical toggle */}
          <div style={{ display: 'flex', gap: '3px', padding: '3px', background: 'var(--bg-gist)', border: '1px solid var(--border-main)', borderRadius: '11px', margin: '16px 0 18px', position: 'sticky', top: 0, zIndex: 5 }}>
            {['simple', 'analytical'].map(m => {
              const on = mode === m
              return (
                <button key={m} onClick={() => setMode(m)} style={{ flex: 1, fontFamily: 'var(--font-ui)', fontSize: '13px', fontWeight: 600, padding: '9px', border: 'none', borderRadius: '8px', cursor: 'pointer', background: on ? 'var(--accent)' : 'transparent', color: on ? 'var(--accent-text)' : 'var(--text-secondary)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1px', lineHeight: 1.1 }}>
                  <span>{m === 'simple' ? 'Simple' : 'Analytical'}</span>
                  <span style={{ fontSize: '9px', fontWeight: 500, fontFamily: 'var(--font-mono)', letterSpacing: '0.03em', color: on ? 'var(--accent-text)' : 'var(--text-muted)', opacity: on ? 0.85 : 1 }}>{m === 'simple' ? '~45 sec' : 'deep dive'}</span>
                </button>
              )
            })}
          </div>

          {mode === 'simple' ? (
            <>
              {simpWhat && <div className="blk"><div className="qh">What happened?</div><Paras text={simpWhat} /></div>}
              {firstBA && <BeforeAfter v={firstBA} />}
              {simpWhy && <div className="blk"><div className="qh">Why is this important?</div><Paras text={simpWhy} /></div>}
              {simpMeans && (
                <div className="blk">
                  <div className="qh">What does this mean for you?</div>
                  {impactBars.length > 0 && (
                    <div className="strip">
                      {impactBars.slice(0, 3).map((b, i) => {
                        const up = (b.dir || '').toLowerCase() === 'up'
                        return <div className="s" key={i}><div className="em" style={{ color: up ? 'var(--up)' : 'var(--down)' }}>{up ? '▲' : '▼'}</div><div className="sl">{decodeEntities(b.name || '')}</div></div>
                      })}
                    </div>
                  )}
                  <Paras text={simpMeans} />
                </div>
              )}
              {simpTake && (
                <div className="take">
                  <span className="ic">💡</span>
                  <div><span className="lab">Key takeaway</span><span className="tx">{simpTake}</span></div>
                </div>
              )}
              <div className="disc">Information &amp; education — not investment advice.</div>
            </>
          ) : hasAnalytical ? (
            <>
              <div className="seclabel first">The full story</div>
              {anBg && <Paras text={anBg} />}
              {anFull && <Paras text={anFull} />}

              {keyNumbers.length > 0 && <><div className="seclabel">The numbers that matter{keyNumbers.some(k => k.why) ? ' — tap any' : ''}</div><ExploreNumbers items={keyNumbers} /></>}

              {viz.map((v, i) => (
                <div key={i}>
                  {VIZ_LABEL[v.type] && <div className="seclabel">{VIZ_LABEL[v.type]}</div>}
                  <Viz v={v} />
                </div>
              ))}

              {anBreakdown.length > 0 && (
                <>
                  <div className="seclabel">How this works</div>
                  <div className="fd2-how" style={{ marginTop: 0 }}>
                    <ol style={{ marginTop: 0 }}>
                      {anBreakdown.map((step, i) => (
                        <li key={i}><span className="n">{i + 1}</span><p>{decodeEntities(typeof step === 'string' ? step : (step.text || step.step || ''))}</p></li>
                      ))}
                    </ol>
                  </div>
                </>
              )}

              {anStake.length > 0 && <StakeholderExplorer items={anStake} />}

              {anImpl.length > 0 && (
                <>
                  <div className="seclabel">What it could mean</div>
                  {anImpl.map((p, i) => <p className="para" key={i}>{decodeEntities(typeof p === 'string' ? p : (p.text || ''))}</p>)}
                </>
              )}

              {(anPersp.cautious || anPersp.supportive) && (
                <>
                  <div className="seclabel">Different perspectives</div>
                  <div className="persp">
                    <div className="col a"><div className="pl">⚠ Cautious</div><div className="pt">{decodeEntities(anPersp.cautious || '')}</div></div>
                    <div className="col b"><div className="pl">✓ Supportive</div><div className="pt">{decodeEntities(anPersp.supportive || '')}</div></div>
                  </div>
                </>
              )}

              {anNext.length > 0 && (
                <>
                  <div className="seclabel">What happens next</div>
                  {anNext.map((k, i) => (
                    <div className={'kv' + (i === 0 ? ' first' : '')} key={i}><div className="d">{decodeEntities(k.when || '')}</div><div className="x">{decodeEntities(k.what || '')}</div></div>
                  ))}
                </>
              )}

              {anBigger && <><div className="seclabel">The bigger picture</div><Paras text={anBigger} /></>}
              {anFinal && <><div className="seclabel">Final assessment</div><Paras text={anFinal} /></>}
              <KeyTerms />
              <div className="disc">Information &amp; education — not investment advice.</div>
            </>
          ) : (
            // Legacy Analytical fallback (pre-migration): mock-styled, from existing fields
            <>
              <div className="seclabel first">The full story</div>
              {anBg && <Paras text={anBg} />}
              {picture && fmtDetailed(picture).slice(0, 2).map((b, i) => (
                <p className="para" key={i}>{b.label && <strong style={{ color: 'var(--text-primary)', fontWeight: 600 }}>{b.label}. </strong>}{b.body}</p>
              ))}

              {keyNumbers.length > 0 && <><div className="seclabel">The numbers that matter{keyNumbers.some(k => k.why) ? ' — tap any' : ''}</div><ExploreNumbers items={keyNumbers} /></>}

              {(impact || impactBars.length > 0) && (
                <>
                  <div className="seclabel">Market impact</div>
                  {impact && impact.split(/\n\n+/).filter(Boolean).map((p, i) => <p className="para" key={'imp' + i}>{p}</p>)}
                  {impactBars.length > 0 && (
                    <div style={{ margin: '10px 0 2px', display: 'grid', gap: '9px' }}>
                      {impactBars.slice(0, 5).map((b, i) => {
                        const up = (b.dir || '').toLowerCase() === 'up'
                        const mag = Math.max(1, Math.min(5, parseInt(b.mag, 10) || 1))
                        const col = up ? 'var(--up)' : 'var(--down)'
                        const bg = up ? 'var(--up-bg)' : 'var(--down-bg)'
                        return (
                          <div key={'ib' + i} style={{ display: 'grid', gridTemplateColumns: 'minmax(84px,34%) 1fr', alignItems: 'center', gap: '10px' }}>
                            <span style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{decodeEntities(b.name || '')}</span>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '7px' }}>
                              <div style={{ flex: 1, height: '9px', borderRadius: '5px', background: 'var(--bg-gist)', overflow: 'hidden' }}>
                                <div style={{ width: (mag * 20) + '%', height: '100%', borderRadius: '5px', background: col, opacity: 0.85 }} />
                              </div>
                              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '10.5px', fontWeight: 700, color: col, background: bg, padding: '1px 6px', borderRadius: '5px' }}>{up ? '▲' : '▼'}</span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </>
              )}

              {means && <><div className="seclabel">What it means for you</div>{means.split(/\n\n+/).filter(Boolean).map((p, i) => <p className="para" key={'why' + i}>{p}</p>)}</>}

              {howItWorks.length > 0 && (
                <>
                  <div className="seclabel">How it works</div>
                  <div className="fd2-how" style={{ marginTop: 0 }}>
                    <ol style={{ marginTop: 0 }}>
                      {howItWorks.map((step, i) => (
                        <li key={i}><span className="n">{i + 1}</span><p>{decodeEntities(typeof step === 'string' ? step : (step.text || step.step || ''))}</p></li>
                      ))}
                    </ol>
                  </div>
                </>
              )}

              <KeyTerms />
              <div className="disc">Information &amp; education — not investment advice.</div>
            </>
          )}

          <DoubtBox article={article} dark={dark} />
        </div>
      </div>

      <style>{FDM_CSS}</style>
    </div>
  ), document.body)
}
