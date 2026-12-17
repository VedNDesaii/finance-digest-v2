# Finance Digest → Equity Research Platform
### A Screener.in teardown + implementation blueprint

**Status:** Analysis & blueprint only. No code changed. Awaiting your approval before any build.
**Grounded in:** live exploration of Screener.in (Infosys, peer/quarter/P&L/BS data read directly) + an audit of this repo.
**Date:** 2026-12-11

> **How to read this.** Sections 1–4 are the teardown (what Screener is, where it's weak, the gap table, data sources). Section 5 is our codebase audit (what we reuse). Sections 6–7 are the differentiation (analysis engine + visuals). Section 8 is the phased roadmap. Section 9 answers your 10 strategy questions. Section 10 is the honest cost picture. Section 11 is my recommendation.

---

## 0. Executive summary

**What Screener is:** a fast, dense, *free-tier* fundamentals database for listed Indian companies. Its power is **10+ years of standardized financials**, machine-generated **Pros/Cons**, **peer comparison**, and a **custom screening** query engine. Its data comes from BSE/NSE filings + company annual reports (its own pages cite BSE annual-report PDFs and CRISIL).

**Where it's weak (our opening):** it shows numbers but barely *explains* them. It looks like a spreadsheet. It has almost no connection between **news and financial impact**. Its visual storytelling is thin. Its red-flag detection is shallow (a canned pros/cons list). It has no plain-language layer for non-experts.

**The strategy:** don't clone Screener's spreadsheet. **Beat it on interpretation, news-linkage, and visual clarity** — three things we're already structurally good at (we have a news pipeline, a two-mode "Simple/Analytical" reader, the Concept E design system, and an Intelligence section mock). Match ~80% of Screener's data for free (Yahoo + filings), then add the reasoning layer Screener lacks.

**The honest constraint:** matching Screener's *10-year standardized depth* is the single biggest piece of work (Yahoo gives ~4 years free; the rest means parsing filings). Everything else is cheaper than it looks because we reuse what we have.

**Cost:** a credible v1 is **~₹0 extra infra** (Yahoo + exchange filings + existing Supabase/Vercel). The one paid lever is AI reasoning — **Haiku, cached, a few $/month**. Reuse the **existing Razorpay** subscriptions to monetize a "Pro research" tier later.

**My one-line recommendation:** Build the **analyzed single-company research page** first (listed companies, free data, with a reasoning + red-flag + news layer). Skip the screening engine until later. Don't pay for data providers until parsing filings actually becomes the bottleneck.

---

## 1. Screener.in — verified feature inventory

*Verified by direct exploration of the Infosys page (screener.in/company/INFY/) and its sections. Where I rely on prior knowledge rather than this session's exploration, it's marked ⚠︎.*

### 1.1 Company page anatomy (verified)
The page is a single scroll with an anchored nav: **Chart · Analysis · Peers · Quarters · Profit & Loss · Balance Sheet · Cash Flow · Ratios · Investors (shareholding) · Documents**. Plus newer top-bar items: **AI**, **Notebook**, **Export to Excel**, **Follow**.

| Section | What it shows (verified on INFY) | Investor value | Weakness |
|---|---|---|---|
| **Header ratios** | Market Cap, Current Price, High/Low, Stock P/E, Book Value, Dividend Yield, ROCE, ROE, Face Value — user-customizable ("Add ratio to table / Edit ratios") | Instant valuation + quality snapshot | No context — is P/E 15.6 cheap or dear vs its own history/peers? Just a number |
| **Price chart** | 1M/6M/1Yr/3Yr/5Yr/10Yr/Max; Price + PE line, 50/200 DMA, Volume, Alerts | Price + valuation-band over time | Utilitarian; no annotation of *why* price moved (no news overlay) |
| **About / Key Points** | Business description with **inline source citations** ([1] → BSE annual report PDF, [2] → CRISIL) | Trustworthy, sourced business overview | Static; not updated with recent developments |
| **Pros / Cons** | **Machine-generated** bullets ("almost debt free", "poor sales growth 11.6% over 5yrs", "promoter holding low 13.9%"). Labeled "machine generated" | The single most-loved feature — instant verdict | Shallow rules; no *why*, no severity, no "what to check next" |
| **Peer comparison** | Table: CMP, P/E, Mar Cap, Div Yld, NP Qtr, Qtr Profit Var, Sales Qtr, Qtr Sales Var, ROCE + **median row**; industry tags ("IT-Software"), "part of 56 indices" | Position vs competitors at a glance | Fixed columns; no visual; no "who's winning and why" |
| **Quarterly results** | Sales, Expenses, Operating Profit, OPM%, Other Income, Interest, Depreciation, PBT, Tax%, Net Profit, EPS — 13 quarters; Standalone/Consolidated; Product Segments; Raw PDF | QoQ trend, margin trajectory | Wall of numbers; trend not visualized; no commentary |
| **Profit & Loss** | 12 years + TTM, same line items; **Forecast**, Related Party, Product Segments toggles. Plus **compounded growth tables**: Sales (10/5/3/TTM), Profit, Stock Price CAGR, ROE | The depth — a decade of standardized history | Dense; growth tables are the insight but buried in text |
| **Balance Sheet** | 12 years: Equity Capital, Reserves, Borrowings, Other Liabilities, Fixed Assets, CWIP, Investments, Other Assets; Corporate Actions toggle | Leverage, asset base over time | No ratios derived inline (D/E trend not drawn) |
| **Cash Flow** | 12 years: Operating / Investing / Financing + Net ⚠︎ | Cash reality vs reported profit | Not reconciled to profit for the user (earnings-quality gap) |
| **Ratios** ⚠︎ | Debtor Days, Inventory Days, Days Payable, Cash Conversion Cycle, Working Capital Days, ROCE% | Working-capital & efficiency trend | Advanced users only; unexplained |
| **Shareholding** | Promoters / FII / DII / Government / Public %, **promoter pledge %**, No. of shareholders — quarter by quarter ⚠︎ | Ownership trend, pledging red flag, retail pile-in | Table only; trend & implication not surfaced |
| **Documents** | Annual reports, Credit ratings, Concalls, Presentations, Announcements ⚠︎ | Primary-source access | Just links; nothing extracted/summarized |

### 1.2 Cross-company / platform features
- **Custom screens** (`/explore/`, `/screens/`): a **query language** over ~450 ratios (e.g. `Market Capitalization > 500 AND Price to Earning < 15 AND ROCE > 20`). Signature power-user feature. ⚠︎
- **Saved screens, watchlist/Follow, email alerts.** ⚠︎
- **Export to Excel** (verified button) — per-company data dump.
- **Notebook** (verified) — per-company private notes.
- **AI** tab (verified link `/ai/company/<id>/`) — Screener has **added an AI feature**. Treat as a moving target: our AI must be *more integrated* (news-linked, plain-language, red-flags, sourced), not just "AI summary".
- **Premium tier** ⚠︎ (Screener Premium): more data columns, more saved screens, commodity/other data, faster. Our analog = the existing Razorpay subscription.

---

## 2. Screener's real weaknesses (our differentiation map)

Honest labeling: **[V]** verified this session · **[K]** known/consistent with the product · **[O]** opportunity (not strictly a "flaw", but a wedge).

### A. Data
- **[K]** Listed-only — no private companies (our Intelligence section already addresses this).
- **[K]** Standalone-vs-consolidated confusion; segment data thin for many firms.
- **[K]** Annual-report *qualitative* content (MD&A, risks, guidance) not extracted — only linked.
- **[O]** No news-flow integrated into the financial timeline.

### B. Financial analysis
- **[V]** Pros/Cons are shallow rule-output with **no reasoning, no severity, no "what to investigate"**.
- **[K]** No **earnings-quality** analysis (profit vs operating cash flow divergence).
- **[K]** No structured **red-flag engine** (receivables spike, inventory buildup, pledge rising, interest-coverage fall).
- **[K]** No **forward-looking** framing beyond a raw "Forecast" toggle.
- **[O]** No **business-model / industry-specific** interpretation (a bank and an FMCG firm get the same generic P&L view).

### C. User experience
- **[V]** Information overload — dense tables, spreadsheet aesthetic.
- **[V]** Terminology assumes an analyst (ROCE, OPM, cash conversion cycle — unexplained).
- **[V]** Minimal **visual storytelling** — one price chart; everything else is numbers.
- **[K]** No plain-language mode for newer investors (**our Two-Mode reader is exactly this, unmet here**).

### D. Research workflow
- **[K]** No **news → financial-impact** connection (the biggest open lane).
- **[K]** No auto-generated **quarterly-result analysis** or research notes.
- **[V]** Concalls/annual reports linked but not **summarized**.

### E. Technical / product
- **[K]** Mobile experience is a cramped desktop table.
- **[K]** Export is CSV/Excel only; no API for most users.
- **[O]** Not connected to a reader's portfolio or their news feed.

> **Discipline:** Screener is genuinely excellent at *data breadth and speed*. We should not pretend otherwise or try to out-breadth it on day one. We win on **interpretation + integration + clarity**, where it is deliberately minimal.

---

## 3. Feature-by-feature comparison

Status key: ✅ have · 🟡 partial · ❌ missing · 🔧 needs work. Priority: **P1** foundation · **P2** differentiation · **P3** advanced · **P4** later/maybe.

| Feature | Screener | Finance Digest now | Gap | Proposed improvement | Priority |
|---|---|---|---|---|---|
| Live price + chart | ✅ | ✅ Yahoo (`stock-price`, `chart`, `indices`) | small | Add valuation-band (P/E line) + **news markers** on chart | P2 |
| Company identity/about | ✅ sourced | 🟡 Intelligence mock | mock only | Build real profile; cite sources (Reported ● badges) | P1 |
| 10-yr P&L / BS / CF | ✅ 12yr | ❌ | **large** | Yahoo (~4yr) now; filings parse for depth | P1→P3 |
| Quarterly results | ✅ 13q | ❌ | large | Yahoo quarterly + filings | P1 |
| Key ratios (P/E, ROE, ROCE, D/E…) | ✅ ~450 | 🟡 some via Yahoo | medium | Compute from statements; show **vs history + peers** | P1 |
| Compounded growth tables | ✅ | ❌ | medium | Compute + **visualize** (not a text block) | P2 |
| Pros/Cons | ✅ machine | ❌ | medium | **Reasoned** strengths/risks with *why* + severity | P2 |
| Peer comparison | ✅ table | ❌ | medium | Visual peer dashboard + "who's winning & why" | P2 |
| Shareholding + pledge | ✅ | ❌ | medium | Trend charts + **pledge/ownership red-flags** | P2 |
| Custom screening | ✅ query lang | ❌ | large | Defer; start with curated screens | P4 |
| Watchlist / alerts | ✅ | 🟡 portfolio (on-device) | medium | Track + news/earnings alerts (reuse push-subscribe) | P3 |
| Export | ✅ Excel | ❌ | small | Export analyzed view (later) | P4 |
| Documents (AR/concalls) | ✅ links | ❌ | medium | Link **and summarize** (AI) | P3 |
| **News → financials** | ❌ | 🟡 pipeline + Intelligence | **our lane** | Auto-link stories to the number they move | P2 |
| **Plain-language mode** | ❌ | ✅ Two-Mode reader | **our lane** | Reuse Simple/Analytical on financials | P2 |
| **Earnings-quality / red-flags** | 🟡 shallow | ❌ | **our lane** | Structured engine w/ explanations | P3 |
| **Industry-specific KPIs** | 🟡 generic | ❌ | **our lane** | Bank/IT/FMCG/… metric packs | P3 |
| AI company analysis | 🟡 new tab | ❌ | medium | News-linked, sourced, plain-language | P3 |
| Monetization | ✅ Premium | ✅ Razorpay exists | reuse | "Pro research" tier on existing billing | P3 |
| Visual design | 🔧 spreadsheet | ✅ Concept E | **our lane** | Bento dashboards, waterfalls, scorecards | P2 |

**Takeaway:** five rows marked "**our lane**" (news-linkage, plain-language, red-flags, industry KPIs, visual design) are where Screener is structurally weak and we're structurally strong. That's the product thesis.

---

## 4. Data sources & infrastructure

### 4.1 Source evaluation
| Source | Provides | Updates | API? | Cost | Commercial / redistribution | Reliability | Verdict |
|---|---|---|---|---|---|---|---|
| **Yahoo Finance** (already used) | Prices; income/BS/CF ~4yr annual + quarterly; key stats; sector | Live/daily | Unofficial JSON | **Free** | Against ToS strictly; widely used; **gray** | Good large/mid; gaps small-cap; can break | **Primary for v1** |
| **BSE India** | Filings, results (XBRL), shareholding, AR PDFs, announcements | Real-time filings | Semi (endpoints) | **Free** | Public disclosures | Authoritative | **Depth source** |
| **NSE India** | Quotes, results, shareholding, announcements, bulk deals | Real-time | Semi (bot-gated) | **Free** | Public | Authoritative | Depth (needs anti-bot) |
| **Company annual reports / IR decks** | Full statements, segments, MD&A, guidance | Annual/quarterly | No (PDF) | **Free** | Public | Primary | Richest; **AI-parse** |
| **SEBI** | Disclosures, regulations | As filed | Partial | Free | Public | Authoritative | Supplementary |
| **Credit ratings (CRISIL/ICRA/CARE)** | Rating + rationale (debt health) | On action | No (PDF) | **Free** | Public PDFs | Authoritative | Red-flag input |
| **MCA** | Company master (free); filings (**paid/doc**) — incl. **private** | On filing | Lookup only | Free/**paid** | Restricted | Authoritative | Private-co only, selectively |
| **RBI** | Macro, banking aggregates | Periodic | Yes | Free | Public | Authoritative | Industry context |
| **FMP / EOD Historical Data** (paid APIs) | Standardized global+India fundamentals | Daily | **Yes** | ~$20–60/mo | Limited redistribution | Good, SLA | **Optional accelerator** (approval) |
| **Trendlyne / Tickertape / Tijori** | Aggregated fundamentals | — | Restricted | Paid/ToS | **No redistribution** | — | **Avoid** |

### 4.2 How Screener appears to source data (public evidence)
On the Infosys page, the About citations link directly to **BSE annual-report PDFs** and a **CRISIL** rating page. This is consistent with the known model: **ingest BSE/NSE XBRL filings + company annual reports, standardize into a common schema**. Their moat isn't secret data — it's the **standardization + history**.

> **Hard rule (your brief):** do **not** scrape Screener's database. Pull the same **primary sources** (exchanges/annual reports/Yahoo). That also gives us *better provenance* — our "Reported ●" badge can cite the actual filing, not a third party.

### 4.3 Build vs buy on data
- **Free path (recommended v1):** Yahoo for the standardized ~4yr + live; exchange filings/annual reports for depth and the current quarter; compute ratios ourselves.
- **Paid accelerator (optional, with approval):** if parsing filings for 10-yr depth becomes the bottleneck, a **single cheap fundamentals API (FMP/EODHD ~$20–50/mo)** buys standardized history and saves weeks. Cheaper than it looks; still ask first.

---

## 5. Codebase audit — what we reuse (don't rebuild)

*From this repo. The point: a lot of the plumbing already exists.*

| Capability | Exists as | Reuse for research platform |
|---|---|---|
| **Yahoo market data** | `app/api/stock-price`, `stock-search`, `quotes`, `chart`, `indices`, `market-summary` | Extend the same pattern to pull `.financials` / `.balance_sheet` / `.cashflow`. Price/chart already done. |
| **Sector classification** | `lib/sectors.js` (`mapYahooSector`) | Route companies to **industry-specific KPI packs** |
| **Portfolio** | `app/api/portfolio`, `components/MyPortfolio.js` (on-device `fd_portfolio`) | "Track" a company; portfolio ↔ research cross-links |
| **Subscriptions / billing** | `create-subscription`, `cancel-subscription`, `verify-payment`, `razorpay-webhook` | **Monetize** a Pro research tier — billing already built |
| **Push notifications** | `push-subscribe` | Earnings / red-flag / news **alerts** |
| **News pipeline** | Python `fetch_news.py` → `process_articles.py` → Supabase; Two-Mode reader | **News → financials linkage** + plain-language explanations |
| **Intelligence section** | `public/_intelligence-mock.html` (Companies/Investors/Funding/Industries) | The company research page **lives inside** this |
| **Design system** | Concept E (`globals.css` tokens, Fraunces/Hanken/Plex Mono) | All new financial UI inherits the premium look |
| **Rate limiting** | `lib/rateLimit.js` | Protect new data routes |
| **DB** | Supabase (`raw_articles`, `processed_articles`) | Add `companies`, `financials`, `ratios`, `shareholding`, `red_flags` tables |
| **AI** | Haiku 4.5 in `process_articles.py` (~$1/run cap) | Fold entity + financial reasoning into existing calls |

**New infrastructure needed:** financial-data ingestion (Yahoo fundamentals route + a filings/annual-report parser), the new Supabase tables, the ratio/red-flag compute layer, and the research-page UI. **Everything else is extension, not greenfield.**

---

## 6. The better financial-analysis engine (our core differentiation)

Screener shows numbers. **We interpret them.** Four layers, all built on data we already compute.

### 6.1 Financial Health Scorecard
Compute from statements, show as a **visual scorecard** (not a table) with a plain-language verdict per pillar:

| Pillar | Metrics | Plain-language output |
|---|---|---|
| Growth | Revenue/EBITDA/PAT CAGR (10/5/3/TTM) | "Sales growing 12%/yr but slowing — 6% over last 3yrs" |
| Profitability | OPM, NPM, ROE, ROCE (+ trend) | "Elite returns: ROCE 46%, steady for a decade" |
| Leverage | D/E, interest coverage, net debt | "Almost debt-free — very low financial risk" |
| Cash | OCF, FCF, OCF/EBITDA | "Converts profit to cash cleanly" |
| Efficiency | Debtor/inventory/payable days, CCC | "Working capital light" |
| Valuation | P/E, P/B, EV/EBITDA **vs own history + peers** | "P/E 15.6 — below its 5-yr median of 24; cheap vs peers" |

Each number carries a **Reported ●/Derived ◐** badge (reuse the Intelligence provenance system) and the valuation line fixes Screener's biggest context gap ("is this cheap?").

### 6.2 Earnings-Quality analysis
The check serious investors do and Screener doesn't surface:
- **Profit vs Operating Cash Flow** divergence (cumulative CFO/PAT).
- Receivables growing **faster than sales** (channel stuffing signal).
- Inventory buildup vs sales.
- Other-income dependence (how much "profit" is non-operating — visible on INFY's own data).
- Tax-rate anomalies.
Output: a **quality grade + the specific flagged line**, each explained.

### 6.3 Red-Flag engine
Rule-based (free, no AI needed — matches your "use code where reliable" principle), each flag ships with **why it matters + likely causes + what to check**:

| Flag | Trigger | "Why it matters" (shown to user) |
|---|---|---|
| Promoter pledging | Pledge % rising | Promoter under cash stress; forced-sale risk |
| Falling promoter holding | QoQ decline | Insiders reducing skin in the game |
| Interest coverage fall | EBIT/Interest < 3 and falling | Debt servicing getting harder |
| Rising receivables | Debtor days ↑ > X% | Possible aggressive revenue recognition |
| Negative OCF | OCF < 0 while PAT > 0 | Profit not turning into cash |
| Margin compression | OPM down N quarters | Pricing power / cost problem |
| Dilution | Equity capital rising | Shareholder value diluted |

### 6.4 Industry-specific KPI packs
Route by `lib/sectors.js`; each industry gets the metrics that actually matter (generic P&L is Screener's weak spot):

| Industry | KPIs |
|---|---|
| **Banks / NBFC** | NIM, GNPA, NNPA, CASA, credit growth, CAR, slippage |
| **IT services** | Revenue growth (CC), deal TCV, attrition, utilization, margin |
| **FMCG** | Volume growth, realization, gross margin, distribution reach |
| **Auto** | Volume, ASP, capacity utilization, EV mix |
| **Pharma** | US/India mix, R&D %, ANDA pipeline, USFDA status |
| **Real estate** | Pre-sales, collections, net debt, inventory |
| **Manufacturing/Capex** | Capacity utilization, order book, working-capital cycle |

> Note: banks report differently (Screener itself swaps "Operating Profit" for "Financing Profit/Margin" on bank pages). Our parser must branch on company type — a real but known piece of work.

### 6.5 AI-powered intelligence (the paid lever, used surgically)
AI only where rules can't: **narrative generation** and **document understanding**. Every output **cites the underlying number** and separates *reported fact* from *interpretation*.
- **Quarterly result analysis** — "What changed this quarter and why" (plain + analytical, reusing Two-Mode).
- **Annual-report / concall summaries** — extract guidance, risks, management tone from PDFs.
- **"Explain this number"** — tap any metric → plain-language cause (reuse the reader's tap-to-explore).
- **Auto research note** — a sourced one-pager per company.
- Model: **Haiku**, cached per-company, regenerated only on new filings → **cost stays small**.

---

## 7. Visualizations (beat the spreadsheet)

The brief's top priority. Each visual must carry **one insight**, not decorate. All in Concept E tokens, light/dark, mobile-responsive (container queries, as in our mocks).

| Visual | Replaces Screener's… | Insight it delivers |
|---|---|---|
| **Health scorecard** (6 pillars, colored rings) | scattered header ratios | "Is this a quality business?" in 2 seconds |
| **Revenue+margin combo** (bars + OPM line) | P&L table rows | growth *and* margin trajectory together |
| **Cash-flow waterfall** | CF table | where cash came from/went |
| **Profit-vs-cash divergence** (two lines) | nothing (new) | earnings quality at a glance |
| **ROE/ROCE trend + DuPont** | ROE text line | *why* returns are high/falling |
| **Valuation band** (price vs P/E median) | price chart | cheap or expensive vs own history |
| **Shareholding stacked-area + pledge** | shareholding table | ownership shift + pledge spike |
| **Peer bubble/heatmap** | peer table | who leads on growth × returns × value |
| **Red-flag strip** (severity chips) | nothing | risks, ranked, up front |
| **Debt maturity / leverage bars** | BS rows | refinancing / leverage risk |

**Layout — the ideal research page (Section 9.8):** sticky company header (name, price, health grade, Track) → **bento overview** (scorecard + verdict + top red-flags + latest news-linked development) → tabbed deep sections (Financials with charts, Quality, Peers, Ownership, Industry KPIs, Documents, News) → **Simple/Analytical toggle** across the whole page. Drill-down: tap any chart → the underlying table + "explain this."

> I can build **one high-fidelity HTML mock** of this page next (like the Intelligence mock) so you can see it before any code.

---

## 8. Implementation roadmap

Per-feature fields condensed into the table; **Cx** = complexity (1 low–5 high). All phases reuse Section 5 infra.

### Phase 1 — Research foundation (listed companies, free data)
| Feature | Problem solved | Data / source | Backend | Frontend | AI | Cx | Cost |
|---|---|---|---|---|---|---|---|
| Company research page (real) | no profiles today | Yahoo + identity | `companies` table, profile route | Concept-E page | — | 3 | ₹0 |
| Financial statements (P&L/BS/CF) | core data | Yahoo fundamentals (~4yr) | fundamentals route, `financials` table | charts+tables | — | 3 | ₹0 |
| Quarterly results | QoQ | Yahoo quarterly | same | combo charts | — | 2 | ₹0 |
| Key ratios + **vs history/peers** | context Screener lacks | computed | ratio compute layer | scorecard | — | 3 | ₹0 |
| Search → company | discovery | existing `stock-search` | reuse | typeahead | — | 1 | ₹0 |

### Phase 2 — Differentiation (interpretation + integration)
| Feature | Problem | Data/source | Backend | Frontend | AI | Cx | Cost |
|---|---|---|---|---|---|---|---|
| Health scorecard + verdict | "is it good?" | computed | scoring rules | scorecard viz | — | 3 | ₹0 |
| Reasoned Pros/Cons | Screener's are shallow | computed | rule engine | risk/strength cards | opt. | 3 | ~₹0 |
| **News → financials linkage** | nobody does this | news pipeline + entities | linker (gazetteer) | news-on-chart, timeline | opt. | 3 | ₹0–small |
| Plain-language mode | non-experts | Two-Mode reuse | — | Simple/Analytical on financials | small | 2 | small |
| Peer dashboard | visual compare | Yahoo peers | peer route | bubble/heatmap | — | 3 | ₹0 |
| Shareholding + pledge flags | ownership risk | BSE/NSE | parser, `shareholding` | stacked-area | — | 3 | ₹0 |

### Phase 3 — AI intelligence + depth
| Feature | Problem | Data/source | AI | Cx | Cost |
|---|---|---|---|---|---|
| Red-flag engine | risk surfacing | computed (rules) | — | 3 | ₹0 |
| Earnings-quality | accounting signals | computed | — | 3 | ₹0 |
| Quarterly-result AI analysis | "what changed & why" | statements+news | Haiku (cached) | 3 | small |
| Annual-report/concall summaries | 300-page PDFs | AR PDFs | Haiku parse | 4 | small–med |
| Industry KPI packs | generic metrics | filings/decks | parse | 4 | ₹0–small |
| 10-yr depth | match Screener | **filings parse** or paid API | — | 4–5 | ₹0 (effort) / ~$20–50 mo |
| Alerts (earnings/flags/news) | retention | reuse `push-subscribe` | — | 2 | ₹0 |
| Pro tier | monetize | reuse Razorpay | — | 2 | ₹0 |

### Phase 4 — Advanced platform (only if traction)
Custom screening query engine · saved screens · watchlists · customizable dashboards · export · competitor tracking · management-commentary analysis. **High effort, defer until the analyzed single-company experience is loved.**

---

## 9. Final product strategy — your 10 questions

**1. Top 10 Screener features we must have:** ① 10-yr P&L/BS/CF ② quarterly results ③ key ratios ④ Pros/Cons ⑤ peer comparison ⑥ shareholding+pledge ⑦ price+valuation chart ⑧ compounded growth tables ⑨ documents (AR/concalls) ⑩ a "quality" snapshot.

**2. Top 10 gaps to exploit:** ① news→financial-impact ② plain-language explanations ③ reasoned red-flags w/ "what to check" ④ earnings-quality ⑤ industry-specific KPIs ⑥ visual storytelling ⑦ valuation-vs-history context ⑧ AI quarterly analysis ⑨ concall/AR summarization ⑩ portfolio-aware research.

**3. Highest value to serious investors:** earnings-quality + red-flag engine, valuation-in-context, peer dashboard, concall summaries. (Depth + reasoning they can't get free elsewhere.)

**4. Easiest to build (high ROI):** price/chart (done), Yahoo fundamentals + ratios, health scorecard, reasoned Pros/Cons, news-linkage (reuses pipeline), plain-language mode (reuses Two-Mode).

**5. Needs paid data:** true 10-yr standardized depth *if* we don't parse filings ourselves (optional FMP/EODHD ~$20–50/mo); private-company financials (MCA, mostly out of scope — Intelligence handles those via news). Everything else is free.

**6. What to avoid building (now):** the custom screening query engine (huge, low early ROI), a full Excel-export suite, real-time intraday/F&O analytics, broker integration/trade execution (and SEBI advice exposure — keep it **information/education, not advice**).

**7. What makes us substantially better:** we **explain and connect**. Screener is a database; we're a research *analyst* — numbers + the story + the risks + the news, in plain language, beautifully. Plus we already own the reader, the pipeline, the design system, and billing.

**8. Ideal company research page:** sticky header (price + **health grade** + Track) → bento overview (scorecard + one-line verdict + top red-flags + latest news-linked development) → tabs (Financials·Quality·Peers·Ownership·Industry·Documents·News) with a visual-first treatment → global **Simple/Analytical** toggle → every chart drill-down to table + "explain this," every figure sourced.

**9. Ideal financial dashboard:** the Section 7 bento — scorecard, revenue+margin combo, cash waterfall, profit-vs-cash, valuation band, peer heatmap, red-flag strip — Concept E, light/dark, mobile, one-insight-per-visual.

**10. Long-term vision:** *"The research analyst in your pocket."* Finance Digest = **news + numbers + reasoning**, connected: read a story → see the company → understand the financials → know the risks → track it → get alerted — all in plain language, all sourced, for free on the basics with a Pro tier for depth. The thing Screener, Inc42 and the news apps each do *one third of*, unified.

---

## 10. Cost — the honest picture

| Bucket | v1 (free path) | If accelerated |
|---|---|---|
| Market/fundamentals data | **₹0** (Yahoo, already integrated) | +$20–50/mo paid fundamentals API (optional, approval) |
| Exchange filings / annual reports | **₹0** (public) | — |
| Database (Supabase) | **₹0** (existing tier; tables are small) | +$25/mo only if storage crosses free 500MB |
| Hosting (Vercel) | **₹0** (existing) | — |
| Red-flags / ratios / scorecard | **₹0** (pure code) | — |
| AI reasoning (quarterly/concall/explain) | **a few $/mo** (Haiku, cached, fold into existing run) | scales with usage |
| Billing | **₹0** (Razorpay already built) | — |

**Net:** a credible, differentiated v1 runs at **~a few $/month**, same philosophy as the rest of Finance Digest. The real cost is **build effort** — chiefly the fundamentals ingestion + the research-page UI — not recurring money. No paid data provider is required to start; keep it as an approval-gated accelerator.

---

## 11. Recommendation & what I need from you

**Recommended path:**
1. **Mock first** (next step) — one high-fidelity HTML research page (Section 7/8 Phase 1–2) so you *see* it before any code, consistent with the Intelligence + Concept E mocks.
2. **Phase 1 build** — research page + Yahoo fundamentals + ratios + scorecard, listed companies, free.
3. **Phase 2** — the differentiation (reasoned pros/cons, news-linkage, plain-language, peers).
4. Defer screening engine and paid data until the analyzed page is loved.

**Decisions I need:**
- **Scope of v1** — the analyzed single-company research page (my rec), or do you want the screening engine in scope too?
- **Depth now vs later** — start with Yahoo's ~4-yr free data (fast), or invest up front in filings-parsing / a paid API for 10-yr depth?
- **Next artifact** — want me to build the **research-page mock** now (recommended), or go straight to the Phase-1 architecture/schema spec?

No code until you approve. Tell me the three decisions above and I'll proceed.
