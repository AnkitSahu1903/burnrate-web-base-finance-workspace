import { DesignText, useDesign } from './VisualDesign.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { trialHref } from '../../../shared/billing.js';
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, ChartNoAxesCombined, Check, Users, Wallet } from 'lucide-react';
import { MarketingFaq } from './FaqPage.jsx';
import { OrbitRings } from './MarketingGraphics.jsx';
import { planComparison, planPrice, plans, seatLimit } from './pricing.js';
import './pricing.css';

const planIcons = { starter: Wallet, growth: ChartNoAxesCombined, team: Users };
const pricingQuestions = [
  ['How does yearly billing work?', 'Yearly billing covers 12 months in one payment. The prices shown per month are monthly equivalents. Your plan card shows the amount billed for the year.'],
  ['Who counts towards the user limit?', 'The workspace owner counts towards the plan limit. Growth lets you invite finance users. Team lets you invite admins, finance users, and viewers.'],
  ['Can I manage more than one workspace?', 'Yes. Choose the number of workspaces in checkout. The subscription covers that many separate workspaces once payment clears, and the organization owner can create them from the Workspaces page.'],
  ['What are the limits for transaction imports?', 'Bank statement imports support up to 1,000 transactions and 5 MB per file. PDFs need selectable text. The CSV template also supports up to 1,000 rows per file.'],
  ['When will I be charged?', 'Your seven-day trial starts when you create your workspace. In your profile, open Plan and Billing to set up AutoPay. Your first payment is due when the trial ends.'],
];

function BillingPeriod({ billing, onChange, savings }) {
  return <fieldset className="pricing-billing" data-reveal>
    <legend className="sr-only">Billing period</legend>
    <label>
      <input className="sr-only" type="radio" name="pricing-billing" value="monthly" checked={billing === 'monthly'} onChange={onChange} />
      <span>Monthly</span>
    </label>
    <label>
      <input className="sr-only" type="radio" name="pricing-billing" value="yearly" checked={billing === 'yearly'} onChange={onChange} />
      <span>Yearly {savings > 0 && <small>Save up to {savings}%</small>}</span>
    </label>
  </fieldset>;
}

function PlanCard({ plan, billing, trialEnabled, selected }) {
  const Icon = planIcons[plan.id];
  const { mark } = useDesign();
  const billedPrice = billing === 'yearly' ? plan.yearly * 12 : plan.monthly;
  const action = trialEnabled ? 'Start with the Free Trial' : 'Contact BurnRate';
  const href = trialEnabled ? trialHref({ plan: plan.id, cycle: billing }) : `/contact?${new URLSearchParams({ plan: plan.id, billing })}`;

  return <article className="pricing-card" id={`pricing-${plan.id}`} data-selected={selected || undefined}
    data-recommended={plan.recommended || undefined} data-reveal tabIndex={-1}
    aria-labelledby={`pricing-${plan.id}-title`} {...mark(`plan.${plan.id}`)}>
    <div className="pricing-card-label">
      <span className="pricing-icon" aria-hidden="true"><Icon size={23} /></span>
      <h2 id={`pricing-${plan.id}-title`}>{plan.name}</h2>
      {plan.recommended && <span className="pricing-recommended">Recommended</span>}
    </div>
    <p className="pricing-card-title">{plan.title}</p>
    <p className="pricing-card-description">{plan.description}</p>
    <div className="pricing-card-rate">
      <p><strong>{planPrice(plan[billing])}</strong> <span>/ user / month</span></p>
      <p>{planPrice(billedPrice)} per user, billed {billing}{trialEnabled && ' after the trial'}</p>
    </div>
    <a className="landing-button pricing-card-action" href={href} aria-label={`${action} for ${plan.name}`}>
      {action}<ArrowRight size={16} aria-hidden="true" />
    </a>
    <div className="pricing-card-features">
      {trialEnabled && <p className="pricing-trial-label"><Check size={15} aria-hidden="true" /> 7-day free trial · ₹0 today</p>}
      <h3>{plan.includes}</h3>
      <ul>
        <li><Check size={17} aria-hidden="true" />{seatLimit(plan.seats)} {plan.seats === 1 ? 'user' : 'users'} per workspace</li>
        {plan.highlights.map((feature) => <li key={feature}><Check size={17} aria-hidden="true" />{feature}</li>)}
      </ul>
    </div>
  </article>;
}

function Availability({ value }) {
  if (typeof value !== 'boolean') return value;
  return <>
    {value ? <Check size={18} className="pricing-included" aria-hidden="true" /> : <span aria-hidden="true">—</span>}
    <span className="sr-only">{value ? 'Included' : 'Not included'}</span>
  </>;
}

function PlanComparison() {
  useEffect(() => {
    if (window.location.hash === '#compare-plans') document.getElementById('compare-plans')?.scrollIntoView();
  }, []);

  return <section className="landing-wrap pricing-comparison" aria-labelledby="compare-plans">
    <div className="pricing-comparison-heading" data-reveal>
      <h2 id="compare-plans" tabIndex={-1}>Compare <span className="landing-heading-accent">all features</span></h2>
      <p>Each plan includes the previous plan’s features. User limits include the workspace owner.</p>
    </div>
    <div className="pricing-table-frame" data-reveal>
      <table aria-labelledby="compare-plans">
        <colgroup><col className="pricing-table-feature" />{plans.map(({ id }) => <col key={id} />)}</colgroup>
        <thead><tr><th scope="col">Feature</th>{plans.map(({ id, name }) => <th scope="col" key={id}>{name}</th>)}</tr></thead>
        {planComparison.map(([category, features]) => <tbody key={category}>
          <tr className="pricing-table-category"><th colSpan={plans.length + 1} scope="rowgroup">{category}</th></tr>
          {features.map(([label, values]) => <tr key={label}>
            <th scope="row">{label}</th>
            {plans.map(({ id }, index) => <td key={id}><Availability value={values[index]} /></td>)}
          </tr>)}
        </tbody>)}
      </table>
    </div>
    <p className="pricing-comparison-note" data-reveal>Forecasts use up to three completed months and give more weight to recent activity. Reports cover available months or all history. The activity log shows the 50 most recent recorded transaction changes.</p>
  </section>;
}

const sitePlans = (site) => plans.map((plan) => ({ ...plan, ...site.plans[plan.id] })).filter(({ available }) => available !== false);

export function PricingPage({ site = defaultWebsite, ratesReady = true, ratesError, trialEnabled }) {
  const catalog = sitePlans(site);
  const copy = site.content.pricing;
  const trials = trialEnabled === true && site.cms?.technical.registration !== false;
  const savings = ratesReady ? Math.max(...catalog.map(({ monthly, yearly }) => Math.floor(100 * (monthly - yearly) / monthly))) : 0;
  const selectedPlan = catalog.find(({ id }) => window.location.hash === `#pricing-${id}`)?.id;
  const [billing, setBilling] = useState('yearly');

  useEffect(() => {
    if (!ratesReady || !selectedPlan) return;
    const card = document.getElementById(`pricing-${selectedPlan}`);
    card?.scrollIntoView();
    card?.focus({ preventScroll: true });
  }, [ratesReady, selectedPlan]);

  return <>
    <section className="landing-dark pricing-hero" aria-labelledby="pricing-title" data-motion>
      <div className="pricing-hero-orbits" aria-hidden="true"><OrbitRings /></div>
      <div className="landing-wrap pricing-hero-inner">
        <div data-reveal>
          <h1 className="landing-page-title" id="pricing-title"><DesignText target="copy.pricing.title">{copy.title}</DesignText> <DesignText target="copy.pricing.accent" className="landing-heading-accent">{copy.accent}</DesignText></h1>
          <p>{site.cms?.technical.registration === false ? site.cms.technical.registrationMessage :
            trialEnabled === false ? 'Trial enrollment is currently paused. Contact BurnRate about available plans.' : <DesignText target="copy.pricing.description">{copy.description}</DesignText>}</p>
        </div>
        <BillingPeriod savings={savings} billing={billing} onChange={(event) => setBilling(event.target.value)} />
      </div>
    </section>
    <section className="landing-wrap pricing-plans" aria-label="BurnRate plans">
      {ratesReady ? <div className="pricing-grid">{catalog.map((plan) => <PlanCard key={plan.id} plan={plan} billing={billing} trialEnabled={trials} selected={plan.id === selectedPlan} />)}</div> : <p role="status">{ratesError ? 'Pricing is temporarily unavailable.' : 'Loading current pricing…'}</p>}
      <div className="pricing-plan-notes" data-reveal>
        <DesignText as="p" target="copy.pricing.note">{copy.note}</DesignText>
        <a className="pricing-text-link" href="#compare-plans">Compare all features <ArrowDown size={17} aria-hidden="true" /></a>
      </div>
    </section>
    <PlanComparison />
    <MarketingFaq id="pricing-faq-title" title="Questions about" accent="pricing?" items={pricingQuestions} />
  </>;
}

export function PricingOverview({ trialEnabled, site = defaultWebsite, ratesReady = true, ratesError }) {
  return <section className="pricing-overview" aria-labelledby="pricing-overview-title">
    <div className="landing-wrap pricing-overview-inner">
      <div className="pricing-overview-copy" data-reveal>
        <h2 id="pricing-overview-title">Plans for <span className="landing-heading-accent">your workspace</span></h2>
        <p>{trialEnabled ? 'Start with a seven-day free trial on any plan.' : 'Compare plans for founders and finance teams.'}</p>
        <a className="landing-button" href="/pricing">View pricing <ArrowRight size={17} aria-hidden="true" /></a>
      </div>
      <div className="pricing-overview-plans" data-reveal>
        {ratesReady ? <ul>{sitePlans(site).map(({ id, name, yearly, recommended }) => <li key={id}>
          <a className="pricing-overview-link" href={`/pricing#pricing-${id}`} data-recommended={recommended || undefined}>
            <span className="pricing-overview-name">{name} <ArrowRight size={14} aria-hidden="true" /></span>
            <strong>{planPrice(yearly)}</strong><span className="pricing-overview-period">/ month</span>
          </a>
        </li>)}</ul> : <p role="status">{ratesError ? 'Pricing is temporarily unavailable.' : 'Loading current pricing…'}</p>}
        <p>Per user in each workspace, billed yearly. GST extra.</p>
      </div>
    </div>
  </section>;
}
