// Lightweight per-IP rate limiter for API routes — the first line of defence
// against denial-of-wallet abuse on paid endpoints (Claude, web search).
//
// It's in-memory, so on Vercel's serverless runtime the counter lives per warm
// instance and isn't shared across instances. That's enough to stop casual
// scripts and accidental loops. For production-grade, cross-instance limiting,
// swap the Map for Upstash Redis (@upstash/ratelimit) — same call shape.
//
// The real hard ceiling on cost is the spending cap you set in the Anthropic
// console; this limiter keeps you from ever getting near it.

const HITS = new Map() // ip -> { count, resetAt }

function clientIp(req) {
  const xff = req.headers.get('x-forwarded-for') || ''
  return xff.split(',')[0].trim() || req.headers.get('x-real-ip') || 'unknown'
}

// Returns { ok: true } when allowed, or { ok: false, retryAfter } when over the
// limit. `limit` requests per `windowMs`, per IP, per route key.
export function rateLimit(req, { limit = 10, windowMs = 60_000, key = '' } = {}) {
  const now = Date.now()
  const id = key + '|' + clientIp(req)

  // opportunistic cleanup so the map can't grow unbounded
  if (HITS.size > 5000) {
    for (const [k, v] of HITS) if (now > v.resetAt) HITS.delete(k)
  }

  const rec = HITS.get(id)
  if (!rec || now > rec.resetAt) {
    HITS.set(id, { count: 1, resetAt: now + windowMs })
    return { ok: true, remaining: limit - 1 }
  }
  if (rec.count >= limit) {
    return { ok: false, retryAfter: Math.ceil((rec.resetAt - now) / 1000) }
  }
  rec.count++
  return { ok: true, remaining: limit - rec.count }
}

// Standard 429 response for a blocked request.
export function tooMany(retryAfter = 30) {
  return Response.json(
    { error: 'Too many requests. Please wait a moment and try again.' },
    { status: 429, headers: { 'Retry-After': String(retryAfter) } }
  )
}
