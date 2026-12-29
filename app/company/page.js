'use client'
// Research landing — the front door to the company research platform. A big
// search over the full universe plus a few example tickers to get started.
import CompanySearch from './CompanySearch'

const EXAMPLES = ['TCS', 'RELIANCE', 'HDFCBANK', 'AADHARHFC', 'HDFCLIFE', 'TITAN']

export default function CompanyIndex() {
  return (
    <div className="rindex">
      <div className="inner">
        <div className="eyebrow">FinanceDigest · Research</div>
        <h1>Company research</h1>
        <p className="lede">
          Primary-source financials, plain-language health scores and valuation for
          listed Indian companies — read straight from BSE filings, nothing estimated.
        </p>
        <CompanySearch autoFocus placeholder="Search by company name or ticker…" />
        <div className="examples">
          <span className="lbl">Try</span>
          {EXAMPLES.map(t => <a key={t} href={`/company/${t}`}>{t}</a>)}
        </div>
      </div>
      <style jsx global>{`
        .rindex{min-height:70vh;display:flex;align-items:center;justify-content:center;padding:40px 16px;font-family:var(--font-ui);color:var(--text-primary);}
        .rindex .inner{width:100%;max-width:560px;text-align:center;}
        .rindex .eyebrow{font-family:var(--font-mono);font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:var(--accent);margin-bottom:12px;}
        .rindex h1{font-family:var(--font-display);font-weight:800;font-size:clamp(30px,6vw,42px);letter-spacing:-.02em;margin:0 0 12px;}
        .rindex .lede{font-size:15px;line-height:1.6;color:var(--text-secondary);margin:0 auto 24px;max-width:460px;}
        .rindex .inner :global(.cosearch){margin:0 auto;}
        .rindex .examples{display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;margin-top:18px;}
        .rindex .examples .lbl{font-size:11.5px;color:var(--text-muted);font-family:var(--font-mono);text-transform:uppercase;letter-spacing:.06em;}
        .rindex .examples a{font-size:12.5px;font-weight:600;font-family:var(--font-mono);color:var(--text-secondary);text-decoration:none;border:1px solid var(--border-main);border-radius:100px;padding:5px 12px;transition:all .12s;}
        .rindex .examples a:hover{border-color:var(--accent);color:var(--accent);}
      `}</style>
    </div>
  )
}
