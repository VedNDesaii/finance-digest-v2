'use client'
// Tap-to-open TradingView chart for an index (BSE:SENSEX, NSE:NIFTY, …).
// Embeds TradingView's own Advanced Chart widget, so the chart — and every
// number on it — matches exactly what the user sees on tradingview.com. No app
// data feed is involved, which is deliberate: Yahoo's Indian-index data is
// unreliable, TradingView's is what we trust for these.
import { useEffect, useRef } from 'react'

const mono = 'var(--font-mono)'
const display = 'var(--font-display)'

export default function TradingViewChartModal({ item, onClose }) {
  // item: { name, tag, symbol }  e.g. { name:'Sensex', tag:'BSE · 30 large-caps', symbol:'BSE:SENSEX' }
  const holderRef = useRef(null)

  useEffect(() => {
    if (!item || !holderRef.current) return
    const holder = holderRef.current
    let active = true
    // Build on the next tick so React 19 StrictMode's mount→unmount→mount in dev
    // cancels the first build before its script runs (avoids the embed script
    // querySelector-ing a container we've already torn down).
    const t = setTimeout(() => {
      if (!active || !holder) return
      const dark = (document.documentElement.getAttribute('data-theme') || 'light') === 'dark'
      holder.innerHTML = '<div class="tradingview-widget-container__widget" style="height:100%;width:100%"></div>'
      const s = document.createElement('script')
      s.src = 'https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js'
      s.type = 'text/javascript'
      s.async = true
      s.innerHTML = JSON.stringify({
        autosize: true,
        symbol: item.symbol,
        interval: 'D',
        timezone: 'Asia/Kolkata',
        theme: dark ? 'dark' : 'light',
        style: '1',
        locale: 'en',
        backgroundColor: dark ? '#17150F' : '#FFFFFF',
        hide_side_toolbar: true,
        allow_symbol_change: false,
        withdateranges: true,
        details: false,
        support_host: 'https://www.tradingview.com',
      })
      holder.appendChild(s)
    }, 0)
    return () => { active = false; clearTimeout(t); try { if (holder) holder.innerHTML = '' } catch { /* noop */ } }
  }, [item])

  if (!item) return null
  return (
    <div onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
      style={{ position: 'fixed', inset: 0, background: 'rgba(10,8,5,.6)', backdropFilter: 'blur(3px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 200 }}>
      <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-main)', borderRadius: '18px 18px 0 0', width: '100%', maxWidth: 620, height: '88vh', maxHeight: '94vh', overflow: 'hidden', padding: '16px 14px 14px', display: 'flex', flexDirection: 'column' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10 }}>
          <div>
            <span style={{ fontFamily: display, fontWeight: 600, fontSize: 20, color: 'var(--head-ink)' }}>{item.name}</span>
            {item.tag && <span style={{ fontFamily: mono, fontSize: 10, color: 'var(--text-muted)', marginLeft: 7 }}>{item.tag}</span>}
          </div>
          <button onClick={onClose} aria-label="Close" style={{ border: 'none', background: 'var(--bg-gist)', color: 'var(--text-secondary)', width: 30, height: 30, borderRadius: 8, fontSize: 16, cursor: 'pointer', lineHeight: 1 }}>✕</button>
        </div>
        <div ref={holderRef} className="tradingview-widget-container" style={{ flex: 1, minHeight: 0, width: '100%' }} />
        <div style={{ fontFamily: mono, fontSize: 9, color: 'var(--text-muted)', textAlign: 'right', marginTop: 6 }}>Chart by TradingView</div>
      </div>
    </div>
  )
}
