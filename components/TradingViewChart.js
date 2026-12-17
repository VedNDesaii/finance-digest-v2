'use client'
// One TradingView price chart. Fills its parent (give the parent a height).
// The single charting primitive for the whole app — every price chart is a
// TradingView chart, because Yahoo's data is unreliable (esp. Indian symbols).
//
// TradingView's FREE inline embed only serves BSE data (BSE:SENSEX, BSE equities).
// NSE indices/equities and US indices return "symbol not available" in the
// anonymous embed, so for those we render a tidy card that opens the full
// TradingView chart in a new tab instead of showing TradingView's broken-looking
// "not available" state.
import { useEffect, useRef } from 'react'

const canEmbed = (symbol) => /^BSE:/i.test(symbol || '')
const tvChartUrl = (symbol) => `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(symbol || '')}`

export default function TradingViewChart({ symbol, name, interval = 'D', hideSideToolbar = true }) {
  const embed = canEmbed(symbol)
  const holderRef = useRef(null)
  useEffect(() => {
    if (!embed || !symbol || !holderRef.current) return
    const holder = holderRef.current
    let active = true
    // Build on the next tick so React 19 StrictMode's dev mount→unmount→mount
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
        symbol,
        interval,
        timezone: 'Asia/Kolkata',
        theme: dark ? 'dark' : 'light',
        style: '1',
        locale: 'en',
        backgroundColor: dark ? '#17150F' : '#FFFFFF',
        hide_side_toolbar: hideSideToolbar,
        allow_symbol_change: false,
        withdateranges: true,
        details: false,
        support_host: 'https://www.tradingview.com',
      })
      holder.appendChild(s)
    }, 0)
    return () => { active = false; clearTimeout(t); try { if (holder) holder.innerHTML = '' } catch { /* noop */ } }
  }, [symbol, embed, interval, hideSideToolbar])

  if (!embed) {
    // NSE / US symbol — the free embed can't show it, so offer the full chart.
    return (
      <a href={tvChartUrl(symbol)} target="_blank" rel="noopener noreferrer"
        style={{ height: '100%', width: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 8, textAlign: 'center', textDecoration: 'none', border: '1px dashed var(--border-main)', borderRadius: 12, background: 'var(--bg-gist)', padding: 20 }}>
        <div style={{ fontSize: 26 }}>📈</div>
        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: 16, color: 'var(--head-ink)' }}>{name || symbol}</div>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11.5, color: 'var(--text-muted)', maxWidth: 260, lineHeight: 1.5 }}>
          Live interactive chart opens on TradingView.
        </div>
        <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, fontWeight: 600, color: '#fff', background: 'var(--accent)', borderRadius: 8, padding: '8px 16px', marginTop: 4 }}>Open chart ↗</div>
      </a>
    )
  }
  return <div className="tradingview-widget-container" ref={holderRef} style={{ height: '100%', width: '100%' }} />
}
