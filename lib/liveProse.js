// Keep AI-written market prose honest against the LIVE Yahoo feed.
//
// The pipeline writes sentences like "Sensex fell 0.17%, Nifty 50 dropped 0.12%
// and Bank Nifty slumped 0.48%". Those figures are frozen at the moment the
// pipeline ran (often mid-session), so by the close they disagree with the live
// index cards shown right above them — the recurring "Sensex is wrong" bug.
//
// syncLiveProse() rewrites ONLY an index's move figure to the live value, and
// flips its move-verb only when the direction actually reversed. It never
// touches sector %, FX, crude, gold or any other number, and never invents a
// figure: an index with no live quote is left exactly as written.

const DOWN_VERBS = new Set([
  'fell', 'dropped', 'slumped', 'slipped', 'declined', 'lost', 'shed', 'sank',
  'eased', 'tumbled', 'sagged', 'retreated', 'plunged', 'dipped', 'slid',
  'softened', 'down', 'off', 'lower',
])
const UP_VERBS = new Set([
  'rose', 'gained', 'climbed', 'jumped', 'added', 'advanced', 'surged',
  'rallied', 'spiked', 'firmed', 'up', 'higher',
])

// key → textual aliases as they appear in prose.
const IX_ALIASES = [
  ['banknifty', 'Bank Nifty'],
  ['nifty', 'Nifty 50'],
  ['nifty', 'Nifty'],
  ['sensex', 'Sensex'],
  ['sp500', 'S&P 500'],
  ['sp500', 'S&P'],
  ['nasdaq', 'Nasdaq'],
  ['dow', 'Dow Jones'],
  ['dow', 'Dow'],
]
// Longest alias first so "Bank Nifty" / "Nifty 50" win over a bare "Nifty"
// in the ordered regex alternation (and so one global pass can't double-match
// the "Nifty" inside "Bank Nifty").
const ALIAS_SORTED = [...IX_ALIASES].sort((a, b) => b[1].length - a[1].length)
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const ALIAS_ALT = ALIAS_SORTED.map(([, a]) => esc(a)).join('|')
const VERB_ALT = [...DOWN_VERBS, ...UP_VERBS].map(esc).join('|')

function keyFor(aliasText) {
  const t = aliasText.toLowerCase()
  for (const [k, a] of ALIAS_SORTED) if (a.toLowerCase() === t) return k
  return null
}

export function syncLiveProse(text, liveMap) {
  if (!text || !liveMap) return text
  // alias, optional single move-verb, optional "by"/"at", a percentage.
  const re = new RegExp(
    `(${ALIAS_ALT})(\\s+(?:${VERB_ALT}))?(\\s+(?:by|at))?\\s+(-?\\d+(?:\\.\\d+)?)%`,
    'gi'
  )
  return text.replace(re, (m, alias, verbPart, joinPart, _num) => {
    const key = keyFor(alias)
    const q = key && liveMap[key]
    if (!q || !Number.isFinite(q.pct)) return m   // no live quote → leave untouched
    const livePct = Math.abs(q.pct).toFixed(2)
    const liveDown = q.pct < -0.005
    const liveUp = q.pct > 0.005
    let verb = verbPart || ''
    if (verbPart) {
      const w = verbPart.trim().toLowerCase()
      const wasDown = DOWN_VERBS.has(w)
      const wasUp = UP_VERBS.has(w)
      // Only rewrite the verb when the direction genuinely flipped; otherwise
      // keep the writer's word (slumped / dropped / eased …).
      if ((wasDown && liveUp) || (wasUp && liveDown)) {
        verb = ' ' + (liveDown ? 'fell' : 'rose')
      }
    }
    return `${alias}${verb}${joinPart || ''} ${livePct}%`
  })
}

export default syncLiveProse
