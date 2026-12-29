'use client'
// Company search / autocomplete — type a name or ticker, jump to /company/<ticker>.
// Fetches the compact index from /api/companies once and caches it at module
// scope, so it's instant on every subsequent render and page navigation.
import { useEffect, useRef, useState } from 'react'

let _cache = null // shared across instances + client-side navigations

export default function CompanySearch({ autoFocus = false, placeholder = 'Search companies by name or ticker…' }) {
  const [all, setAll] = useState(_cache || [])
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const boxRef = useRef(null)

  useEffect(() => {
    if (_cache) return // already initialised from the module cache via useState
    let alive = true
    fetch('/api/companies')
      .then(r => r.json())
      .then(j => { if (!alive) return; _cache = j?.companies || []; setAll(_cache) })
      .catch(() => { })
    return () => { alive = false }
  }, [])

  // Close the dropdown when clicking outside the box.
  useEffect(() => {
    const onDoc = e => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [])

  const query = q.trim().toLowerCase()
  let results = []
  if (query) {
    const scored = []
    for (const c of all) {
      const t = (c.t || '').toLowerCase()
      const n = (c.n || '').toLowerCase()
      let score = -1
      if (t === query) score = 0
      else if (t.startsWith(query)) score = 1
      else if (n.startsWith(query)) score = 2
      else if (t.includes(query)) score = 3
      else if (n.includes(query)) score = 4
      if (score >= 0) scored.push({ c, score })
    }
    scored.sort((a, b) => a.score - b.score || (a.c.n || '').localeCompare(b.c.n || ''))
    results = scored.slice(0, 8).map(s => s.c)
  }

  const go = t => { if (t) window.location.href = `/company/${t}` }

  const onKey = e => {
    if (e.key === 'Escape') { setOpen(false); return }
    if (!results.length) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(i => Math.min(results.length - 1, i + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(i => Math.max(0, i - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); go((results[active] || results[0])?.t) }
  }

  return (
    <div className="cosearch" ref={boxRef}>
      <svg className="cosearch-ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 21l-4.3-4.3M10.5 18a7.5 7.5 0 1 1 0-15 7.5 7.5 0 0 1 0 15z" /></svg>
      <input
        className="cosearch-in"
        value={q}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={e => { setQ(e.target.value); setOpen(true); setActive(0) }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKey}
        aria-label="Search companies"
        autoComplete="off"
        spellCheck="false"
      />
      {open && query && (
        <div className="cosearch-menu">
          {results.length ? results.map((c, i) => (
            <a key={c.t} href={`/company/${c.t}`} className={'cosearch-item' + (i === active ? ' on' : '')}
              onMouseEnter={() => setActive(i)}>
              <span className="cn">{c.n}</span><span className="ct">{c.t}</span>
            </a>
          )) : (
            <div className="cosearch-empty">{all.length ? 'No company matches that.' : 'Loading companies…'}</div>
          )}
        </div>
      )}
      <style jsx>{`
        .cosearch{position:relative;width:100%;max-width:440px;}
        .cosearch-ic{position:absolute;left:13px;top:50%;transform:translateY(-50%);width:15px;height:15px;fill:none;stroke:var(--text-muted);stroke-width:2;stroke-linecap:round;pointer-events:none;}
        .cosearch-in{width:100%;box-sizing:border-box;padding:9px 14px 9px 34px;border:1px solid var(--border-main);border-radius:100px;background:var(--bg-card);color:var(--text-primary);font-family:var(--font-ui);font-size:13.5px;outline:none;transition:border-color .12s;}
        .cosearch-in::placeholder{color:var(--text-muted);}
        .cosearch-in:focus{border-color:var(--accent);}
        .cosearch-menu{position:absolute;top:calc(100% + 6px);left:0;right:0;z-index:60;background:var(--bg-card);border:1px solid var(--border-main);border-radius:12px;box-shadow:var(--shadow-card);overflow:hidden;max-height:340px;overflow-y:auto;}
        .cosearch-item{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:10px 14px;text-decoration:none;color:var(--text-primary);border-bottom:1px solid var(--border-light);}
        .cosearch-item:last-child{border-bottom:none;}
        .cosearch-item.on{background:var(--bg-gist);}
        .cosearch-item .cn{font-size:13px;font-weight:600;line-height:1.3;}
        .cosearch-item .ct{font-size:10.5px;color:var(--text-muted);font-family:var(--font-mono);flex:0 0 auto;}
        .cosearch-empty{padding:12px 14px;font-size:12.5px;color:var(--text-muted);}
      `}</style>
    </div>
  )
}
