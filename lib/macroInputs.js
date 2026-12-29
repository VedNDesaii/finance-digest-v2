// Market-wide inputs. Update by hand on the schedule in `maxAgeDays`.
// Rule: change the value, `asOf` and `url` together. Never paste a number without its source.
const RBI = 'https://www.rbi.org.in/Scripts/BS_NSDPDisplay.aspx?param=4'
const DAM = 'https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/ctryprem.html'
export const MACRO = {
  gsec10y: 7.20,            // % 10-year G-sec par yield (FBIL)
  defaultSpread: 1.87,      // % India sovereign default spread
  matureErp: 4.23,          // %
  countryRisk: 2.85,        // %
  erp: 7.08,                // % = matureErp + countryRisk
  statutoryTax: 25.168,     // % = 22 x 1.10 x 1.04
  inflationTarget: 4, usInflationTarget: 2, longRunRealGrowth: 1,
  mclr: 7.85,               // % lowest overnight MCLR among major banks
  usdinr: 92.70,
  sources: {
    gsec: { label: 'RBI, Ratios and Rates (FBIL 10-year par yield)', url: RBI, asOf: '2026-12-18', maxAgeDays: 14 },
    mclr: { label: 'RBI, Ratios and Rates (overnight MCLR)', url: RBI, asOf: '2026-12-18', maxAgeDays: 45 },
    fx: { label: 'RBI, Ratios and Rates (FBIL reference rate)', url: RBI, asOf: '2026-12-18', maxAgeDays: 14 },
    erp: { label: 'Damodaran, country risk premiums', url: DAM, asOf: '2026-01-05', maxAgeDays: 400 },
    tax: { label: 'Income-tax Act 2025, section 200', url: 'https://www.incometaxindia.gov.in/w/section-200-77', asOf: '2026-04-01', maxAgeDays: 400 },
    inflation: { label: 'RBI Monetary Policy Statement', url: 'https://www.rbi.org.in/scripts/FS_PressRelease.aspx?prid=64116', asOf: '2026-12-04', maxAgeDays: 75 },
    terminal: { label: 'Damodaran, terminal value', url: 'https://pages.stern.nyu.edu/~adamodar/pdfiles/country/TerminalValue.pdf', asOf: '2026-01-05', maxAgeDays: 800 },
  },
}
export const staleInputs = (macro, today) => Object.values(macro.sources)
  .filter((s) => (new Date(today) - new Date(s.asOf)) / 864e5 > s.maxAgeDays)
  .map((s) => `${s.label} was last updated on ${s.asOf}.`)
