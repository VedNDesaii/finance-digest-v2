'use client'
// Tap-to-open TradingView chart for an index (BSE:SENSEX, NSE:NIFTY, …).
// Thin bottom-sheet shell around the shared <TradingViewChart> primitive, so the
// chart — and every number on it — matches exactly what the user sees on
// tradingview.com. No app data feed is involved (deliberate: Yahoo's Indian-
// index data is unreliable; TradingView's is what we trust for these).
import TradingViewChart from './TradingViewChart'

const mono = 'var(--font-mono)'
const display = 'var(--font-display)'

export default function TradingViewChartModal({ item, onClose }) {
  // item: { name, tag, symbol }  e.g. { name:'Sensex', tag:'BSE · 30 large-caps', symbol:'BSE:SENSEX' }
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
        <div style={{ flex: 1, minHeight: 0, width: '100%' }}>
          <TradingViewChart symbol={item.symbol} name={item.name} />
        </div>
        <div style={{ fontFamily: mono, fontSize: 9, color: 'var(--text-muted)', textAlign: 'right', marginTop: 6 }}>Chart by TradingView</div>
      </div>
    </div>
  )
}
