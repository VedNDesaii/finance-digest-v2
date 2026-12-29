// Company guidance, typed in by hand from the results release each quarter.
// No entry for a ticker = the engine uses filed history only.
const Q2 = { label: 'Infosys Q2 FY27 release, 23 Oct 2026', url: 'https://www.sec.gov/Archives/edgar/data/0001067491/000106749126000044/exv99w02.htm' }
export const COMPANY_INPUTS = {
  INFY: {
    basis: 'consolidated',   // guidance is for the group, so it must not be applied to standalone figures
    validFor: 'FY27',        // ignore this entry once FY27 results are filed
    // fxBase: FY26 average = Rs 1,78,650 crore / $20,158 million
    // fxNow: halfway between the Q2 FY27 average (Rs 49,244 crore / $5,145 million = 95.71) and the RBI rate of 92.70
    revenueGuidance: { low: 1, high: 2, basis: 'cc', fxNow: 94.21, fxBase: 88.62, source: Q2 },
    marginGuidance: { low: 20, high: 22, source: Q2 },
    ccGrowthHistory: [1.4, 4.2, 3.1],   // FY24, FY25, FY26 from the annual releases
    ytdTaxRate: { label: 'H1 FY27', value: 29.32, source: Q2 },
  },
}
// Unlevered industry betas used when a company's own regression is too weak.
export const INDUSTRY_BETA = {
  IT: { unlevered: 0.96, source: { label: 'Damodaran, US computer services beta, Jan 2026', url: 'https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/Betas.html' } },
}
// Returns {} unless the entry matches the basis and the year being forecast.
export function inputsFor(ticker, basis, latestFy) {
  const e = COMPANY_INPUTS[ticker]
  if (!e || e.basis !== basis) return {}
  return `FY${Number(latestFy.slice(2)) + 1}` === e.validFor ? e : {}
}
