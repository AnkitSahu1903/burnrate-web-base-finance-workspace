import { ChartNoAxesCombined, CircleDollarSign, FileSpreadsheet, Flame, Hourglass, LayoutGrid, ReceiptText, Wallet } from 'lucide-react';
import { shortMoney } from '../api.js';
import { FaqPage } from './FaqPage.jsx';
import { FeaturesPage } from './FeaturesPage.jsx';
import { BurnInfographic, OrbitRings } from './MarketingGraphics.jsx';
import { PricingOverview } from './PricingPage.jsx';
import { RunwayCalculatorPage } from './RunwayCalculatorPage.jsx';
import { cashFlow, sample, sampleForecast } from './sample.js';

function ProductPreview() {
  return <div className="landing-stage" data-reveal data-motion>
    <div className="landing-stage-orbit" aria-hidden="true"><i /></div>
    <div className="landing-preview">
      <div className="landing-preview-header">
        <div><span className="landing-preview-icon"><LayoutGrid size={17} /></span><strong>Workspace overview</strong></div>
        <span className="landing-sample">Sample data</span>
      </div>
      <div className="landing-preview-metrics">
        <div><span><Wallet size={15} /> Cash reserve</span><strong>{shortMoney(sample.cash, 'USD')}</strong></div>
        <div><span><Flame size={15} /> Net burn</span><strong>{shortMoney(sampleForecast.net, 'USD')}<small>/mo</small></strong></div>
        <div><span><Hourglass size={15} /> Runway</span><strong>{sampleForecast.months}<small> months</small></strong></div>
      </div>
      <figure className="landing-preview-chart" data-reveal>
        <figcaption>
          <strong>Monthly cash flow</strong>
          <ul className="landing-chart-key" aria-hidden="true"><li><i />Expenses</li><li><i />Income</li></ul>
        </figcaption>
        <div className="landing-bars" aria-hidden="true">
          <div className="landing-bars-axis"><span>$60k</span><span>$40k</span><span>$20k</span><span>$0</span></div>
          <div className="landing-bars-plot">
            {cashFlow.map(([month, income, expense], index) => <div className="landing-bar-month" key={month}>
              <div style={{ '--bar-index': index }}><i style={{ height: `${expense / 60 * 100}%` }} /><i style={{ height: `${income / 60 * 100}%` }} /></div>
              <span>{month}</span>
            </div>)}
          </div>
        </div>
        <p className="sr-only">{cashFlow.map(([month, income, expense]) => `${month}: $${income}k income and $${expense}k expenses`).join('. ')}.</p>
      </figure>
    </div>
    <div className="landing-stage-callout" aria-hidden="true"><span><Hourglass size={19} /></span><div><small>Cash runway</small><strong>{sampleForecast.months} months at current pace</strong></div></div>
  </div>;
}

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

function SignupBanner({ signupHref }) {
  return <section className="landing-wrap landing-end" aria-labelledby="landing-end-title" data-reveal data-motion>
    <div className="landing-end-copy">
      <h2 id="landing-end-title">Start tracking <span className="landing-heading-accent">your company cash</span></h2>
      <p>Open a workspace and see what your numbers say about the months ahead.</p>
      <a className="landing-button" href={signupHref}>Sign up</a>
    </div>
    <div className="landing-end-art" aria-hidden="true">
      <div className="landing-end-orbits">
        <OrbitRings />
        <span className="landing-end-coin"><Flame size={43} strokeWidth={1.55} /></span>
        <span className="landing-end-token landing-end-token-cash"><CircleDollarSign size={25} strokeWidth={1.7} /></span>
        <span className="landing-end-token landing-end-token-chart"><ChartNoAxesCombined size={25} strokeWidth={1.7} /></span>
      </div>
    </div>
  </section>;
}

export function HomePage({ signupHref, trialEnabled }) {
  return <>
    <section className="landing-hero landing-dark" aria-labelledby="landing-hero-title" data-motion>
      <div className="landing-wrap landing-hero-inner">
        <div className="landing-hero-copy">
          <h1 id="landing-hero-title">Know your burn. <span className="landing-heading-accent">Plan your runway.</span></h1>
          <p>Track company income and expenses, see how fast you’re using cash, and forecast how long it could last. One finance workspace for founders and their teams.</p>
          <div className="landing-hero-actions"><a className="landing-button" href={signupHref}>Create your workspace</a></div>
        </div>
        <ProductPreview />
      </div>
      <ul className="landing-wrap landing-capabilities" aria-label="BurnRate capabilities">
        {[[ReceiptText, 'Expense tracking'], [Wallet, 'Cash balances'], [Hourglass, 'Runway forecasting'], [FileSpreadsheet, 'Finance reports']].map(([Icon, label]) => <li key={label} data-reveal><Icon size={19} />{label}</li>)}
      </ul>
    </section>
    <BurnRateOverview />
    <FeaturesPage overview />
    <div className="landing-planning landing-planning-overview">
      <RunwayCalculatorPage overview />
      <FaqPage overview />
    </div>
    <PricingOverview trialEnabled={trialEnabled} />
    <SignupBanner signupHref={signupHref} />
  </>;
}
