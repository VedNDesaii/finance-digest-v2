// Playwright fetcher for BSE result pages.
// A real Chromium passes BSE's Akamai bot-manager (plain server fetch does not).
// We warm cookies on bseindia.com once, then load each result page and return its
// rendered text for lib/bseParse.js to parse. One shared browser/context, reused.

const { chromium } = require('playwright')

const BASE = 'https://www.bseindia.com'
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36'

let _browser = null
let _ctx = null

// Akamai bot-manager blocks plain headless Chromium. Headful + anti-automation
// hardening (matching a real browser, which is why the in-app pane works) passes.
// HEADLESS=new env forces the new headless mode if you want no visible window.
async function getContext() {
  if (_ctx) return _ctx
  const headless = process.env.HEADLESS === 'new' ? 'new' : (process.env.HEADLESS === '1')
  _browser = await chromium.launch({
    headless,
    channel: process.env.PW_CHANNEL || undefined, // e.g. PW_CHANNEL=chrome to use installed Chrome
    args: ['--disable-blink-features=AutomationControlled', '--no-sandbox', '--disable-dev-shm-usage'],
  })
  _ctx = await _browser.newContext({ userAgent: UA, viewport: { width: 1366, height: 900 }, locale: 'en-IN', timezoneId: 'Asia/Kolkata' })
  await _ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined })
    Object.defineProperty(navigator, 'languages', { get: () => ['en-IN', 'en'] })
    Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3, 4, 5] })
    window.chrome = { runtime: {} }
  })
  // warm up: load the homepage so Akamai sets its clearance cookies on the context
  const p = await _ctx.newPage()
  try {
    await p.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 })
    await p.waitForTimeout(4000)
  } catch { /* cookies may still be set */ }
  await p.close()
  return _ctx
}

async function closeBrowser() {
  try { if (_browser) await _browser.close() } catch { }
  _browser = null; _ctx = null
}

// Drop the browser/context so the next getContext() relaunches and re-warms cookies.
// Called after an Akamai "Access Denied" — a fresh session usually gets fresh clearance.
async function resetContext() { await closeBrowser() }

// Fetch one result page's text. rtype: 'D'=standalone, 'c'=consolidated. typ: 'A'=annual,'Q'=quarterly.
async function fetchResultText(scrip, { qtr, rtype = 'D', typ = 'A', year, company = '' }) {
  const ctx = await getContext()
  const page = await ctx.newPage()
  const url = `${BASE}/corporates/results?Code=${scrip}&Company=${encodeURIComponent(company)}&qtr=${qtr}&RType=${rtype}&Typ=${typ}&Qname=${year}`
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 })
    // wait until the result table (or an explicit empty state) has rendered
    await page.waitForFunction(
      () => /Revenue From Operations|Net Profit|No Data|not available|Results/i.test(document.body.innerText || ''),
      { timeout: 20000 },
    ).catch(() => { })
    await page.waitForTimeout(600)
    const text = await page.evaluate(() => document.body.innerText)
    return { url, text }
  } finally {
    await page.close()
  }
}

// Fetch any bseindia.com URL (JSON API or XBRL file) from a warmed same-origin
// page, so Akamai clearance + CORS both pass. One reused page on bseindia.com.
let _apiPage = null
async function fetchViaPage(url) {
  const ctx = await getContext()
  if (!_apiPage || _apiPage.isClosed()) {
    _apiPage = await ctx.newPage()
    await _apiPage.goto(BASE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {})
  }
  return await _apiPage.evaluate(async (u) => {
    try { const r = await fetch(u); return await r.text() } catch (e) { return 'FETCHERR:' + e }
  }, url)
}

module.exports = { fetchResultText, fetchViaPage, closeBrowser, resetContext, getContext, BASE }
