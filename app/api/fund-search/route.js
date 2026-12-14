// Type-ahead search over EVERY Indian mutual fund scheme, so any equity/debt
// fund is findable — not just a curated list. Source: AMFI's official daily NAV
// file (the canonical list of all schemes), fetched once and cached in memory.
// Only the bare text the user types is used to filter; no user data leaves here.
import { rateLimit, tooMany } from '../../../lib/rateLimit'

export const dynamic = 'force-dynamic'

let FUNDS = null          // [{name, type, cap, fee}]
let FUNDS_TS = 0
let LOADING = null
const TTL = 12 * 60 * 60 * 1000 // 12h — scheme names/categories rarely change

// Category header → our buckets. Returns null to skip a category.
function classify(header) {
  const h = header.toLowerCase()
  if (h.includes('gold')) return { type: 'gold', cap: 'large' }
  if (h.includes('equity scheme')) {
    let cap = 'large'
    if (h.includes('mid cap') && !h.includes('large & mid')) cap = 'mid'
    else if (h.includes('small cap')) cap = 'small'
    return { type: 'equity', cap }
  }
  if (h.includes('debt scheme')) return { type: 'debt', cap: 'large' }
  if (h.includes('hybrid scheme')) {
    // aggressive / dynamic / arbitrage / multi-asset lean equity; conservative leans debt
    if (/aggressive|equity|dynamic asset|balanced advantage|multi asset|arbitrage|balanced hybrid/.test(h)) return { type: 'equity', cap: 'large' }
    return { type: 'debt', cap: 'large' }
  }
  if (h.includes('solution oriented')) return { type: 'equity', cap: 'large' } // retirement/children — usually equity-oriented
  if (h.includes('other scheme')) { // index funds / ETFs / FoFs
    if (h.includes('gold')) return { type: 'gold', cap: 'large' }
    return { type: 'equity', cap: 'large' } // most index funds/ETFs are equity; debt index ones are a small minority
  }
  return null
}

// Strip plan/option noise from the END only, so real words like "Growth" in
// "HDFC Growth Opportunities Fund" are untouched. Keep Direct/Regular (fee cue).
function cleanName(raw) {
  return String(raw)
    .replace(/\s*-\s*Growth(\s*(Option|Plan))?\b/gi, '')
    .replace(/\s*\(\s*Growth(\s*Option)?\s*\)/gi, '')
    .replace(/\s*-\s*Option\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s*-\s*$/, '')
    .trim()
}

function feeFor(type, name) {
  const direct = /\bdirect\b/i.test(name)
  if (type === 'debt') return direct ? 0.35 : 0.8
  return direct ? 0.8 : 1.6 // equity (and equity-ish)
}

async function loadFunds() {
  if (FUNDS && Date.now() - FUNDS_TS < TTL) return FUNDS
  if (LOADING) return LOADING
  LOADING = (async () => {
    const r = await fetch('https://www.amfiindia.com/spages/NAVAll.txt', {
      cache: 'no-store',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; FinanceDigest/1.0)' },
    })
    if (!r.ok) throw new Error('amfi ' + r.status)
    const txt = await r.text()
    const out = []
    const seen = new Set()
    let cur = null
    for (const line of txt.split(/\r?\n/)) {
      if (!line.trim()) continue
      if (line.includes(';')) {
        const parts = line.split(';')
        if (parts.length < 5) continue
        const rawName = (parts[3] || '').trim()
        if (!rawName || !cur) continue
        if (/idcw|dividend|payout|reinvest|bonus/i.test(rawName)) continue // keep Growth plans only — cuts dupes
        const name = cleanName(rawName)
        if (!name) continue
        const key = name.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ name, type: cur.type, cap: cur.cap, fee: feeFor(cur.type, name) })
      } else if (/scheme/i.test(line) && line.includes('(')) {
        cur = classify(line) // category header
      }
      // else: AMC name line → keep current category
    }
    FUNDS = out
    FUNDS_TS = Date.now()
    LOADING = null
    return out
  })()
  try { return await LOADING } catch (e) { LOADING = null; throw e }
}

export async function GET(req) {
  const rl = rateLimit(req, { limit: 60, windowMs: 60_000, key: 'fund-search' })
  if (!rl.ok) return tooMany(rl.retryAfter)

  const sp = new URL(req.url).searchParams
  const q = (sp.get('q') || '').trim().toLowerCase()
  const type = (sp.get('type') || '').trim().toLowerCase() // equity | debt | gold | ''
  if (q.length < 2) return Response.json({ results: [] })

  try {
    const funds = await loadFunds()
    const toks = q.split(/\s+/).filter(Boolean)
    const matches = funds.filter(f => {
      if (type && f.type !== type) return false
      const n = f.name.toLowerCase()
      return toks.every(t => n.includes(t))
    })
    matches.sort((a, b) => {
      const as = a.name.toLowerCase().startsWith(q) ? 0 : 1
      const bs = b.name.toLowerCase().startsWith(q) ? 0 : 1
      if (as !== bs) return as - bs
      return a.name.length - b.name.length
    })
    const results = matches.slice(0, 10).map(({ name, type, cap, fee }) => ({ name, type, cap, fee }))
    return Response.json({ results }, { headers: { 'Cache-Control': 'public, s-maxage=600' } })
  } catch (e) {
    return Response.json({ results: [] })
  }
}
