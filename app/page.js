'use client'
import { useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { supabase } from '../lib/supabase'
import DetailReader from '../components/DetailReader'
import { useAuth, useVisitorTracking } from '../hooks/useAuth'
import { registerPushNotification, touchLastSeen } from '../lib/pushNotifications'
import { highlight } from '../lib/highlight'

// Tap-to-open live chart + the gold/FX strip. Browser-only (lightweight-charts),
// so load them client-side.
const IndexChartModal = dynamic(() => import('../components/IndexChartModal'), { ssr: false })
const GoldFxStrip = dynamic(() => import('../components/GoldFxStrip'), { ssr: false })

// Index label → /api/chart symbol key, and a short descriptor for the modal header.
const IX_KEY = { 'Sensex': 'sensex', 'Nifty 50': 'nifty', 'Bank Nifty': 'banknifty', 'S&P 500': 'sp500', 'Nasdaq': 'nasdaq', 'Dow Jones': 'dow' }
const IX_TAG = { 'Sensex': 'BSE · 30 large-caps', 'Nifty 50': 'NSE · 50 large-caps', 'Bank Nifty': 'NSE · 12 banks', 'S&P 500': 'US · 500 large-caps', 'Nasdaq': 'US · tech-heavy', 'Dow Jones': 'US · 30 blue-chips' }

// Live index quotes — same Yahoo source as the tap-to-open chart, so the strip
// never shows a stale AI-pipeline snapshot. Polls /api/quotes every 30 s while
// mounted and refreshes when the tab regains focus. Keyed by friendly key.
function useLiveQuotes(keys = ['nifty', 'sensex', 'banknifty', 'nasdaq', 'sp500']) {
  const [quotes, setQuotes] = useState(null)
  const [liveAt, setLiveAt] = useState(null)
  useEffect(() => {
    let ok = true
    const k = keys.join(',')
    const load = () => fetch(`/api/quotes?k=${k}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(d => { if (ok && d && d.ok && d.quotes) { setQuotes(d.quotes); setLiveAt(Date.now()) } })
      .catch(() => {})
    load()
    const id = setInterval(load, 30000)
    const onVis = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVis)
    return () => { ok = false; clearInterval(id); document.removeEventListener('visibilitychange', onVis) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return { quotes, liveAt }
}

// Overlay a live quote (price + pct from /api/quotes) onto an index object that
// came from the AI snapshot, so value/pct/up reflect the real market. Falls back
// to the snapshot fields when a live quote isn't available for that label.
function liveIx(ix, quotes) {
  const q = quotes && quotes[IX_KEY[ix.label]]
  if (!q) return ix
  return {
    ...ix,
    value: Math.round(q.price).toLocaleString('en-IN'),
    pct: (q.pct >= 0 ? '+' : '') + q.pct.toFixed(2) + '%',
    up: q.pct >= 0,
  }
}

// Portfolio only renders on its own tab — load it on demand so the homepage
// doesn't ship its weight to every visitor (matters for memory-limited
// in-app browsers like Instagram's).
const MyPortfolio = dynamic(() => import('../components/MyPortfolio'), {
  ssr: false,
  loading: () => null,
})

// Market data — read the LIVE Supabase row first (updated by the pipeline with
// no git push / deploy), and fall back to the committed static file if that
// table isn't there yet. This is why a fresh market summary shows up instantly.
async function fetchMarketData() {
  try {
    const { data, error } = await supabase
      .from('market_data').select('data').eq('id', 'latest').maybeSingle()
    if (!error && data && data.data) return data.data
  } catch { /* fall back below */ }
  try {
    const r = await fetch('/market-data.json', { cache: 'no-store' })
    if (r.ok) return await r.json()
  } catch { /* give up */ }
  return null
}

// Safe storage — in-app browsers (Instagram, etc.) can block localStorage and
// throw on access. An unguarded throw in a mount effect collapses the page,
// which is why the site failed to load in Instagram's Android browser.
const safeLS = {
  getItem(key) {
    try { return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null }
    catch { return null }
  },
  setItem(key, val) {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, val) }
    catch { /* storage blocked — ignore */ }
  },
}

function safeParse(str, fallback) {
  try { return JSON.parse(str) } catch { return fallback }
}

// IST calendar-day window [start,end) as UTC ISO strings, plus a short label,
// for a day `offset` back from today (0 = today). Used to scope the brief to a
// chosen date so "previous days" can be browsed.
const IST_MIN = 330 * 60000
function istDayBounds(offset) {
  const istMidnightToday = Math.floor((Date.now() + IST_MIN) / 86400000) * 86400000
  const startMs = istMidnightToday - offset * 86400000 - IST_MIN
  return {
    start: new Date(startMs).toISOString(),
    end: new Date(startMs + 86400000).toISOString(),
    label: new Date(startMs).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }),
  }
}
const MAX_DAY_OFFSET = 29  // 30 days of retained history (0..29)

// Finance IQ points. Bump POINTS_VERSION to reset every user's score to 0 on
// their next visit (points live in localStorage, so there's no server wipe).
const POINTS_VERSION    = 'v2-2026-08'
const PREDICTION_POINTS = 40   // awarded once per day for a correct market prediction
const WRONG_PENALTY     = 25   // deducted for a wrong prediction (floored at 0) so rank reflects skill
const STREAK_BONUS      = 70   // extra IQ for 7 correct predictions in a row (every completed week)

const BOTTOM_TABS = [
  { id: 'top',       icon: '📰', label: 'Briefing' },
  { id: 'markets',   icon: '📈', label: 'Markets' },
  { id: 'sectors',   icon: '🏭', label: 'Sectors' },
  { id: 'quiz',      icon: '🧩', label: 'Quiz' },
  { id: 'portfolio', icon: '💰', label: 'Portfolio' },
]

const MARKETS_SECTIONS = [
  { id: 'indian-markets', label: 'Indian Markets', icon: '🇮🇳' },
  { id: 'us-markets',     label: 'US Markets',     icon: '🇺🇸' },
  { id: 'global-economy', label: 'Global Economy', icon: '🌐' },
]

const SECTORS_SECTIONS = [
  { id: 'technology-it',  label: 'Tech & IT',   icon: '💻' },
  { id: 'energy-oil',     label: 'Energy',      icon: '⛽' },
  { id: 'pharma-health',  label: 'Pharma',      icon: '💊' },
  { id: 'auto-ev',        label: 'Auto & EV',   icon: '🚗' },
  { id: 'metals-mining',  label: 'Metals',      icon: '⚙️' },
  { id: 'renewables',     label: 'Renewables',  icon: '☀️' },
  { id: 'real-estate',    label: 'Real Estate', icon: '🏠' },
  { id: 'infrastructure', label: 'Infra',       icon: '🔧' },
  { id: 'fmcg-consumer',  label: 'FMCG',        icon: '🛒' },
  { id: 'telecom-media',  label: 'Telecom',     icon: '📡' },
  { id: 'crypto',         label: 'Crypto',      icon: '🪙' },
]

// The Sectors tab lists every browsable topic — markets & economy, finance,
// and the industry sectors — grouped. (Indian Markets lives on the Markets tab.)
const BROWSE_GROUPS = [
  { label: 'Markets & Economy', items: [
    { id: 'us-markets',     label: 'US Markets',          icon: '🇺🇸' },
    { id: 'global-economy', label: 'Global Economy',      icon: '🌐' },
    { id: 'macro-policy',   label: 'Macro, Tax & Budget', icon: '🏛️' },
  ] },
  { label: 'Deals & Banking', items: [
    { id: 'banking-finance',    label: 'Banking & Finance',  icon: '🏦' },
    { id: 'investment-banking', label: 'Investment Banking', icon: '💼' },
  ] },
  { label: 'Sectors', items: SECTORS_SECTIONS },
]
const BROWSE_META = {}
BROWSE_GROUPS.forEach(g => g.items.forEach(it => { BROWSE_META[it.id] = it }))

const ALL_SECTIONS = [
  { id: 'headlines',       label: 'Daily Briefing'   },
  { id: 'quiz',            label: 'Daily Quiz'        },
  { id: 'indian-markets',  label: 'Indian Markets'    },
  { id: 'us-markets',      label: 'US Markets'        },
  { id: 'global-economy',  label: 'Global Economy'    },
  { id: 'macro-policy',    label: 'Macro, Tax & Budget' },
  { id: 'banking-finance', label: 'Banking & Finance' },
  { id: 'investment-banking', label: 'Investment Banking' },
  { id: 'technology-it',   label: 'Technology & IT'   },
  { id: 'energy-oil',      label: 'Energy & Oil'      },
  { id: 'pharma-health',   label: 'Pharma & Health'   },
  { id: 'auto-ev',         label: 'Auto & EV'         },
  { id: 'metals-mining',   label: 'Metals & Mining'   },
  { id: 'renewables',      label: 'Renewables'        },
  { id: 'real-estate',     label: 'Real Estate'       },
  { id: 'infrastructure',  label: 'Infrastructure'    },
  { id: 'fmcg-consumer',   label: 'FMCG & Consumer'   },
  { id: 'telecom-media',   label: 'Telecom & Media'   },
  { id: 'crypto',          label: 'Crypto'            },
  { id: 'portfolio',       label: 'My Portfolio'      },
]

const SECTOR_IDS = [
  'technology-it','energy-oil','pharma-health','auto-ev','metals-mining',
  'renewables','real-estate','infrastructure','fmcg-consumer','telecom-media','crypto',
]

const ALL_BADGES = [
  { id: 'streak7',    emoji: '🔥', name: 'On Fire',       desc: '7 day reading streak'           },
  { id: 'streak30',   emoji: '💎', name: 'Diamond',       desc: '30 day reading streak'          },
  { id: 'predict3',   emoji: '🎯', name: 'Sharp Eye',     desc: '3 correct predictions in a row' },
  { id: 'quiz10',     emoji: '🧠', name: 'Quiz Master',   desc: 'Answered 10 daily quizzes'      },
  { id: 'articles50', emoji: '📚', name: 'News Junkie',   desc: 'Read 50 articles'               },
  { id: 'iq500',      emoji: '🏆', name: 'Market Expert', desc: 'Reached 500 Finance IQ'         },
  { id: 'earlybird',  emoji: '🌅', name: 'Early Bird',    desc: 'Read before 9 AM'               },
]

// Finance Wordle — curated 5-letter finance terms (no trivial ones like STOCK/ASSET).
// Each carries an easy definition + a simple example for the post-round reveal.
const WORDLE_WORDS = [
  { word: 'YIELD', def: 'The annual return you earn on a bond or investment, shown as a %.', ex: 'A bond paying ₹7 a year on a ₹100 price has a 7% yield.' },
  { word: 'HEDGE', def: 'A trade taken to offset the risk of losing money on another investment.', ex: 'An exporter buys a dollar contract to hedge against the rupee rising.' },
  { word: 'ALPHA', def: 'The extra return a fund earns above its benchmark index.', ex: 'A fund up 15% when the Nifty rose 12% delivered 3% alpha.' },
  { word: 'DELTA', def: "How much an option's price moves for a ₹1 move in the underlying stock.", ex: 'A call with 0.5 delta gains ₹0.50 if the stock rises ₹1.' },
  { word: 'THETA', def: 'How much value an option loses each day just from time passing.', ex: 'Options lose theta fastest in their final week before expiry.' },
  { word: 'SWAPS', def: 'Contracts where two parties exchange cash flows, often fixed vs floating interest.', ex: 'A firm swaps its floating-rate loan for a fixed rate to lock costs.' },
  { word: 'BASIS', def: 'A basis point is 0.01%; used to quote small changes in rates.', ex: 'The RBI cut the repo rate by 25 basis points, i.e. 0.25%.' },
  { word: 'FLOAT', def: 'The portion of a company’s shares actually available to trade in the market.', ex: 'Most shares are promoter-held, so the free float is small.' },
  { word: 'SCRIP', def: 'Another word for a share or stock certificate.', ex: 'The exchange halted trading in the scrip after a sharp move.' },
  { word: 'DEMAT', def: 'An account that holds your shares in electronic form (India).', ex: 'You need a demat account to buy shares on the NSE.' },
  { word: 'USURY', def: 'Charging an unfairly or illegally high rate of interest.', ex: 'Regulators cracked down on apps accused of usury.' },
  { word: 'BASEL', def: 'Global rules setting how much capital a bank must hold as a safety buffer.', ex: 'Indian banks raised capital to meet Basel III norms.' },
  { word: 'MERGE', def: 'When two companies combine into a single company.', ex: 'The two lenders plan to merge to build scale.' },
  { word: 'AUDIT', def: 'An independent check of a company’s financial accounts.', ex: 'The auditor flagged issues in the firm’s annual audit.' },
  { word: 'STAKE', def: 'The share of ownership someone holds in a company.', ex: 'The founder sold a 5% stake to a private equity fund.' },
  { word: 'BONUS', def: 'Free extra shares given to existing shareholders.', ex: 'The company announced a 1:1 bonus, doubling your share count.' },
  { word: 'SPLIT', def: 'Dividing each share into more shares to lower the per-share price.', ex: 'A 1:5 split turns one ₹1,000 share into five ₹200 shares.' },
  { word: 'GILTS', def: 'Government bonds — among the safest debt you can hold.', ex: 'Funds moved into gilts when markets turned risky.' },
  { word: 'REPOS', def: 'Short-term loans where securities are sold and bought back later.', ex: 'Banks borrow overnight from the RBI through repos.' },
  { word: 'TENOR', def: 'The length of time until a loan or bond matures.', ex: 'A 10-year bond has a longer tenor than a 2-year one.' },
  { word: 'CARRY', def: 'Profit earned from holding a higher-yielding asset funded by a cheaper one.', ex: 'Traders borrow in low-rate yen to earn carry elsewhere.' },
  { word: 'PRIME', def: 'The benchmark rate banks charge their most creditworthy borrowers.', ex: 'Loan rates rose as the prime lending rate went up.' },
  { word: 'PENNY', def: 'A very low-priced, high-risk stock of a tiny company.', ex: 'Regulators warn against tips to buy penny stocks.' },
  { word: 'BLOCK', def: 'A single large trade of shares done between two parties.', ex: 'A fund exited via a ₹2,000 crore block deal.' },
  { word: 'DEBUT', def: 'A company’s first day of trading after its IPO.', ex: 'The stock made a strong debut, listing 30% above its issue price.' },
  { word: 'CHURN', def: 'Frequent buying and selling that racks up costs.', ex: 'High churn in a portfolio eats returns through fees.' },
  { word: 'ISSUE', def: 'When a company offers new shares or bonds to raise money.', ex: 'The firm raised ₹500 crore through a rights issue.' },
  { word: 'LEVER', def: 'Using borrowed money to amplify potential returns (and losses).', ex: 'High leverage boosts gains but magnifies losses if trades go wrong.' },
  { word: 'QUOTA', def: 'A fixed limit set on something, such as imports or exports.', ex: 'India set a quota on how much of a metal can be imported duty-free.' },
  { word: 'SHORT', def: 'Betting a stock will fall by selling borrowed shares first.', ex: 'Traders went short expecting the results to disappoint.' },
  { word: 'PIVOT', def: 'A notable change in a company’s or central bank’s strategy or stance.', ex: 'Markets rallied on hopes of a policy pivot to rate cuts.' },
  { word: 'SLUMP', def: 'A sharp, sustained fall in prices or activity.', ex: 'Auto sales are in a slump amid weak demand.' },
  { word: 'RALLY', def: 'A strong, sustained rise in prices.', ex: 'The Sensex staged a sharp rally after the budget.' },
  { word: 'INDEX', def: 'A basket of stocks that tracks how a market is doing.', ex: 'The Nifty 50 index tracks India’s 50 largest companies.' },
]

// 10-rank ladder. Ranks 8-10 (gated:true) also require prediction skill —
// see getIQLevel. Thresholds tuned to a predictions-only economy (~+15-25/day
// for a good player): fast early ranks, a ~5-month chase for Harshad Mehta.
const RANKS = [
  { min: 0,     title: 'Beginner',             emoji: '🌱', color: '#9A8E7E', gated: false },
  { min: 80,    title: 'Amateur',              emoji: '📖', color: '#9A8E7E', gated: false },
  { min: 250,   title: 'Analyst',              emoji: '🔍', color: '#60A5FA', gated: false },
  { min: 550,   title: 'Senior Analyst',       emoji: '📊', color: '#60A5FA', gated: false },
  { min: 1000,  title: 'Portfolio Manager',    emoji: '💼', color: 'var(--up)', gated: false },
  { min: 1700,  title: 'Fund Manager',         emoji: '🏦', color: 'var(--up)', gated: false },
  { min: 2700,  title: 'Dalal Street Trader',  emoji: '📈', color: 'var(--accent)', gated: false },
  { min: 3900,  title: 'Dalal Street Tycoon',  emoji: '🏛️', color: 'var(--accent)', gated: true },
  { min: 5400,  title: 'Bull of Dalal Street', emoji: '🐂', color: 'var(--accent)', gated: true },
  { min: 7500,  title: 'Harshad Mehta',        emoji: '👑', color: 'var(--accent)', gated: true },
]
// Gate for the legend tier (ranks 8-10): at least 10 predictions made AND
// >=55% correct over the rolling window. Keeps the top ranks skill-only.
const GATE_MIN_CALLS = 10
const GATE_MIN_ACC   = 0.55

function getIQLevel(iq, acc = null, predCount = 0) {
  const gateOK = predCount >= GATE_MIN_CALLS && acc != null && acc >= GATE_MIN_ACC
  let current = RANKS[0]
  for (const r of RANKS) {
    if (iq < r.min) break
    if (r.gated && !gateOK) break   // qualifies on points but not on skill — hold at last rank
    current = r
  }
  return current
}

function isAfterMarketClose() {
  const now  = new Date()
  const ist  = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
  const day  = ist.getDay()
  const mins = ist.getHours() * 60 + ist.getMinutes()
  if (day === 0 || day === 6) return true
  return mins >= 930
}

function isMarketOpen() {
  const now  = new Date()
  const ist  = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
  const day  = ist.getDay()
  const mins = ist.getHours() * 60 + ist.getMinutes()
  if (day === 0 || day === 6) return false
  return mins >= 555 && mins <= 930
}

function isWeekend() {
  const now = new Date()
  const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
  return ist.getDay() === 0 || ist.getDay() === 6
}

// Predictions must be locked in before 12:30 PM IST on a trading day.
const PREDICT_CUTOFF_MINS = 12 * 60 + 30   // 12:30 PM
function isPredictionOpen() {
  const ist  = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
  const day  = ist.getDay()
  if (day === 0 || day === 6) return false
  const mins = ist.getHours() * 60 + ist.getMinutes()
  return mins < PREDICT_CUTOFF_MINS
}

function getActiveMobileTab(section) {
  if (section === 'headlines') return 'top'
  if (section === 'quiz') return 'quiz'
  if (['indian-markets','us-markets','global-economy','macro-policy','banking-finance','investment-banking'].includes(section)) return 'markets'
  if (SECTOR_IDS.includes(section)) return 'sectors'
  if (section === 'portfolio') return 'portfolio'
  return 'top'
}

// ── Small components ──────────────────────────────────────────────────────────

function IndexChip({ label, data, dark }) {
  if (!data?.price) return null
  const up = parseFloat(data.change) >= 0
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '5px',
      background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
      borderRadius: '8px', padding: '4px 10px',
      border: `1px solid ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'}`,
    }}>
      <span style={{ fontSize: '10px', fontFamily: 'var(--font-ui)', fontWeight: '700',
        letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
        {label}
      </span>
      <span style={{ fontSize: '12px', fontWeight: '700', fontFamily: 'var(--font-ui)', color: 'var(--text-primary)' }}>
        {data.price}
      </span>
      <span style={{ fontSize: '11px', fontWeight: '600', fontFamily: 'var(--font-ui)', color: up ? 'var(--up)' : 'var(--down)' }}>
        {up ? '▲' : '▼'} {Math.abs(data.pct)}%
      </span>
    </div>
  )
}

function IQChip({ iq, dark }) {
  const level = getIQLevel(iq)
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: '4px',
      background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
      borderRadius: '8px', padding: '4px 10px',
      border: `1px solid ${dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)'}`,
      flexShrink: 0,
    }}>
      <span style={{ fontSize: '12px' }}>🧠</span>
      <span style={{ fontSize: '12px', fontWeight: '700', color: level.color, fontFamily: 'var(--font-ui)' }}>{iq}</span>
    </div>
  )
}

function ThemeToggle({ dark, onToggle }) {
  return (
    <button onClick={onToggle} style={{
      display: 'flex', alignItems: 'center', gap: '5px',
      padding: '5px 10px', borderRadius: '8px', border: 'none',
      background: dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)',
      color: 'var(--text-primary)', cursor: 'pointer', flexShrink: 0,
    }}>
      <span style={{ fontSize: '13px' }}>{dark ? '☀️' : '🌙'}</span>
      <span style={{ fontSize: '11px', fontWeight: '600', fontFamily: 'var(--font-ui)', color: dark ? '#9A8E7E' : '#7A6B5A' }}>
        {dark ? 'Light' : 'Dark'}
      </span>
    </button>
  )
}

// WhatsApp community invite link.
const WHATSAPP_COMMUNITY_URL = 'https://chat.whatsapp.com/LJrLVfFGg2ADMZyO62Vq5p'

function WhatsAppGlyph({ size = 18, color = 'currentColor' }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill={color} aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.149-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347M12.05 21.785h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
    </svg>
  )
}

// Header button linking straight to the WhatsApp community.
function WhatsAppButton() {
  return (
    <a href={WHATSAPP_COMMUNITY_URL} target="_blank" rel="noopener noreferrer"
      aria-label="Join our WhatsApp community" title="Join our WhatsApp community"
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        width: '32px', height: '32px', borderRadius: '8px',
        background: '#25D366', color: '#fff', flexShrink: 0, textDecoration: 'none',
      }}>
      <WhatsAppGlyph size={18} color="#fff" />
    </a>
  )
}

// First-visit popup inviting the viewer to the WhatsApp community. Shows once
// per browser (guest or signed-in); dismissing via × or Join never shows again.
function WhatsAppCommunityModal() {
  const [show, setShow] = useState(false)
  useEffect(() => {
    let seen = null
    try { seen = localStorage.getItem('fd-wa-community-seen') } catch { /* blocked */ }
    if (seen) return
    const t = setTimeout(() => setShow(true), 1200)
    return () => clearTimeout(t)
  }, [])
  const dismiss = () => {
    try { localStorage.setItem('fd-wa-community-seen', '1') } catch { /* blocked */ }
    setShow(false)
  }
  const join = () => {
    dismiss()
    try { window.open(WHATSAPP_COMMUNITY_URL, '_blank', 'noopener') } catch { /* ignore */ }
  }
  if (!show) return null
  return (
    <div onClick={dismiss} style={{
      position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(0,0,0,0.55)',
      backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center',
      padding: '20px', fontFamily: 'var(--font-ui)',
    }}>
      <div onClick={e => e.stopPropagation()} style={{
        position: 'relative', background: 'var(--bg-card)', border: '1px solid var(--border-main)',
        borderRadius: '20px', padding: '32px 26px 24px', width: '100%', maxWidth: '380px',
        textAlign: 'center', boxShadow: '0 24px 70px rgba(0,0,0,0.35)',
      }}>
        <button onClick={dismiss} aria-label="Close" style={{
          position: 'absolute', top: '14px', right: '14px', width: '30px', height: '30px',
          borderRadius: '9px', border: '1px solid var(--border-main)', background: 'var(--bg-page)',
          color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '15px', display: 'grid', placeItems: 'center',
        }}>✕</button>
        <div style={{ width: '64px', height: '64px', borderRadius: '50%', background: '#25D366', margin: '0 auto 16px', display: 'grid', placeItems: 'center' }}>
          <WhatsAppGlyph size={34} color="#fff" />
        </div>
        <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '21px', color: 'var(--head-ink)', margin: '0 0 8px' }}>Join our WhatsApp community</h2>
        <p style={{ fontSize: '14px', lineHeight: 1.5, color: 'var(--text-secondary)', margin: '0 0 20px' }}>Get the morning brief and the market close every day — the biggest stories, in plain English.</p>
        <button onClick={join} style={{
          width: '100%', height: '46px', borderRadius: '12px', border: 'none', background: '#25D366',
          color: '#fff', fontWeight: 700, fontSize: '15px', cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
        }}>
          <WhatsAppGlyph size={18} color="#fff" /> Join the community
        </button>
        <button onClick={dismiss} style={{ marginTop: '12px', background: 'none', border: 'none', color: 'var(--text-muted)', fontSize: '13px', cursor: 'pointer', textDecoration: 'underline' }}>Maybe later</button>
      </div>
    </div>
  )
}

function AccountButton({ dark, user }) {
  return (
    <a href={user ? '/account' : '/login'} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center',
      width: '32px', height: '32px', borderRadius: '8px',
      background: dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)',
      color: 'var(--text-primary)', cursor: 'pointer', flexShrink: 0,
      textDecoration: 'none', fontSize: '16px',
    }}>
      👤
    </a>
  )
}

function NotificationBell({ dark }) {
  const [status, setStatus] = useState('default')

  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return
    // Reflect the real push subscription, not just the permission grant.
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => {
        if (sub) {
          setStatus('subscribed')
          touchLastSeen().catch(() => {})
        } else if (Notification.permission === 'denied') {
          setStatus('denied')
        }
      })
      .catch(() => {})
  }, [])

  async function handleClick() {
    try {
      const ok = await registerPushNotification()
      if (ok) {
        setStatus('subscribed')
      } else if (Notification.permission === 'denied') {
        setStatus('denied')
      }
    } catch (e) {
      console.error('Bell error:', e)
    }
  }

  return (
    <button
      onClick={handleClick}
      title={status === 'subscribed' ? 'Notifications on' : 'Enable notifications'}
      style={{
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        width: '32px', height: '32px', borderRadius: '8px', border: 'none',
        background: status === 'subscribed'
          ? (dark ? 'rgba(91,134,255,0.2)' : 'rgba(91,134,255,0.15)')
          : (dark ? 'rgba(255,255,255,0.07)' : 'rgba(0,0,0,0.05)'),
        cursor: 'pointer', fontSize: '15px', flexShrink: 0,
        transition: 'all 0.2s ease',
      }}>
      {status === 'subscribed' ? '🔔' : '🔔'}
    </button>
  )
}


function InstallBanner({ dark }) {
  const [show, setShow] = useState(false)
  const [minimized, setMinimized] = useState(false)
  const [info, setInfo] = useState({ icon: '📲', title: '', steps: [], device: '' })

  useEffect(() => {
    const ua = navigator.userAgent
    const isIOS        = /iphone|ipad|ipod/i.test(ua)
    const isAndroid    = /android/i.test(ua)
    const isChrome     = /chrome|crios/i.test(ua) && !/edg/i.test(ua)
    const isSafari     = /^((?!chrome|android).)*safari/i.test(ua)
    const isFirefox    = /firefox|fxios/i.test(ua)
    const isStandalone = window.navigator.standalone === true ||
                         window.matchMedia('(display-mode: standalone)').matches
    const notifGranted = 'Notification' in window && Notification.permission === 'granted'

    if (isStandalone || notifGranted) return

    if (isIOS && isSafari) {
      setInfo({ icon: '📲', device: 'iPhone', title: 'Add to Home Screen to get notifications', steps: [
        { num: '1', text: 'Tap the Share button', sub: '□↑ at the bottom of Safari' },
        { num: '2', text: 'Tap "Add to Home Screen"', sub: 'Scroll down if you do not see it'},
        { num: '3', text: 'Open Finance Digest from your Home Screen', sub: 'Then tap 🔔 to enable notifications' },
      ]})
      setShow(true)
    } else if (isIOS && isChrome) {
      setInfo({ icon: '📲', device: 'iPhone', title: 'Open in Safari to install', steps: [
        { num: '1', text: 'Open Safari', sub: 'This feature requires Safari on iPhone' },
        { num: '2', text: 'Go to financedigest.xyz', sub: 'Then tap Share □↑ → Add to Home Screen' },
        { num: '3', text: 'Open from Home Screen & tap 🔔', sub: 'To enable notifications' },
      ]})
      setShow(true)
    } else if (isAndroid && isChrome) {
      setInfo({ icon: '📲', device: 'Android', title: 'Add to Home Screen to get notifications', steps: [
        { num: '1', text: 'Tap the ⋮ menu', sub: 'Top right corner of Chrome' },
        { num: '2', text: 'Tap "Add to Home Screen" or "Install app"', sub: 'Then tap Install to confirm' },
        { num: '3', text: 'Open Finance Digest from your Home Screen', sub: 'Then tap 🔔 to enable notifications' },
      ]})
      setShow(true)
    } else if (isAndroid && isFirefox) {
      setInfo({ icon: '📲', device: 'Android', title: 'Install the app to get notifications', steps: [
        { num: '1', text: 'Tap the ⋮ menu', sub: 'Top right corner of Firefox' },
        { num: '2', text: 'Tap "Install"', sub: 'Then confirm installation' },
        { num: '3', text: 'Open Finance Digest from your Home Screen', sub: 'Then tap 🔔 to enable notifications' },
      ]})
      setShow(true)
    } else if (isAndroid) {
      setInfo({ icon: '📲', device: 'Android', title: 'Use Chrome to install the app', steps: [
        { num: '1', text: 'Open Chrome browser', sub: 'This works best in Chrome' },
        { num: '2', text: 'Go to financedigest.xyz', sub: 'Then tap ⋮ → Add to Home Screen' },
        { num: '3', text: 'Open from Home Screen & tap 🔔', sub: 'To enable notifications' },
      ]})
      setShow(true)
    }
  }, [])

  if (!show) return null

  const textPri   = 'var(--text-primary)'
  const textSec   = dark ? '#9A8E7E' : '#6B5E4E'
  const textMuted = 'var(--text-muted)'
  const borderCol = 'var(--border-main)'
  const sheetBg   = 'var(--bg-card)'

  // Minimized pill
  if (minimized) return (
    <button onClick={() => setMinimized(false)} style={{
      position: 'fixed', bottom: '90px', right: '16px', zIndex: 50,
      background: 'var(--accent)',
      border: 'none', borderRadius: '99px', padding: '10px 18px',
      cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px',
      boxShadow: '0 4px 20px rgba(91,134,255,0.5)',
      animation: 'pillPulse 2s ease-in-out infinite',
    }}>
      <span style={{ fontSize: '16px' }}>🔔</span>
      <span style={{ fontSize: '13px', fontWeight: '700', color: '#1A1410', fontFamily: 'var(--font-ui)' }}>
        Enable Notifications
      </span>
      <style>{`@keyframes pillPulse { 0%,100% { box-shadow: 0 4px 20px rgba(91,134,255,0.5); } 50% { box-shadow: 0 4px 32px rgba(91,134,255,0.8); } }`}</style>
    </button>
  )

  // Full bottom sheet
  return (
    <>
      {/* Dim backdrop */}
      <div onClick={() => setMinimized(true)} style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)',
        backdropFilter: 'blur(2px)', zIndex: 48,
      }} />

      {/* Bottom sheet */}
      <div style={{
        position: 'fixed', bottom: 0, left: 0, right: 0,
        background: sheetBg, borderRadius: '24px 24px 0 0',
        zIndex: 49, padding: '0 0 40px',
        boxShadow: '0 -8px 40px rgba(0,0,0,0.3)',
        animation: 'sheetUp 0.35s cubic-bezier(0.34,1.56,0.64,1)',
      }}>
        {/* Drag handle */}
        <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0 8px' }}>
          <div style={{ width: '40px', height: '4px', borderRadius: '2px', background: borderCol }} />
        </div>

        {/* Gold accent bar */}
        <div style={{ height: '2px', background: 'var(--accent)', margin: '0 24px 20px', borderRadius: '1px' }} />

        {/* Header */}
        <div style={{ padding: '0 24px 20px', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
              <span style={{ fontSize: '28px' }}>🔔</span>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: textPri, fontFamily: 'var(--font-display)' }}>
                {info.title}
              </h2>
            </div>
            <p style={{ margin: 0, fontSize: '13px', color: textMuted, fontFamily: 'var(--font-ui)' }}>
              Get breaking market news the moment it drops
            </p>
          </div>
          <button onClick={() => setMinimized(true)} style={{
            background: 'var(--bg-gist)',
            border: 'none', borderRadius: '8px', width: '32px', height: '32px',
            cursor: 'pointer', fontSize: '16px', color: textMuted,
            display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
          }}>×</button>
        </div>

        {/* Steps */}
        <div style={{ padding: '0 24px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {info.steps.map((step, i) => (
            <div key={i} style={{
              display: 'flex', gap: '14px', alignItems: 'flex-start',
              padding: '12px 14px', borderRadius: '12px',
              background: 'var(--bg-gist)',
              border: `1px solid ${borderCol}`,
            }}>
              <div style={{
                width: '28px', height: '28px', borderRadius: '50%', flexShrink: 0,
                background: 'var(--accent)',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: '13px', fontWeight: '800', color: '#1A1410', fontFamily: 'var(--font-ui)',
              }}>{step.num}</div>
              <div>
                <p style={{ margin: '0 0 2px', fontSize: '14px', fontWeight: '600', color: textPri, fontFamily: 'var(--font-ui)' }}>
                  {step.text}
                </p>
                <p style={{ margin: 0, fontSize: '12px', color: textMuted, fontFamily: 'var(--font-ui)' }}>
                  {step.sub}
                </p>
              </div>
            </div>
          ))}
        </div>

        <style>{`@keyframes sheetUp { from { transform: translateY(100%); } to { transform: translateY(0); } }`}</style>
      </div>
    </>
  )
}

function Badge({ count, active, dark }) {
  if (!count && count !== 0) return null
  return (
    <span style={{
      fontSize: '10px', fontWeight: '700',
      background: active ? 'var(--accent)' : (dark ? 'rgba(91,134,255,0.15)' : 'rgba(30,80,229,0.12)'),
      color: active ? '#1A1410' : 'var(--accent)',
      padding: '2px 7px', borderRadius: '99px',
      fontFamily: 'var(--font-ui)', minWidth: '20px',
      textAlign: 'center', flexShrink: 0,
    }}>{count}</span>
  )
}

// ── MarketSummaryCard ─────────────────────────────────────────────────────────

function MarketSummaryCard({ market, dark, isMobile }) {
  const isIndia = market === 'indian-markets'
  const [showReport, setShowReport] = useState(false)
  const [summaryData, setSummaryData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [chartItem, setChartItem] = useState(null)   // tapped index → live chart
  const { quotes: liveQ } = useLiveQuotes(isIndia ? ['nifty', 'sensex', 'banknifty'] : ['sp500', 'nasdaq', 'dow'])

  useEffect(() => {
    async function fetchSummary() {
      setLoading(true)
      try {
        const json = await fetchMarketData()
        const data = json && (isIndia ? json.indian : json.us)
        if (data && Object.keys(data).length > 0) setSummaryData(data)
      } catch (e) {
        console.error('Market summary fetch failed', e)
      }
      setLoading(false)
    }
    fetchSummary()
  }, [market])

  const now = new Date()
  const ist = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
  const istMins = ist.getHours() * 60 + ist.getMinutes()
  const weekend = ist.getDay() === 0 || ist.getDay() === 6
  const open = isIndia
    ? (!weekend && istMins >= 555 && istMins <= 930)
    : (!weekend && (istMins >= 1170 || istMins <= 240))

  const FB = {
    indices: (isIndia ? ['Sensex', 'Nifty 50', 'Bank Nifty'] : ['S&P 500', 'Nasdaq', 'Dow Jones'])
      .map(label => ({ label, value: '—', pct: '', up: true })),
    sectors: [], tiles: [], lead: 'Market summary updates after the next close.', watch: '',
  }
  const d = summaryData || {}
  const indices   = ((d.indices && d.indices.length) ? d.indices : FB.indices).map(ix => liveIx(ix, liveQ))
  const sectors   = (d.sectors && d.sectors.length) ? d.sectors : FB.sectors
  const tiles     = d.tiles || FB.tiles
  const lead      = d.lead || d.headline || FB.lead
  const brief     = d.brief || ''
  const narrative = d.narrative || ''
  const watch     = d.watch || FB.watch
  const updatedAt = d.updated_at
    ? new Date(d.updated_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST'
    : '—'

  const ups = indices.filter(i => i.up).length
  const verdict = d.verdict || (ups === indices.length ? 'up' : ups === 0 ? 'down' : 'mixed')
  const V = verdict === 'up'
    ? { label: 'Up day', color: 'var(--up)', arrow: '▲' }
    : verdict === 'down'
      ? { label: 'Down day', color: 'var(--down)', arrow: '▼' }
      : { label: 'Mixed day', color: 'var(--text-muted)', arrow: '◆' }
  const secColor = pct => (pct >= 0 ? 'var(--up)' : 'var(--down)')
  const mono = 'var(--font-mono)'
  const Label = ({ children }) => (<div style={{ fontFamily: mono, fontSize: '10px', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent)', marginBottom: '9px' }}>{children}</div>)

  return (
    <div style={{ background: 'var(--bg-card)', border: '1px solid var(--border-main)', borderRadius: '16px', overflow: 'hidden', marginBottom: '24px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '9px', padding: '15px 16px 0' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontFamily: mono, fontWeight: 600, fontSize: '11px', letterSpacing: '0.05em', textTransform: 'uppercase', padding: '5px 10px', borderRadius: '20px', color: V.color, background: 'var(--bg-gist)', border: '1px solid var(--border-main)' }}>{V.arrow} {V.label}</span>
        <span style={{ fontFamily: mono, fontSize: '10.5px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{isIndia ? 'Indian markets' : 'US markets'}</span>
        <span style={{ marginLeft: 'auto', fontFamily: mono, fontSize: '10px', color: 'var(--text-muted)', border: '1px solid var(--border-main)', borderRadius: '6px', padding: '3px 8px' }}>{open ? 'Live' : 'Closed'}</span>
      </div>

      <div style={{ padding: '12px 16px 6px', fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: isMobile ? '17px' : '19px', lineHeight: 1.3, letterSpacing: '-0.01em', color: 'var(--text-primary)' }}>{loading ? 'Loading market summary…' : lead}</div>
      {brief && <div style={{ padding: '0 16px 14px', fontSize: '13.5px', lineHeight: 1.6, color: 'var(--text-secondary)' }}>{brief}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', borderTop: '1px solid var(--border-main)', borderBottom: '1px solid var(--border-main)' }}>
        {indices.map((idx, i) => (
          <div key={i} onClick={() => IX_KEY[idx.label] && setChartItem({ key: IX_KEY[idx.label], name: idx.label, tag: IX_TAG[idx.label] || '', reason: (d.indexReasons || {})[idx.label] })}
            style={{ padding: '11px 12px', borderLeft: i ? '1px solid var(--border-main)' : 'none', cursor: IX_KEY[idx.label] ? 'pointer' : 'default' }}>
            <div style={{ fontFamily: mono, fontSize: '9.5px', textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--text-muted)' }}>{idx.label}</div>
            <div style={{ fontFamily: mono, fontWeight: 600, fontSize: '15px', color: 'var(--text-primary)', margin: '3px 0 1px' }}>{loading ? '—' : idx.value}</div>
            <div style={{ fontFamily: mono, fontSize: '10.5px', color: idx.up ? 'var(--up)' : 'var(--down)' }}>{idx.pct}</div>
          </div>
        ))}
      </div>
      {chartItem && <IndexChartModal item={chartItem} reason={chartItem.reason} onClose={() => setChartItem(null)} />}

      {sectors.length > 0 && (
        <div style={{ padding: '12px 16px', display: 'flex', flexWrap: 'wrap', gap: '7px 14px', borderBottom: '1px solid var(--border-main)' }}>
          {sectors.slice(0, 5).map((s, i) => (
            <span key={i} style={{ fontFamily: mono, fontSize: '11.5px', color: 'var(--text-secondary)' }}><b style={{ color: 'var(--text-primary)' }}>{s.name}</b> <span style={{ color: secColor(s.pct) }}>{s.pct >= 0 ? '+' : ''}{s.pct}%</span></span>
          ))}
          <span style={{ fontFamily: mono, fontSize: '9px', color: 'var(--up)', border: '1px solid var(--border-accent)', borderRadius: '4px', padding: '2px 6px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>real NSE data</span>
        </div>
      )}

      {watch && (
        <div style={{ padding: '11px 16px', fontSize: '12px', color: 'var(--text-secondary)', display: 'flex', gap: '9px', background: 'var(--accent-light)' }}>
          <b style={{ color: 'var(--accent)', fontFamily: mono, fontSize: '9.5px', letterSpacing: '0.08em', textTransform: 'uppercase', flexShrink: 0 }}>Watch</b><span>{watch}</span>
        </div>
      )}

      <button onClick={() => setShowReport(true)} style={{ width: '100%', border: 'none', background: 'var(--accent)', color: '#fff', fontFamily: mono, fontWeight: 600, fontSize: '11.5px', letterSpacing: '0.04em', textTransform: 'uppercase', padding: '13px', cursor: 'pointer' }}>Full market report →</button>

      {showReport && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'var(--bg-page)', display: 'flex', flexDirection: 'column', animation: 'mrSlideIn 0.25s ease' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '15px 16px', borderBottom: '1px solid var(--border-main)', background: 'var(--bg-card)', flexShrink: 0 }}>
            <button onClick={() => setShowReport(false)} aria-label="Back" style={{ width: '32px', height: '32px', borderRadius: '9px', border: '1px solid var(--border-main)', background: 'transparent', color: 'var(--text-primary)', cursor: 'pointer', fontSize: '16px' }}>‹</button>
            <span style={{ fontFamily: mono, fontSize: '11px', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--accent)' }}>Full market report</span>
            <span style={{ marginLeft: 'auto', fontFamily: mono, fontSize: '10.5px', color: 'var(--text-muted)' }}>{isIndia ? 'India' : 'US'} · {updatedAt}</span>
          </div>
          <div style={{ overflowY: 'auto', padding: '18px 16px 44px' }}>
            <div style={{ maxWidth: '680px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <h1 style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '21px', lineHeight: 1.25, color: 'var(--text-primary)', margin: 0 }}>{lead}</h1>
              {narrative && (<div><Label>The day in full</Label>{narrative.split(/\n\n+/).map((p, i) => <p key={i} style={{ fontSize: '14px', lineHeight: 1.65, color: 'var(--text-secondary)', margin: '0 0 10px' }}>{p}</p>)}</div>)}
              <div><Label>Index by index</Label>{indices.map((idx, i) => (<div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '9px 0', borderBottom: i < indices.length - 1 ? '1px solid var(--border-main)' : 'none' }}><span style={{ fontFamily: mono, fontSize: '13px', color: 'var(--text-primary)' }}>{idx.label}</span><span style={{ fontFamily: mono, fontSize: '12.5px', color: idx.up ? 'var(--up)' : 'var(--down)' }}>{idx.value} · {idx.pct}</span></div>))}</div>
              {sectors.length > 0 && (<div><Label>Sector scorecard</Label><div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>{sectors.map((s, i) => (<div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontFamily: mono, fontSize: '12px', background: 'var(--bg-gist)', border: '1px solid var(--border-main)', borderRadius: '8px', padding: '8px 10px' }}><span style={{ color: 'var(--text-secondary)' }}>{s.name}</span><span style={{ color: secColor(s.pct) }}>{s.pct >= 0 ? '+' : ''}{s.pct}%</span></div>))}</div></div>)}
              {tiles.length > 0 && (<div><Label>Why today</Label><div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>{tiles.map((t, i) => (<div key={i} style={{ display: 'flex', gap: '10px' }}><span style={{ fontSize: '15px' }}>{t.icon}</span><div><b style={{ color: 'var(--text-primary)', fontSize: '13px' }}>{t.label}: {t.value}</b><span style={{ display: 'block', color: 'var(--text-muted)', fontSize: '12px', marginTop: '2px', lineHeight: 1.5 }}>{t.sub}</span></div></div>))}</div></div>)}
              {watch && (<div><Label>What to watch</Label><p style={{ fontSize: '14px', lineHeight: 1.65, color: 'var(--text-secondary)', margin: 0 }}>{watch}</p></div>)}
            </div>
          </div>
          <style>{`@keyframes mrSlideIn { from { transform: translateY(100%) } to { transform: translateY(0) } }`}</style>
        </div>
      )}
    </div>
  )
}


// ── MorningBrief ──────────────────────────────────────────────────────────────
// The scannable top zone of the home landing: verdict-first market read + the
// day's five stories that matter, each with its "why it matters" line visible
// (no tap needed). Tapping a row opens the layered reader. The full swipe deck
// stays below as "browse all", so swiping is optional, not the only way in.

const MB_CAT = {
  'indian-markets': 'Indian Markets', 'us-markets': 'US Markets', 'global-economy': 'Global',
  'macro-policy': 'Economy & Policy', 'banking-finance': 'Deals & Banking',
  'investment-banking': 'Deals & Banking', 'technology-it': 'Technology',
  'pharma-health': 'Pharma', 'auto-ev': 'Auto & EV', 'energy-oil': 'Energy',
  'metals-mining': 'Metals', 'infrastructure': 'Infrastructure', 'fmcg-consumer': 'FMCG',
  'renewables': 'Renewables', 'real-estate': 'Real Estate', 'telecom-media': 'Telecom',
  'crypto': 'Crypto',
}
// Emoji per desk for the News topic grid.
const CAT_ICON = {
  'indian-markets': '📈', 'us-markets': '🇺🇸', 'global-economy': '🌍',
  'macro-policy': '🏛️', 'banking-finance': '🏦', 'investment-banking': '🏦',
  'technology-it': '💻', 'pharma-health': '🧪', 'auto-ev': '🚗', 'energy-oil': '⚡',
  'metals-mining': '🏗️', 'infrastructure': '🛣️', 'fmcg-consumer': '🛒',
  'renewables': '🌱', 'real-estate': '🏢', 'telecom-media': '📡', 'crypto': '₿',
}
// Canonical topic list for the News grid — every desk, de-duplicated by label
// (so the two banking keys collapse to one "Deals & Banking" tile). Shown even
// when a topic has no stories today.
const TOPIC_LIST = (() => {
  const out = [], seen = {}
  for (const k of Object.keys(MB_CAT)) {
    const label = MB_CAT[k]
    if (seen[label]) continue
    seen[label] = true
    out.push({ label, icon: CAT_ICON[k] || '📰' })
  }
  return out
})()
function mbSentiColor(a) {
  const s = (a.sentiment || '').toLowerCase()
  return s === 'bullish' ? 'var(--up)' : s === 'bearish' ? 'var(--down)' : 'var(--text-muted)'
}
// Some feed-sourced titles arrive HTML-encoded (e.g. "&amp;"); decode for display.
function decodeEntities(str) {
  return (str || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&rsquo;/g, '’').replace(/&lsquo;/g, '‘')
    .replace(/&nbsp;/g, ' ').replace(/&#0?39;/g, "'")
}

// One-line "why it matters" — prefer the investor take, trimmed to a headline length.
function mbWhy(a, max = 140) {
  const t = decodeEntities((a.investor_take || a.simplified_article || '').replace(/\s*\n+\s*/g, ' ').trim())
  if (!t) return ''
  const first = (t.match(/[^.!?]+[.!?]+/) || [t])[0].trim()
  return first.length > max ? first.slice(0, max).replace(/[,;:\s]+\S*$/, '') + '…' : first
}
// A short plain-English explanation OF THE NEWS itself (not "why it matters") for
// the card — the first part of the simplified summary, trimmed.
function mbSummary(a, max = 150) {
  let t = decodeEntities((a.simplified_article || a.investor_take || '').trim())
  t = (t.split(/\n\n+/)[0] || '').replace(/^\s*PART\s*\d+\s*[:.\-]?\s*/i, '').replace(/\s*\n+\s*/g, ' ').trim()
  if (!t) return ''
  if (t.length <= max) return t
  return (t.slice(0, max).replace(/[,;:\s]+\S*$/, '') || t.slice(0, max)) + '…'
}

// ── Importance ranking for the brief's "5 things" ──────────────────────────
// The five stories that lead the brief should be the ones that matter most —
// biggest market impact, or the most famous / highest brand-value names — not
// just the newest. We score each story on signals available in its data.
const IMP_CAT = {
  'indian-markets': 10, 'macro-policy': 9, 'banking-finance': 8, 'us-markets': 7,
  'global-economy': 7, 'investment-banking': 6, 'technology-it': 6, 'energy-oil': 5,
  'auto-ev': 5, 'pharma-health': 5, 'metals-mining': 4, 'fmcg-consumer': 4,
  'infrastructure': 4, 'renewables': 4, 'telecom-media': 4, 'real-estate': 3, 'crypto': 5,
}
// High brand-value / famous names — the household names that draw real attention
// (global + Indian). A story about these is inherently higher-profile.
const IMP_FAME = /reliance|\bril\b|hdfc|icici|\bsbi\b|state bank|kotak|axis bank|bajaj|\btcs\b|infosys|wipro|\bhcl\b|tech mahindra|adani|\btata\b|\bjio\b|airtel|vodafone|\bvi\b|maruti|mahindra|hero motocorp|\bola\b|zomato|swiggy|paytm|nykaa|\bitc\b|hindustan unilever|\bhul\b|nestl|asian paints|larsen|\bl&t\b|\blic\b|\bntpc\b|\bongc\b|coal india|vedanta|\bjsw\b|dmart|avenue supermart|bharti|yes bank|flipkart|phonepe|\bgoogle\b|alphabet|\bapple\b|microsoft|amazon|tesla|\bmeta\b|facebook|instagram|netflix|nvidia|samsung|openai|chatgpt|spacex|starlink|\bamd\b|\bintel\b|oracle|boeing|walmart|disney|\buber\b|berkshire|jpmorgan|jp morgan|goldman|morgan stanley|\bbyju|\boyo\b|binance|coinbase/gi
// Market-moving events / concepts (NOT routine price-move verbs — those are
// handled separately and penalised unless the move is genuinely huge).
const IMP_KW = /\bgdp\b|inflation|\bcpi\b|\bwpi\b|repo rate|rate cut|rate hike|\brbi\b|\bsebi\b|federal reserve|\bus fed\b|budget|\bipo\b|\bfpi\b|\bfii\b|\bdii\b|acquisition|merger|\bm&a\b|takeover|earnings|\bresults\b|crash|recession|tariff|\bcrude\b|rupee|layoff|job cut|\bstake\b|fundrais|bond yield|antitrust|lawsuit|\bfine\b|\bban\b|sanction|bankrupt|\bdefault\b|buyback|delisting|market cap|\bwipe/gi
// Routine single-stock price-move language — the kind we DON'T want leading the
// brief unless the move is genuinely huge.
const PRICE_MOVE = /\b(shares?|stock|scrip|share price|equity|counter)\b[^.;]*\b(ris|ros|rose|fell|fall|gain|drop|jump|tumbl|slump|slip|surg|plung|rall|soar|climb|slid|declin|advanc|higher|lower|spike|spurt|zoom|crack)/i
const RECORD_MOVE = /\b(52[-\s]?week|all[-\s]?time|record)\s+(high|low)\b|\b(top|best|worst)\s+(gainers?|losers?)\b|\bmost active\b|\bhits? (a )?(fresh |new )?(high|low)\b/i
// How "huge" the story is, from any big figure mentioned (money or %).
function magnitudeScore(text) {
  let m = 0
  if (/\b(trillion|tn)\b/i.test(text) || /lakh\s*crore/i.test(text)) m = Math.max(m, 7)
  const b = text.match(/(\d[\d,.]*)\s*(?:billion|bn)\b/i)
  if (b) { const v = parseFloat(b[1].replace(/,/g, '')); m = Math.max(m, v >= 100 ? 7 : v >= 25 ? 5 : 3) }
  const cr = text.match(/₹?\s*(\d[\d,.]*)\s*crore/i)
  if (cr) { const v = parseFloat(cr[1].replace(/,/g, '')); m = Math.max(m, v >= 50000 ? 6 : v >= 10000 ? 4 : v >= 1000 ? 2 : 0) }
  const pcts = text.match(/(\d{1,3}(?:\.\d+)?)\s*%/g)
  if (pcts) { const mx = Math.max(...pcts.map(p => parseFloat(p))); m = Math.max(m, mx >= 20 ? 5 : mx >= 10 ? 3 : mx >= 5 ? 1 : 0) }
  return m
}
function importanceScore(a) {
  const title = decodeEntities(a.title || '')
  const head  = decodeEntities(a.headline || '')
  const text  = (title + ' ' + head + ' ' + (a.stat || '') + ' ' + (a.simplified_article || '').slice(0, 240))
  const fame  = Math.min(((title + ' ' + head).match(IMP_FAME) || []).length * 3, 9)   // fame / brand
  const mag   = magnitudeScore(text)                                                   // how huge
  const events = Math.min(((text).match(IMP_KW) || []).length * 2, 6)                  // market-moving
  let s = IMP_CAT[a.category] || 4
  s += fame
  s += Math.round(mag * 1.6)                                         // magnitude dominates — "huge" wins
  s += events
  const sent = (a.sentiment || '').toLowerCase()
  if (sent === 'bullish' || sent === 'bearish') s += 2              // a clear market read
  const ageH = (Date.now() - new Date(a.created_at).getTime()) / 3.6e6
  s += ageH < 6 ? 2 : ageH < 12 ? 1 : 0                             // freshness tiebreaker
  // Demote routine single-stock price-move stories — UNLESS the move is huge, or
  // it's a marquee name with a real move (i.e. actually hyped & market-moving).
  const priceMove = PRICE_MOVE.test(title) || RECORD_MOVE.test(title)
  const huge = mag >= 5 || (fame >= 3 && mag >= 3)
  if (priceMove && !huge) s -= 8
  // Coverage — how many distinct outlets covered this event (pipeline-stored
  // count, falling back to render-time cluster size). The strongest "widely
  // discussed" signal; capped at +13 so it augments financial significance
  // rather than replacing it (mirrors COVERAGE_WEIGHT/CAP in process_articles.py).
  const cov = Math.max(a.coverage_count || 0, a._reports || 0)
  if (cov > 1) s += Math.min(cov - 1, 10) * 1.3
  return s
}

// Distinct outlets covering an event: the pipeline's stored count (authoritative,
// captured at ingest) or the render-time cluster size — whichever is larger. 1 = single source.
const coverageN = (a) => Math.max(a?.coverage_count || 1, a?._reports || 1)

// Collapse multiple articles about the SAME event into one entry, so the
// week/month review stops showing near-duplicate stories (e.g. 3 takes on one
// Reliance result). Clusters by headline token-overlap (Jaccard); `rows` must
// already be sorted best-first so the top story represents each cluster. Each
// representative gets `_reports` = how many articles it stands in for.
const REVIEW_STOP = new Set(['the','a','an','to','of','in','on','for','and','as','at','by','is','it','its','with','after','amid','over','from','into','up','down','vs','that','new','will','be','has','his','her','are','was'])
// Generic/ambiguous capitalised words that must NOT be treated as a company
// "brand" for clustering (else every "India …" story would merge together).
const REVIEW_GENERIC = new Set(['india','indian','sensex','nifty','bse','nse','market','markets','stock','stocks','shares','share','rupee','crore','lakh','monday','tuesday','wednesday','thursday','friday','saturday','sunday','january','february','march','april','may','june','july','august','september','october','november','december','foreign','global'])
function reviewSig(s) {
  return new Set((decodeEntities(s || '').toLowerCase().replace(/[^a-z0-9₹$ ]/g, ' ').split(/\s+/)
    .filter(w => w && w.length > 2 && !REVIEW_STOP.has(w))))
}
function reviewBrands(s) {
  const m = (decodeEntities(s || '').match(/\b[A-Z][a-zA-Z]{3,}\b/g) || []).map(w => w.toLowerCase())
  return new Set(m.filter(w => !REVIEW_GENERIC.has(w) && !REVIEW_STOP.has(w)))
}
// Collapse near-duplicate articles about the same event. Two merge when their
// headlines overlap a lot (Jaccard ≥ 0.5), OR they share a company/brand name
// AND are the same category within ~36h AND have some overlap — which catches
// "Reliance shares jump 7.5%" vs "Reliance profits jump 41%" (same result, two takes).
function reviewDedup(rows) {
  const jac = (A, B) => { let i = 0; A.forEach(w => { if (B.has(w)) i++ }); const u = A.size + B.size - i; return u ? i / u : 0 }
  const within = (a, b) => { const t = Math.abs(new Date(a).getTime() - new Date(b).getTime()); return !isNaN(t) && t < 36 * 3.6e6 }
  const clusters = []
  for (const a of rows) {
    const sig = reviewSig((a.headline || a.title) + ' ' + (a.title || ''))
    const br = reviewBrands(a.headline || a.title)
    let placed = false
    for (const c of clusters) {
      const j = jac(sig, c.set)
      const sharedBrand = [...br].some(w => c.brands.has(w))
      if (j >= 0.5 || (sharedBrand && (a.category || '') === c.cat && j >= 0.15 && within(a.created_at, c.date))) {
        c.n++; placed = true; break
      }
    }
    if (!placed) clusters.push({ rep: a, set: sig, brands: br, cat: a.category || '', date: a.created_at, n: 1 })
  }
  return clusters.map(c => { c.rep._reports = c.n; return c.rep })
}

// ── TodayView (redesign) ────────────────────────────────────────────────────
// The Today screen, matched 1:1 to the approved prototype and wired to real
// data: ticker + as-of stamp, verdict hero + share, "5 things to know", the
// caught-up line, "Today's term" (from a story's glossary), grouped "more top
// stories", explore-sectors, and the predict card. Uses fd2-* classes.

function fd2Src(a) { return ((a.source || '').split('|').pop() || '').trim() || 'Finance Digest' }
function fd2Time(a) { try { return new Date(a.created_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) } catch { return '' } }
function fd2Date(a) { try { return new Date(a.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' }) } catch { return '' } }

function Fd2Chips({ a }) {
  const s = (a.sentiment || '').toLowerCase()
  const cls = s === 'bullish' ? 'bull' : s === 'bearish' ? 'bear' : 'neutral'
  const lbl = s === 'bullish' ? 'Positive' : s === 'bearish' ? 'Negative' : 'Neutral'
  return (
    <div className="fd2-chips">
      <span className="fd2-chip sec">{MB_CAT[a.category] || 'Markets'}</span>
      <span className={'fd2-chip ' + cls}>{lbl}</span>
    </div>
  )
}

function Fd2Story({ a, i, onOpen }) {
  const blurb = mbSummary(a)
  return (
    <button className="fd2-story" onClick={() => onOpen(a)}>
      {i != null && <span className="idx">{i}</span>}
      <div className="body">
        <Fd2Chips a={a} />
        <h3>{decodeEntities(a.headline || a.title)}</h3>
        {blurb && <p className="why">{blurb}</p>}
        <div className="meta"><span>{fd2Src(a)}</span><span>·</span><span>{fd2Date(a)}</span><span>·</span><span>{fd2Time(a)}</span>{coverageN(a) > 1 && <><span>·</span><span>{coverageN(a)} outlets</span></>}</div>
      </div>
    </button>
  )
}

// Prototype-styled story list (used by section & sector pages) with its reader.
function Fd2StoryList({ articles, dark }) {
  const [sel, setSel] = useState(null)
  return (
    <div>
      {(articles || []).map((a, i) => <Fd2Story key={a.id || i} a={a} onOpen={setSel} />)}
      <DetailReader article={sel || {}} dark={dark} open={!!sel} onClose={() => setSel(null)} />
    </div>
  )
}

// Estimated read time in minutes from an article's longest body text.
function readMin(a) {
  const w = decodeEntities(a.detailed_article || a.simplified_article || a.investor_take || '')
    .split(/\s+/).filter(Boolean).length
  return Math.max(2, Math.min(9, Math.round(w / 180) || 2))
}

// Mimic the prototype's blue inline links: colour the key figures and notable
// terms inside a dek accent-blue. One capturing group → split() interleaves the
// matches at odd indices.
const DEK_HILITE = /(₹\s?[\d,]+(?:\.\d+)?\s?(?:lakh crore|crore|lakh|cr|bn|billion|trillion)?|\$\s?[\d,]+(?:\.\d+)?\s?(?:trillion|billion|bn|tn|million|m)?|\d+(?:\.\d+)?\s?%|record high|all-time high|\brecord\b|\bIPO\b)/gi
function hiliteDek(text) {
  if (!text) return text
  return String(text).split(DEK_HILITE).map((p, i) => (i % 2 === 1)
    ? <span key={i} style={{ color: 'var(--accent)', fontWeight: 500 }}>{p}</span>
    : p)
}

// ── TodayView (editorial homepage) ───────────────────────────────────────────
// Newspaper-style front page matched to the prototype: full index strip,
// a lead Top Story, a 2×2 desk grid, sector performance, and top movers.
function TodayView({ articles, dark, isMobile, loading, prediction, handlePrediction, predictOpen, afterClose, weekend, predCorrect, rank, iqScore, rankIdx, onShowRanks }) {
  const [sel, setSel] = useState(null)
  const [j, setJ] = useState(null)
  const [chartItem, setChartItem] = useState(null)   // tapped index → live chart
  const { quotes: liveQ, liveAt } = useLiveQuotes()   // live index prices (Yahoo)
  useEffect(() => {
    let ok = true
    fetchMarketData().then(d => { if (ok && d) setJ(d) }).catch(() => {})
    return () => { ok = false }
  }, [])

  const indian = (j && j.indian) || {}
  const us = (j && j.us) || {}
  // Index strip — India headline indices first, then the two US benchmarks.
  const allIx = [...(indian.indices || []), ...(us.indices || [])]
  const order = ['Nifty 50', 'Sensex', 'Bank Nifty', 'Nasdaq', 'S&P 500']
  const stripOrdered = order.map(l => allIx.find(x => x.label === l)).filter(Boolean)
  const indexStrip = (stripOrdered.length ? stripOrdered : allIx).map(ix => liveIx(ix, liveQ))
  const sectors = (indian.sectors || [])
  const movers = indian.movers || { gainers: [], losers: [] }
  const updatedAt = indian.updated_at
    ? new Date(indian.updated_at).toLocaleString('en-IN', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST'
    : ''

  // The front page opens with the top 5 stories by importance (market impact +
  // brand value), de-duplicated so the same event/company never repeats — the
  // same ranking + dedup rule used across the app. #1 leads; #2–5 fill the grid.
  const ranked = [...(articles || [])].sort((a, b) => importanceScore(b) - importanceScore(a))
  const topFive = reviewDedup(ranked).slice(0, 5)
  const top = topFive[0] || null
  const cards = topFive.slice(1, 5)

  const dateEyebrow = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase()
  const mono = 'var(--font-mono)'
  const display = 'var(--font-display)'
  const secColor = p => (Number(p) >= 0 ? 'var(--up)' : 'var(--down)')

  return (
    <div>
      {/* ── Index strip ── */}
      {indexStrip.length > 0 && (
        <div style={{ display: 'flex', overflowX: 'auto', borderTop: '1px solid var(--border-main)', borderBottom: '1px solid var(--border-main)', margin: '0 0 6px', WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none' }}>
          {indexStrip.map((ix, k) => (
            <div key={k} onClick={() => IX_KEY[ix.label] && setChartItem({ key: IX_KEY[ix.label], name: ix.label, tag: IX_TAG[ix.label] || '', reason: (indian.indexReasons || {})[ix.label] || (us.indexReasons || {})[ix.label] })}
              style={{ flex: '1 0 auto', minWidth: isMobile ? '116px' : '0', padding: '13px 16px', borderRight: k < indexStrip.length - 1 ? '1px solid var(--border-main)' : 'none', cursor: IX_KEY[ix.label] ? 'pointer' : 'default' }}>
              <div style={{ fontFamily: mono, fontSize: '9.5px', letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>{ix.label}</div>
              <div style={{ fontFamily: mono, fontWeight: 600, fontSize: '16px', marginTop: '3px', color: ix.up ? 'var(--up)' : 'var(--down)' }}>{ix.value}</div>
              <div style={{ fontFamily: mono, fontSize: '11px', marginTop: '1px', color: ix.up ? 'var(--up)' : 'var(--down)' }}>{ix.pct}</div>
            </div>
          ))}
        </div>
      )}
      {chartItem && <IndexChartModal item={chartItem} reason={chartItem.reason} onClose={() => setChartItem(null)} />}
      <div style={{ fontFamily: mono, fontSize: '9.5px', letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-muted)', margin: '0 0 22px', display: 'flex', alignItems: 'center', gap: '6px' }}>
        {liveAt
          ? <><span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--up)', display: 'inline-block', boxShadow: '0 0 0 3px var(--up-bg)' }} />Live prices · {new Date(liveAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST · Yahoo Finance</>
          : (updatedAt ? <>Prices as of {updatedAt} · AI-assisted</> : null)}
      </div>

      {/* Desktop: 2-column (main stories | sidebar heat+movers). Mobile: stacked. */}
      <div style={{ display: isMobile ? 'block' : 'grid', gridTemplateColumns: isMobile ? undefined : 'minmax(0,1.62fr) minmax(0,1fr)', gap: isMobile ? undefined : '44px', alignItems: 'start' }}>
        <div style={{ minWidth: 0 }}>
      {/* ── Top story ── */}
      <div style={{ fontFamily: mono, fontSize: '10px', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: top ? '14px' : '0' }}>Today · {dateEyebrow}</div>
      {top ? (
        <button onClick={() => setSel(top)} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer', marginBottom: '30px' }}>
          <div style={{ fontFamily: mono, fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--accent)', marginBottom: '10px' }}>Top story · {MB_CAT[top.category] || 'Markets'}{coverageN(top) >= 5 ? ' · Widely covered' : ''}</div>
          <h1 style={{ fontFamily: display, fontWeight: 700, fontSize: isMobile ? '27px' : '35px', lineHeight: 1.1, letterSpacing: '-0.01em', margin: '0 0 12px', color: 'var(--head-ink)' }}>{decodeEntities(top.headline || top.title)}</h1>
          <p style={{ fontFamily: 'var(--font-ui)', fontSize: isMobile ? '15px' : '16.5px', lineHeight: 1.5, color: 'var(--text-secondary)', margin: '0 0 12px' }}>{hiliteDek(mbSummary(top, 180))}</p>
          <div style={{ fontFamily: mono, fontSize: '11px', letterSpacing: '0.02em', color: 'var(--text-muted)' }}>◷ {readMin(top)} min read · {fd2Src(top)}{coverageN(top) > 1 ? ` · ${coverageN(top)} outlets` : ''}</div>
        </button>
      ) : (
        <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '8px 2px', marginBottom: '24px' }}>{loading ? 'Loading today’s stories…' : 'Today’s stories publish by 8:30 AM IST.'}</p>
      )}

      {/* ── Desk grid (2×2) ── */}
      {cards.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '0 34px' }}>
          {cards.map((a, i) => (
            <button key={a.id || i} onClick={() => setSel(a)} style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', borderTop: '1px solid var(--border-main)', padding: '16px 0 20px', cursor: 'pointer' }}>
              <div style={{ fontFamily: mono, fontSize: '10px', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--accent)', marginBottom: '8px' }}>{MB_CAT[a.category] || 'Markets'}</div>
              <h3 style={{ fontFamily: display, fontWeight: 600, fontSize: '18px', lineHeight: 1.24, letterSpacing: '-0.005em', margin: '0 0 7px', color: 'var(--head-ink)' }}>{decodeEntities(a.headline || a.title)}</h3>
              <p style={{ fontFamily: 'var(--font-ui)', fontSize: '13.5px', lineHeight: 1.5, color: 'var(--text-secondary)', margin: '0 0 9px' }}>{hiliteDek(mbSummary(a, 110))}</p>
              <div style={{ fontFamily: mono, fontSize: '10px', letterSpacing: '0.02em', color: 'var(--text-muted)' }}>◷ {readMin(a)} min · {fd2Src(a)}{coverageN(a) > 1 ? ` · ${coverageN(a)} outlets` : ''}</div>
            </button>
          ))}
        </div>
      )}

        </div>{/* end main column */}
        <aside style={{ minWidth: 0 }}>
      {/* ── Sector performance (heatmap tiles) ── */}
      {sectors.length > 0 && (
        <div style={{ marginTop: isMobile ? '28px' : '0' }}>
          <div style={{ fontFamily: mono, fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)', borderTop: '1px solid var(--border-main)', paddingTop: '18px', marginBottom: '14px' }}>Sector performance · Today</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            {sectors.map((s, i) => {
              const p = Number(s.pct) || 0
              return (
                <div key={i} style={{ ...heatStyle(p), borderRadius: '10px', padding: '10px 12px' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-primary)' }}>{s.name}</div>
                  <div style={{ fontFamily: mono, fontWeight: 600, fontSize: '14px', color: p >= 0 ? 'var(--up)' : 'var(--down)', marginTop: '3px' }}>{p >= 0 ? '+' : ''}{p}%</div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* ── Top movers ── */}
      {(movers.gainers?.length > 0 || movers.losers?.length > 0) && (
        <div style={{ marginTop: '28px' }}>
          <div style={{ fontFamily: mono, fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)', borderTop: '1px solid var(--border-main)', paddingTop: '18px', marginBottom: '12px' }}>Top movers</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 20px' }}>
            {[{ t: 'Gainers', rows: movers.gainers || [] }, { t: 'Losers', rows: movers.losers || [] }].map((col, ci) => (
              <div key={ci} style={{ background: 'var(--bg-gist)', border: '1px solid var(--border-main)', borderRadius: '12px', padding: '12px 13px' }}>
                <div style={{ fontFamily: mono, fontSize: '9.5px', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: col.t === 'Gainers' ? 'var(--up)' : 'var(--down)', marginBottom: '8px' }}>{col.t}</div>
                {col.rows.length ? col.rows.map((m, i) => (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', padding: '6px 0', borderTop: i > 0 ? '1px solid var(--border-main)' : 'none' }}>
                    <span style={{ fontFamily: mono, fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>{m.sym}</span>
                    <span style={{ fontFamily: mono, fontSize: '12px', fontWeight: 600, color: m.pct >= 0 ? 'var(--up)' : 'var(--down)' }}>{Number(m.pct) >= 0 ? '+' : ''}{m.pct}%</span>
                  </div>
                )) : <div style={{ fontFamily: mono, fontSize: '11px', color: 'var(--text-muted)' }}>—</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Predict today's close (daily game — call it before 12:30 PM IST) ── */}
      <div style={{ marginTop: '28px' }}>
        <div style={{ fontFamily: mono, fontSize: '10.5px', fontWeight: 600, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)', borderTop: '1px solid var(--border-main)', paddingTop: '18px', marginBottom: '12px' }}>Form a view</div>
        <div style={{ background: 'var(--bg-gist)', border: '1px solid var(--border-main)', borderRadius: '12px', padding: '15px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', marginBottom: '11px' }}>
            <span style={{ fontSize: '15px' }}>🎯</span>
            <span style={{ fontFamily: display, fontWeight: 600, fontSize: '15.5px', color: 'var(--head-ink)' }}>Predict today&rsquo;s close</span>
            <span style={{ marginLeft: 'auto', fontFamily: mono, fontSize: '9px', letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--text-muted)', border: '1px solid var(--border-main)', borderRadius: '6px', padding: '2px 6px' }}>by 12:30 PM</span>
          </div>
          {weekend ? (
            <div style={{ fontFamily: 'var(--font-ui)', fontSize: '13px', lineHeight: 1.5, color: 'var(--text-secondary)' }}>Markets are closed this weekend — come back Monday to make your call.</div>
          ) : prediction ? (
            <div style={{ fontFamily: 'var(--font-ui)', fontSize: '13px', lineHeight: 1.5, color: 'var(--text-secondary)' }}>
              {predCorrect === null
                ? <>✓ Locked in — you called Nifty <b style={{ color: prediction === 'up' ? 'var(--up)' : 'var(--down)' }}>{prediction === 'up' ? 'higher' : 'lower'}</b>. Check back after close to see if you were right.</>
                : predCorrect
                  ? <span style={{ color: 'var(--up)', fontWeight: 600 }}>🎯 Correct! You called it {prediction === 'up' ? 'higher' : 'lower'}. +{PREDICTION_POINTS} IQ.</span>
                  : <span style={{ color: 'var(--down)', fontWeight: 600 }}>Not this time — you called {prediction === 'up' ? 'higher' : 'lower'}. −{WRONG_PENALTY} IQ. Try again tomorrow.</span>}
            </div>
          ) : !predictOpen ? (
            <div style={{ fontFamily: 'var(--font-ui)', fontSize: '13px', lineHeight: 1.5, color: 'var(--text-secondary)' }}>Predictions are closed for today (after 12:30 PM IST). Come back tomorrow morning to make your call.</div>
          ) : (
            <>
              <div style={{ fontFamily: 'var(--font-ui)', fontSize: '13.5px', color: 'var(--text-secondary)', marginBottom: '12px' }}>Will the Nifty finish <b style={{ color: 'var(--head-ink)' }}>higher</b> today?</div>
              <div style={{ display: 'flex', gap: '9px' }}>
                <button onClick={() => handlePrediction && handlePrediction('up')} style={{ flex: 1, height: '40px', borderRadius: '9px', border: '1px solid var(--border-main)', background: 'var(--up-bg)', color: 'var(--up)', fontFamily: mono, fontWeight: 600, fontSize: '12.5px', letterSpacing: '0.03em', textTransform: 'uppercase', cursor: 'pointer' }}>▲ Yes, green</button>
                <button onClick={() => handlePrediction && handlePrediction('down')} style={{ flex: 1, height: '40px', borderRadius: '9px', border: '1px solid var(--border-main)', background: 'var(--down-bg)', color: 'var(--down)', fontFamily: mono, fontWeight: 600, fontSize: '12.5px', letterSpacing: '0.03em', textTransform: 'uppercase', cursor: 'pointer' }}>▼ No, red</button>
              </div>
              <div style={{ fontFamily: mono, fontSize: '9.5px', color: 'var(--text-muted)', marginTop: '11px', lineHeight: 1.5 }}>+{PREDICTION_POINTS} IQ if right · −{WRONG_PENALTY} if wrong · +{STREAK_BONUS} for a 7-day streak. A game to sharpen your view — not advice.</div>
            </>
          )}
        </div>

        {/* Rank strip — current rank + opens the full points ladder */}
        {rank && (
          <button onClick={onShowRanks} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '10px', marginTop: '9px', padding: '10px 12px', background: 'var(--bg-gist)', border: '1px solid var(--border-main)', borderRadius: '12px', cursor: 'pointer', textAlign: 'left' }}>
            <div style={{ width: '34px', height: '34px', borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: '18px', background: `color-mix(in srgb, ${rank.color} 16%, transparent)`, border: `1.5px solid ${rank.color}` }}>{rank.emoji}</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontFamily: display, fontWeight: 600, fontSize: '13.5px', color: 'var(--head-ink)' }}>{rank.title}</div>
              <div style={{ fontFamily: mono, fontSize: '10.5px', color: 'var(--text-muted)' }}>🧠 {(iqScore || 0).toLocaleString()} IQ · Rank {rankIdx + 1}/10</div>
            </div>
            <span style={{ fontFamily: mono, fontSize: '10px', letterSpacing: '0.04em', textTransform: 'uppercase', color: 'var(--accent)', fontWeight: 600 }}>See all ›</span>
          </button>
        )}
      </div>

        </aside>{/* end sidebar */}
      </div>{/* end 2-col */}

      <div className="fd2-disc" style={{ marginTop: '30px' }}>AI-assisted summaries, sourced from Mint, Economic Times, Business Standard, CNBC &amp; Reuters. Not investment advice.</div>

      <DetailReader article={sel || {}} dark={dark} open={!!sel} onClose={() => setSel(null)} />
    </div>
  )
}


// ── ReviewView (redesign) ───────────────────────────────────────────────────
// "The week / month in review" — the biggest stories of the last 7 or 30 days,
// ranked by importance (market impact + fame/brand). Fills in as the 30-day
// archive accrues. Self-contained fetch by date range.
function ReviewView({ mode, setMode, dark, isMobile }) {
  const [sel, setSel] = useState(null)
  const [rows, setRows] = useState(null)  // null = loading, [] = empty
  useEffect(() => {
    let ok = true
    setRows(null)
    const days = mode === 'month' ? 30 : 7
    // Cap how many stories show under each view (week is a tighter list than month).
    const cap  = mode === 'month' ? 15 : 7
    const since = new Date(Date.now() - days * 86400000).toISOString()
    supabase.from('processed_articles').select('*').gte('created_at', since)
      .order('created_at', { ascending: false }).limit(400)
      .then(({ data }) => { if (ok) { const ranked = [...(data || [])].sort((a, b) => importanceScore(b) - importanceScore(a)); setRows(reviewDedup(ranked).slice(0, cap)) } })
      .catch(() => { if (ok) setRows([]) })
    return () => { ok = false }
  }, [mode])

  return (
    <div style={{ maxWidth: isMobile ? '100%' : '760px' }}>
      <div className="fd2-eyebrow" style={{ marginTop: '8px' }}>In review <span className="ln" /></div>
      <h2 style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: isMobile ? '22px' : '26px', letterSpacing: '-0.02em', margin: '0 0 4px', color: 'var(--text-primary)', lineHeight: 1.1 }}>
        {mode === 'month' ? 'The month in review' : 'The week in review'}
      </h2>
      <p style={{ color: 'var(--text-secondary)', fontSize: '13.5px', margin: '0 0 14px', lineHeight: 1.5 }}>
        {rows && rows.length
          ? `${rows.length} distinct stories, de-duplicated from ${rows.reduce((s, a) => s + coverageN(a), 0)} reports · last ${mode === 'month' ? '30' : '7'} days, ranked by coverage, market impact and brand value.`
          : `The biggest stories of the last ${mode === 'month' ? '30' : '7'} days, ranked by market impact and brand value.`}
      </p>
      <div style={{ display: 'inline-flex', gap: '2px', padding: '3px', background: 'var(--bg-gist)', border: '1px solid var(--border-main)', borderRadius: '10px', marginBottom: '16px' }}>
        {[{ k: 'week', l: 'Week' }, { k: 'month', l: 'Month' }].map(o => (
          <button key={o.k} onClick={() => setMode(o.k)}
            style={{ border: 'none', cursor: 'pointer', padding: '6px 18px', borderRadius: '7px', fontSize: '12.5px', fontWeight: 600, fontFamily: 'var(--font-ui)', transition: 'background 0.15s',
              background: mode === o.k ? 'var(--accent)' : 'transparent',
              color: mode === o.k ? '#fff' : 'var(--text-secondary)' }}>{o.l}</button>
        ))}
      </div>
      {rows === null ? (
        <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '8px 2px' }}>Loading…</p>
      ) : rows.length === 0 ? (
        <p style={{ color: 'var(--text-muted)', fontSize: '13px', padding: '8px 2px', lineHeight: 1.5 }}>Not enough history yet — this fills in as the archive builds over the coming days.</p>
      ) : (
        <div className="fd2-fivelist">
          {rows.map((a, i) => <Fd2Story key={a.id || i} a={a} i={i + 1} onOpen={setSel} />)}
        </div>
      )}
      <DetailReader article={sel || {}} dark={dark} open={!!sel} onClose={() => setSel(null)} />
    </div>
  )
}

// ── DiscoverView ─────────────────────────────────────────────────────────────
// One mixed feed of every desk's stories (newest first), de-duplicated, with
// desk filter chips — the deck's "Discover: everything, filtered".
function DiscoverView({ dark, isMobile }) {
  const [sel, setSel] = useState(null)
  const [rows, setRows] = useState(null)
  const [view, setView] = useState('all')   // 'all' = mixed feed · 'topics' = grid
  const [cat, setCat] = useState(null)       // a topic label, when a tile is opened
  useEffect(() => {
    let ok = true
    supabase.from('processed_articles').select('*')
      .order('created_at', { ascending: false }).limit(150)
      .then(({ data }) => { if (ok) setRows(reviewDedup([...(data || [])])) })
      .catch(() => { if (ok) setRows([]) })
    return () => { ok = false }
  }, [])

  const list = rows || []
  const countsByLabel = {}
  list.forEach(a => { const l = MB_CAT[a.category]; if (l) countsByLabel[l] = (countsByLabel[l] || 0) + 1 })
  const shown = cat ? list.filter(a => MB_CAT[a.category] === cat) : list

  const h2 = { fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: isMobile ? '22px' : '26px', letterSpacing: '-0.01em', margin: '0 0 4px', color: 'var(--head-ink)', lineHeight: 1.1 }
  const subP = { color: 'var(--text-secondary)', fontSize: '13.5px', margin: '0 0 14px', lineHeight: 1.5 }
  const muted = { color: 'var(--text-muted)', fontSize: '13px', padding: '8px 2px' }

  // ── A single topic's feed (opened from a tile) ──
  if (cat) {
    return (
      <div style={{ maxWidth: isMobile ? '100%' : '820px' }}>
        <button onClick={() => setCat(null)} style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', border: '1px solid var(--border-main)', background: 'var(--bg-card)', color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)', fontSize: '11px', fontWeight: 600, letterSpacing: '0.04em', textTransform: 'uppercase', padding: '7px 12px', borderRadius: '9px', cursor: 'pointer', marginTop: '8px' }}>‹ All topics</button>
        <div className="fd2-eyebrow" style={{ marginTop: '14px' }}>{cat} <span className="ln" /></div>
        <h2 style={h2}>{cat}</h2>
        <p style={subP}>{shown.length} stor{shown.length === 1 ? 'y' : 'ies'} · newest first</p>
        {shown.length === 0
          ? <p style={muted}>No stories in this topic yet — it fills in as the archive builds.</p>
          : <div className="fd2-fivelist">{shown.map((a, i) => <Fd2Story key={a.id || i} a={a} onOpen={setSel} />)}</div>}
        <DetailReader article={sel || {}} dark={dark} open={!!sel} onClose={() => setSel(null)} />
      </div>
    )
  }

  // ── Default: mixed feed, with an All news / Topics switch ──
  return (
    <div style={{ maxWidth: isMobile ? '100%' : '900px' }}>
      <div className="fd2-eyebrow" style={{ marginTop: '8px' }}>News <span className="ln" /></div>
      <h2 style={h2}>{view === 'all' ? 'Everything, in one feed.' : 'Browse by topic'}</h2>
      <p style={subP}>{view === 'all' ? `${list.length} stor${list.length === 1 ? 'y' : 'ies'} across every desk — newest first.` : 'Pick a topic to read its stories.'}</p>

      <div style={{ display: 'inline-flex', gap: '4px', background: 'var(--bg-gist)', border: '1px solid var(--border-main)', borderRadius: '10px', padding: '3px', marginBottom: '16px' }}>
        {[['all', 'All news'], ['topics', 'Topics']].map(([v, l]) => (
          <button key={v} onClick={() => setView(v)}
            style={{ border: 'none', background: view === v ? 'var(--accent)' : 'transparent', color: view === v ? '#fff' : 'var(--text-secondary)', fontFamily: 'var(--font-ui)', fontWeight: 600, fontSize: '13px', padding: '7px 16px', borderRadius: '8px', cursor: 'pointer' }}>{l}</button>
        ))}
      </div>

      {rows === null ? (
        <p style={muted}>Loading…</p>
      ) : view === 'all' ? (
        list.length === 0
          ? <p style={muted}>No stories yet — this fills in as the archive builds.</p>
          : <div className="fd2-fivelist">{list.map((a, i) => <Fd2Story key={a.id || i} a={a} onOpen={setSel} />)}</div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(4, 1fr)', gap: '12px' }}>
          {TOPIC_LIST.map(t => {
            const n = countsByLabel[t.label] || 0
            return (
              <button key={t.label} onClick={() => setCat(t.label)}
                style={{ textAlign: 'left', background: 'var(--bg-card)', border: '1px solid var(--border-main)', borderRadius: '14px', padding: '16px 15px', cursor: 'pointer', opacity: n ? 1 : 0.72 }}>
                <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'var(--bg-gist)', display: 'grid', placeItems: 'center', fontSize: '20px' }}>{t.icon}</div>
                <div style={{ fontFamily: 'var(--font-display)', fontWeight: 600, fontSize: '15.5px', color: 'var(--head-ink)', marginTop: '11px', lineHeight: 1.2 }}>{t.label}</div>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: '10.5px', color: 'var(--text-muted)', marginTop: '5px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                  {n ? <><span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--up)' }} />{n} stor{n === 1 ? 'y' : 'ies'}</> : 'No new stories'}
                </div>
              </button>
            )
          })}
        </div>
      )}
      <DetailReader article={sel || {}} dark={dark} open={!!sel} onClose={() => setSel(null)} />
    </div>
  )
}

// ── MarketsView (redesign) ──────────────────────────────────────────────────
// The Markets tab, matched to the prototype: verdict hero + a merged
// India/US indices list + India sector-pulse bars, all from market-data.json.
// ── Market-dashboard graphs (matched to the design deck) ─────────────────────
// Deterministic intraday-style wiggle when the pipeline hasn't supplied a real
// series yet, so the cards always render a chart.
function synthSpark(up, n = 26) {
  const a = []; let v = 50
  for (let i = 0; i < n; i++) { v += Math.sin(i * 0.85) * 1.6 + Math.cos(i * 0.37) * 0.9 + (up ? 0.9 : -0.9); a.push(v) }
  return a
}
function sparkGeom(pts, w, h, pad = 4) {
  const min = Math.min(...pts), max = Math.max(...pts), span = (max - min) || 1
  const X = i => (i / (pts.length - 1)) * w
  const Y = v => h - pad - ((v - min) / span) * (h - pad * 2)
  const line = pts.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ')
  return { line, area: `${line} L${w.toFixed(1)} ${h} L0 ${h} Z`, ex: X(pts.length - 1), ey: Y(pts[pts.length - 1]) }
}
function IdxSpark({ series, up, gid, w = 260, h = 68 }) {
  const pts = (Array.isArray(series) && series.length > 2) ? series.map(Number) : synthSpark(up)
  const col = up ? 'var(--up)' : 'var(--down)'
  const g = sparkGeom(pts, w, h)
  return (
    <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ width: '100%', height: h, display: 'block' }} aria-hidden="true">
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor={col} stopOpacity="0.30" /><stop offset="100%" stopColor={col} stopOpacity="0" />
      </linearGradient></defs>
      <path d={g.area} fill={`url(#${gid})`} />
      <path d={g.line} fill="none" stroke={col} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      <circle cx={g.ex} cy={g.ey} r="3" fill={col} />
    </svg>
  )
}
function heatStyle(p) {
  const v = Number(p) || 0
  const a = Math.min(0.62, 0.14 + Math.abs(v) / 2.2 * 0.46)
  return { background: `rgba(${v >= 0 ? '14,156,109' : '214,47,69'}, ${a.toFixed(2)})` }
}
function SentimentDonut({ score, label }) {
  const s = Math.max(0, Math.min(100, Math.round(score)))
  const R = 54, SW = 13, C = 2 * Math.PI * R, gap = 4
  const green = (s / 100) * (C - gap * 2), red = ((100 - s) / 100) * (C - gap * 2)
  return (
    <div style={{ position: 'relative', width: '134px', height: '134px', flexShrink: 0 }}>
      <svg viewBox="0 0 134 134" style={{ width: '100%', height: '100%', transform: 'rotate(-90deg)' }} aria-hidden="true">
        <circle cx="67" cy="67" r={R} fill="none" stroke="var(--bg-gist)" strokeWidth={SW} />
        <circle cx="67" cy="67" r={R} fill="none" stroke="var(--up)" strokeWidth={SW} strokeLinecap="round" strokeDasharray={`${green.toFixed(1)} ${(C - green).toFixed(1)}`} strokeDashoffset={-gap} />
        <circle cx="67" cy="67" r={R} fill="none" stroke="var(--down)" strokeWidth={SW} strokeLinecap="round" strokeDasharray={`${red.toFixed(1)} ${(C - red).toFixed(1)}`} strokeDashoffset={-(green + gap * 2)} />
      </svg>
      <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: '32px', color: 'var(--head-ink)', lineHeight: 1 }}>{s}</div>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '9px', letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-muted)', marginTop: '3px' }}>{label}</div>
        </div>
      </div>
    </div>
  )
}

function MarketsView({ isMobile }) {
  const [j, setJ] = useState(null)
  const [chartItem, setChartItem] = useState(null)   // the index/gold/FX whose live chart is open
  const { quotes: liveQ } = useLiveQuotes()          // live index prices (Yahoo)
  useEffect(() => {
    let ok = true
    fetchMarketData().then(d => { if (ok && d) setJ(d) }).catch(() => {})
    return () => { ok = false }
  }, [])
  const ind = (j && j.indian) || {}
  const us = (j && j.us) || {}
  const indices = [...((ind.indices) || []), ...((us.indices) || [])].map(ix => liveIx(ix, liveQ))
  const cards = (ind.indices || []).slice(0, 3).map(ix => liveIx(ix, liveQ))   // Nifty / Sensex / Bank Nifty, with intraday charts
  const sectors = (ind.sectors) || []
  const verdict = ind.verdict || 'mixed'
  const V = verdict === 'up' ? { c: 'up', a: '▲', l: 'Up day' }
    : verdict === 'down' ? { c: 'dn', a: '▼', l: 'Down day' }
    : { c: 'mixed', a: '◑', l: 'Mixed day' }
  const lead = ind.lead || ind.headline || 'Market summary updates after the next close.'
  const brief = ind.brief || ''
  const watch = ind.watch || ''
  const why = Array.isArray(ind.why) ? ind.why : []
  const narrative = ind.narrative || ''
  const tiles = Array.isArray(ind.tiles) ? ind.tiles : []
  // Market sentiment: prefer a pipeline value, else breadth = share of sectors advancing.
  const upCt = sectors.filter(s => Number(s.pct) >= 0).length
  const senti = ind.sentiment || {}
  const sScore = Number.isFinite(senti.score) ? senti.score : (sectors.length ? Math.round(100 * upCt / sectors.length) : 50)
  const sLabel = senti.label || (sScore >= 60 ? 'Bullish' : sScore <= 40 ? 'Bearish' : 'Neutral')
  const sMood = sScore >= 60 ? 'leaning greed' : sScore <= 40 ? 'leaning fear' : 'balanced'

  return (
    <div>
      <div className="fd2-eyebrow" style={{ marginTop: '8px' }}>Market dashboard · latest close <span className="ln" /></div>

      {/* Index cards with intraday area charts */}
      {cards.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, 1fr)', gap: '12px', marginBottom: '6px' }}>
          {cards.map((m, i) => (
            <div key={i} onClick={() => setChartItem({ key: IX_KEY[m.label] || 'nifty', name: m.label, tag: IX_TAG[m.label] || '', reason: (ind.indexReasons || {})[m.label] })}
              style={{ border: '1px solid var(--border-main)', borderRadius: '14px', padding: '14px 14px 8px', background: 'var(--bg-card)', cursor: 'pointer' }}>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '9.5px', letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>{m.label}</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, fontSize: '23px', letterSpacing: '-0.01em', color: 'var(--head-ink)', marginTop: '4px' }}>{m.value}</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginTop: '2px' }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', color: m.up ? 'var(--up)' : 'var(--down)' }}>{m.pct}</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '9px', letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-faint)' }}>intraday</span>
              </div>
              <div style={{ marginTop: '6px' }}><IdxSpark series={m.spark} up={!!m.up} gid={'spk' + i} /></div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '9px', color: 'var(--accent)', marginTop: '3px' }}>Tap for live chart →</div>
            </div>
          ))}
        </div>
      )}

      <div className="fd2-eyebrow">Gold, commodities &amp; currencies <span className="ln" /></div>
      <div style={{ marginBottom: '6px' }}>
        <GoldFxStrip onOpen={setChartItem} isMobile={isMobile} />
      </div>

      <div className="fd2-eyebrow">Indices <span className="ln" /></div>
      <div>
        {indices.map((m, i) => (
          <div className="fd2-mrow" key={i} onClick={() => setChartItem({ key: IX_KEY[m.label] || 'nifty', name: m.label, tag: IX_TAG[m.label] || '', reason: (ind.indexReasons || {})[m.label] })} style={{ cursor: 'pointer' }}>
            <div className="nm">{m.label}</div>
            <div className="px"><div className="p">{m.value}</div><div className={'c ' + (m.up ? 'fd2-up' : 'fd2-dn')}>{m.pct}</div></div>
          </div>
        ))}
      </div>

      {sectors.length > 0 && (
        <>
          <div className="fd2-eyebrow">Sector heatmap <span className="ln" /></div>
          <div style={{ display: 'grid', gridTemplateColumns: `repeat(${isMobile ? 2 : 4}, 1fr)`, gap: '8px' }}>
            {sectors.map((s, i) => {
              const p = Number(s.pct) || 0
              return (
                <div key={i} style={{ ...heatStyle(p), borderRadius: '10px', padding: '11px 12px' }}>
                  <div style={{ fontSize: '12.5px', fontWeight: 600, color: 'var(--text-primary)' }}>{s.name}</div>
                  <div style={{ fontFamily: 'var(--font-mono)', fontWeight: 600, fontSize: '13.5px', color: p >= 0 ? 'var(--up)' : 'var(--down)', marginTop: '3px' }}>{p >= 0 ? '+' : ''}{p}%</div>
                </div>
              )
            })}
          </div>

          <div className="fd2-eyebrow">Market sentiment <span className="ln" /></div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '20px', padding: '4px 2px 6px', flexWrap: 'wrap' }}>
            <SentimentDonut score={sScore} label={sLabel} />
            <div style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', lineHeight: 1.9 }}>
              <div><span style={{ color: 'var(--up)' }}>■</span> <span style={{ color: 'var(--text-secondary)' }}>Advancing sectors</span></div>
              <div><span style={{ color: 'var(--down)' }}>■</span> <span style={{ color: 'var(--text-secondary)' }}>Declining sectors</span></div>
              <div style={{ marginTop: '6px', color: 'var(--text-muted)' }}>{sScore}% advancing · {sMood}</div>
            </div>
          </div>
        </>
      )}

      <div className="fd2-eyebrow">The verdict <span className="ln" /></div>
      <div className="fd2-verdict">
        <span className={'fd2-vtag ' + V.c}>{V.a} {V.l}</span>
        <h2>{lead}</h2>
        {brief && <p>{brief}</p>}
        {watch && <div className="watch"><span className="w">Watch</span> {watch}</div>}
      </div>

      {why.length > 0 && (
        <>
          <div className="fd2-eyebrow">Why it moved <span className="ln" /></div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
            {why.map((r, i) => (
              <div key={i} style={{ display: 'flex', gap: '11px', alignItems: 'flex-start' }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', fontWeight: 600, color: 'var(--accent)', flexShrink: 0, marginTop: '3px' }}>{i + 1}</span>
                <p style={{ margin: 0, fontSize: '14.5px', lineHeight: 1.55, color: 'var(--text-primary)' }} dangerouslySetInnerHTML={{ __html: highlight(r) }} />
              </div>
            ))}
          </div>
        </>
      )}

      {narrative && (
        <>
          <div className="fd2-eyebrow">The day in full <span className="ln" /></div>
          <div>
            {narrative.split(/\n\n+/).filter(Boolean).map((p, i) => (
              <p key={i} style={{ fontSize: '14px', lineHeight: 1.65, color: 'var(--text-secondary)', margin: '0 0 10px' }} dangerouslySetInnerHTML={{ __html: highlight(p) }} />
            ))}
          </div>
        </>
      )}

      {tiles.length > 0 && (
        <>
          <div className="fd2-eyebrow">The bigger picture <span className="ln" /></div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
            {tiles.map((t, i) => (
              <div key={i} style={{ display: 'flex', gap: '11px' }}>
                <span style={{ fontSize: '17px', flexShrink: 0 }}>{t.icon}</span>
                <div>
                  <b style={{ color: 'var(--text-primary)', fontSize: '13.5px' }}>{t.label}{t.value ? `: ${t.value}` : ''}</b>
                  {t.sub && <span style={{ display: 'block', color: 'var(--text-muted)', fontSize: '12.5px', marginTop: '2px', lineHeight: 1.5 }}>{t.sub}</span>}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="fd2-eyebrow">Sources · where every number comes from <span className="ln" /></div>
      <div style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', lineHeight: 1.8, color: 'var(--text-muted)' }}>
        <div>· <b style={{ color: 'var(--text-secondary)' }}>Index levels &amp; charts</b> (Sensex, Nifty 50, Bank Nifty, S&amp;P 500, Nasdaq, Dow) — Yahoo Finance</div>
        <div>· <b style={{ color: 'var(--text-secondary)' }}>Gold, crude &amp; FX</b> (USD/INR, EUR/INR, Brent) — Yahoo Finance</div>
        <div>· <b style={{ color: 'var(--text-secondary)' }}>Top movers</b> (stock gainers/losers) — Yahoo Finance · NSE</div>
        <div>· <b style={{ color: 'var(--text-secondary)' }}>Sector moves &amp; breadth</b> — NSE sector indices via Yahoo Finance</div>
        <div>· <b style={{ color: 'var(--text-secondary)' }}>FII / DII flows</b> — NSE provisional daily data</div>
        <div>· <b style={{ color: 'var(--text-secondary)' }}>News context</b> — GNews</div>
        <div>· <b style={{ color: 'var(--text-secondary)' }}>Commentary</b> — AI-written (Claude) from the data above; figures are never invented</div>
      </div>
      <div className="fd2-disc">Real market data · as of latest close / live intraday · AI-assisted commentary.</div>

      {chartItem && <IndexChartModal item={chartItem} reason={chartItem.reason} onClose={() => setChartItem(null)} />}
    </div>
  )
}

// ── SectorsView (redesign) ──────────────────────────────────────────────────
// The Sectors tab: the prototype's list of sector cards. Tapping one opens that
// sector's page (its category section, rendered as a hero + scannable stories).
function SectorsView({ onOpenSector, dayOffset = 0, onOlder, onNewer }) {
  return (
    <div>
      {dayOffset > 0 && (
        <div className="fd2-datenav">
          <button className="nb" onClick={onOlder} disabled={dayOffset >= MAX_DAY_OFFSET} aria-label="Previous day">‹ Older</button>
          <span className="d">Viewing {istDayBounds(dayOffset).label}</span>
          <button className="nb" onClick={onNewer} aria-label="Next day">Newer ›</button>
        </div>
      )}
      {BROWSE_GROUPS.map((g, gi) => (
        <div key={g.label}>
          <div className="fd2-eyebrow" style={{ marginTop: gi === 0 && dayOffset === 0 ? '8px' : '18px' }}>{g.label} <span className="ln" /></div>
          {g.items.map(s => (
            <button className="fd2-sectorcard" key={s.id} onClick={() => onOpenSector(s.id)}>
              <span className="em">{s.icon}</span>
              <div><div className="nm">{s.label}</div><div className="sub">Pulse &amp; the latest stories</div></div>
              <span className="ct">›</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  )
}


// ── Yesterday's News Quiz ──────────────────────────────────────────────────────

// ── FinanceWordle ─────────────────────────────────────────────────────────────
function FinanceWordle({ dark, isMobile, addIQ }) {
  const dayIndex = Math.floor(Date.now() / 86400000) % WORDLE_WORDS.length
  const entry    = WORDLE_WORDS[dayIndex]
  const answer   = entry.word
  const todayStr = new Date().toDateString()
  const storeKey = `fd-wordle-${todayStr}`

  const [guesses, setGuesses] = useState([])
  const [current, setCurrent] = useState('')
  const [done, setDone]       = useState(null)      // 'won' | 'lost' | null
  const [news, setNews]       = useState(undefined) // undefined=not fetched, null=none, obj=found

  useEffect(() => {
    const saved = safeParse(safeLS.getItem(storeKey) || 'null', null)
    if (saved && Array.isArray(saved.guesses)) { setGuesses(saved.guesses); setDone(saved.done || null) }
  }, [])

  useEffect(() => {
    if (!done || news !== undefined) return
    ;(async () => {
      try {
        const w = answer.toLowerCase()
        const { data } = await supabase
          .from('processed_articles')
          .select('title, category')
          .or(`title.ilike.%${w}%,simplified_article.ilike.%${w}%`)
          .order('created_at', { ascending: false })
          .limit(1)
        setNews(data && data[0] ? data[0] : null)
      } catch { setNews(null) }
    })()
  }, [done])

  function evaluate(guess) {
    const res = Array(5).fill('absent')
    const ans = answer.split('')
    for (let i = 0; i < 5; i++) if (guess[i] === ans[i]) { res[i] = 'correct'; ans[i] = null }
    for (let i = 0; i < 5; i++) {
      if (res[i] === 'correct') continue
      const j = ans.indexOf(guess[i])
      if (j !== -1) { res[i] = 'present'; ans[j] = null }
    }
    return res
  }

  function submit() {
    if (done || current.length !== 5) return
    const guess   = current.toUpperCase()
    const next    = [...guesses, guess]
    const won     = guess === answer
    const lost    = !won && next.length >= 6
    const newDone = won ? 'won' : lost ? 'lost' : null
    setGuesses(next); setCurrent('')
    if (newDone) setDone(newDone)
    safeLS.setItem(storeKey, JSON.stringify({ guesses: next, done: newDone }))
    if (won && !safeLS.getItem(`fd-wordle-solved-${todayStr}`)) {
      safeLS.setItem(`fd-wordle-solved-${todayStr}`, '1')
      addIQ(10, '+10 IQ! Solved the Wordle 🟩')
    }
  }

  function press(k) {
    if (done) return
    if (k === 'ENTER') return submit()
    if (k === 'BACK')  return setCurrent(c => c.slice(0, -1))
    if (/^[A-Z]$/.test(k) && current.length < 5) setCurrent(c => c + k)
  }

  useEffect(() => {
    function onKey(e) {
      if (e.key === 'Enter') press('ENTER')
      else if (e.key === 'Backspace') press('BACK')
      else if (/^[a-zA-Z]$/.test(e.key)) press(e.key.toUpperCase())
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const rank = { correct: 3, present: 2, absent: 1 }
  const keyStatus = {}
  guesses.forEach(g => {
    const ev = evaluate(g)
    g.split('').forEach((ch, i) => { if ((rank[ev[i]] || 0) > (rank[keyStatus[ch]] || 0)) keyStatus[ch] = ev[i] })
  })

  const COLORS = { correct: '#22A05B', present: 'var(--accent)', absent: dark ? '#3A3028' : '#B8AFA3', empty: 'var(--border-main)' }

  const rows = []
  for (let r = 0; r < 6; r++) {
    const guess = guesses[r]
    const ev    = guess ? evaluate(guess) : null
    const chars = guess ? guess.split('') : (r === guesses.length ? current.padEnd(5).split('') : Array(5).fill(''))
    rows.push(
      <div key={r} style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
        {chars.map((c, i) => {
          const filled = c && c !== ' '
          const bg     = ev ? COLORS[ev[i]] : 'transparent'
          const border = ev ? bg : (filled ? (dark ? '#5A4F3E' : '#9A8E7E') : COLORS.empty)
          return (
            <div key={i} style={{
              width: isMobile ? '46px' : '52px', height: isMobile ? '46px' : '52px',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              borderRadius: '8px', border: `2px solid ${border}`, background: bg,
              fontSize: '22px', fontWeight: '700', textTransform: 'uppercase',
              color: ev ? '#fff' : ('var(--text-primary)'), fontFamily: 'var(--font-display)',
            }}>{filled ? c : ''}</div>
          )
        })}
      </div>
    )
  }

  const KEYS = [['Q','W','E','R','T','Y','U','I','O','P'], ['A','S','D','F','G','H','J','K','L'], ['ENTER','Z','X','C','V','B','N','M','BACK']]

  return (
    <div style={{ borderRadius: '14px', padding: isMobile ? '16px' : '20px', marginTop: '20px',
      border: `1px solid var(--border-main)`, background: 'var(--bg-card)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
        <span style={{ fontSize: '20px' }}>🟩</span>
        <span style={{ fontSize: '15px', fontWeight: '700', color: 'var(--text-primary)', fontFamily: 'var(--font-display)' }}>Finance Wordle</span>
        <span style={{ marginLeft: 'auto', fontSize: '11px', color: 'var(--accent)', fontWeight: '600', fontFamily: 'var(--font-ui)' }}>+10 IQ if solved</span>
      </div>
      <p style={{ margin: '0 0 14px', fontSize: '12px', color: 'var(--text-muted)', fontFamily: 'var(--font-ui)' }}>Guess today’s 5-letter finance word in 6 tries.</p>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '16px' }}>{rows}</div>

      {!done && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {KEYS.map((row, ri) => (
            <div key={ri} style={{ display: 'flex', gap: '5px', justifyContent: 'center' }}>
              {row.map(k => {
                const wide = k === 'ENTER' || k === 'BACK'
                const st   = keyStatus[k]
                return (
                  <button key={k} onClick={() => press(k)} style={{
                    flex: wide ? '1.5' : '1', minWidth: 0, padding: isMobile ? '13px 0' : '15px 0',
                    borderRadius: '6px', border: 'none', cursor: 'pointer',
                    background: st ? COLORS[st] : (dark ? '#2C2822' : '#F0EBE3'),
                    color: st ? '#fff' : ('var(--text-primary)'),
                    fontSize: wide ? '10px' : '14px', fontWeight: '700', fontFamily: 'var(--font-ui)',
                  }}>{k === 'BACK' ? '⌫' : k}</button>
                )
              })}
            </div>
          ))}
        </div>
      )}

      {done && (
        <div style={{ marginTop: '4px', padding: '14px', borderRadius: '10px',
          background: dark ? 'rgba(91,134,255,0.08)' : 'rgba(91,134,255,0.1)',
          borderLeft: `3px solid ${done === 'won' ? COLORS.correct : 'var(--accent)'}` }}>
          <p style={{ margin: '0 0 8px', fontSize: '14px', fontWeight: '700', color: done === 'won' ? COLORS.correct : ('var(--text-primary)'), fontFamily: 'var(--font-display)' }}>
            {done === 'won' ? 'Solved it! 🎉 +10 IQ' : `The word was ${answer}`}
          </p>
          <p style={{ margin: '0 0 6px', fontSize: '14px', lineHeight: 1.5, color: 'var(--text-primary)', fontFamily: 'var(--font-ui)' }}>
            <b style={{ color: 'var(--accent)' }}>{answer}</b> — {entry.def}
          </p>
          <p style={{ margin: '0 0 6px', fontSize: '13px', lineHeight: 1.5, color: dark ? '#9A8E7E' : '#6B5E4E', fontFamily: 'var(--font-ui)' }}>
            <b>Example:</b> {entry.ex}
          </p>
          <p style={{ margin: 0, fontSize: '13px', lineHeight: 1.5, color: dark ? '#9A8E7E' : '#6B5E4E', fontFamily: 'var(--font-ui)' }}>
            <b>In the news:</b> {news === undefined ? 'Looking for a related story…' : news ? `“${news.title}”` : 'Commonly appears in market and policy news — watch for it.'}
          </p>
          <p style={{ margin: '10px 0 0', fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-ui)' }}>Come back tomorrow for a new word!</p>
        </div>
      )}
    </div>
  )
}


function YesterdayQuiz({ dark, isMobile, addIQ, earnedBadges, awardBadge }) {
  const [quiz, setQuiz]       = useState([])
  const [answers, setAnswers] = useState({})
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const todayStr = new Date().toDateString()
    const saved = safeLS.getItem(`fd-yquiz-${todayStr}`)
    if (saved) { const parsed = safeParse(saved, null); if (parsed) setAnswers(parsed) }
    fetchYesterdayQuiz()
  }, [])

  async function fetchYesterdayQuiz() {
    setLoading(true)
    try {
      // Medium-difficulty questions generated daily from the news by the
      // pipeline (generate_quiz.py -> public/daily-quiz.json).
      const res  = await fetch('/daily-quiz.json', { cache: 'no-store' })
      const data = await res.json()
      setQuiz(Array.isArray(data.questions) ? data.questions.slice(0, 5) : [])
    } catch (e) { console.error('Quiz load failed', e) }
    setLoading(false)
  }

  function handleAnswer(qIdx, optIdx) {
    if (answers[qIdx] !== undefined) return
    const todayStr = new Date().toDateString()
    const updated  = { ...answers, [qIdx]: optIdx }
    setAnswers(updated)
    safeLS.setItem(`fd-yquiz-${todayStr}`, JSON.stringify(updated))
    const correct = optIdx === quiz[qIdx]?.answer
    addIQ(correct ? 10 : 0, correct ? '+10 IQ! Correct! 🎉' : null)
    const totalQuizzes = parseInt(safeLS.getItem('fd-total-quizzes') || '0') + 1
    safeLS.setItem('fd-total-quizzes', totalQuizzes)
    if (totalQuizzes >= 10) awardBadge('quiz10', earnedBadges)
  }

  if (loading) return (
    <div style={{ borderRadius: '14px', padding: '20px', textAlign: 'center', marginTop: '32px',
      border: `1px solid var(--border-main)`, background: 'var(--bg-card)' }}>
      <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-muted)', fontFamily: 'var(--font-ui)' }}>Loading quiz...</p>
    </div>
  )

  if (!quiz.length) return null

  const totalAnswered = Object.keys(answers).length
  const totalCorrect  = Object.entries(answers).filter(([qi, ai]) => parseInt(ai) === quiz[parseInt(qi)]?.answer).length

  return (
    <div style={{ marginTop: '32px', borderRadius: '16px', overflow: 'hidden',
      border: `1px solid var(--border-main)`, background: 'var(--bg-card)' }}>
      <div style={{ padding: '14px 18px', background: dark ? '#1e1a14' : '#1A1410',
        display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span style={{ fontSize: '18px' }}>📋</span>
          <div>
            <div style={{ fontSize: '11px', fontWeight: '700', color: 'var(--accent)', letterSpacing: '0.1em', fontFamily: 'var(--font-ui)' }}>DAILY FINANCE QUIZ</div>
            <div style={{ fontSize: '10px', color: '#6B6055', fontFamily: 'var(--font-ui)', marginTop: '2px' }}>5 finance questions · +10 IQ per correct answer</div>
          </div>
        </div>
        {totalAnswered > 0 && (
          <span style={{ fontSize: '12px', fontWeight: '700', fontFamily: 'var(--font-ui)',
            color: totalCorrect === totalAnswered ? 'var(--up)' : 'var(--accent)',
            background: dark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
            padding: '3px 10px', borderRadius: '20px' }}>
            {totalCorrect}/{totalAnswered} ✓
          </span>
        )}
      </div>
      <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
        {quiz.map((q, qi) => {
          const answered = answers[qi] !== undefined
          const selected = parseInt(answers[qi])
          const correct  = answered && selected === q.answer
          return (
            <div key={qi} style={{ borderRadius: '12px', overflow: 'hidden',
              border: `1px solid ${answered ? (correct ? 'rgba(22,163,74,0.25)' : 'rgba(239,68,68,0.2)') : ('var(--border-main)')}` }}>
              <div style={{ padding: '10px 14px', background: 'var(--bg-gist)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <span style={{ fontSize: '10px', fontWeight: '700', color: 'var(--accent)', fontFamily: 'var(--font-ui)', background: dark ? 'rgba(91,134,255,0.1)' : 'rgba(91,134,255,0.12)', padding: '1px 7px', borderRadius: '20px' }}>Q{qi + 1}</span>
                </div>
                <p style={{ margin: 0, fontSize: isMobile ? '13px' : '14px', fontWeight: '700', color: 'var(--text-primary)', fontFamily: 'var(--font-display)' }}>{q.q}</p>
              </div>
              <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {q.options.map((opt, oi) => {
                  let bg = 'transparent', border = 'var(--border-main)', color = 'var(--text-secondary)', icon = null
                  if (answered) {
                    if (oi === q.answer)                  { bg = 'rgba(22,163,74,0.1)';  border = 'var(--up)'; color = 'var(--up)'; icon = '✓' }
                    else if (oi === selected && !correct) { bg = 'rgba(239,68,68,0.08)'; border = 'var(--down)'; color = 'var(--down)'; icon = '✗' }
                  }
                  return (
                    <button key={oi} onClick={() => handleAnswer(qi, oi)} style={{
                      display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
                      padding: '9px 12px', borderRadius: '8px', border: `1px solid ${border}`,
                      background: bg, color, cursor: answered ? 'default' : 'pointer',
                      fontFamily: 'var(--font-ui)', fontSize: '12px',
                      fontWeight: oi === q.answer && answered ? '600' : '400',
                      textAlign: 'left', transition: 'all 0.15s', gap: '8px',
                    }}>
                      <span style={{ flex: 1, lineHeight: 1.5 }}>{opt}</span>
                      {icon && <span style={{ fontWeight: '700', flexShrink: 0 }}>{icon}</span>}
                    </button>
                  )
                })}
                {answered && q.explain && (
                  <p style={{ margin: '4px 2px 0', fontSize: '11px', lineHeight: 1.5, color: dark ? '#9A8E7E' : '#6B5E4E', fontFamily: 'var(--font-ui)' }}>
                    <b style={{ color: 'var(--accent)' }}>Why:</b> {q.explain}
                  </p>
                )}
              </div>
            </div>
          )
        })}
        {totalAnswered === quiz.length && (
          <div style={{ padding: '12px 16px', borderRadius: '10px', textAlign: 'center',
            background: totalCorrect >= 3 ? 'rgba(22,163,74,0.08)' : 'rgba(91,134,255,0.08)',
            border: `1px solid ${totalCorrect >= 3 ? 'rgba(22,163,74,0.2)' : 'rgba(91,134,255,0.2)'}` }}>
            <p style={{ margin: 0, fontSize: '14px', fontWeight: '700', fontFamily: 'var(--font-display)', color: totalCorrect >= 3 ? 'var(--up)' : 'var(--accent)' }}>
              {totalCorrect >= 3 ? '🎉' : '📖'} {totalCorrect}/{quiz.length} correct · +{totalCorrect * 10} IQ earned
            </p>
            <p style={{ margin: '4px 0 0', fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-ui)' }}>
              {totalCorrect < quiz.length ? "Come back tomorrow for 5 new finance questions!" : "Excellent! Your finance fundamentals are sharp."}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}


// ── Main component ────────────────────────────────────────────────────────────
export default function Home() {
  const [articles, setArticles]           = useState([])
  const [loading, setLoading]             = useState(true)
  const [activeSection, setActiveSection] = useState('headlines')
  const [dayOffset, setDayOffset] = useState(0)  // 0 = today; up to MAX_DAY_OFFSET back
  const [reviewMode, setReviewMode] = useState('week')  // 'week' | 'month' for the In-review view
  const [currentIndex, setCurrentIndex]   = useState(0)
  const [fetchError, setFetchError]       = useState(null)
  const [dark, setDark]                   = useState(false)  // Light default (matches the editorial prototype)
  const [isMobile, setIsMobile]           = useState(false)
  const [sectionCounts, setSectionCounts] = useState({})
  const [overlay, setOverlay]             = useState(null)
  const [indices, setIndices]             = useState({
    sensex: { price: null, change: null, pct: null },
    nifty:  { price: null, change: null, pct: null },
  })
  const [streak, setStreak]             = useState(0)
  const [iqScore, setIqScore]           = useState(0)
  const [earnedBadges, setEarnedBadges] = useState([])
  const [prediction, setPrediction]     = useState(null)
  const [predCorrect, setPredCorrect]   = useState(null)
  const [predStats, setPredStats]       = useState({ count: 0, acc: 0 })  // rolling prediction accuracy for the rank gate
  const [showRanks, setShowRanks]       = useState(false)  // the "how ranks work" panel
  const [showPointPop, setShowPointPop] = useState(null)
  const [navShrunk, setNavShrunk] = useState(false)
  const [navHovered, setNavHovered] = useState(false)

  const { user } = useAuth()
  useVisitorTracking()   // records a unique visitor per day for weekly-unique stats
  const isPro   = true
  const isBasic = true
  const isFree  = false

  const activeTab   = getActiveMobileTab(activeSection)
  const afterClose  = isAfterMarketClose()
  const weekend     = isWeekend()
  const predictOpen = isPredictionOpen()
  const isPortfolio = activeSection === 'portfolio'

  useEffect(() => {
    const todayStr   = new Date().toDateString()
    const lastVisit  = safeLS.getItem('fd-last-visit')
    const currStreak = parseInt(safeLS.getItem('fd-streak') || '0')
    if (lastVisit === todayStr) {
      setStreak(currStreak)
    } else {
      const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1)
      const isConsec  = lastVisit === yesterday.toDateString()
      const newStreak = isConsec ? currStreak + 1 : 1
      safeLS.setItem('fd-streak', newStreak)
      safeLS.setItem('fd-last-visit', todayStr)
      setStreak(newStreak)
    }
    // One-time points reset for all users when POINTS_VERSION changes.
    if (safeLS.getItem('fd-points-version') !== POINTS_VERSION) {
      safeLS.setItem('fd-iq', '0')
      safeLS.setItem('fd-pred-streak', '0')
      safeLS.setItem('fd-points-version', POINTS_VERSION)
    }
    const savedIQ     = parseInt(safeLS.getItem('fd-iq') || '0')
    const savedBadges = safeParse(safeLS.getItem('fd-badges') || '[]', [])
    const savedPred   = safeLS.getItem(`fd-pred-${todayStr}`)
    setIqScore(savedIQ)
    setEarnedBadges(savedBadges)
    if (savedPred) setPrediction(savedPred)
    // Load rolling prediction accuracy for the rank gate.
    const predLog = safeParse(safeLS.getItem('fd-pred-log') || '[]', [])
    setPredStats({ count: predLog.length, acc: predLog.length ? predLog.reduce((a, b) => a + b, 0) / predLog.length : 0 })
    const ist = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
    if (ist.getHours() < 9) awardBadge('earlybird', savedBadges)

    // Ping last_seen for re-engagement tracking
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready.then(reg => {
        reg.pushManager?.getSubscription().then(sub => {
          if (sub) {
            fetch('/api/push-subscribe', {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ endpoint: sub.endpoint })
            }).catch(() => {})
          }
        })
      }).catch(() => {})
    }
  }, [])

  // Settle the daily prediction once the market has closed. Resilient: reads the
  // Nifty close from the authoritative daily market-data.json (with the live feed
  // as a fallback), and if neither is ready it simply retries on the next render/
  // visit — so a correct call reliably pays out even when /api/indices is flaky.
  useEffect(() => {
    if (!prediction || predCorrect !== null || !afterClose) return
    const todayStr   = new Date().toDateString()
    const settledKey = `fd-pred-settled-${todayStr}`
    // Already settled earlier today → reflect the stored result, never re-award.
    const prior = safeLS.getItem(settledKey)
    if (prior) { setPredCorrect(prior === 'correct'); return }

    let cancelled = false
    const toIst   = (d) => new Date(new Date(d).toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }))
    const istDay  = (d) => toIst(d).toDateString()
    const istMins = (d) => toIst(d).getHours() * 60 + toIst(d).getMinutes()
    const istToday = istDay(Date.now())

    ;(async () => {
      let niftyUp = null      // final answer
      let mdNifty = null      // today's market-data snapshot direction (may be intraday)
      let mdPostClose = false // true only if that snapshot was taken at/after 15:30
      try {
        const d = await fetchMarketData()
        const upd = d?.indian?.updated_at || d?.updated_at
        if (upd && istDay(upd) === istToday) {
          const n = (d?.indian?.indices || []).find(x => /nifty\s*50/i.test(x.label || ''))
          if (n && typeof n.up === 'boolean') mdNifty = n.up
          else if (n && n.pct != null) mdNifty = parseFloat(String(n.pct).replace(/[^0-9.\-]/g, '')) >= 0
          else if (d?.indian?.verdict === 'up' || d?.indian?.verdict === 'down') mdNifty = d.indian.verdict === 'up'
          mdPostClose = istMins(upd) >= 930
        }
      } catch {}
      // Priority: (1) today's market-data taken AFTER close = authoritative close;
      // (2) the live indices feed (the actual close value, when it loads);
      // (3) today's intraday market-data snapshot as a last resort.
      if (mdPostClose && mdNifty !== null) niftyUp = mdNifty
      if (niftyUp === null && indices.nifty?.pct != null) niftyUp = parseFloat(indices.nifty.pct) >= 0
      if (niftyUp === null && mdNifty !== null) niftyUp = mdNifty
      // Nothing resolved yet → leave unsettled; a later visit/render will retry.
      if (cancelled || niftyUp === null) return
      if (safeLS.getItem(settledKey)) return   // won a race with another tab/render

      const correct = (prediction === 'up' && niftyUp) || (prediction === 'down' && !niftyUp)
      safeLS.setItem(settledKey, correct ? 'correct' : 'wrong')
      setPredCorrect(correct)
      // Record the outcome in a rolling window (last 20) for the accuracy gate.
      try {
        const log = JSON.parse(safeLS.getItem('fd-pred-log') || '[]')
        log.push(correct ? 1 : 0)
        const last = log.slice(-20)
        safeLS.setItem('fd-pred-log', JSON.stringify(last))
        setPredStats({ count: last.length, acc: last.length ? last.reduce((a, b) => a + b, 0) / last.length : 0 })
      } catch {}
      if (correct) {
        addIQ(PREDICTION_POINTS, `+${PREDICTION_POINTS} IQ! Correct prediction 🎯`)
        const predStreak = parseInt(safeLS.getItem('fd-pred-streak') || '0') + 1
        safeLS.setItem('fd-pred-streak', predStreak)
        if (predStreak >= 3) awardBadge('predict3', earnedBadges)
        if (predStreak % 7 === 0) addIQ(STREAK_BONUS, `🔥 7-day streak! +${STREAK_BONUS} bonus IQ`)
      } else {
        safeLS.setItem('fd-pred-streak', '0')
        addIQ(-WRONG_PENALTY, `−${WRONG_PENALTY} IQ — wrong call`)
      }
    })()
    return () => { cancelled = true }
  }, [indices, afterClose, prediction, predCorrect])

  useEffect(() => {
    if (streak >= 7)  awardBadge('streak7',  earnedBadges)
    if (streak >= 30) awardBadge('streak30', earnedBadges)
  }, [streak])

  function addIQ(points, msg) {
    setIqScore(prev => {
      const newScore = Math.max(0, prev + points)
      safeLS.setItem('fd-iq', newScore)
      if (newScore >= 500 && prev < 500) awardBadge('iq500', earnedBadges)
      return newScore
    })
    if (msg) { setShowPointPop(msg); setTimeout(() => setShowPointPop(null), 2500) }
  }

  function awardBadge(id, existing = earnedBadges) {
    if (existing.includes(id)) return
    const updated = [...existing, id]
    setEarnedBadges(updated)
    safeLS.setItem('fd-badges', JSON.stringify(updated))
  }

  function handlePrediction(dir) {
    if (prediction || !isPredictionOpen()) return
    const todayStr = new Date().toDateString()
    setPrediction(dir)
    safeLS.setItem(`fd-pred-${todayStr}`, dir)
  }

  function trackArticleRead() {
    const total = parseInt(safeLS.getItem('fd-articles-read') || '0') + 1
    safeLS.setItem('fd-articles-read', total)
    // Reading no longer awards Finance IQ — points come from predictions and quizzes.
    if (total >= 50) awardBadge('articles50', earnedBadges)
  }

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768)
    check()
    window.addEventListener('resize', check)
    return () => window.removeEventListener('resize', check)
  }, [])

  useEffect(() => {
    let lastY = 0
    const onScroll = () => {
      const y = window.scrollY
      if (y > lastY && y > 60) setNavShrunk(true)
      else if (y < lastY) setNavShrunk(false)
      lastY = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
  }, [dark])

  useEffect(() => {
    const saved = safeLS.getItem('fd-theme')
    if (saved === 'dark') setDark(true)
  }, [])

  const toggleTheme = () => {
    setDark(d => { safeLS.setItem('fd-theme', !d ? 'dark' : 'light'); return !d })
  }

  useEffect(() => {
    async function fetchCounts() {
      try {
        const { data } = await supabase.from('processed_articles').select('category, is_headline')
        if (!data) return
        const counts = {}
        data.forEach(row => {
          if (row.category) {
            counts[row.category] = (counts[row.category] || 0) + 1
          }
        })
        counts['headlines'] = Math.min(data.length, 25)
        setSectionCounts(counts)
      } catch (e) { console.error('Count fetch failed', e) }
    }
    fetchCounts()
  }, [])

  // Re-fetch whenever the section OR the browsed day changes — so the brief and
  // sector pages both reflect the day you're viewing.
  useEffect(() => { if (!isPortfolio) fetchArticles(activeSection) }, [activeSection, dayOffset])

  useEffect(() => {
    async function fetchIndices() {
      try {
        const res  = await fetch('/api/indices')
        const data = await res.json()
        setIndices(data)
      } catch (e) { console.error('Index fetch failed', e) }
    }
    fetchIndices()
    const interval = setInterval(fetchIndices, isMarketOpen() ? 5000 : 60000)
    return () => clearInterval(interval)
  }, [])

  async function fetchArticles(section) {
    setLoading(true)
    setCurrentIndex(0)
    setFetchError(null)

    try {
      if (section === 'headlines') {
        const { start, end } = istDayBounds(dayOffset)
        let { data, error } = await Promise.race([
          supabase
            .from('processed_articles')
            .select('*')
            .gte('created_at', start)
            .lt('created_at', end)
            .order('created_at', { ascending: false })
            .limit(300),
          new Promise((_, rej) => setTimeout(() => rej(new Error('Request timed out — check your connection and retry.')), 15000)),
        ])

        if (error) throw error

        // Front page should never be blank: before today's 8:30 AM run lands (or
        // on a quiet day), fall back to the most recent stories available.
        if (dayOffset === 0 && (!data || data.length === 0)) {
          const fb = await Promise.race([
            supabase.from('processed_articles').select('*')
              .order('created_at', { ascending: false }).limit(300),
            new Promise((_, rej) => setTimeout(() => rej(new Error('Request timed out — check your connection and retry.')), 15000)),
          ])
          if (fb.error) throw fb.error
          data = fb.data
        }

        const categoryLimits = {
          'indian-markets': 3,
          'us-markets': 2,
          'global-economy': 2,
          'macro-policy': 2,
          'banking-finance': 2,
          'investment-banking': 2,
          'technology-it': 2,
          'pharma-health': 2,
          'auto-ev': 2,
          'energy-oil': 2,
          'metals-mining': 1,
          'renewables': 1,
          'real-estate': 1,
          'infrastructure': 1,
          'fmcg-consumer': 1,
          'telecom-media': 1,
          'crypto': 1,
        }

        const grouped = {}
        ;(data || []).forEach(article => {
          if (!article.category) return
          if (!grouped[article.category]) grouped[article.category] = []
          grouped[article.category].push(article)
        })

        let briefing = []
        Object.entries(categoryLimits).forEach(([category, limit]) => {
          if (grouped[category]) briefing.push(...grouped[category].slice(0, limit))
        })

        if (briefing.length < 25) {
          const usedIds = new Set(briefing.map(a => a.id))
          const remaining = (data || []).filter(article => !usedIds.has(article.id))
          briefing.push(...remaining.slice(0, 25 - briefing.length))
        }

        briefing = briefing
          .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
          .slice(0, 25)

        setArticles(briefing)

      } else {
        // "Investment Banking" is a combined view: it also pulls in
        // banking-finance articles so the section stays full.
        const isCombinedIB = section === 'investment-banking'
        let q = supabase.from('processed_articles').select('*')
        q = isCombinedIB
          ? q.in('category', ['investment-banking', 'banking-finance'])
          : q.eq('category', section)
        // On a past day, scope the sector to that day's stories so you can read
        // each sector's news for the day you're browsing. On "today" (offset 0),
        // show the latest so a section is never needlessly empty.
        if (dayOffset > 0) {
          const { start, end } = istDayBounds(dayOffset)
          q = q.gte('created_at', start).lt('created_at', end)
        }
        const { data, error } = await Promise.race([
          q.order('created_at', { ascending: false }).limit(isCombinedIB ? 24 : 12),
          new Promise((_, rej) => setTimeout(() => rej(new Error('Request timed out — check your connection and retry.')), 15000)),
        ])

        if (error) throw error
        setArticles(data || [])
      }

    } catch (e) {
      setFetchError(e.message)
      setArticles([])
    } finally {
      setLoading(false)
    }
  }

  function handleSectionClick(id) {
    if (id === 'headlines') setDayOffset(0)  // Tapping "Today" always returns to today
    setActiveSection(id)
    setOverlay(null)
  }

  function handleTabClick(tabId) {
    setNavShrunk(false)
    if (tabId === 'top')            handleSectionClick('headlines')
    else if (tabId === 'portfolio') handleSectionClick('portfolio')
    else if (tabId === 'quiz')      handleSectionClick('quiz')
    else setOverlay(overlay === tabId ? null : tabId)
  }

  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  })
  const activeSectionLabel = ALL_SECTIONS.find(s => s.id === activeSection)?.label || ''
  const secMeta = BROWSE_META[activeSection]
  // Which of the 3 bottom-nav tabs is active (sector detail keeps Sectors lit).
  const navTab = activeSection === 'headlines' ? 'headlines'
    : activeSection === 'markets' ? 'markets'
    : (activeSection === 'sectors' || BROWSE_META[activeSection]) ? 'sectors'
    : ''
  const rank = getIQLevel(iqScore, predStats.acc, predStats.count)
  const rankIdx  = RANKS.findIndex(r => r.title === rank.title)
  const nextRank = RANKS[rankIdx + 1] || null
  const gateOK   = predStats.count >= GATE_MIN_CALLS && predStats.acc >= GATE_MIN_ACC
  const accPct   = Math.round((predStats.acc || 0) * 100)
  const toNext   = nextRank ? Math.max(0, nextRank.min - iqScore) : 0
  const nextPct  = nextRank ? Math.min(100, Math.max(0, ((iqScore - rank.min) / (nextRank.min - rank.min)) * 100)) : 100

  const headerH = isMobile ? 72 : 64

  const BadgeWall = ({ compact = false }) => (
    <div style={{ marginBottom: compact ? '8px' : '0' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
        {ALL_BADGES.map(b => {
          const earned = earnedBadges.includes(b.id)
          return (
            <div key={b.id} title={`${b.name}: ${b.desc}`} style={{
              width: '32px', height: '32px', borderRadius: '8px',
              display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16px',
              background: earned ? (dark ? 'rgba(91,134,255,0.15)' : 'rgba(91,134,255,0.12)') : (dark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.04)'),
              border: `1px solid ${earned ? 'rgba(91,134,255,0.3)' : ('var(--border-main)')}`,
              filter: earned ? 'none' : 'grayscale(1) opacity(0.3)', cursor: 'help',
            }}>{b.emoji}</div>
          )
        })}
      </div>
    </div>
  )

  const SkeletonCard = () => (
    <div style={{ background: 'var(--bg-card)', borderRadius: '18px', border: '1px solid var(--border-main)', overflow: 'hidden', padding: '24px' }}>
      <div className="skeleton" style={{ height: '180px', marginBottom: '20px', borderRadius: '12px' }} />
      <div className="skeleton" style={{ height: '18px', width: '85%', marginBottom: '10px' }} />
      <div className="skeleton" style={{ height: '18px', width: '70%', marginBottom: '20px' }} />
      <div className="skeleton" style={{ height: '60px', borderRadius: '10px' }} />
    </div>
  )

  const NAV_BAR_H = 62

  return (
    <div style={{ background: 'var(--bg-page)', minHeight: '100vh', fontFamily: 'var(--font-ui)' }}>

      <InstallBanner dark={dark} />
      <WhatsAppCommunityModal />

      {showPointPop && (
        <div style={{
          position: 'fixed', top: '80px', left: '50%', transform: 'translateX(-50%)',
          background: 'var(--accent)', color: '#1A1410', padding: '8px 18px',
          borderRadius: '20px', fontSize: '13px', fontWeight: '700',
          fontFamily: 'var(--font-ui)', zIndex: 999,
          animation: 'fadeInUp 0.3s ease, fadeOut 0.3s ease 2.2s forwards',
          boxShadow: '0 4px 20px rgba(91,134,255,0.4)',
        }}>
          {showPointPop}
        </div>
      )}

      {overlay && (
        <div onClick={() => setOverlay(null)} style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.4)',
          zIndex: 38, backdropFilter: 'blur(2px)',
        }} />
      )}

      {/* ── Header ── */}
      <header style={{
        position: 'fixed', top: 0, left: 0, right: 0,
        background: 'var(--bg-header)', boxShadow: 'var(--shadow-header)',
        zIndex: 20,
      }}>
        <div style={{ height: '3px', background: 'linear-gradient(90deg, var(--accent), var(--accent-dark), var(--accent))' }} />
        <div style={{ padding: isMobile ? '10px 16px' : '12px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
          <div>
            <h1 style={{ fontSize: isMobile ? '20px' : '23px', fontWeight: '700', color: 'var(--head-ink)', margin: '0', letterSpacing: '-0.01em', fontFamily: 'var(--font-display)', lineHeight: 1.1 }}>
              Finance<span style={{ color: 'var(--accent)' }}>Digest</span>
            </h1>
          </div>
          {!isMobile && (
            <nav style={{ display: 'flex', gap: '2px', marginLeft: '18px', flex: 1 }}>
              {[
                { id: 'headlines', label: 'Home' },
                { id: 'markets', label: 'Markets' },
                { id: 'discover', label: 'News' },
                { id: 'review', label: 'In Review' },
              ].map(t => {
                const on = (t.id === 'review' || t.id === 'discover') ? activeSection === t.id : navTab === t.id
                return (
                  <button key={t.id} onClick={() => handleSectionClick(t.id)}
                    style={{ border: 'none', background: on ? 'var(--accent-light)' : 'transparent', color: on ? 'var(--accent)' : 'var(--text-secondary)', fontFamily: 'var(--font-ui)', fontWeight: 600, fontSize: '14px', padding: '7px 12px', borderRadius: '9px', cursor: 'pointer' }}>{t.label}</button>
                )
              })}
              <a href="/leaderboard" style={{ border: 'none', background: 'transparent', color: 'var(--text-secondary)', fontFamily: 'var(--font-ui)', fontWeight: 600, fontSize: '14px', padding: '7px 12px', borderRadius: '9px', cursor: 'pointer', textDecoration: 'none' }}>Leaderboard</a>
            </nav>
          )}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <WhatsAppButton />
            <ThemeToggle dark={dark} onToggle={toggleTheme} />
            <AccountButton dark={dark} user={user} />
          </div>
        </div>
      </header>

      {/* ── Bottom tab bar — mobile only (desktop uses the header top-nav) ── */}
      {isMobile && (
      <nav className="fd2-tabs">
        {[
          { id: 'headlines', label: 'Today',    d: 'M3 10.5 12 4l9 6.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z' },
          { id: 'markets',   label: 'Markets',  d: 'M4 19V5M4 15l5-5 4 3 7-8' },
          { id: 'discover',  label: 'News', d: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM15.5 8.5l-2 5-5 2 2-5z' },
          { id: 'review',    label: 'Review',   d: 'M7 3v3M17 3v3M4 8h16M5 6h14v14H5zM8 12h3M8 16h6' },
        ].map(t => {
          const on = (t.id === 'review' || t.id === 'discover') ? activeSection === t.id : navTab === t.id
          return (
            <button key={t.id} className={'fd2-tab' + (on ? ' on' : '')} onClick={() => handleSectionClick(t.id)}>
              <svg viewBox="0 0 24 24"><path d={t.d} /></svg>
              <span>{t.label}</span>
            </button>
          )
        })}
      </nav>
      )}

      {/* ── Overlays ── */}
      {overlay === 'markets' && (
        <div style={{
          position: 'fixed',
          bottom: isMobile ? '96px' : '104px',
          left: '50%', transform: 'translateX(-50%)',
          width: isMobile ? 'calc(100% - 32px)' : '420px',
          maxWidth: '420px',
          background: 'var(--bg-card)',
          borderRadius: '20px',
          padding: '16px',
          zIndex: 39,
          boxShadow: '0 -8px 32px rgba(0,0,0,0.15)',
          border: `1px solid var(--border-main)`,
          animation: 'slideUp 0.25s ease',
        }}>
          <div style={{ width: '36px', height: '3px', background: dark ? '#3A3028' : '#EDE8E0', borderRadius: '2px', margin: '0 auto 16px' }} />
          <p style={{ fontSize: '11px', fontWeight: '700', letterSpacing: '0.1em', color: 'var(--text-muted)', margin: '0 0 12px', fontFamily: 'var(--font-ui)' }}>MARKETS</p>
          {MARKETS_SECTIONS.map(s => (
            <button key={s.id} onClick={() => handleSectionClick(s.id)} style={{ display: 'flex', alignItems: 'center', gap: '12px', width: '100%', padding: '13px 14px', marginBottom: '4px', borderRadius: '12px', border: 'none', cursor: 'pointer', background: activeSection === s.id ? (dark ? 'rgba(91,134,255,0.12)' : 'rgba(30,80,229,0.08)') : (dark ? 'rgba(255,255,255,0.03)' : '#FAFAF8'), textAlign: 'left' }}>
              <span style={{ fontSize: '22px' }}>{s.icon}</span>
              <span style={{ fontSize: '15px', fontWeight: activeSection === s.id ? '600' : '400', color: activeSection === s.id ? 'var(--accent)' : ('var(--text-primary)'), fontFamily: 'var(--font-ui)' }}>{s.label}</span>
              {sectionCounts[s.id] > 0 && <span style={{ marginLeft: 'auto', fontSize: '11px', fontWeight: '600', color: 'var(--accent)', fontFamily: 'var(--font-ui)' }}>{sectionCounts[s.id]}</span>}
            </button>
          ))}
          <p style={{ fontSize: '11px', fontWeight: '700', letterSpacing: '0.1em', color: 'var(--text-muted)', margin: '12px 0 8px', fontFamily: 'var(--font-ui)' }}>FINANCE & POLICY</p>
          {[{ id: 'macro-policy', label: 'Macro, Tax & Budget', icon: '🏛️' }, { id: 'investment-banking', label: 'Investment Banking', icon: '💼' }].map(s => (
            <button key={s.id} onClick={() => handleSectionClick(s.id)} style={{ display: 'flex', alignItems: 'center', gap: '12px', width: '100%', padding: '13px 14px', marginBottom: '4px', borderRadius: '12px', border: 'none', cursor: 'pointer', background: activeSection === s.id ? (dark ? 'rgba(91,134,255,0.12)' : 'rgba(30,80,229,0.08)') : (dark ? 'rgba(255,255,255,0.03)' : '#FAFAF8'), textAlign: 'left' }}>
              <span style={{ fontSize: '22px' }}>{s.icon}</span>
              <span style={{ fontSize: '15px', fontWeight: activeSection === s.id ? '600' : '400', color: activeSection === s.id ? 'var(--accent)' : ('var(--text-primary)'), fontFamily: 'var(--font-ui)' }}>{s.label}</span>
            </button>
          ))}
        </div>
      )}

      {overlay === 'sectors' && (
        <div style={{
          position: 'fixed',
          bottom: isMobile ? '96px' : '104px',
          left: '50%', transform: 'translateX(-50%)',
          width: isMobile ? 'calc(100% - 32px)' : '420px',
          maxWidth: '420px',
          background: 'var(--bg-card)',
          borderRadius: '20px',
          padding: '16px',
          zIndex: 39,
          boxShadow: '0 -8px 32px rgba(0,0,0,0.15)',
          border: `1px solid var(--border-main)`,
          animation: 'slideUp 0.25s ease',
        }}>
          <div style={{ width: '36px', height: '3px', background: dark ? '#3A3028' : '#EDE8E0', borderRadius: '2px', margin: '0 auto 16px' }} />
          <p style={{ fontSize: '11px', fontWeight: '700', letterSpacing: '0.1em', color: 'var(--text-muted)', margin: '0 0 14px', fontFamily: 'var(--font-ui)' }}>SECTORS</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '8px' }}>
            {SECTORS_SECTIONS.map(s => (
              <button key={s.id} onClick={() => handleSectionClick(s.id)} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '5px', padding: '12px 4px', borderRadius: '12px', border: 'none', cursor: 'pointer', background: activeSection === s.id ? (dark ? 'rgba(91,134,255,0.15)' : 'rgba(30,80,229,0.10)') : ('var(--bg-gist)'), transition: 'background 0.15s' }}>
                <span style={{ fontSize: '24px' }}>{s.icon}</span>
                <span style={{ fontSize: '9px', fontWeight: activeSection === s.id ? '700' : '500', color: activeSection === s.id ? 'var(--accent)' : (dark ? '#9A8E7E' : '#6B5E4E'), fontFamily: 'var(--font-ui)', textAlign: 'center', lineHeight: 1.2 }}>{s.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ── Ranks panel ── */}
      {showRanks && (
        <>
          <div onClick={() => setShowRanks(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', zIndex: 60, backdropFilter: 'blur(2px)' }} />
          <div style={{ position: 'fixed', zIndex: 61, top: '50%', left: '50%', transform: 'translate(-50%,-50%)', width: 'min(440px, calc(100% - 24px))', maxHeight: '86vh', overflowY: 'auto', background: 'var(--bg-card)', border: '1px solid var(--border-main)', borderRadius: '20px', padding: '18px', boxShadow: '0 24px 70px rgba(0,0,0,0.35)', fontFamily: 'var(--font-ui)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent)' }}>Your rank</span>
              <button onClick={() => setShowRanks(false)} aria-label="Close" style={{ width: '30px', height: '30px', borderRadius: '9px', border: '1px solid var(--border-main)', background: 'var(--bg-page)', color: 'var(--text-secondary)', cursor: 'pointer', fontSize: '14px', display: 'grid', placeItems: 'center' }}>✕</button>
            </div>

            {/* current rank — front and centre */}
            <div style={{ textAlign: 'center', padding: '8px 0 14px' }}>
              <div style={{ width: '92px', height: '92px', borderRadius: '50%', margin: '0 auto 10px', display: 'grid', placeItems: 'center', fontSize: '44px', background: `color-mix(in srgb, ${rank.color} 18%, transparent)`, border: `2px solid ${rank.color}` }}>{rank.emoji}</div>
              <div style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '23px', letterSpacing: '-0.01em', color: 'var(--text-primary)' }}>{rank.title}</div>
              <div style={{ fontFamily: 'var(--font-mono)', fontSize: '12px', color: 'var(--text-muted)', marginTop: '3px' }}>🧠 {iqScore.toLocaleString()} IQ · Rank {rankIdx + 1}/10</div>
              {nextRank ? (
                <div style={{ marginTop: '12px', maxWidth: '300px', marginLeft: 'auto', marginRight: 'auto' }}>
                  <div style={{ height: '7px', borderRadius: '4px', background: 'var(--border-main)', overflow: 'hidden' }}>
                    <div style={{ height: '100%', width: `${nextPct}%`, background: 'linear-gradient(90deg, var(--accent), var(--accent-dark))', transition: 'width 0.5s ease' }} />
                  </div>
                  <div style={{ fontSize: '11.5px', color: 'var(--text-muted)', marginTop: '6px' }}>{toNext.toLocaleString()} IQ to {nextRank.emoji} {nextRank.title}</div>
                  {nextRank.gated && !gateOK && (
                    <div style={{ fontSize: '11px', color: 'var(--accent)', marginTop: '4px', fontWeight: 600 }}>🔒 Legend ranks need ≥55% accuracy over your last 20 calls (you: {accPct}%{predStats.count < GATE_MIN_CALLS ? `, ${predStats.count}/10 calls` : ''})</div>
                  )}
                </div>
              ) : (
                <div style={{ marginTop: '10px', fontSize: '12.5px', color: 'var(--accent)', fontWeight: 700 }}>👑 Top rank reached — legend status!</div>
              )}
            </div>

            {/* how it works */}
            <div style={{ background: 'var(--bg-gist)', borderRadius: '12px', padding: '12px 14px', marginBottom: '14px', fontSize: '12.5px', lineHeight: 1.55, color: 'var(--text-secondary)' }}>
              <b style={{ color: 'var(--text-primary)' }}>How it works.</b> Lock in the daily market call <b>before 12:30 PM IST</b> — no predictions after that. When the market closes you earn <b style={{ color: 'var(--up)' }}>+40</b> if you&rsquo;re right, <b style={{ color: 'var(--down)' }}>−25</b> if wrong, plus a <b>+70</b> bonus for 7 correct in a row. Your IQ decides your rank. The <b>top 3 ranks are skill-only</b> — you must hold <b>≥55% accuracy</b> over your last 20 calls to unlock them.
            </div>

            {/* the full ladder */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {RANKS.map((r, i) => {
                const isCurrent = r.title === rank.title
                const achieved  = iqScore >= r.min && (!r.gated || gateOK)
                return (
                  <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 10px', borderRadius: '12px', background: isCurrent ? 'color-mix(in srgb, var(--accent) 10%, transparent)' : 'transparent', border: `1px solid ${isCurrent ? 'color-mix(in srgb, var(--accent) 30%, transparent)' : 'transparent'}` }}>
                    <div style={{ width: '40px', height: '40px', borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: '20px', background: `color-mix(in srgb, ${r.color} 16%, transparent)`, border: `1.5px solid ${r.color}`, filter: achieved ? 'none' : 'grayscale(0.7) opacity(0.55)' }}>{r.emoji}</div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: '14px', fontWeight: isCurrent ? 700 : 600, color: isCurrent ? 'var(--accent)' : 'var(--text-primary)' }}>{r.title} {r.gated && <span style={{ fontSize: '11px' }}>🔒</span>}</div>
                      <div style={{ fontSize: '11px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>{r.min.toLocaleString()} IQ{r.gated ? ' · 55% acc' : ''}</div>
                    </div>
                    {isCurrent && <span style={{ fontSize: '10px', fontFamily: 'var(--font-mono)', color: 'var(--accent)', fontWeight: 700, letterSpacing: '0.08em' }}>YOU</span>}
                  </div>
                )
              })}
            </div>
          </div>
        </>
      )}

      {/* ── Main Content ── */}
      <main style={{
        paddingTop: `${headerH}px`,
        paddingBottom: `${NAV_BAR_H + 40}px`,
        minHeight: '100vh',
      }}>
        {(
          <div style={{
            maxWidth: isMobile ? '100%' : '1180px',
            margin: '0 auto',
            padding: isMobile ? '16px 14px 20px' : '26px 24px 72px',
            ...(isMobile ? {} : { minHeight: `calc(100vh - ${headerH}px)` }),
          }}>

            {activeSection === 'headlines' ? (
              <TodayView articles={articles} dark={dark} isMobile={isMobile} loading={loading}
                prediction={prediction} handlePrediction={handlePrediction} predictOpen={predictOpen}
                afterClose={afterClose} weekend={weekend} predCorrect={predCorrect}
                rank={rank} iqScore={iqScore} rankIdx={rankIdx} onShowRanks={() => setShowRanks(true)} />
            ) : activeSection === 'markets' ? (
              <MarketsView isMobile={isMobile} />
            ) : activeSection === 'sectors' ? (
              <SectorsView onOpenSector={(id) => handleSectionClick(id)}
                dayOffset={dayOffset}
                onOlder={() => setDayOffset(o => Math.min(MAX_DAY_OFFSET, o + 1))}
                onNewer={() => setDayOffset(o => Math.max(0, o - 1))} />
            ) : activeSection === 'review' ? (
              <ReviewView mode={reviewMode} setMode={setReviewMode} dark={dark} isMobile={isMobile} />
            ) : activeSection === 'discover' ? (
              <DiscoverView dark={dark} isMobile={isMobile} />
            ) : (
              <>
                {secMeta ? (
                  <>
                    <div className="fd2-datenav">
                      <button className="nb" onClick={() => setDayOffset(o => Math.min(MAX_DAY_OFFSET, o + 1))} disabled={dayOffset >= MAX_DAY_OFFSET} aria-label="Previous day">‹ Older</button>
                      <span className="d">{dayOffset === 0 ? 'Today' : istDayBounds(dayOffset).label}</span>
                      <button className="nb" onClick={() => setDayOffset(o => Math.max(0, o - 1))} disabled={dayOffset === 0} aria-label="Next day">Newer ›</button>
                    </div>
                    <div className="fd2-shero">
                      <span className="em">{secMeta.icon}</span>
                      <div>
                        <h1>{secMeta.label}</h1>
                        <div className="idx">{loading ? 'Loading…' : `${articles.length} ${articles.length === 1 ? 'story' : 'stories'} · ${dayOffset === 0 ? 'today' : istDayBounds(dayOffset).label}`}</div>
                      </div>
                    </div>
                  </>
                ) : (activeSection === 'indian-markets' || activeSection === 'us-markets') ? (
                  <MarketSummaryCard market={activeSection} dark={dark} isMobile={isMobile} />
                ) : null}

                {!secMeta && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
                    <div style={{ height: '1px', flex: 1, background: 'var(--border-main)' }} />
                    <span style={{ fontSize: '11px', fontWeight: '600', letterSpacing: '0.1em', color: 'var(--text-muted)', textTransform: 'uppercase', fontFamily: 'var(--font-ui)' }}>
                      {loading ? 'Loading…' : `${activeSectionLabel} · ${articles.length} ${articles.length === 1 ? 'story' : 'stories'}`}
                    </span>
                    <div style={{ height: '1px', flex: 1, background: 'var(--border-main)' }} />
                  </div>
                )}

                {fetchError && (
                  <div style={{ background: dark ? '#2D1B00' : '#FFF3CD', border: `1px solid ${dark ? '#7C4A00' : '#FFC107'}`, borderRadius: '12px', padding: '14px 18px', marginBottom: '24px', fontSize: '13px', color: dark ? '#FFC107' : '#856404', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <span><strong>Couldn't load:</strong> {fetchError}</span>
                    <button onClick={() => window.location.reload()}
                      style={{ background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: '8px', padding: '8px 16px', fontSize: '13px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>
                      Retry
                    </button>
                  </div>
                )}

                {loading ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                    {[0,1,2].map(i => <SkeletonCard key={i} />)}
                  </div>
                ) : articles.length === 0 && !fetchError ? (
                  <div style={{ textAlign: 'center', padding: '60px 20px' }}>
                    <div style={{ fontSize: '40px', marginBottom: '16px' }}>📭</div>
                    <p style={{ fontSize: '15px', fontWeight: '500', color: 'var(--text-muted)' }}>No articles in this section yet.</p>
                  </div>
                ) : (
                  <Fd2StoryList articles={articles} dark={dark} />
                )}

                <div style={{ marginTop: '48px', paddingTop: '24px', borderTop: `1px solid var(--border-main)`, textAlign: 'center' }}>
                  <p style={{ fontSize: '12px', color: dark ? '#3C3530' : '#C4B9AE', letterSpacing: '0.05em' }}>
                    Finance Digest · Powered by AI · News simplified for everyone
                  </p>
                </div>
              </>
            )}
          </div>
        )}
      </main>

      <style>{`
        @keyframes slideUp  { from { transform: translateX(-50%) translateY(20px); opacity: 0; } to { transform: translateX(-50%) translateY(0); opacity: 1; } }
        @keyframes fadeInUp { from { opacity: 0; transform: translateX(-50%) translateY(10px); } to { opacity: 1; transform: translateX(-50%) translateY(0); } }
        @keyframes fadeOut  { from { opacity: 1; } to { opacity: 0; } }
      `}</style>
    </div>
  )
}