import anthropic
import json
import re
from supabase import create_client
from datetime import datetime, date, timedelta, timezone
from dotenv import load_dotenv
import os
import time

load_dotenv(override=True)  # .env always wins over a stale shell key

SUPABASE_URL  = os.getenv("SUPABASE_URL")
SUPABASE_KEY  = os.getenv("SUPABASE_KEY")
ANTHROPIC_KEY = os.getenv("ANTHROPIC_API_KEY")

supabase = create_client(SUPABASE_URL, SUPABASE_KEY)
client   = anthropic.Anthropic(api_key=ANTHROPIC_KEY)

import feedparser
import httpx
from bs4 import BeautifulSoup


# ═══════════════════════════════════════════════════════════════
# LAYER 1 — RSS HARVEST
# ═══════════════════════════════════════════════════════════════

RSS_FEEDS = [
    "https://economictimes.indiatimes.com/rssfeedstopstories.cms",
    "https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms",
    "https://economictimes.indiatimes.com/industry/rssfeeds/13352306.cms",
    "https://economictimes.indiatimes.com/tech/technology/rssfeeds/13357270.cms",
    "https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2143429.cms",
    "https://economictimes.indiatimes.com/industry/banking/finance/rssfeeds/13358319.cms",
    "https://www.business-standard.com/rss/markets-106.rss",
    "https://www.livemint.com/rss/markets",
    "https://www.thehindubusinessline.com/feeder/default.rss",
    "https://www.ft.com/rss/home/india",
]


def fetch_rss_headlines():
    """Layer 1: Fetch latest headlines from top financial RSS feeds."""
    headlines = []
    for url in RSS_FEEDS:
        try:
            feed = feedparser.parse(url)
            for entry in feed.entries[:15]:
                headlines.append({
                    "title":   entry.get("title", ""),
                    "content": entry.get("summary", entry.get("description", "")),
                    "source":  feed.feed.get("title", url),
                    "link":    entry.get("link", ""),
                })
        except Exception as e:
            print(f"  ⚠️  RSS fetch failed for {url}: {e}")

    print(f"  📡 Layer 1 — Harvested {len(headlines)} headlines from RSS feeds")
    return headlines


# ═══════════════════════════════════════════════════════════════
# LAYER 2 — MANDATORY DAILY SEARCHES
# ═══════════════════════════════════════════════════════════════

DAILY_MANDATORY = [
    # ── Top news of the day (BROAD) — run first; each returns several headlines
    #    so the day's genuinely biggest stories are always captured. ──
    "biggest India business and stock market news today",
    "major India M&A acquisition stake sale deal today",
    "biggest Indian company news today",
    "biggest global business news affecting India today",
    # ── Specific beats ──
    "RBI announcement decision today",
    "SEBI order regulation today",
    "India GDP inflation IIP data today",
    "India external debt RBI data today",
    "major Indian company acquisition today",
    "Nifty Sensex crash rally today",
    "crude oil India impact today",
    "US Fed India impact today",
    "India US trade tariff today",
    "NSE BSE IPO listing today",
    "India nuclear energy policy today",
    "India LPG energy security today",
    "India IT sector earnings warning today",
]


# ── WHOLE-RUN COST TRACKER ──────────────────────────────────────
# The pre-pass web searches used to run OUTSIDE the budget cap, so a run
# could cost far more than DAILY_BUDGET. Now every web search + scoring call
# adds to RUN_COST, the search phase stops at SEARCH_BUDGET, and the main
# processing loop counts RUN_COST too — so DAILY_BUDGET is a TRUE total cap.
RUN_COST         = {"spent": 0.0}
SEARCH_BUDGET    = 0.35    # hard cap on the whole pre-pass search phase (raised so the
                           # "top news of the day" searches always complete)
SCORING_BUDGET   = 0.30    # safety cap on Layer 1/3 headline scoring — generous, sized to
                           # a realistic worst-case headline volume, so it does NOT trim
                           # normal-day coverage. It only exists because
                           # inject_important_headlines previously had NO check at all
                           # (unlike the search loops), which is the likely source of
                           # spend beyond the intended DAILY_BUDGET.

# ── IMPORTANCE SCORING (keyword-based, ZERO API cost) ───────────────
# Mirrors the frontend brief ranking so MAJOR news is fetched, processed and
# kept FIRST: famous names + big magnitude (crore/billion/trillion/%) + deal /
# regulatory events. Used to order processing, protect majors from caps, and
# keep the most important stories when trimming.
_IMP_FAME = re.compile(r"reliance|\bril\b|hdfc|icici|\bsbi\b|kotak|axis bank|bajaj|\btcs\b|infosys|wipro|tech mahindra|adani|\btata\b|\bjio\b|airtel|vodafone|\bidea\b|maruti|mahindra|hero motocorp|zomato|swiggy|paytm|nykaa|\bitc\b|hindustan unilever|\bhul\b|nestl|asian paints|larsen|\bl&t\b|\blic\b|\bntpc\b|\bongc\b|coal india|vedanta|\bjsw\b|dmart|avenue supermart|bharti|yes bank|flipkart|phonepe|\bgoogle\b|alphabet|\bapple\b|microsoft|amazon|tesla|\bmeta\b|netflix|nvidia|samsung|openai|spacex|\bamd\b|\bintel\b|oracle|boeing|walmart|disney|\buber\b|berkshire|jpmorgan|goldman|morgan stanley|binance|coinbase", re.I)
_IMP_EVENT = re.compile(r"acquisit|\bstake\b|open offer|\bmerger\b|\bm&a\b|takeover|buyout|\bdeal\b|\bipo\b|\bqip\b|block deal|\bofs\b|divest|demerger|\bsebi\b|\brbi\b|federal reserve|\bus fed\b|\bgdp\b|inflation|\bcpi\b|rate cut|rate hike|fraud|bankrupt|\bdefault\b|antitrust|lawsuit|\bfine\b|\bban\b|sanction|delisting|buyback|\bresults\b|earnings|\bfii\b|\bfpi\b|tariff|layoff|job cut|market cap|\bwipe", re.I)

def _magnitude(text):
    m = 0
    if re.search(r"trillion|lakh\s*crore", text, re.I): m = max(m, 7)
    b = re.search(r"(\d[\d,.]*)\s*(?:billion|bn)\b", text, re.I)
    if b:
        try: v = float(b.group(1).replace(",", ""))
        except Exception: v = 0
        m = max(m, 7 if v >= 100 else 5 if v >= 25 else 3)
    cr = re.search(r"(?:₹|rs\.?\s*)?(\d[\d,.]*)\s*crore", text, re.I)
    if cr:
        try: v = float(cr.group(1).replace(",", ""))
        except Exception: v = 0
        m = max(m, 6 if v >= 50000 else 4 if v >= 10000 else 2 if v >= 1000 else 0)
    pcts = re.findall(r"(\d{1,3}(?:\.\d+)?)\s*%", text)
    if pcts:
        mx = max(float(x) for x in pcts)
        m = max(m, 5 if mx >= 20 else 3 if mx >= 10 else 1 if mx >= 5 else 0)
    return m

def story_importance(title, content=""):
    """0-ish to ~20. >=8 = major, >=11 = headline-grade."""
    title = title or ""
    text  = title + " " + (content or "")[:300]
    s = 0
    if _IMP_FAME.search(title): s += 4
    s += min(len(_IMP_EVENT.findall(text)) * 2, 6)
    s += round(_magnitude(text) * 1.6)
    return s

# ── COVERAGE BOOST ──────────────────────────────────────────────────
# How many distinct outlets covered the same event is the strongest "widely
# discussed / what everyone's talking about" signal — and it costs $0 (it's the
# merge count from dedup, see the processing loop). Capped so popularity AUGMENTS
# financial significance rather than replacing it (a viral-but-trivial story,
# with low base importance, still can't outrank a major economic development).
COVERAGE_WEIGHT = 1.3
COVERAGE_CAP    = 10     # outlets beyond this add nothing more

def coverage_boost(coverage_count):
    n = (coverage_count or 1)
    return round(min(max(n - 1, 0), COVERAGE_CAP) * COVERAGE_WEIGHT)

# ── Stage 1b: the deep (Analytical + viz) tier ───────────────────────────────
# Coverage isn't known at generation time, so the deep set is chosen by raw
# importance: the top DEEP_LIMIT stories that clear a small floor get the full
# analytical+viz layer. This bounds the number of heavy calls (cost) and spends
# the extra depth on the stories that most deserve it. A real major (e.g. an RBI
# first-cut-in-two-years) scores ~6, so the floor is deliberately low; the top-N
# cap does the real selecting.
DEEP_MIN   = 4
DEEP_LIMIT = 12

# Haiku 4.5 real pricing (per token)
_IN_RATE      = 0.80 / 1_000_000
_OUT_RATE     = 4.00 / 1_000_000
_CACHE_R_RATE = 0.08 / 1_000_000
_CACHE_W_RATE = 1.00 / 1_000_000
_SEARCH_RATE  = 0.01          # per web search request


def add_cost(message):
    """Add the REAL cost of one API call to RUN_COST, read from message.usage
    (input/output tokens + any web searches). This replaces flat estimates that
    undercounted and let runs blow past the budget."""
    try:
        u = message.usage
        cost = ((getattr(u, "input_tokens", 0) or 0)  * _IN_RATE +
                (getattr(u, "output_tokens", 0) or 0) * _OUT_RATE +
                (getattr(u, "cache_read_input_tokens", 0) or 0)     * _CACHE_R_RATE +
                (getattr(u, "cache_creation_input_tokens", 0) or 0) * _CACHE_W_RATE)
        stu = getattr(u, "server_tool_use", None)
        if stu:
            cost += (getattr(stu, "web_search_requests", 0) or 0) * _SEARCH_RATE
        RUN_COST["spent"] += cost
        return cost
    except Exception:
        RUN_COST["spent"] += 0.003   # tiny fallback so a call is never free
        return 0.003

# Optional columns that enrich each article for the "Read in full" detail page
# and the swipe card. Any that don't exist in the DB yet are simply skipped on
# insert, so a missing column never breaks the run or wastes an API call.
OPTIONAL_COLS = [
    "detailed_article", "market_impact", "what_this_means", "background",
    "sentiment", "difficulty", "stat", "stat_label", "headline", "concepts", "key_numbers",
    "how_it_works", "impact_bars",
    "coverage_count", "sources",
    # Two-Mode reader (Simple + Analytical) — Stage 1
    "simple", "analytical", "viz", "story_type",
]
AVAILABLE_OPT_COLS = set(OPTIONAL_COLS)   # narrowed at startup by detect_optional_columns()

# Columns that are NOT plain `text` (used when printing the enable-SQL).
# coverage_count = outlets covering the event; sources = their {name, link} list.
# simple/analytical/viz = the Two-Mode reader content; story_type drives visuals.
COL_TYPES = {
    "coverage_count": "int default 1",
    "sources":        "jsonb default '[]'::jsonb",
    "simple":         "jsonb",
    "analytical":     "jsonb",
    "viz":            "jsonb",
    "story_type":     "text",
}


def detect_optional_columns():
    """Probe which optional columns exist; skip the rest on insert."""
    global AVAILABLE_OPT_COLS
    present, missing = set(), []
    for col in OPTIONAL_COLS:
        try:
            supabase.table("processed_articles").select(col).limit(1).execute()
            present.add(col)
        except Exception:
            missing.append(col)
    AVAILABLE_OPT_COLS = present
    if missing:
        print("⚠️ " * 12)
        print(f"⚠️  Missing columns in processed_articles: {', '.join(missing)}")
        print("⚠️  Articles still save & upload (without those fields — no money wasted).")
        print("⚠️  To enable the full detail page, run this once in Supabase → SQL Editor:")
        for col in missing:
            print(f"⚠️     alter table processed_articles add column if not exists {col} {COL_TYPES.get(col, 'text')};")
        print("⚠️ " * 12)


def run_mandatory_searches(client):
    """Layer 2: Force-search critical topics daily regardless of RSS."""
    print("\n🔒 Layer 2 — Running mandatory daily searches...")
    headlines = []

    for query in DAILY_MANDATORY:
        if RUN_COST["spent"] >= SEARCH_BUDGET:
            print(f"  ⏹️  Search budget reached (${RUN_COST['spent']:.2f}); stopping mandatory searches.")
            break
        try:
            message = client.messages.create(
                model="claude-haiku-4-5-20251001",
                max_tokens=700,
                tools=[{"type": "web_search_20250305", "name": "web_search", "max_uses": 1}],
                messages=[{
                    "role": "user",
                    "content": (
                        f"Search the web for: {query}. From the results, list the most "
                        f"important, genuinely newsworthy headlines from TODAY (up to 6) — "
                        f"the biggest, most market-moving and most talked-about stories, "
                        f"not routine stock price ticks. JSON array only, no markdown: "
                        f'[{{"title":"","summary":""}}]. If nothing relevant, return [].'
                    )
                }]
            )
            add_cost(message)
            for block in message.content:
                if block.type == "text":
                    text = block.text.strip()
                    if text.startswith("```"):
                        text = text.split("```")[1]
                        if text.startswith("json"):
                            text = text[4:]
                        text = text.strip()
                    try:
                        items = json.loads(text)
                    except Exception:
                        continue
                    if isinstance(items, dict):
                        items = [items]
                    for data in (items or []):
                        if isinstance(data, dict) and data.get("title"):
                            headlines.append({
                                "title":   data["title"],
                                "content": data.get("summary", ""),
                                "source":  "Mandatory Search",
                                "link":    "",
                            })
                            print(f"  🔒 Mandatory: {data['title'][:60]}...")
        except Exception as e:
            print(f"  ⚠️  Mandatory search failed for '{query}': {e}")

    print(f"  ✅ Layer 2 — Found {len(headlines)} stories")
    return headlines


# ═══════════════════════════════════════════════════════════════
# LAYER 3 — HOMEPAGE SCRAPE
# ═══════════════════════════════════════════════════════════════

HOMEPAGES = [
    {
        "url": "https://economictimes.indiatimes.com/markets",
        "selector": "h3.story-title, h2.story-title, a.story-title",
        "source": "Economic Times"
    },
    {
        "url": "https://economictimes.indiatimes.com/industry",
        "selector": "h3.story-title, h2.story-title, a.story-title",
        "source": "Economic Times Industry"
    },
    {
        "url": "https://www.livemint.com/market",
        "selector": "h2.headline, h2",
        "source": "Mint"
    },
    {
        "url": "https://www.business-standard.com/markets",
        "selector": "h2.headline, h3.headline",
        "source": "Business Standard"
    },
]


def scrape_homepages():
    """Layer 3: Directly scrape homepage headlines as final safety net."""
    headlines = []
    headers = {"User-Agent": "Mozilla/5.0 (compatible; FinanceDigestBot/1.0)"}

    for site in HOMEPAGES:
        try:
            resp = httpx.get(site["url"], headers=headers, timeout=10)
            soup = BeautifulSoup(resp.text, "html.parser")
            tags = soup.select(site["selector"])
            count = 0
            for tag in tags[:20]:
                text = tag.get_text(strip=True)
                link_tag = tag if tag.name == "a" else tag.find("a")
                href = link_tag["href"] if link_tag and link_tag.has_attr("href") else ""
                if text and len(text) > 20:
                    headlines.append({
                        "title":   text,
                        "content": text,
                        "source":  site["source"],
                        "link":    href,
                    })
                    count += 1
            print(f"  🌐 {site['source']}: {count} headlines scraped")
        except Exception as e:
            print(f"  ⚠️  Scrape failed for {site['url']}: {e}")

    print(f"  🌐 Layer 3 — Scraped {len(headlines)} homepage headlines")
    return headlines


# ═══════════════════════════════════════════════════════════════
# LAYER 4 — DYNAMIC WATCHLIST
# ═══════════════════════════════════════════════════════════════

def generate_dynamic_watchlist(client):
    """Ask Claude to generate today's must-search topics dynamically."""
    today = date.today().strftime("%B %d, %Y")

    prompt = f"""You are a senior financial editor for Finance Digest,
an Indian financial news platform for retail investors.

List the 20 most important stories, companies, and developing situations
that Indian investors must track TODAY — {today}.

Think about:
- Named Indian companies with recent major news (results, M&A, CEO changes,
  regulatory action, order wins, earnings warnings, block deals)
- Active RBI/SEBI/government policy developments
- Macro data releases due this week (IIP, CPI, GDP, trade data, fiscal deficit)
- Global events with direct India market impact (oil, Fed, US-India trade,
  geopolitical events affecting Indian exports/imports)
- Sectors under pressure or momentum (earnings season, regulatory cycle,
  monsoon impact, energy policy)
- Ongoing sagas needing daily tracking (HDFC leadership, NSE IPO,
  Adani developments, US-Iran ceasefire, India-China trade, IT sector warnings)
- FII/DII flow trends and block deal activity
- IPO activity, QIP raises, block deals, PE/VC investments in India

Return ONLY a JSON array of 20 specific search queries, each under 8 words.
No markdown, no explanation, no preamble.

Example format:
["KPIT Technologies revenue warning IT sector", "Kotak Deutsche Bank acquisition details"]"""

    try:
        message = client.messages.create(
            model="claude-haiku-4-5-20251001",
            max_tokens=600,
            messages=[{"role": "user", "content": prompt}]
        )
        add_cost(message)

        text = message.content[0].text.strip()
        if text.startswith("```"):
            text = text.split("```")[1]
            if text.startswith("json"):
                text = text[4:]
            text = text.strip()

        queries = json.loads(text)
        print(f"  🧠 Dynamic watchlist: {len(queries)} topics generated")
        return queries

    except Exception as e:
        print(f"  ⚠️  Watchlist generation failed: {e}")
        return []


def run_dynamic_watchlist(client, supabase,
                          existing_titles_data,
                          is_duplicate_story_fn):
    """Layer 4: Search every topic on today's dynamic watchlist."""
    print("\n🧠 Layer 4 — Dynamic Watchlist")
    print("=" * 50)

    queries = generate_dynamic_watchlist(client)
    if not queries:
        print("  ⚠️  No watchlist queries generated, skipping.")
        return 0

    injected = 0

    existing_raw = supabase.table("raw_articles").select("title").execute()
    existing_raw_titles = {
        r["title"].lower().strip() for r in existing_raw.data
    }
    seen_in_batch = set()

    for query in queries:
        if RUN_COST["spent"] >= SEARCH_BUDGET:
            print(f"  ⏹️  Search budget reached (${RUN_COST['spent']:.2f}); stopping watchlist.")
            break
        try:
            message = client.messages.create(
                model="claude-haiku-4-5-20251001",
                max_tokens=400,
                tools=[{"type": "web_search_20250305",
                        "name": "web_search", "max_uses": 1}],
                messages=[{
                    "role": "user",
                    "content": (
                        f"Search for the latest news on: {query}. "
                        f"Find the single most important and recent story. "
                        f"Return JSON only, no markdown: "
                        f'{{"title": "", "summary": "", "source": "", '
                        f'"relevant": true}}'
                    )
                }]
            )
            add_cost(message)

            for block in message.content:
                if block.type == "text":
                    text = block.text.strip()
                    if text.startswith("```"):
                        text = text.split("```")[1]
                        if text.startswith("json"):
                            text = text[4:]
                        text = text.strip()

                    data = json.loads(text)

                    if not data.get("relevant"):
                        continue

                    title   = data.get("title", "").strip()
                    summary = data.get("summary", "").strip()

                    if not title or len(title) < 15:
                        continue
                    if title.lower() in existing_raw_titles:
                        continue
                    if title.lower() in seen_in_batch:
                        continue
                    if is_duplicate_story_fn(title, existing_titles_data):
                        continue

                    supabase.table("raw_articles").insert({
                        "title":    title,
                        "content":  summary if summary else title,
                        "source":   data.get("source", "Dynamic Watchlist"),
                        "category": "indian-markets",
                    }).execute()

                    existing_raw_titles.add(title.lower())
                    seen_in_batch.add(title.lower())
                    injected += 1
                    print(f"  💉 Watchlist: {title[:65]}...")

        except Exception as e:
            print(f"  ⚠️  Watchlist search failed for '{query}': {e}")

    print(f"\n  ✅ Layer 4 — Injected {injected} watchlist stories")
    return injected


# ═══════════════════════════════════════════════════════════════
# SCORING + INJECTION (for Layers 1, 2, 3)
# ═══════════════════════════════════════════════════════════════

def score_headline_importance(client, title, summary):
    """Use Haiku to score if this headline is important enough to force-cover."""
    prompt = f"""You are a financial editor for Indian retail investors.

Score this headline 1-10. Return ONLY JSON, no markdown.

Score 8-10 (must publish) if:
- ANY large deal: acquisition, stake buy/sale, open offer, merger, takeover,
  demerger, block deal, QIP, OFS — especially ₹500cr+ or a famous company
- A big move in value: tens of thousands of crore, billions/$bn, or "lakh crore"
  added or wiped off a company/market (e.g. "Google loses $500 billion")
- A globally famous company's major news (Google, Apple, Nvidia, Tesla, Amazon,
  Microsoft, Meta, Samsung, OpenAI…) with market relevance
- Named Indian company: acquisition, CEO change, fraud, major results, IPO >₹500cr
- RBI or SEBI announcement
- India macro data: GDP, inflation, IIP, trade deficit, external debt
- Direct India impact: oil price spike, US-India trade, Fed decision
- Market structure: exchange news, FII flows data, block deals
- Energy/nuclear/defence policy with named companies
- IPO, QIP, block deal, PE/VC investment, M&A advisory in India

Score 4-7 (publish if relevant):
- Indian sector trend with named companies
- Global macro with India linkage

Score 1-3 (skip):
- US/global lifestyle with zero India angle
- Pure opinion, no new facts
- Sports, celebrity, crime unrelated to markets

Return ONLY: {{"score": 7, "category": "banking-finance", "reason": "one line"}}

Title: {title}
Summary: {summary[:300]}"""

    message = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=100,
        messages=[{"role": "user", "content": prompt}]
    )
    add_cost(message)
    text = message.content[0].text.strip()
    if text.startswith("```"):
        text = text.split("```")[1]
        if text.startswith("json"):
            text = text[4:]
        text = text.strip()
    return json.loads(text)


def inject_important_headlines(client, supabase, headlines,
                               existing_titles_data,
                               is_duplicate_story_fn):
    """Score all headlines from Layers 1-3, inject important ones."""
    injected = 0
    scoring_cost = 0.0
    HAIKU_COST_PER_SCORE = 0.0001

    print(f"\n🔍 Scoring {len(headlines)} headlines from Layers 1-3...")

    existing_raw = supabase.table("raw_articles").select("title").execute()
    existing_raw_titles = {
        r["title"].lower().strip() for r in existing_raw.data
    }
    seen_in_batch = set()

    for h in headlines:
        if RUN_COST["spent"] >= SCORING_BUDGET:
            print(f"  ⏹️  Scoring budget reached (${RUN_COST['spent']:.2f}); stopping headline scoring.")
            break

        title   = h["title"].strip()
        content = h["content"].strip()

        if not title or len(title) < 15:
            continue
        if title.lower() in existing_raw_titles:
            continue
        if title.lower() in seen_in_batch:
            continue
        if is_duplicate_story_fn(title, existing_titles_data):
            continue

        try:
            scored = score_headline_importance(client, title, content)
            scoring_cost += HAIKU_COST_PER_SCORE  # local estimate for the log line only

            score    = scored.get("score", 0)
            category = scored.get("category", "indian-markets")

            if score >= 7:
                supabase.table("raw_articles").insert({
                    "title":    title,
                    "content":  content if len(content) > 50 else title,
                    "source":   h["source"],
                    "category": category,
                }).execute()

                seen_in_batch.add(title.lower())
                injected += 1
                print(f"  💉 Injected [{score}/10] [{category}] {title[:60]}...")
            else:
                print(f"  ⏭️  Skipped [{score}/10] {title[:60]}...")

        except Exception as e:
            print(f"  ❌ Score error on '{title[:40]}...': {e}")

    print(f"\n  ✅ Injected {injected} stories | Scoring cost: ${scoring_cost:.4f}")
    return injected


# ═══════════════════════════════════════════════════════════════
# MASTER PRE-PASS — runs all 4 layers before Pass 1
# ═══════════════════════════════════════════════════════════════

def run_prepass(client, supabase, existing_titles_data,
                is_duplicate_story_fn):
    """Runs all 4 layers and injects important headlines into raw_articles."""
    print("\n" + "=" * 50)
    print("PRE-PASS — Four-Layer News Coverage")
    print("=" * 50)

    all_headlines = []
    all_headlines += fetch_rss_headlines()          # Layer 1
    all_headlines += scrape_homepages()              # Layer 3
    all_headlines += run_mandatory_searches(client)  # Layer 2

    inject_important_headlines(
        client, supabase, all_headlines,
        existing_titles_data, is_duplicate_story_fn
    )

    run_dynamic_watchlist(
        client, supabase,
        existing_titles_data,
        is_duplicate_story_fn
    )

    print("=" * 50)


# ═══════════════════════════════════════════════════════════════
# BUDGET GUARD
# ═══════════════════════════════════════════════════════════════

COST_PER_M_INPUT  = 0.80
COST_PER_M_OUTPUT = 4.00

# TRUE total cap for the whole run (pre-pass searches + scoring + processing),
# now that RUN_COST tracks everything. Kept under $1.00 with margin.
DAILY_BUDGET      = 1.05   # hard cap/day — backstop; raised a touch for the top-news
                           # search pass so major-news fetching isn't starved

# Realistic look-ahead ONLY (a safety buffer for the budget pre-check).
# Actual spend is measured from each response's usage via add_cost().
AVG_INPUT_TOKENS  = 2000   # instructions + up to 3500 chars of article content
AVG_OUTPUT_TOKENS = 1900   # + how_it_works chain + applied concepts (in_news) on top of the earlier fields
COST_PER_ARTICLE  = (
    (AVG_INPUT_TOKENS  / 1_000_000) * COST_PER_M_INPUT +
    (AVG_OUTPUT_TOKENS / 1_000_000) * COST_PER_M_OUTPUT
)

# ── LIMITS: max articles kept per category ──
# banking-finance is 20 = 10 for banking/finance + 10 for investment banking (clubbed)
CATEGORY_LIMITS = {
    "indian-markets":   8,   # was 10
    "us-markets":       7,   # was 10
    "global-economy":   7,   # was 10
    "banking-finance": 18,   # unchanged — clubbed: banking-finance + investment banking
    "macro-policy":     7,   # was 10
    "technology-it":    3,   # was 5
    "pharma-health":    3,   # was 5
    "auto-ev":          3,   # was 5
    "energy-oil":       3,   # was 5
    "metals-mining":    3,   # was 5
    "infrastructure":   3,   # was 5
    "fmcg-consumer":    3,   # was 3
    "renewables":       3,   # was 3
    "real-estate":      3,   # was 3
    "telecom-media":    3,   # was 3
    "crypto":           3,   # new sector
}
# Ceiling sum: 59 articles/day (was 102). At ~$0.0092/article that's ~$0.54 worst-case
# processing cost; combined with a maxed-out pre-pass (~$0.40-0.45) that lands the
# whole run around $0.94-0.99/day.

# ── MINIMUMS: realistic floors per category ──
# banking-finance minimum = 12 (6 banking + 6 IB, achievable daily)
CATEGORY_MINIMUMS = {
    "indian-markets":   6,   # was 7
    "us-markets":       3,   # was 6
    "global-economy":   2,   # was 5
    "banking-finance": 12,   # unchanged — clubbed: higher floor to reflect two topics
    "macro-policy":     3,   # was 5
    "technology-it":    2,   # was 4
    "pharma-health":    1,   # was 3
    "auto-ev":          1,   # was 3
    "energy-oil":       1,   # was 3
    "metals-mining":    1,   # was 3
    "infrastructure":   1,   # was 3
    "fmcg-consumer":    1,   # was 3
    "renewables":       1,   # was 3
    "real-estate":      1,   # was 3
    "telecom-media":    1,   # was 3
    "crypto":           1,   # new sector
}
# Floor sum: 37 articles/day (was 66). At ~$0.0092/article that's ~$0.34 minimum
# processing cost — cheap even on a maxed-out pre-pass day.

CATEGORIES = list(CATEGORY_LIMITS.keys())

CATEGORY_KEYWORDS = {
    "indian-markets":    "Sensex, Nifty, BSE, NSE, Indian stocks, Dalal Street, Indian IPO, FII, DII, rupee vs dollar, SEBI, RBI rate, Nifty Bank",
    "us-markets":        "S&P 500, Dow Jones, NASDAQ, NYSE, Fed rate, US stocks, Wall Street, US IPO, dollar index, US Treasury, US earnings",
    "global-economy":    "IMF, World Bank, global GDP, trade war, sanctions, WTO, G7, G20, emerging markets, global inflation, geopolitics impact on economy",
    "banking-finance":   "bank earnings, NPA, credit growth, NBFC, RBI policy, lending rate, insurance, fintech, loan, deposit rate, SBI, HDFC Bank, ICICI Bank, IPO, QIP, block deal, OFS, rights issue, PE fund, venture capital, M&A advisory, investment bank, Goldman Sachs India, Kotak Investment Banking, ICICI Securities, Axis Capital, private equity, debt raise, fundraise, investment banking deal",
    "macro-policy":      "CPI inflation, WPI, GDP data, IIP, fiscal deficit, government budget, tax policy, government scheme, RBI MPC, unemployment rate",
    "technology-it":     "TCS, Infosys, Wipro, HCL Tech, IT sector, software exports, AI startup, chip, semiconductor, tech layoffs, SaaS, tech IPO",
    "pharma-health":     "pharma company, drug approval, USFDA, clinical trial, hospital, health policy, API, generic drug, Cipla, Sun Pharma, Dr Reddy",
    "auto-ev":           "car sales, two-wheeler, EV policy, electric vehicle, battery, Maruti, Tata Motors, Bajaj, Hero, auto sector, EV subsidy",
    "energy-oil":        "crude oil, Brent, WTI, OPEC, petroleum, natural gas, LNG, ONGC, Reliance oil, fuel price, energy sector",
    "metals-mining":     "steel, aluminium, copper, iron ore, zinc, Tata Steel, JSW, Hindalco, Vedanta, coal, mining, metal prices",
    "infrastructure":    "roads, highways, NHAI, ports, airport, railway, construction, government capex, infra spending, L&T, NIP",
    "fmcg-consumer":     "HUL, Nestle, ITC, Dabur, Marico, FMCG sales, rural consumption, consumer goods, retail demand, FMCG earnings",
    "renewables":        "solar, wind energy, green hydrogen, renewable energy, EV charging, clean energy, NTPC Renewable, Adani Green, ReNew",
    "real-estate":       "housing sales, property prices, REIT, mortgage, home loan, residential demand, commercial property, DLF, Godrej Properties",
    "telecom-media":     "Jio, Airtel, Vi, BSNL, spectrum, 5G, OTT, streaming, telecom tariff, media merger, broadband",
    "crypto":            "Bitcoin, Ethereum, crypto, cryptocurrency, blockchain, Web3, DeFi, stablecoin, token, altcoin, crypto exchange, Binance, Coinbase, WazirX, CoinDCX, BTC, ETH, crypto regulation, RBI crypto, crypto tax, VDA",
}


# ═══════════════════════════════════════════════════════════════
# HELPERS
# ═══════════════════════════════════════════════════════════════

def get_category_counts():
    counts = {cat: 0 for cat in CATEGORIES}
    result = supabase.table("processed_articles").select("category").execute()
    for row in result.data:
        cat = row.get("category")
        if cat in counts:
            counts[cat] += 1
    return counts


def _sb_retry(fn, tries=3, delay=3, what="Supabase call"):
    # Supabase/Postgrest occasionally read-times-out on flaky networks. Retry a
    # few times with a short backoff before giving up.
    for i in range(tries):
        try:
            return fn()
        except Exception as e:
            if i == tries - 1:
                raise
            print(f"  ⏳ {what} timed out ({type(e).__name__}); retry {i + 1}/{tries - 1} in {delay}s…")
            time.sleep(delay)


def enforce_per_category_limit():
    # Trim ONLY today's articles to the per-category display limit. Older days are
    # left untouched so the 30-day "previous days" archive survives. (Previously
    # this trimmed across all time, deleting the whole archive down to ~one day.)
    # This is a best-effort cleanup step: articles are ALREADY saved by the time it
    # runs, so a transient DB timeout here must never fail the whole run.
    ist_midnight = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).replace(hour=0, minute=0, second=0, microsecond=0)
    cutoff = (ist_midnight - timedelta(hours=5, minutes=30)).isoformat()
    print("\n🔢 Enforcing per-category limits (today only)...")
    sel = "id, title, created_at" + (", coverage_count" if "coverage_count" in AVAILABLE_OPT_COLS else "")
    for category in CATEGORIES:
        limit = CATEGORY_LIMITS[category]
        try:
            articles = _sb_retry(lambda: (
                supabase.table("processed_articles")
                .select(sel)
                .eq("category", category)
                .gte("created_at", cutoff)
                .order("created_at", desc=True)
                .execute()
            ), what=f"[{category}] fetch")
            if len(articles.data) > limit:
                # Keep the most IMPORTANT `limit` stories (newest breaks ties), so
                # a major OR widely-covered story is never trimmed for a routine one.
                rows = sorted(
                    articles.data,
                    key=lambda r: (story_importance(r.get("title", "")) + coverage_boost(r.get("coverage_count")),
                                   r.get("created_at", "")),
                    reverse=True,
                )
                ids_to_delete = [r["id"] for r in rows[limit:]]
                for aid in ids_to_delete:
                    _sb_retry(lambda aid=aid: supabase.table("processed_articles").delete().eq("id", aid).execute(),
                              what=f"[{category}] delete")
                print(f"  🗑️  [{category}] Trimmed today → kept {limit}")
            else:
                print(f"  ✅ [{category}] {len(articles.data)}/{limit} today — OK")
        except Exception as e:
            # Skip this category's trim rather than crashing the run.
            print(f"  ⚠️  [{category}] limit-enforcement skipped after retries: {type(e).__name__}")


def get_title_fingerprint(title):
    numbers  = {n for n in re.findall(r'\d+(?:\.\d+)?', title) if float(n) > 5}
    caps     = set(re.findall(r'\b[A-Z][a-z]{2,}\b', title))
    entities = set(re.findall(
        r'\b(rbi|sebi|nse|bse|nifty|sensex|fed|mpc|ipo|fii|dii|npa|gdp|cpi|wpi|repo|usfda|opec|imf)\b',
        title.lower()
    ))
    return numbers, caps, entities


def get_existing_titles():
    # Only look back ~48h for duplicates. We now RETAIN 30 days for the archive,
    # but dedup must stay a short window — otherwise recurring daily topics
    # (Sensex/Nifty/RBI/GDP moves) get fuzzy-matched against weeks of past
    # titles and rejected, starving the run. Same-story reposts appear within a
    # day or two, which this window still catches.
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=48)).isoformat()
    result = (supabase.table("processed_articles")
              .select("id, title")
              .gte("created_at", cutoff)
              .execute())
    # 3-tuple: (title, fingerprint, processed_id). The id lets a later duplicate
    # of the same event be CREDITED to the story it matches (coverage count),
    # instead of just being dropped. Older 2-tuple callers still work —
    # find_duplicate_match treats the id as optional.
    return [(r["title"], get_title_fingerprint(r["title"]), r["id"])
            for r in result.data if r.get("title")]


# Generic capitalised/acronym tokens that must NOT anchor a cluster on their own
# (else every "India…"/"Sensex…"/"Government…" story would wrongly merge).
_GENERIC_TOK = {
    "india", "indian", "sensex", "nifty", "bse", "nse", "market", "markets",
    "stock", "stocks", "shares", "share", "rupee", "crore", "lakh", "today",
    "report", "reports", "update", "news", "economy", "business", "government",
    "centre", "ministry", "first", "biggest", "major", "mega", "huge", "new",
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
}

def _strong_tokens(title):
    """Distinctive names in a headline: proper-noun brands (Infosys, Bisleri) and
    acronyms (RBI, GST, IPO, TCS), minus generic words. Two headlines sharing
    these name the same players — the basis for clustering people/deal/policy
    events that carry no shared number."""
    t = title or ""
    brands = {w.lower() for w in re.findall(r'\b[A-Z][a-z]{2,}\b', t)}
    acro   = {w.lower() for w in re.findall(r'\b[A-Z]{2,5}\b', t)}
    return (brands | acro) - _GENERIC_TOK


def find_duplicate_match(title, existing_titles_data):
    """Return the existing entry this title duplicates (same underlying event),
    or None. Entries may be (title, fingerprint) or (title, fingerprint, id);
    the id, when present, identifies the processed story to credit coverage to."""
    n1, c1, e1 = get_title_fingerprint(title)
    st1        = _strong_tokens(title)

    def kw(t):
        t = re.sub(r'\b(the|a|an|in|on|at|to|of|for|by|as|its|with|after|amid|says|report|reports|per|cent|yoy|qoq|quarter|results|earnings|beats|misses)\b', ' ', t.lower())
        return set(w for w in re.findall(r'\b[a-z]{4,}\b', t))

    kw1 = kw(title)
    for entry in existing_titles_data:
        existing_title = entry[0]
        n2, c2, e2     = entry[1]
        if (c1 & c2) and (n1 & n2):
            return entry
        if (e1 & e2) and (n1 & n2):
            return entry
        kw2 = kw(existing_title)
        jac = (len(kw1 & kw2) / len(kw1 | kw2)) if (kw1 and kw2) else 0
        if jac >= 0.55:
            return entry
        # Name-anchored clustering (no number needed): two shared distinctive
        # names ⇒ same event (CEO exit, deal, policy); one shared name plus real
        # wording overlap ⇒ same event. Guards conglomerates — "Reliance Jio" vs
        # "Reliance Retail" share only ONE name and little overlap, so they don't
        # merge.
        shared = st1 & _strong_tokens(existing_title)
        if len(shared) >= 2:
            return entry
        if len(shared) >= 1 and jac >= 0.3:
            return entry
    return None


def is_duplicate_story(title, existing_titles_data):
    return find_duplicate_match(title, existing_titles_data) is not None


def get_unprocessed_articles():
    processed     = supabase.table("processed_articles").select("raw_article_id").execute()
    processed_ids = [p["raw_article_id"] for p in processed.data]
    raw           = supabase.table("raw_articles").select("*").execute()
    return [a for a in raw.data if a["id"] not in processed_ids]


def is_valid_output(processed_data):
    simplified = processed_data.get("simplified_article", "")
    investor   = processed_data.get("investor_take", "")
    glossary   = processed_data.get("glossary", [])
    parts = simplified.strip().split("\n\n")
    if len(parts) < 2: return False
    if len(parts[0].strip()) < 30: return False
    if len(parts[1].strip()) < 50: return False
    if len(investor.strip()) < 40: return False
    if not isinstance(glossary, list): return False
    return True


# ═══════════════════════════════════════════════════════════════
# ARTICLE PROCESSING
# ═══════════════════════════════════════════════════════════════

def extract_json(raw):
    """Parse the model's JSON, tolerating code fences AND output that was cut
    off by max_tokens. On a clean parse it just works; on a truncated response
    it closes the dangling string/brackets so the fields that DID complete are
    still usable — instead of dropping the whole article."""
    t = (raw or "").strip()
    if t.startswith("```"):
        t = t.split("```")[1]
        if t.startswith("json"):
            t = t[4:]
        t = t.strip()
    try:
        return json.loads(t)
    except json.JSONDecodeError:
        pass
    # Best-effort repair of a truncated object.
    stack, in_str, esc = [], False, False
    for ch in t:
        if in_str:
            if esc:            esc = False
            elif ch == "\\":   esc = True
            elif ch == '"':    in_str = False
            continue
        if ch == '"':          in_str = True
        elif ch in "{[":       stack.append(ch)
        elif ch in "}]":
            if stack:          stack.pop()
    repaired = t
    if in_str:
        repaired += '"'
    repaired = repaired.rstrip().rstrip(",")
    for opener in reversed(stack):
        repaired += "}" if opener == "{" else "]"
    try:
        return json.loads(repaired)
    except json.JSONDecodeError:
        return None


# ── Stage 1b: the Analytical layer, generated only for MAJOR stories ──────────
# Appended to the strict prompt when deep=True. Keeps the same plain-language
# rules; strict "only real data, never fabricate" guard on every viz spec.
DEEP_BLOCK = """

━━━ MAJOR STORY — ALSO PRODUCE THE ANALYTICAL LAYER ━━━
This is a major story, so ALSO add two keys to the ACCEPT JSON: "analytical" and "viz".
Keep the SAME plain-language rules (short sentences, define terms, detailed-but-easy). Use ONLY facts in the content — NEVER invent numbers, dates, quotes or events.

"analytical": {
  "full_story": "the complete story in plain words as 2-4 short paragraphs — what happened, in depth, with every relevant figure and name actually in the source",
  "background": "2-3 sentences of prior context that led up to this (well-known background only; \\"\\" if self-contained)",
  "breakdown": ["3-6 short plain-sentence steps of the cause-and-effect / how-it-works chain; define a term inline the first time it appears"],
  "stakeholders": [{"group":"who, e.g. Home-loan borrowers","effect":"positive|negative|mixed","note":"one plain sentence on how it affects them and why"}],
  "implications": ["area: a plain-language effect and the reasoning — NO invented figures; 2-4 items"],
  "perspectives": {"cautious":"one balanced cautious/bearish read","supportive":"one balanced supportive/bullish read"},
  "whats_next": [{"when":"a real timeframe or event from the source, e.g. 'Next quarter' / 'Feb 2027'","what":"what to watch"}],
  "bigger_picture": "1-2 sentences zooming out to the broader trend",
  "final_assessment": "a balanced closing read — information, NOT a buy/sell verdict"
}

"viz": an array of 1-3 visual specs, each included ONLY when its data is actually present in the content. NEVER fabricate data points; if the source lacks the data for a chart, leave it out. Allowed shapes:
  {"type":"before_after","title":"...","a_label":"Old","a_value":"6.50%","b_label":"New","b_value":"6.25%","note":"what changed","source":"who reported it"} — one headline metric that moved from a clear old to a new value.
  {"type":"trend","title":"...","unit":"%","points":[{"x":"label","y":<number>}],"source":"...","note":"illustrative if approximate"} — ONLY if the source gives the historical series; else omit.
  {"type":"timeline","title":"How it unfolded","events":[{"when":"date/label from source","what":"..."}]} — only for developing stories with real dated events.
  {"type":"bars","title":"...","unit":"...","series":[{"label":"...","value":<number>}],"source":"..."} — e.g. quarterly revenue/profit or funding per round, real figures only.
  {"type":"deal","acquirer":"...","target":"...","value":"₹...","stake":"...","note":"..."} — for M&A, from the stated terms.
Order by usefulness. If no viz has real data, use [].

Because you are filling "analytical", leave "detailed_article", "market_impact" and "what_this_means" as "" (do NOT write them) — the analytical layer replaces them, and repeating the content wastes space. Still fill "background" normally.
"""


def _derive_legacy_from_analytical(p):
    """Majors emit the structured `analytical` layer instead of the loose legacy
    prose (saves tokens). Populate the legacy columns the current site reads from
    that layer so nothing regresses while the new reader is wired up (Stage 2)."""
    a = p.get("analytical") or {}
    simple = p.get("simple") or {}
    def blank(v):
        return not v or (isinstance(v, str) and not v.strip())

    if blank(p.get("detailed_article")):
        parts = []
        if (a.get("full_story") or "").strip():
            parts.append(a["full_story"].strip())
        if (a.get("bigger_picture") or "").strip():
            parts.append("**The bigger picture.** " + a["bigger_picture"].strip())
        if (a.get("final_assessment") or "").strip():
            parts.append("**Final assessment.** " + a["final_assessment"].strip())
        if parts:
            p["detailed_article"] = "\n\n".join(parts)

    if blank(p.get("market_impact")):
        imps = a.get("implications")
        if isinstance(imps, list) and imps:
            p["market_impact"] = "\n\n".join(str(x).strip() for x in imps if str(x).strip())

    if blank(p.get("what_this_means")) and (simple.get("what_it_means") or "").strip():
        p["what_this_means"] = simple["what_it_means"].strip()

    if blank(p.get("background")) and (a.get("background") or "").strip():
        p["background"] = a["background"].strip()


def _sources_block(sources):
    """A prompt block listing how OTHER outlets reported the SAME event, so the
    model writes ONE original FinanceDigest account cross-checked across sources
    (snippets are already harvested — no extra fetch, ~+1k input tokens max).
    Faithfulness is REINFORCED here: use only facts present across the material,
    prefer the most consistently reported figure, never invent."""
    if not sources:
        return ""
    lines = []
    for s in sources[:5]:                       # cap at 5 outlets → bounds input cost
        src  = (s.get("source") or "another outlet").strip()
        ttl  = (s.get("title") or "").strip()
        snip = (s.get("snippet") or "").strip()[:400]
        lines.append(f'  • {src}: "{ttl}" — {snip}')
    return f"""

━━━ MANY OUTLETS COVERED THIS — WRITE FINANCEDIGEST'S OWN STORY ━━━
{len(sources) + 1} outlets reported this same event. The PRIMARY article is given below (Title/Content); here is how OTHER outlets reported the SAME story:
{chr(10).join(lines)}

Write FinanceDigest's OWN account, in your own plain words — do NOT copy any single outlet's phrasing or structure. Combine only what these sources JOINTLY establish. Use ONLY facts that appear in the primary article or the summaries above; where outlets differ on a figure or detail, use the one reported most consistently and NEVER invent one or split the difference. (This cross-checking across outlets is exactly what makes the story trustworthy — lean on it.)"""


def process_strict(title, content, feed_category, deep=False, sources=None):
    category_hint = f"""
The RSS feed that supplied this article was tagged as: "{feed_category}".
Treat this ONLY as a weak hint — decide the category from the article's ACTUAL
content and ignore the hint whenever they disagree. Feeds are broad and often
wrong: a "wealth"/personal-finance feed carries deposits, FDs, insurance, tax and
NRI stories, which are "banking-finance" or "macro-policy", NEVER "real-estate";
a generic "industry" feed mixes autos, FMCG, telecom, metals and energy together.

Category keyword reference:
{chr(10).join(f'  • {k}: {v}' for k, v in CATEGORY_KEYWORDS.items())}
"""

    prompt = f"""You are a financial news editor for an India-based financial news platform. Your reader has ZERO finance knowledge — assume they've never heard terms like OEM, repo rate, FII, EBITDA, margin or yield. Your job: filter weak articles, then explain the good ones so this reader FULLY understands what happened and how it works. Two rules in EVERY section: (1) the first time a technical or industry term appears, define it in plain everyday words right there (e.g. "OEM — a company that makes products another brand sells under its own name"); (2) always explain HOW and WHY something happened — the cause-and-effect chain (A led to B because…) — never just state the fact.

━━━ PLAIN LANGUAGE (applies to EVERY field you write) ━━━
Write for a smart 16-year-old with zero finance background. Short sentences — aim under 18 words. Everyday words, active voice, warm but not casual. Define any unavoidable term in plain words the first time it appears. NEVER use jargon without a plain gloss, and NEVER sound like a press release or a textbook. "Detailed" must still be EASY to read — depth comes from clear explanation, not big words or long sentences.

━━━ STEP 1: FILTER ━━━
REJECT if: celebrity gossip, sports money, product ads, opinion columns, tick-by-tick intraday updates, property listings, personal lifestyle articles.
ACCEPT if ANY of these: central bank decisions, economic data (GDP/CPI/IIP), major company earnings/results, government policy, M&A/deals, commodity/currency moves, regulatory shifts, contract wins, analyst upgrades/downgrades, IPO news, company expansions, sector trends, fund flows (FII/DII), price hikes, capacity additions, new product launches with financial impact, investment banking deals (IPO, QIP, block deal, PE/VC).
WHEN IN DOUBT — ACCEPT. It is better to accept a borderline article than reject a useful one.

━━━ STEP 2: CATEGORY ━━━
{category_hint}
Pick EXACTLY ONE:
  "indian-markets" | "us-markets" | "global-economy" | "technology-it" |
  "pharma-health"  | "auto-ev"    | "energy-oil"      | "metals-mining" |
  "infrastructure" | "fmcg-consumer" | "renewables"   | "real-estate"   |
  "telecom-media"  | "banking-finance" | "macro-policy" | "crypto"

Use "banking-finance" for: bank earnings, NPA, RBI lending policy, NBFC, credit growth, deposit rates, insurance, AND investment banking deals — IPOs, QIPs, block deals, OFS, PE/VC investments, M&A advisory, fundraising rounds.
Use "crypto" for: Bitcoin, Ethereum and other cryptocurrencies, blockchain, Web3/DeFi, stablecoins, tokens, crypto exchanges (Binance, Coinbase, WazirX, CoinDCX) and crypto regulation/tax. (A fintech bank that merely mentions crypto stays "banking-finance".)
If the story is foreign/global with no Indian company or market involved, prefer "global-economy" (or "us-markets" for US market/Fed/Wall Street news).

━━━ STEP 3: IMPORTANCE ━━━
Set is_headline: false for all articles.

━━━ STEP 4: WRITE ━━━
HEADLINE: a short, punchy, plain-English headline for the card — 4 to 9 words, ideally under 55 characters. Hook the reader's curiosity in everyday language (a crisp claim or a "why/how" angle), like a smart explainer newsletter (think Finshots). NO source names, NO ticker symbols or jargon dumps, NO ALL-CAPS, and NO clickbait or overpromising — it must be fully accurate to the story. Examples: "Why banks just cut NRI deposit rates", "Foreign investors are back — and buying", "India's GDP test lands today".
PART 1: 1 sentence, max 25 words. WHO+WHAT+number+impact.
PART 2: 4 sentences, max 110 words. Before/What/Effect/Watch.
PART 3 (MANDATORY): 2 sentences, max 40 words. Explain the likely implication for investors and why, in neutral analytical language (avoid "good/bad" verdicts). One thing to watch.
GLOSSARY: 2-3 unfamiliar terms, max 20 words each.
CONCEPTS: 1-3 finance/economics CONCEPTS this story touches. For each, write TWO things: (1) "explanation" — what the concept is, in 2-3 plain-English sentences a total beginner can follow (deeper than the glossary's short definitions); (2) "in_news" — 1-2 sentences on how this exact concept plays out in THIS specific story (name the companies/numbers/events from the article, e.g. "The Fed's 0.25% cut is what makes car loans cheaper — the first domino behind Sona's new order"). Only include concepts genuinely relevant to the story; if none, use []. Format each as {{"name":"...","explanation":"...","in_news":"..."}}.
KEY NUMBERS (a visual stat display): pull 2-4 of the most important figures FROM THIS STORY. Each tile = {{"label":"2-3 word label","value":"the figure exactly as stated, with ₹/%/units","change":"the move if any, e.g. '+0.4%' / '+15 bps' / '₹1,200 cr' / 'Unchanged' — else ''","dir":"up|down|flat","why":"ONE short plain-language sentence — what this figure means or why it matters (powers a tap-to-explore card); '' if truly self-explanatory"}}. Use ONLY real figures in the content; NEVER invent. Order by importance. If the story has no meaningful numbers, use [].
HOW IT WORKS: 3-6 short steps that walk a reader with ZERO finance knowledge through the cause-and-effect chain of this story — how one thing led to the next (A → B → C). The FIRST time a technical or industry term appears (OEM, repo rate, FII, yield, EBITDA, margin, etc.), define it in plain everyday words right inside that step. Each step is one plain sentence; each should follow logically from the last, ending with the outcome in the story. Use ONLY facts in the content; never invent. If the story is too simple to have a chain, use []. Format as a JSON array of strings: ["step 1 ...","step 2 ...",...].

━━━ STEP 4B: SIMPLE MODE (MANDATORY — the 30-second read for every reader) ━━━
Fill "simple" with four tiny parts, in the plainest possible words:
  what_happened: 2-3 short sentences — the main development, understandable with ZERO background.
  why_important: 2-3 short sentences — why it matters (to people, businesses, markets or the economy).
  what_it_means: 1-3 sentences — the real-life, practical consequence. Mention ONLY consequences that actually apply; do not force all of them.
  key_takeaway: ONE strong sentence — the single thing to remember.
Do NOT repeat the headline verbatim. The four parts together must be readable in under a minute.

━━━ STEP 4C: STORY TYPE ━━━
Set "story_type" to the ONE that best fits (it decides which visuals the app shows):
  "rbi-rates" | "budget-tax" | "corporate-results" | "m&a" | "startup-funding" |
  "markets" | "oil-commodity" | "global-trade" | "tech-ai" | "fraud-investigation" |
  "company-general" | "economy-data" | "other"

━━━ STEP 5: THE FULL PICTURE (deep dive for the "Read in full" view) ━━━
Write a detailed, structured explainer in the SAME simple 16-year-old-friendly voice, as several short paragraphs, each beginning with its own bold label. Use the labels that fit the story — for example:
  "**What happened.** ..."  "**The bigger picture.** ..."
  "**What it means for borrowers/investors.** ..."  "**The outlook / what to watch.** ..."
Do NOT write a "**Why it happened.**" paragraph — the cause-and-effect chain is already covered by HOW IT WORKS above, so don't repeat it here; focus on WHAT happened, the bigger picture and the outlook.
Do NOT write a "**The numbers.**" paragraph — the key figures already appear as KEY NUMBERS tiles, so don't re-list them here (weave only essential context).
GO AS DEEP AS THE SOURCE ACTUALLY SUPPORTS — pull in every relevant figure, name, decision split and driver that is present in the content. CRITICAL: use ONLY facts in the content. Do NOT pad, repeat, or invent to fill length. If the source is thin, write fewer paragraphs — a short, true deep dive beats a long, padded one.

━━━ STEP 6: MARKET IMPACT (in words — NO invented numbers) ━━━
2 short paragraphs explaining what could plausibly happen to markets, sectors and instruments, and WHY — as reasoning, not data. e.g. "rate-sensitive sectors like real estate and autos may stay soft because loans don't get cheaper". Do NOT state specific index/stock/percentage moves unless they are explicitly in the content. Reason it out; never fabricate figures.

━━━ STEP 7: WHAT THIS MEANS FOR YOU ━━━
1 short paragraph, 2-3 sentences: the practical angle for an ordinary Indian retail investor / saver (EMIs, FDs, jobs, everyday costs). Plain and concrete.

━━━ STEP 8: CARD METADATA ━━━
sentiment: one of "bullish" | "bearish" | "neutral" — the market read of this story.
difficulty: one of "Easy" | "Medium" | "Hard" — how much finance knowledge it takes to follow.
stat: the single most important NUMBER stated in the article for the card (e.g. "6.5%", "+640", "₹8,500cr"). If the article has no clear headline number, use "".
stat_label: a 2-4 word label for that number (e.g. "repo rate held"). "" if no stat.

Return ONLY valid JSON:
REJECT: {{"verdict":"reject"}}
ACCEPT: {{"verdict":"accept","category":"<str>","is_headline":false,"story_type":"<one from STEP 4C>","simple":{{"what_happened":"","why_important":"","what_it_means":"","key_takeaway":""}},"headline":"<short punchy plain-English headline>","simplified_article":"PART1\\n\\nPART2","investor_take":"PART3","glossary":[{{"word":"","meaning":""}}],"concepts":[{{"name":"","explanation":"","in_news":""}}],"key_numbers":[{{"label":"","value":"","change":"","dir":"up|down|flat","why":""}}],"impact_bars":[{{"name":"<stock, sector or index this news most affects, e.g. Reliance, Nifty IT, Bank Nifty>","dir":"up|down","mag":"<integer 1-5: how strongly the news pushes it, judged from the news — do NOT invent a percentage>"}}],"how_it_works":["step 1","step 2"],"detailed_article":"**What happened.** ...\\n\\n**The bigger picture.** ...\\n\\n**The outlook.** ...","market_impact":"PARA1\\n\\nPARA2","what_this_means":"...","background":"<2-3 plain-English sentences of prior context a first-time reader needs to understand this story — what led up to it, who the players are, why it matters now; use ONLY well-known background, never invent facts; empty string \\"\\" if the story is fully self-contained>","sentiment":"bullish|bearish|neutral","difficulty":"Easy|Medium|Hard","stat":"","stat_label":""}}

"""

    if deep:
        prompt += DEEP_BLOCK
    prompt += _sources_block(sources)
    prompt += f"\n\nTitle: {title}\nContent: {content[:3500]}"

    message = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=5500 if deep else 4096,
        messages=[{"role": "user", "content": prompt}]
    )
    add_cost(message)
    parsed = extract_json(message.content[0].text)
    if parsed is None:
        return None
    if parsed.get("verdict") == "reject":
        return None
    if deep and isinstance(parsed.get("analytical"), dict):
        _derive_legacy_from_analytical(parsed)
    return parsed


def process_relaxed(title, content, hint_category):
    prompt = f"""You are filling out news sections that are short on articles, so accept generously — ONLY reject if completely unrelated to finance or business (celebrity gossip, sports money, ads, property listings, lifestyle).
ACCEPT quarterly results, company updates, sector news, price moves, analyst reports, industry data, contract wins, expansions, fund flows, IPOs, block deals, PE investments.

CATEGORY — classify by the article's ACTUAL content; never force a category to fill a quota. This feed was loosely tagged "{hint_category}", but ignore that if the content says otherwise. Pick EXACTLY ONE:
  "indian-markets" | "us-markets" | "global-economy" | "technology-it" |
  "pharma-health"  | "auto-ev"    | "energy-oil"      | "metals-mining" |
  "infrastructure" | "fmcg-consumer" | "renewables"   | "real-estate"   |
  "telecom-media"  | "banking-finance" | "macro-policy" | "crypto"
Rules: "banking-finance" = bank/NBFC news, deposit & lending rates, insurance, AND investment-banking deals (IPO/QIP/block deal/OFS/PE/VC/M&A). "real-estate" = ONLY property, housing, REITs, home loans — never personal-finance or deposits. "renewables" = ONLY solar/wind/green-hydrogen/clean energy — EV and car news is "auto-ev". "fmcg-consumer" = consumer goods (HUL, ITC, Nestle) — pharma is "pharma-health". "crypto" = Bitcoin/Ethereum/cryptocurrencies, blockchain, Web3/DeFi, stablecoins, crypto exchanges and crypto regulation/tax.

WRITE — PLAIN WORDS: short sentences (aim under 18 words), everyday language, define any term the first time it appears; "detailed" must still be easy to read.
SIMPLE MODE (MANDATORY — the 30-second read): fill "simple" = {{"what_happened":"2-3 short sentences, zero background needed","why_important":"2-3 sentences, why it matters","what_it_means":"1-3 sentences, only the consequences that actually apply","key_takeaway":"ONE strong sentence to remember"}}. Do not repeat the headline.
STORY TYPE: set "story_type" to ONE of "rbi-rates"|"budget-tax"|"corporate-results"|"m&a"|"startup-funding"|"markets"|"oil-commodity"|"global-trade"|"tech-ai"|"fraud-investigation"|"company-general"|"economy-data"|"other".
HEADLINE: a short, punchy, plain-English headline — 4 to 9 words, under ~55 chars. Curiosity-hooking everyday language (like a smart explainer newsletter), accurate, NO source names/jargon/ALL-CAPS/clickbait.
PART 1: 1 sentence, max 25 words. WHO+WHAT+number+impact.
PART 2: 4 sentences, max 110 words. Before/What/Effect/Watch.
PART 3 (MANDATORY): 2 sentences, max 40 words. Explain the likely implication for investors and why, in neutral analytical language (avoid "good/bad" verdicts). One thing to watch.
GLOSSARY: 1-2 terms max.
CONCEPTS: 1-3 finance/economics concepts the story touches. For each: "explanation" (what it is, 2-3 plain sentences, deeper than the glossary) AND "in_news" (1-2 sentences on how this concept plays out in THIS story, naming its companies/numbers/events). If none are relevant, use []. Format {{"name":"...","explanation":"...","in_news":"..."}}.
KEY NUMBERS: 2-4 of the most important figures FROM THIS STORY as tiles {{"label":"2-3 words","value":"figure with ₹/%/units","change":"the move e.g. '+0.4%'/'₹1,200 cr'/'Unchanged' or ''","dir":"up|down|flat","why":"one short plain sentence on what it means; '' if obvious"}}. ONLY real figures in the content; never invent. If none, use [].
HOW IT WORKS: 3-6 short steps walking a ZERO-knowledge reader through this story's cause-and-effect chain (A → B → C). Define any technical/industry term (OEM, repo rate, FII, yield…) in plain words the first time it appears. One plain sentence per step, each following from the last, ending at the story's outcome. ONLY facts in the content; never invent. If too simple for a chain, use []. Format as a JSON array of strings.
THE FULL PICTURE (deep dive): several short paragraphs, each with a bold label ("**What happened.** ...", "**The bigger picture.** ...", "**The outlook.** ..."). Do NOT write a "**Why it happened.**" paragraph — the cause is already covered by HOW IT WORKS; don't repeat it. Do NOT write a "**The numbers.**" paragraph — figures show as KEY NUMBERS tiles. Go as deep as the source supports; use ONLY facts in the content; never pad or invent — a short true deep dive beats a padded one.
MARKET IMPACT (in words): 2 short paragraphs on what could happen to markets/sectors and WHY, as reasoning — NO specific figures unless in the content, never fabricated.
WHAT THIS MEANS FOR YOU: 1 short paragraph, the practical retail-investor/saver angle.
CARD METADATA: sentiment ("bullish"|"bearish"|"neutral"), difficulty ("Easy"|"Medium"|"Hard"), stat (key number from the article or ""), stat_label (2-4 words or "").

Return ONLY valid JSON:
REJECT: {{"verdict":"reject"}}
ACCEPT: {{"verdict":"accept","category":"<one of the categories listed above>","is_headline":false,"story_type":"<see STORY TYPE>","simple":{{"what_happened":"","why_important":"","what_it_means":"","key_takeaway":""}},"headline":"<short punchy plain-English headline>","simplified_article":"PART1\\n\\nPART2","investor_take":"PART3","glossary":[{{"word":"","meaning":""}}],"concepts":[{{"name":"","explanation":"","in_news":""}}],"key_numbers":[{{"label":"","value":"","change":"","dir":"up|down|flat","why":""}}],"impact_bars":[{{"name":"<stock, sector or index this news most affects, e.g. Reliance, Nifty IT, Bank Nifty>","dir":"up|down","mag":"<integer 1-5: how strongly the news pushes it, judged from the news — do NOT invent a percentage>"}}],"how_it_works":["step 1","step 2"],"detailed_article":"**What happened.** ...\\n\\n**The bigger picture.** ...\\n\\n**The outlook.** ...","market_impact":"PARA1\\n\\nPARA2","what_this_means":"...","background":"<2-3 plain-English sentences of prior context a first-time reader needs to understand this story — what led up to it, who the players are, why it matters now; use ONLY well-known background, never invent facts; empty string \\"\\" if the story is fully self-contained>","sentiment":"bullish|bearish|neutral","difficulty":"Easy|Medium|Hard","stat":"","stat_label":""}}

Title: {title}
Content: {content[:3500]}"""

    message = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=3600,
        messages=[{"role": "user", "content": prompt}]
    )
    add_cost(message)
    parsed = extract_json(message.content[0].text)
    if parsed is None:
        return None
    return None if parsed.get("verdict") == "reject" else parsed


def save_processed_article(raw_article, processed_data):
    if not processed_data.get("investor_take"):
        processed_data["investor_take"] = "Markets may react as more details emerge."
    if not processed_data.get("glossary"):
        processed_data["glossary"] = []
    data = {
        "raw_article_id": raw_article["id"],
        "title":          raw_article["title"],
        "source":         raw_article["source"],
        "image_url":      raw_article.get("image_url"),
        "simplified_article": processed_data["simplified_article"],
        "investor_take":  processed_data.get("investor_take", ""),
        "glossary":       processed_data["glossary"],
        "category":       processed_data.get("category", "global-economy"),
        "is_headline":    False,
    }

    # Normalise the enriched fields, then write only the columns that exist.
    sentiment = (processed_data.get("sentiment") or "neutral").strip().lower()
    if sentiment not in ("bullish", "bearish", "neutral"):
        sentiment = "neutral"
    difficulty = (processed_data.get("difficulty") or "Medium").strip().capitalize()
    if difficulty not in ("Easy", "Medium", "Hard"):
        difficulty = "Medium"
    opt = {
        "detailed_article": (processed_data.get("detailed_article") or "").strip(),
        "market_impact":    (processed_data.get("market_impact") or "").strip(),
        "what_this_means":  (processed_data.get("what_this_means") or "").strip(),
        "background":       (processed_data.get("background") or "").strip(),
        "sentiment":        sentiment,
        "difficulty":       difficulty,
        "stat":             (processed_data.get("stat") or "").strip(),
        "stat_label":       (processed_data.get("stat_label") or "").strip(),
        "headline":         (processed_data.get("headline") or "").strip(),
        "concepts":         processed_data["concepts"] if isinstance(processed_data.get("concepts"), list) else [],
        "key_numbers":      processed_data["key_numbers"] if isinstance(processed_data.get("key_numbers"), list) else [],
        "how_it_works":     processed_data["how_it_works"] if isinstance(processed_data.get("how_it_works"), list) else [],
        "impact_bars":      processed_data["impact_bars"] if isinstance(processed_data.get("impact_bars"), list) else [],
        # Coverage starts at 1 (this outlet). The processing loop bumps it and
        # appends more {name, link} entries as other outlets' same-event articles
        # are merged in, then flushes the totals at end of run.
        "coverage_count":   1,
        "sources":          ([{"name": raw_article.get("source"), "link": raw_article.get("link")}]
                             if raw_article.get("source") else []),
        # Two-Mode reader: Simple (every story) + Analytical/viz (majors, Stage 1b).
        "simple":           processed_data["simple"] if isinstance(processed_data.get("simple"), dict) else {},
        "analytical":       processed_data["analytical"] if isinstance(processed_data.get("analytical"), dict) else {},
        "viz":              processed_data["viz"] if isinstance(processed_data.get("viz"), list) else [],
        "story_type":       (processed_data.get("story_type") or "").strip(),
    }
    for col in OPTIONAL_COLS:
        if col in AVAILABLE_OPT_COLS:
            data[col] = opt[col]
    return supabase.table("processed_articles").insert(data).execute()


# ═══════════════════════════════════════════════════════════════
# MAIN RUN
# ═══════════════════════════════════════════════════════════════

def run():
    RUN_COST["spent"] = 0.0
    total_minimum = sum(CATEGORY_MINIMUMS.values())

    # Detect which enrichment columns exist; missing ones are skipped on insert
    # (never breaks the run) and reported with the SQL to enable them.
    detect_optional_columns()

    print("=" * 50)
    print(f"💰 Total run budget: ${DAILY_BUDGET:.2f} (searches + processing) | ~${COST_PER_ARTICLE:.4f}/article")
    print(f"   Total minimum target: {total_minimum} articles")
    print("=" * 50)

    # ════ PRE-PASS: Four-Layer Coverage ════
    existing_titles_data_early = get_existing_titles()
    run_prepass(
        client, supabase,
        existing_titles_data_early,
        is_duplicate_story
    )

    # Pre-pass web searches + scoring already spent this much; the processing
    # loop below counts it so DAILY_BUDGET caps the WHOLE run.
    running_cost = RUN_COST["spent"]
    print(f"\n💰 Pre-pass spend so far: ${running_cost:.3f} (of ${DAILY_BUDGET:.2f} total)")

    # ════ PASS 1 — Strict ════
    print("\nPASS 1 — Strict filtering")
    print("=" * 50)

    articles             = get_unprocessed_articles()
    category_counts      = get_category_counts()
    existing_titles_data = get_existing_titles()

    print(f"Found {len(articles)} unprocessed articles")
    print(f"Dedup index: {len(existing_titles_data)} existing titles")

    # Importance once per article (reused for the deep set and the sort).
    imp_by_id = {id(ar): story_importance(ar.get("title", ""), ar.get("content", ""))
                 for ar in articles}

    # Deep (Analytical) tier: top DEEP_LIMIT stories by importance, above the floor.
    deep_ids = set()
    for ar in sorted(articles, key=lambda a: imp_by_id[id(a)], reverse=True):
        if imp_by_id[id(ar)] < DEEP_MIN or len(deep_ids) >= DEEP_LIMIT:
            break
        deep_ids.add(id(ar))
    print(f"Deep (Analytical) tier: {len(deep_ids)} stories")

    # Deep stories first (most important first), then fill the rest by category quota.
    def sort_priority(article):
        cat   = article.get("category", "global-economy")
        count = category_counts.get(cat, 0)
        minim = CATEGORY_MINIMUMS.get(cat, 3)
        limit = CATEGORY_LIMITS.get(cat, 5)
        tier  = 0 if count < minim else 1 if count < limit else 2
        imp   = imp_by_id[id(article)]
        # Deep tier processed first (budget priority), most important first. Rest:
        # fill minimums first, then by importance. (lower tuple sorts earlier)
        if id(article) in deep_ids:
            return (0, -imp, tier)
        return (1, tier, -imp)

    articles.sort(key=sort_priority)

    # ── Pre-cluster this batch so each story is WRITTEN from every outlet that
    #    carried it (snippets already harvested — $0 extra fetch). articles are
    #    sorted by priority, so the FIRST member of a cluster is its lead/rep and
    #    is processed before its siblings (which then match it and credit
    #    coverage, exactly as today). We just attach the siblings' snippets to the
    #    rep so the writer synthesises one original account across sources. ──
    sibs_by_id   = {}   # id(rep article) -> [{"source","title","snippet"}]
    _clust_index = []   # [(title, fingerprint, id(rep))] — reuses the dedup matcher
    for ar in articles:
        m = find_duplicate_match(ar.get("title", ""), _clust_index)
        if m is not None:
            lst = sibs_by_id.setdefault(m[2], [])
            if len(lst) < 5 and (ar.get("content") or "").strip():
                lst.append({"source": ar.get("source", ""),
                            "title":  ar.get("title", ""),
                            "snippet": ar.get("content", "")})
        else:
            _clust_index.append((ar.get("title", ""), get_title_fingerprint(ar.get("title", "")), id(ar)))
    _multi = sum(1 for v in sibs_by_id.values() if v)
    print(f"🧩 Synthesis: {_multi} stories will be written from 2+ outlets' reports")

    accepted = rejected = skipped_full = skipped_dup = skipped_inv = 0

    # ── Coverage tally (the "widely discussed" signal, $0) ──────────────
    # processed_id -> {distinct source names}, and the link for each source.
    # A duplicate of an already-processed event isn't noise — it's another
    # outlet covering the same story. Instead of silently dropping it, we credit
    # the story it matches. Flushed to coverage_count/sources at end of run.
    coverage       = {}   # pid -> set(source names)
    coverage_links = {}   # pid -> {source name: link}

    def credit(pid, src, link):
        if not pid or not src:
            return
        coverage.setdefault(pid, set()).add(src)
        coverage_links.setdefault(pid, {}).setdefault(src, link)

    for article in articles:
        # Pass 1 stops at 85% — reserves 15% for top-up Pass 2. Uses REAL spend.
        if RUN_COST["spent"] + COST_PER_ARTICLE > DAILY_BUDGET * 0.85:
            print(f"\n⚠️  Reached 85% of budget (${RUN_COST['spent']:.3f}). Reserving rest for top-up pass.")
            break

        title   = article["title"]
        content = article.get("content", "")
        # Major stories get a VIP allowance to exceed the per-category cap, so a
        # big deal is never dropped just because its category is "full".
        imp      = story_importance(title, content)
        headroom = 4 if imp >= 11 else 2 if imp >= 8 else 0

        try:
            dup = find_duplicate_match(title, existing_titles_data)
            if dup is not None:
                skipped_dup += 1
                if len(dup) > 2:        # matched a processed story → count the coverage
                    credit(dup[2], article.get("source"), article.get("link"))
                continue

            feed_category = article.get("category", "global-economy")

            if category_counts.get(feed_category, 0) >= CATEGORY_LIMITS.get(feed_category, 5) + headroom:
                skipped_full += 1
                continue

            processed = process_strict(title, content, feed_category,
                                        deep=(id(article) in deep_ids),
                                        sources=sibs_by_id.get(id(article)))
            running_cost = RUN_COST["spent"]

            if processed is None:
                rejected += 1
                continue

            if not is_valid_output(processed):
                skipped_inv += 1
                continue

            category  = processed.get("category", feed_category)
            cat_limit = CATEGORY_LIMITS.get(category, 5) + headroom

            if category_counts.get(category, 0) >= cat_limit:
                skipped_full += 1
                continue

            res    = save_processed_article(article, processed)
            new_id = res.data[0]["id"] if getattr(res, "data", None) else None
            existing_titles_data.append((title, get_title_fingerprint(title), new_id))
            credit(new_id, article.get("source"), article.get("link"))
            category_counts[category] = category_counts.get(category, 0) + 1

            gap    = category_counts[category] - CATEGORY_MINIMUMS.get(category, 3)
            status = "✅" if gap >= 0 else f"⚠️  {abs(gap)} below min"
            print(f"  ✓ [{category}] {category_counts[category]}/{CATEGORY_LIMITS[category]} {status} | 💰 ${running_cost:.3f}")
            accepted += 1

        except json.JSONDecodeError as e:
            running_cost = RUN_COST["spent"]
            print(f"  ❌ JSON error: {e}")
        except Exception as e:
            print(f"  ❌ Error: {e}")

    print(f"\nPass 1 — Accepted: {accepted} | Rejected: {rejected} | Dupes blocked: {skipped_dup} | 💰 ${running_cost:.3f} spent")

    # ════ PASS 2 — Top-up ════
    under_filled = {
        cat: CATEGORY_MINIMUMS[cat] - category_counts.get(cat, 0)
        for cat in CATEGORIES
        if category_counts.get(cat, 0) < CATEGORY_MINIMUMS[cat]
    }

    if under_filled:
        print(f"\n{'=' * 50}")
        print(f"PASS 2 — Top-up for {len(under_filled)} under-filled categories")
        for cat, needed in under_filled.items():
            print(f"  • {cat}: needs {needed} more")
        print("=" * 50)

        topup_articles = get_unprocessed_articles()
        topup_accepted = 0

        for article in topup_articles:
            if not under_filled:
                break
            if RUN_COST["spent"] + COST_PER_ARTICLE > DAILY_BUDGET:
                print(f"\n🛑 Budget limit reached (${RUN_COST['spent']:.3f}). Stopping.")
                break

            title    = article["title"]
            content  = article.get("content", "")
            feed_cat = article.get("category", "global-economy")

            if feed_cat not in under_filled:
                continue
            dup = find_duplicate_match(title, existing_titles_data)
            if dup is not None:
                if len(dup) > 2:
                    credit(dup[2], article.get("source"), article.get("link"))
                continue

            try:
                processed = process_relaxed(title, content, feed_cat)
                running_cost = RUN_COST["spent"]

                if processed is None:
                    continue
                if not is_valid_output(processed):
                    continue

                category  = processed.get("category", feed_cat)
                # Pass 2 fills genuine gaps only. Keep the article solely if its
                # TRUE category (decided by the model above) is still under its
                # minimum — this is what stops unrelated stories being force-stamped
                # into small buckets (e.g. a wealth-feed deposits story labelled
                # "real-estate" just to hit that section's floor).
                if category not in under_filled:
                    continue
                cat_limit = CATEGORY_LIMITS.get(category, 5)

                if category_counts.get(category, 0) >= cat_limit:
                    continue

                res    = save_processed_article(article, processed)
                new_id = res.data[0]["id"] if getattr(res, "data", None) else None
                existing_titles_data.append((title, get_title_fingerprint(title), new_id))
                credit(new_id, article.get("source"), article.get("link"))
                category_counts[category] = category_counts.get(category, 0) + 1
                topup_accepted += 1

                if category in under_filled:
                    under_filled[category] -= 1
                    if under_filled[category] <= 0:
                        del under_filled[category]
                        print(f"  ✅ [{category}] minimum reached!")

                print(f"  ↑ [{category}] {category_counts[category]}/{CATEGORY_LIMITS[category]} | 💰 ${running_cost:.3f}")

            except Exception as e:
                running_cost = RUN_COST["spent"]
                print(f"  ❌ {e}")

        print(f"\nTop-up: +{topup_accepted} articles | 💰 ${running_cost:.3f} total")

    # ════ Flush coverage — the "widely covered" signal ════
    # One UPDATE per event that MORE THAN ONE outlet covered. Single-source
    # stories keep the save-time default (coverage_count=1), so no write needed.
    if "coverage_count" in AVAILABLE_OPT_COLS and coverage:
        flushed = 0
        for pid, names in coverage.items():
            if not pid or len(names) <= 1:
                continue
            links   = coverage_links.get(pid, {})
            payload = {"coverage_count": len(names)}
            if "sources" in AVAILABLE_OPT_COLS:
                payload["sources"] = [{"name": n, "link": links.get(n)} for n in sorted(names)]
            try:
                _sb_retry(
                    lambda pid=pid, payload=payload:
                        supabase.table("processed_articles").update(payload).eq("id", pid).execute(),
                    what="coverage update",
                )
                flushed += 1
            except Exception as e:
                print(f"  ⚠️  coverage update failed for {pid}: {e}")
        if flushed:
            widest = max((len(n) for n in coverage.values()), default=1)
            print(f"\n📊 Coverage: credited {flushed} multi-outlet stories; "
                  f"widest event covered by {widest} outlets.")

    # ════ Final report ════
    final   = get_category_counts()
    all_met = True
    print(f"\n{'=' * 50}")
    print("FINAL COUNTS")
    print("=" * 50)
    for cat in CATEGORIES:
        count  = final.get(cat, 0)
        minim  = CATEGORY_MINIMUMS[cat]
        limit  = CATEGORY_LIMITS[cat]
        status = "✅" if count >= minim else "❌ BELOW MIN"
        print(f"  {status} [{cat}] {count}/{limit} (min {minim})")
        if count < minim:
            all_met = False

    total = RUN_COST["spent"]
    print(f"\n{'✅ ALL MINIMUMS MET' if all_met else '⚠️  SOME STILL BELOW MIN'}")
    print(f"💰 REAL total cost this run (searches + processing): ${total:.4f} / ${DAILY_BUDGET:.2f} cap")
    print("=" * 50)

    try:
        enforce_per_category_limit()
    except Exception as e:
        # Never fail the run over the trailing cleanup — articles are already saved.
        print(f"⚠️  Per-category cleanup skipped ({type(e).__name__}); articles already saved.")


if __name__ == "__main__":
    run()