import { Fragment } from 'react';
import { defaultCms } from '../../../shared/cms.js';
import { defaultWebsite, productSummary } from '../../../shared/website.js';
import { CmsMedia, HomeHighlights } from './CmsContent.jsx';
import { DesignSlot, DesignText, useDesign } from './VisualDesign.jsx';
import { FileSpreadsheet, Flame, Hourglass, ReceiptText, Wallet } from 'lucide-react';
import { FaqPage } from './FaqPage.jsx';
import { FeaturesPage } from './FeaturesPage.jsx';
import { BurnInfographic } from './MarketingGraphics.jsx';
import { PricingOverview } from './PricingPage.jsx';
import { RunwayCalculatorPage } from './RunwayCalculatorPage.jsx';
import { RunwayShowcase } from './RunwayShowcase.jsx';
import { WorkflowTimeline } from './WorkflowTimeline.jsx';

function BurnRateOverview() {
  return <section id="burn-rate" className="landing-feature-example" aria-labelledby="landing-burn-title">
    <div className="landing-wrap landing-feature-example-inner landing-burn-overview">
      <BurnInfographic />
      <div className="landing-burn-copy" data-reveal>
        <p className="landing-kicker">Burn rate explained</p>
        <h2 id="landing-burn-title">How fast are you <span className="landing-heading-accent">using cash?</span></h2>
        <p>{productSummary}</p>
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

export function HomePage({ signupHref, trialEnabled, site = defaultWebsite, ratesReady, ratesError, preview }) {
  const copy = site.content.home;
  const config = site.cms?.home ?? defaultCms.home;
  const { mark } = useDesign();
  const sections = {
    hero: <section className={`landing-hero ${config.variant === 'dark' ? 'landing-dark' : ''}`} aria-labelledby="landing-hero-title">
      <div className="landing-wrap landing-hero-inner">
        <div className="landing-hero-copy">
          <DesignText as="p" className="landing-kicker" target="home.badge">{config.badge}</DesignText>
          <h1 id="landing-hero-title"><DesignText target="copy.home.title">{copy.title}</DesignText> <em><DesignText target="copy.home.accent">{copy.accent}</DesignText></em></h1>
          <DesignText as="p" target="copy.home.description">{copy.description}</DesignText>
          <div className="landing-hero-actions">
            <a className="landing-button" href={config.cta || signupHref}><DesignText target="copy.home.cta">{copy.cta}</DesignText></a>
            {config.secondaryLabel && config.secondaryHref && <a className="landing-button landing-button-secondary" href={config.secondaryHref}><DesignText target="home.secondaryLabel">{config.secondaryLabel}</DesignText></a>}
          </div>
        </div>
        {config.heroMedia ? <CmsMedia id={config.heroMedia} preview={preview} video={config.heroVideo} label="BurnRate product preview" /> : <RunwayShowcase />}
      </div>
      <ul className="landing-wrap landing-capabilities" aria-label="Explore BurnRate capabilities">
        {[
          [ReceiptText, 'Expense tracking', '/features#expense-tracking'],
          [Wallet, 'Cash balances', '/features#cash-balances'],
          [Hourglass, 'Runway forecasting', '/runway-calculator'],
          [FileSpreadsheet, 'Finance reports', '/features#finance-reports'],
        ].map(([Icon, label, href]) => <li key={label}><a href={href}><Icon size={18} aria-hidden="true" />{label}</a></li>)}
      </ul>
    </section>,
    overview: <BurnRateOverview />,
    features: <FeaturesPage overview site={site} preview={preview} />,
    calculator: <div className="landing-planning landing-planning-overview"><RunwayCalculatorPage overview /></div>,
    faq: <div className="landing-planning landing-planning-overview"><FaqPage overview site={site} /></div>,
    pricing: <PricingOverview trialEnabled={trialEnabled} site={site} ratesReady={ratesReady} ratesError={ratesError} />,
    benefits: <HomeHighlights items={config.blocks} preview={preview} />,
  };
  return config.sections.filter(({ id }) => id !== 'signup').map(({ id, enabled }) => <Fragment key={id}>
    <div className="cms-home-section" {...(enabled && mark(`section.${id}`))}>
      {enabled && sections[id]}<DesignSlot slot={`after-${id}`} />
    </div>
    {id === 'hero' && <WorkflowTimeline />}
  </Fragment>);
}
