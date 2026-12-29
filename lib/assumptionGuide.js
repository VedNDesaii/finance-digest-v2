// The 9 assumptions a model needs that filings alone cannot set, plus the revenue
// driver to use per sector. Fixed text shown in the tab; no numbers are claimed here.
export const MANUAL = [
  { group: 'Revenue', label: 'Volume and price', how: 'Units sold x average price, each grown separately.', why: 'Volume and price have different causes, so one growth rate hides what is really happening.', source: 'Investor presentation, monthly sales filings' },
  { group: 'Fixed assets', label: 'Useful life of new assets', how: 'Cost less up to 5% residual value, spread over the life: general plant 15 years, factory buildings 30, computers 3, servers 6.', why: 'Sets how fast new capex turns into depreciation.', source: 'Companies Act 2013, Schedule II', url: 'https://ebook.mca.gov.in/Childwindow1.aspx?ChildTitle=Schedules&SearchText=&pageid=25855&type=CA' },
  { group: 'Fixed assets', label: 'Capital work-in-progress', how: 'Move it to fixed assets on the announced start date.', why: 'Depreciation and extra revenue begin only when the plant starts.', source: 'Annual report, results call' },
  { group: 'Working capital', label: 'Other current assets and liabilities', how: 'Each item / revenue, held at the latest ratio.', why: 'Small lines that still have to grow with the business for the balance sheet to balance.', source: 'Balance sheet' },
  { group: 'Funding', label: 'Borrowings', how: 'Opening debt - scheduled repayments + new debt when cash falls below the minimum.', why: 'Debt should follow the repayment schedule, not a growth rate.', source: 'Borrowings note, credit rating report' },
  { group: 'Funding', label: 'Minimum cash', how: 'Lowest year-end cash / revenue in 5 years.', why: 'Decides when the model has to borrow.', source: 'Balance sheet' },
  { group: 'Tax', label: 'Deferred tax', how: 'Keep the balance unchanged unless the tax note says otherwise.', why: 'Cash tax then equals the tax expense, which is the simplest safe start.', source: 'Tax note' },
  { group: 'Terminal value', label: 'Terminal margin', how: 'Average margin over a full business cycle.', why: 'The final year repeats forever, so a peak margin would overvalue the company.', source: 'Annual reports' },
  { group: 'Terminal value', label: 'Exit multiple', how: 'EV/EBITDA of listed peers, compared with the growth method.', why: 'A cross-check only. A large gap means one of the assumptions is off.', source: 'Peer filings and prices' },
]
export const REVENUE_DRIVER = {
  IT: 'Dollar revenue x exchange rate', Banking: 'Loans x net interest margin, plus fees', Financials: 'Loans x spread, or premiums x margin',
  Auto: 'Units x average price, by segment', Pharma: 'Sales by country and product', FMCG: 'Volume growth + price growth',
  Metals: 'Tonnes x metal price x exchange rate', Energy: 'Volume x crude price or refining margin', Power: 'Capacity x plant load factor x tariff',
  Infra: 'Order book / execution period', Cement: 'Tonnes x price per tonne', Realty: 'Pre-sales, recognised on completion',
  Telecom: 'Subscribers x revenue per user', Chemicals: 'Volume x price, by product', Consumer: 'Units or stores x sales per unit or store', Media: 'Advertising + subscriptions',
}
