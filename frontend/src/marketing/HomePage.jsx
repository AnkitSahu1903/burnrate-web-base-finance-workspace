import { Fragment } from 'react';
import { assetUrl, defaultCms } from '../../../shared/cms.js';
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
        <p className="landing-kicker"><DesignText target="text.home.burn-rate-explained">Burn rate explained</DesignText></p>
        <h2 id="landing-burn-title"><DesignText target="text.home.how-fast-are-you">How fast are you</DesignText> <span className="landing-heading-accent"><DesignText target="text.home.using-cash">using cash?</DesignText></span></h2>
        <DesignText as="p" target="text.home.product-summary">{productSummary}</DesignText>
        <p><DesignText target="text.home.burn-rate-measures-how-much-cash-a-business">Burn rate measures how much cash a business uses over time, usually in a month. It helps you understand how long your cash can support the business at its current pace.</DesignText></p>
        <dl className="landing-definitions">
          <div data-reveal><dt><span><ReceiptText size={17} /></span><DesignText target="text.home.gross-burn">Gross burn</DesignText></dt><dd><DesignText target="text.home.what-you-spend-on-operations-each-month">What you spend on operations each month.</DesignText></dd></div>
          <div data-reveal><dt><span><Flame size={17} /></span><DesignText target="text.home.net-burn-2">Net burn</DesignText></dt><dd><DesignText target="text.home.operating-expenses-minus-operating-income-w">Operating expenses minus operating income, when spending exceeds income.</DesignText></dd></div>
          <div data-reveal><dt><span><Hourglass size={17} /></span><DesignText target="text.home.cash-runway-2">Cash runway</DesignText></dt><dd><DesignText target="text.home.cash-on-hand-divided-by-monthly-net-burn-th">Cash on hand divided by monthly net burn. The result is an estimate in months.</DesignText></dd></div>
        </dl>
      </div>
    </div>
  </section>;
}

export function HomePage({ signupHref, trialEnabled, site = defaultWebsite, ratesReady, ratesError, preview }) {
  const copy = site.content.home;
  const config = site.cms?.home ?? defaultCms.home;
  const { mark } = useDesign();
  const background = config.heroMedia && config.heroPlacement === 'background' ? assetUrl(config.heroMedia, preview) : '';
  const sections = {
    hero: <section className={`landing-hero ${config.variant === 'dark' ? 'landing-dark' : ''}`} aria-labelledby="landing-hero-title">
      {background && (config.heroVideo
        ? <video className="cms-hero-backdrop" src={background} muted autoPlay loop playsInline aria-hidden="true" />
        : <img className="cms-hero-backdrop" src={background} alt="" />)}
      <div className={`landing-wrap landing-hero-inner ${background ? 'cms-hero-full' : ''}`}>
        <div className="landing-hero-copy">
          <DesignText as="p" className="landing-kicker" target="home.badge">{config.badge}</DesignText>
          <h1 id="landing-hero-title"><DesignText target="copy.home.title">{copy.title}</DesignText> <em><DesignText target="copy.home.accent">{copy.accent}</DesignText></em></h1>
          <DesignText as="p" target="copy.home.description">{copy.description}</DesignText>
          <div className="landing-hero-actions">
            <a className="landing-button" href={config.cta || signupHref}><DesignText target="copy.home.cta">{copy.cta}</DesignText></a>
            {config.secondaryLabel && config.secondaryHref && <a className="landing-button landing-button-secondary" href={config.secondaryHref}><DesignText target="home.secondaryLabel">{config.secondaryLabel}</DesignText></a>}
          </div>
        </div>
        {!background && (config.heroMedia ? <CmsMedia id={config.heroMedia} preview={preview} video={config.heroVideo}
          label={config.heroVideo ? config.heroVideoLabel || 'BurnRate product video' : config.heroAlt ?? 'BurnRate product preview'} /> : <RunwayShowcase />)}
      </div>
      <ul className="landing-wrap landing-capabilities" aria-label="Explore BurnRate capabilities">
        {[
          [ReceiptText, 'Expense tracking', '/features#expense-tracking'],
          [Wallet, 'Cash balances', '/features#cash-balances'],
          [Hourglass, 'Runway forecasting', '/runway-calculator'],
          [FileSpreadsheet, 'Finance reports', '/features#finance-reports'],
        ].map(([Icon, label, href], index) => <li key={label}><a href={href}><Icon size={18} aria-hidden="true" /><DesignText target={`text.home.capability.${index}`}>{label}</DesignText></a></li>)}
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
