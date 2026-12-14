// Sector knowledge base — the "authored once" editorial engine behind the
// portfolio briefing. Maps a stock to its sector, and each sector to how it
// earns, what moves it, the ripple chains that reach it, and what to watch (with
// the WHY, so the reader learns their industry). No per-user AI cost.
//
// Keyed by the BASE symbol (no .NS/.BO suffix, upper-cased). Unknown tickers
// fall back to the "Other" sector so the briefing still renders.

// ── ticker → sector ────────────────────────────────────────────────────────
const MAP = {
  IT: ['TCS','INFY','WIPRO','HCLTECH','TECHM','LTIM','LTTS','PERSISTENT','COFORGE','MPHASIS','OFSS','TATAELXSI'],
  Banking: ['HDFCBANK','ICICIBANK','SBIN','KOTAKBANK','AXISBANK','INDUSINDBK','BANKBARODA','PNB','IDFCFIRSTB','FEDERALBNK','AUBANK','CANBK','BANDHANBNK','YESBANK'],
  Financials: ['BAJFINANCE','BAJAJFINSV','HDFCLIFE','SBILIFE','ICICIPRULI','ICICIGI','SBICARD','CHOLAFIN','MUTHOOTFIN','LICI','PFC','RECLTD','SHRIRAMFIN','HDFCAMC','JIOFIN','IRFC'],
  Auto: ['MARUTI','TATAMOTORS','M&M','MM','BAJAJ-AUTO','BAJAJAUTO','HEROMOTOCO','EICHERMOT','TVSMOTOR','ASHOKLEY','BOSCHLTD','MOTHERSON','BALKRISIND','MRF'],
  Pharma: ['SUNPHARMA','DRREDDY','CIPLA','DIVISLAB','LUPIN','AUROPHARMA','BIOCON','ALKEM','TORNTPHARM','ZYDUSLIFE','APOLLOHOSP','MANKIND','GLAND','LAURUSLABS'],
  FMCG: ['HINDUNILVR','ITC','NESTLEIND','BRITANNIA','DABUR','MARICO','GODREJCP','COLPAL','TATACONSUM','VBL','UBL','EMAMILTD','PGHH'],
  Metals: ['TATASTEEL','JSWSTEEL','HINDALCO','VEDL','JINDALSTEL','SAIL','NMDC','NATIONALUM','APLAPOLLO','HINDZINC','JSL'],
  Energy: ['RELIANCE','ONGC','IOC','BPCL','HPCL','GAIL','OIL','PETRONET','IGL','MGL','ATGL','GUJGASLTD'],
  Power: ['NTPC','POWERGRID','TATAPOWER','ADANIPOWER','ADANIGREEN','JSWENERGY','NHPC','TORNTPOWER','SJVN'],
  Infra: ['LT','ADANIPORTS','ADANIENT','SIEMENS','ABB','BHEL','BEL','HAL','CUMMINSIND','THERMAX','GMRINFRA','GMRAIRPORT','IRCTC','RVNL','NBCC'],
  Cement: ['ULTRACEMCO','SHREECEM','AMBUJACEM','ACC','DALBHARAT','JKCEMENT','RAMCOCEM'],
  Realty: ['DLF','GODREJPROP','OBEROIRLTY','PRESTIGE','LODHA','MACROTECH','PHOENIXLTD','BRIGADE'],
  Telecom: ['BHARTIARTL','IDEA','INDUSTOWER','BHARTIHEXA','TATACOMM'],
  Chemicals: ['PIDILITIND','SRF','ASIANPAINT','BERGEPAINT','UPL','DEEPAKNTR','AARTIIND','TATACHEM','PIIND','NAVINFLUOR','SUMICHEM'],
  Consumer: ['TITAN','HAVELLS','VOLTAS','DIXON','CROMPTON','WHIRLPOOL','BATAINDIA','TRENT','PAGEIND','DMART','AVENUE'],
  Media: ['ZEEL','SUNTV','PVRINOX','NAZARA'],
}

const TICKER_SECTOR = {}
for (const [sec, list] of Object.entries(MAP)) for (const t of list) TICKER_SECTOR[t] = sec

// ── sector → editorial knowledge ───────────────────────────────────────────
// pulse: a one-line "what's the vibe" blurb (paired with the LIVE value-weighted
//        move of the user's holdings in that sector).
// ripple: cross-sector chains that flow INTO this sector. {f: driver label, dir:'up'|'down' for the holding effect, ex: plain-English why}
// watch: what to look out for. {t:'watch'|'risk'|'event', h: headline, w: the WHY, c: optional cause→effect chain}
// learn: a "know your industry" hook label.
const KB = {
  IT: { blurb: 'Driven by US tech spending and the rupee.', learn: 'How IT earns & what moves it',
    ripple: [{ f: 'Rupee ▼ (weaker)', dir: 'up', ex: 'A weaker ₹ lifts IT earnings — they bill in dollars.' },
             { f: 'US tech budgets ▼', dir: 'down', ex: 'Most IT revenue is from US clients; budget cuts hit orders.' }],
    watch: [{ t: 'watch', h: 'US tech spending & the Nasdaq', w: 'Over 60% of IT revenue comes from US clients. When US firms cut tech budgets, order books shrink first.', c: 'US budgets ▼ → IT orders ▼ → your stock ▼' },
            { t: 'watch', h: 'The rupee vs the dollar', w: 'IT earns in dollars but reports in rupees — a weaker rupee directly pads profit margins.', c: 'Rupee ▼ → more ₹ per $ → IT margins ▲' },
            { t: 'event', h: 'Quarterly results & guidance', w: 'Results reveal deal wins (TCV) and the demand outlook — the clearest read on future growth. A beat or miss moves the stock hard.' }] },
  Banking: { blurb: 'Moves on RBI rates, credit growth and asset quality.', learn: 'How banks make money',
    ripple: [{ f: 'Crude ▼ → inflation ▼', dir: 'up', ex: 'Cooler inflation lets the RBI ease — good for lending.' },
             { f: 'RBI rate cut', dir: 'up', ex: 'Cheaper loans spur borrowing and credit growth.' }],
    watch: [{ t: 'watch', h: 'The RBI rate path', w: 'Banks make money lending. Rate cuts make loans cheaper → more borrowing → more business — but can squeeze the margin on each loan.', c: 'Rate cut → cheaper loans → lending ▲' },
            { t: 'risk', h: 'Bad loans (NPAs) & bond yields', w: "NPAs are loans that won't be repaid — they eat into profit. Rising bond yields also cut the value of banks' large bond holdings." },
            { t: 'event', h: 'Quarterly NIM & deposit growth', w: 'Net interest margin (NIM) is the spread banks earn. Watch whether deposits keep pace with loans — a funding crunch caps growth.' }] },
  Financials: { blurb: 'NBFCs, insurers and lenders — rate- and liquidity-sensitive.', learn: 'How NBFCs & insurers earn',
    ripple: [{ f: 'RBI rate cut', dir: 'up', ex: 'Lower borrowing costs widen NBFC lending spreads.' },
             { f: 'Markets ▲', dir: 'up', ex: 'Rising markets lift insurers’ and AMCs’ fee income.' }],
    watch: [{ t: 'watch', h: 'Funding costs & liquidity', w: 'NBFCs borrow to lend. When borrowing gets dearer or tighter, their lending spread shrinks.', c: 'Funding cost ▲ → spread ▼ → profit ▼' },
            { t: 'risk', h: 'Asset quality & regulation', w: 'Defaults and sudden RBI rule changes (on unsecured loans, provisioning) can dent growth overnight.' }] },
  Auto: { blurb: 'Rides on demand, financing rates and input costs.', learn: 'What moves auto stocks',
    ripple: [{ f: 'Rates ▼', dir: 'up', ex: 'Cheaper loans make vehicles more affordable.' },
             { f: 'Metal prices ▲', dir: 'down', ex: 'Steel and aluminium are big inputs — costlier metal squeezes margins.' }],
    watch: [{ t: 'watch', h: 'Monthly sales & financing rates', w: 'Most vehicles are bought on loans. Lower rates cut EMIs and lift demand; monthly volume data is the pulse.', c: 'Rate cut → EMI ▼ → demand ▲' },
            { t: 'risk', h: 'Input costs & inventory', w: 'Steel, aluminium and chips drive cost. Rising inputs or piled-up dealer stock pressure both margins and discounts.' }] },
  Pharma: { blurb: 'US generics pricing and the FDA drive the sector.', learn: 'What drives pharma stocks',
    ripple: [{ f: 'Rupee ▼ (weaker)', dir: 'up', ex: 'Exporters earn more rupees on dollar sales.' },
             { f: 'US price erosion', dir: 'down', ex: 'Falling US generic prices hit a key profit pool.' }],
    watch: [{ t: 'watch', h: 'US generic pricing & the FDA', w: 'The US is the biggest export market. Price erosion there, or an FDA warning on a plant, can hit earnings hard.', c: 'FDA issue → plant halt → US sales ▼' },
            { t: 'event', h: 'New approvals (ANDAs)', w: 'Each approved generic is a new revenue stream. A big or first-to-file approval can re-rate the stock.' }] },
  FMCG: { blurb: 'Defensive; rural demand and input costs set the tone.', learn: 'What drives consumer-goods stocks',
    ripple: [{ f: 'Good monsoon', dir: 'up', ex: 'Lifts rural incomes and village spending.' },
             { f: 'Palm oil / packaging ▲', dir: 'down', ex: 'Raw-material inflation squeezes margins.' }],
    watch: [{ t: 'watch', h: 'Rural demand & the monsoon', w: 'Nearly half of FMCG sales come from villages. A good monsoon lifts farm incomes and spending.', c: 'Good monsoon → rural income ▲ → sales ▲' },
            { t: 'risk', h: 'Input costs (palm oil, packaging)', w: 'Raw-material inflation squeezes margins unless the firm can raise prices without losing buyers (volume).' }] },
  Metals: { blurb: 'A global cyclical — China demand sets prices.', learn: 'What drives metal stocks',
    ripple: [{ f: 'China demand ▲', dir: 'up', ex: 'China uses ~half the world’s steel — more demand firms prices.' },
             { f: 'Global growth ▼', dir: 'down', ex: 'A slowdown saps demand and crushes commodity prices.' }],
    watch: [{ t: 'watch', h: 'China demand & global prices', w: "China makes and uses ~half the world's steel. When China builds, global prices rise and margins expand.", c: 'China builds ▲ → steel prices ▲ → margins ▲' },
            { t: 'risk', h: 'Cheap imports & duties', w: 'A flood of cheap Chinese steel can undercut domestic prices; government duties are the swing factor.' }] },
  Energy: { blurb: 'Oil & gas — crude prices cut both ways.', learn: 'What moves energy & oil stocks',
    ripple: [{ f: 'Crude ▲', dir: 'up', ex: 'Helps upstream (ONGC) realisations.' },
             { f: 'Crude ▲', dir: 'down', ex: 'But hurts refining/marketing margins if pump prices are capped.' }],
    watch: [{ t: 'watch', h: 'Global crude oil prices', w: 'Oil is both revenue (upstream) and cost (refining). Price swings move earnings in opposite ways across the business.', c: 'Crude ▲ → upstream ▲ / refining margins ▼' },
            { t: 'risk', h: 'Government fuel pricing', w: 'Retail fuel prices are politically sensitive — caps can stop firms passing on higher crude costs.' }] },
  Power: { blurb: 'Steady, regulated demand; capex and fuel in focus.', learn: 'How power stocks earn',
    ripple: [{ f: 'Peak demand ▲', dir: 'up', ex: 'Hot summers and growth lift electricity demand.' }],
    watch: [{ t: 'watch', h: 'Power demand & capacity adds', w: 'Earnings track electricity demand and how fast new capacity (esp. renewables) comes online.', c: 'Demand ▲ → plant load ▲ → profit ▲' },
            { t: 'risk', h: 'Discom dues & coal supply', w: 'State distribution firms (discoms) paying late, or a coal crunch, can choke cash flow.' }] },
  Infra: { blurb: 'Lives on the order book and government capex.', learn: 'What drives infra & capital-goods stocks',
    ripple: [{ f: 'Govt capex ▲', dir: 'up', ex: 'Public spending fills the order book.' },
             { f: 'Rates ▲', dir: 'down', ex: 'Higher rates raise project financing costs.' }],
    watch: [{ t: 'watch', h: 'Government capex & order inflows', w: 'Infra firms live on their order book. Bigger government spending means more projects to bid for.', c: 'Govt capex ▲ → order book ▲ → revenue ▲' },
            { t: 'event', h: 'The Union Budget (Feb)', w: 'The annual capex allocation is the single biggest demand signal for the sector.' }] },
  Cement: { blurb: 'A construction proxy — demand, prices and fuel costs.', learn: 'What moves cement stocks',
    ripple: [{ f: 'Govt capex / housing ▲', dir: 'up', ex: 'More building lifts cement volumes.' },
             { f: 'Fuel/power ▲', dir: 'down', ex: 'Energy is a huge input — costlier fuel squeezes margins.' }],
    watch: [{ t: 'watch', h: 'Cement prices & demand', w: 'Profit swings on the price per bag and volumes, both tied to construction and government building.', c: 'Construction ▲ → cement demand ▲ → prices ▲' }] },
  Realty: { blurb: 'Rate-sensitive; sales and launches drive it.', learn: 'What drives real-estate stocks',
    ripple: [{ f: 'Rates ▼', dir: 'up', ex: 'Lower home-loan rates boost affordability and sales.' }],
    watch: [{ t: 'watch', h: 'Home-loan rates & launches', w: 'Most homes are bought on loans. Lower rates lift sales; new launches and pre-sales show future revenue.', c: 'Rate cut → EMI ▼ → home sales ▲' }] },
  Telecom: { blurb: 'Tariffs (ARPU) and subscriber share set the game.', learn: 'How telecom earns',
    ripple: [{ f: 'Tariff hike', dir: 'up', ex: 'Higher ARPU flows almost straight to profit.' }],
    watch: [{ t: 'watch', h: 'Tariffs & ARPU', w: 'ARPU (average revenue per user) is everything. A tariff hike lifts profit sharply because costs are mostly fixed.', c: 'Tariff hike → ARPU ▲ → profit ▲' },
            { t: 'risk', h: 'Spectrum & AGR dues', w: 'Huge spectrum payments and past AGR dues weigh on balance sheets and cash flow.' }] },
  Chemicals: { blurb: 'Global demand, raw-material and China pricing.', learn: 'What moves chemical stocks',
    ripple: [{ f: 'China dumping', dir: 'down', ex: 'Cheap Chinese supply undercuts prices.' },
             { f: 'Crude ▲', dir: 'down', ex: 'Oil derivatives are key inputs — costlier crude lifts costs.' }],
    watch: [{ t: 'watch', h: 'Global demand & China prices', w: 'Many are exporters competing with China. Demand cycles and Chinese pricing swing their margins.', c: 'China prices ▼ → competition ▲ → margins ▼' }] },
  Consumer: { blurb: 'Discretionary — rides on urban demand and incomes.', learn: 'What drives consumer-discretionary stocks',
    ripple: [{ f: 'Incomes / sentiment ▲', dir: 'up', ex: 'Feel-good consumers spend more on wants, not just needs.' }],
    watch: [{ t: 'watch', h: 'Urban demand & discretionary spend', w: 'These are "wants", not "needs" — demand rises with incomes and confidence, and falls first when money is tight.', c: 'Incomes ▲ → discretionary spend ▲ → sales ▲' }] },
  Media: { blurb: 'Ad spending and content cycles drive it.', learn: 'What moves media stocks',
    ripple: [{ f: 'Ad spending ▲', dir: 'up', ex: 'A strong economy lifts advertising budgets.' }],
    watch: [{ t: 'watch', h: 'Ad revenue & subscriptions', w: 'Earnings track advertising (cyclical) and subscription growth against rising content costs.' }] },
  Other: { blurb: 'Driven mostly by its own results and announcements.', learn: null,
    ripple: [],
    watch: [{ t: 'watch', h: 'Company-specific results & news', w: 'This holding sits outside the main sectors — its own earnings, orders and announcements drive it most.' }] },
}

// ── helpers ────────────────────────────────────────────────────────────────
export function baseSymbol(ticker) {
  return String(ticker || '').toUpperCase().replace(/\.(NS|BO|NSE|BSE)$/i, '').trim()
}
export function sectorOf(ticker) {
  return TICKER_SECTOR[baseSymbol(ticker)] || 'Other'
}
export function sectorKB(sector) {
  return KB[sector] || KB.Other
}

// Map Yahoo's GICS sector + industry → our KB sector. This is the robust
// classifier: any listed stock has a Yahoo sector, so nothing hand-missed falls
// into "Other" just because it wasn't in MAP. Returns null if unmappable.
export function mapYahooSector(gics, industry) {
  const g = String(gics || '').toLowerCase()
  const ind = String(industry || '').toLowerCase()
  if (!g) return null
  if (g.includes('technology')) return 'IT'
  if (g.includes('financial')) return /bank/.test(ind) ? 'Banking' : 'Financials'
  if (g.includes('healthcare') || g.includes('health care')) return 'Pharma'
  if (g.includes('consumer defensive')) return 'FMCG'
  if (g.includes('consumer cyclical')) return /auto|vehicle|motor/.test(ind) ? 'Auto' : 'Consumer'
  if (g.includes('basic material')) {
    if (/chemical|fertil/.test(ind)) return 'Chemicals'
    if (/cement|building material/.test(ind)) return 'Cement'
    return 'Metals'
  }
  if (g.includes('energy')) return 'Energy'
  if (g.includes('utilit')) return 'Power'
  if (g.includes('industrial')) return 'Infra'
  if (g.includes('real estate')) return 'Realty'
  if (g.includes('communication')) return /entertain|media|broadcast|publish|movie/.test(ind) ? 'Media' : 'Telecom'
  return null
}
export const TAG = {
  watch: { label: 'Watch', color: 'var(--accent)', bg: 'rgba(91,134,255,0.14)' },
  risk:  { label: 'Risk',  color: 'var(--down)',   bg: 'var(--down-bg)' },
  event: { label: 'Event', color: '#B8791A',       bg: 'rgba(184,121,26,0.16)' },
}
// Stable-ish colour per sector for the composition bar.
export const SECTOR_COLORS = ['var(--accent)', '#0F7E6B', '#B8791A', 'var(--down)', 'var(--up)', '#a78bfa', '#60a5fa', '#9a8e7e']
