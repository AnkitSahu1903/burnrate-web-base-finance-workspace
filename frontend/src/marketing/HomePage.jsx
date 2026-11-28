import { FileSpreadsheet, Flame, Hourglass, ReceiptText, Wallet } from 'lucide-react';
import { FaqPage } from './FaqPage.jsx';
import { FeaturesPage } from './FeaturesPage.jsx';
import { BurnInfographic } from './MarketingGraphics.jsx';
import { PricingOverview } from './PricingPage.jsx';
import { RunwayCalculatorPage } from './RunwayCalculatorPage.jsx';
import { RunwayShowcase } from './RunwayShowcase.jsx';

function BurnRateOverview() {
  return <section id="burn-rate" className="landing-feature-example" aria-labelledby="landing-burn-title">
    <div className="landing-wrap landing-feature-example-inner landing-burn-overview">
      <BurnInfographic />
      <div className="landing-burn-copy" data-reveal>
        <p className="landing-kicker">Burn rate explained</p>
        <h2 id="landing-burn-title">How fast are you <span className="landing-heading-accent">using cash?</span></h2>
        <p>Burn rate measures how much cash a business uses over time, usually in a month. It helps you understand how long your cash can support the business at its current pace.</p>
        <dl className="landing-definitions">
          <div data-reveal><dt><span><ReceiptText size={17} /></span>Gross burn</dt><dd>What you spend on operations each month.</dd></div>
          <div data-reveal><dt><span><Flame size={17} /></span>Net burn</dt><dd>Operating expenses minus operating income, when spending exceeds income.</dd></div>
          <div data-reveal><dt><span><Hourglass size={17} /></span>Cash runway</dt><dd>Cash on hand divided by monthly net burn. The result is an estimate in months.</dd></div>
        </dl>
      </div>
    </div>
  </section>;
}

export function HomePage({ signupHref, trialEnabled }) {
  return <>
    <section className="landing-hero" aria-labelledby="landing-hero-title">
      <div className="landing-wrap landing-hero-inner">
        <div className="landing-hero-copy">
          <p className="landing-kicker">Cash flow and runway for founders</p>
          <h1 id="landing-hero-title">Know your burn. <em>Plan your runway.</em></h1>
          <p>Track what comes in, what goes out, and how long your cash can support your next move.</p>
          <div className="landing-hero-actions">
            <a className="landing-button" href={signupHref}>Create your workspace</a>
            <a className="landing-button landing-button-secondary" href="/runway-calculator">Calculate runway</a>
          </div>
        </div>
        <RunwayShowcase />
      </div>
      <ul className="landing-wrap landing-capabilities" aria-label="Explore BurnRate capabilities">
        {[
          [ReceiptText, 'Expense tracking', '/features#expense-tracking'],
          [Wallet, 'Cash balances', '/features#cash-balances'],
          [Hourglass, 'Runway forecasting', '/runway-calculator'],
          [FileSpreadsheet, 'Finance reports', '/features#finance-reports'],
        ].map(([Icon, label, href]) => <li key={label}><a href={href}><Icon size={18} aria-hidden="true" />{label}</a></li>)}
      </ul>
    </section>
    <BurnRateOverview />
    <FeaturesPage overview />
    <div className="landing-planning landing-planning-overview">
      <RunwayCalculatorPage overview />
      <FaqPage overview />
    </div>
    <PricingOverview trialEnabled={trialEnabled} />
  </>;
}
