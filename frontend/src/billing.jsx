import { useEffect, useState } from 'react';
import { ArrowRight, CreditCard, ShieldCheck } from 'lucide-react';
import { billingSelection, eligiblePaymentMethods, isPlanUpgrade, planById, plans, priceTerms, seatCount, trialDays, validWorkspaceCount, workspaceCount } from '../../shared/billing.js';
import { currencies } from '../../shared/constants.js';
import { businessTypes, countries, industries, monthsOfYear } from '../../shared/onboarding.js';
import { api, money, useData } from './api.js';
import { AccountTabs, Brand, CornerOrbits, ErrorBox, Modal, PageTitle } from './ui.jsx';
import './billing.css';

const checkoutKey = 'burnrate-payment-checkout';
const gatewayName = (provider) => provider === 'razorpay' ? 'Razorpay' : 'Cashfree';
const dateTime = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) + ' IST' : '—';
const statuses = {
  trialing: 'Free trial', active: 'Active', past_due: 'Payment due', cancelled: 'Cancelled',
  queued: 'Queued', submitting: 'Submitting', pending: 'Processing', paid: 'Paid', failed: 'Failed',
};
const methodNames = { upi: 'UPI AutoPay', card: 'Card mandate', enach: 'eNACH mandate' };

function useBillingAction(refresh) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action) {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await action();
      refresh?.();
      return true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function CheckoutSummary({ terms, subscription, taxBps }) {
  const due = Math.max(+new Date(subscription?.trialEnd ?? 0), +new Date(subscription?.paidThrough ?? 0));
  const plan = planById(terms.plan);
  const period = terms.cycle === 'yearly' ? 'year' : 'month';
  const count = workspaceCount(terms);
  return <aside className="billing-order-summary" aria-label="Order summary" aria-live="polite">
    <h3>Order summary</h3>
    <dl className="billing-summary">
      <div><dt>Plan</dt><dd>{plan.name} · {terms.cycle}</dd></div>
      <div><dt>Users per workspace</dt><dd>{seatCount(terms)}</dd></div>
      <div><dt>Workspaces</dt><dd>{count}</dd></div>
      <div><dt>Subtotal</dt><dd>{money(terms.baseCents, 'INR')}</dd></div>
      <div><dt>GST{taxBps == null ? '' : ` (${taxBps / 100}%)`}</dt><dd>{money(terms.taxCents, 'INR')}</dd></div>
      <div className="billing-total"><dt>Total per {period}</dt><dd>{money(terms.amountCents, 'INR')}</dd></div>
      <div><dt>First payment due</dt><dd>{due > Date.now() ? dateTime(due) : 'After AutoPay approval'}</dd></div>
    </dl>
    <h4>What’s included</h4>
    <ul>{plans.slice(0, plans.indexOf(plan) + 1).flatMap(({ highlights }) => highlights).map((feature) => <li key={feature}>{feature}</li>)}</ul>
  </aside>;
}

function ChoosePlan({ selection, onChange, currentPlan }) {
  const choices = plans.filter(({ id }) => id === selection.plan || !isPlanUpgrade(currentPlan, id));
  return <div className="form-row">
    {choices.length === 1 ? <label>Plan<input readOnly value={planById(selection.plan).name} /></label> : <label>Plan<select value={selection.plan} onChange={(event) => onChange({ ...selection, plan: event.target.value })}>
      {choices.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </select></label>}
    <label>Billing period<select value={selection.cycle} onChange={(event) => onChange({ ...selection, cycle: event.target.value })}>
      <option value="monthly">Monthly</option><option value="yearly">Yearly</option>
    </select></label>
  </div>;
}

function PaymentSetup({ billing, selection, onChange, refresh, phone }) {
  const { run, busy, error } = useBillingAction(refresh);
  const pending = ['creating', 'pending'].includes(billing.pending?.status);
  const quantities = { ...selection, workspaces: Number(selection.workspaces) };
  const terms = billing.pending?.terms ?? (validWorkspaceCount(quantities) ? priceTerms(quantities, billing.taxBps) : null);
  const methods = terms ? terms.methods ?? eligiblePaymentMethods(terms, billing) : [];
  const gateway = gatewayName(billing.provider);
  const mobile = (phone || '').replace(/^\+91/, '');

  function changePlan(next) {
    onChange({ ...next, seats: Math.min(selection.seats, planById(next.plan).seats) });
  }

  async function checkout(event) {
    event.preventDefault();
    const phone = new FormData(event.currentTarget).get('phone');
    await run(async () => {
      const { plan, cycle, seats, workspaces, amountCents } = terms;
      const response = await api('/billing/checkout', { method: 'POST', body: { selection: { plan, cycle, seats, workspaces }, amountCents, phone } });
      if (response.confirmed || response.awaiting) return;
      if (response.provider === 'razorpay') {
        window.history.replaceState(null, '', '/#profile=billing/checkout-return');
        window.location.assign(response.url);
        return;
      }
      try { sessionStorage.setItem(checkoutKey, JSON.stringify(response)); }
      catch { throw new Error('Enable browser storage to continue to secure checkout.'); }
      window.location.assign('/checkout');
    });
  }

  return <div className="billing-checkout-grid" aria-busy={busy}>
    <div className="form-stack">
      {billing.mode === 'sandbox' && <p className="billing-callout">{gateway} sandbox · test authorizations only</p>}
      {!billing.pending && <>
        <ChoosePlan selection={selection} onChange={changePlan} currentPlan={billing.subscription?.accessPlan} />
        <div className="form-row">
          <label>Users per workspace<select value={selection.seats} onChange={(event) => onChange({ ...selection, seats: Number(event.target.value) })}>
            {Array.from({ length: planById(selection.plan).seats }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
          </select></label>
          <label>Number of workspaces<input type="number" min={1} step={1} value={selection.workspaces}
            onChange={(event) => onChange({ ...selection, workspaces: event.target.value })} /></label>
        </div>
        <p>Each workspace includes the owner in its user count.</p>
      </>}
      {billing.pending && <div className="billing-callout">
        <p>{pending ? `Waiting for ${gateway} authorization. You can resume checkout or check its status.` : 'The authorization ended. Close it to update your selection or try again.'}</p>
        <div className="billing-actions">
          {pending && <button type="button" className="button secondary" disabled={busy} onClick={() => run(() => api('/billing/reconcile', { method: 'POST' }))}>Check authorization</button>}
          <button type="button" className="button secondary" disabled={busy} onClick={() => run(() => api('/billing/checkout', { method: 'DELETE' }))}>Close authorization</button>
        </div>
      </div>}
      {billing.checkoutAvailable && methods.length > 0 && <p>Payment method · {methods.map((method) => methodNames[method]).join(', ')}</p>}
      {!billing.checkoutAvailable && <p className="billing-callout" role="status">Payment authorization is temporarily unavailable.</p>}
      <ErrorBox>{error || (!terms ? 'Enter a valid number of workspaces.' : billing.checkoutAvailable && !methods.length ? 'Choose a different billing period or quantity to see available payment methods.' : '')}</ErrorBox>
      {billing.checkoutAvailable && methods.length > 0 && (!billing.pending || pending) && <form className="form-stack" onSubmit={checkout}>
        <label>Indian mobile number<input name="phone" type="tel" inputMode="numeric" autoComplete="tel-national" pattern="[6-9][0-9]{9}" maxLength={10} placeholder="10-digit mobile number" defaultValue={/^[6-9]\d{9}$/.test(mobile) ? mobile : ''} required /></label>
        <p>{gateway} will ask you to approve AutoPay. Bank processing time can affect when access resumes after your trial.</p>
        <label className="checkbox-label"><input type="checkbox" required /> I authorize recurring payments of {money(terms.amountCents, 'INR')} {terms.cycle} until I cancel.</label>
        <button className="button primary" type="submit" disabled={busy}><ShieldCheck size={17} />{busy ? `Opening ${gateway}…` : `Continue to ${gateway}`}</button>
      </form>}
    </div>
    {terms && <CheckoutSummary terms={terms} subscription={billing.subscription} taxBps={billing.pending ? null : billing.taxBps} />}
  </div>;
}

function CompanyStep({ draft, selection, complete }) {
  const { busy, error, run } = useBillingAction();
  const [country, setCountry] = useState(draft.business?.country ?? 'IN');
  const business = draft.business ?? {};
  return <form className="form-stack" aria-busy={busy} onSubmit={(event) => {
    event.preventDefault();
    const business = Object.fromEntries(new FormData(event.currentTarget));
    business.financialYearStart = Number(business.financialYearStart);
    void run(async () => complete(await api('/billing/onboarding', { method: 'POST', body: { business, selection } })));
  }}>
    <label>Company name<input name="name" autoComplete="organization" maxLength={80} defaultValue={business.name} required /></label>
    <div className="form-row">
      <label>Business type<select name="businessType" defaultValue={business.businessType ?? ''} required>
        <option value="" disabled>Select type</option>{businessTypes.map((type) => <option key={type}>{type}</option>)}
      </select></label>
      <label>Industry<select name="industry" defaultValue={business.industry ?? ''} required>
        <option value="" disabled>Select industry</option>{industries.map((industry) => <option key={industry}>{industry}</option>)}
      </select></label>
    </div>
    <div className="form-row">
      <label>Country<select name="country" value={country} onChange={(event) => setCountry(event.target.value)}>{Object.entries(countries).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label>Base currency<select name="currency" defaultValue={business.currency ?? 'INR'}>{currencies.map((currency) => <option key={currency}>{currency}</option>)}</select></label>
    </div>
    <label>Financial year starts in<select name="financialYearStart" defaultValue={business.financialYearStart ?? 4}>
      {monthsOfYear.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
    </select></label>
    <details className="billing-optional" open={business.address || business.taxId ? true : undefined}>
      <summary>Optional billing details</summary>
      <div className="form-stack">
        <label>Company address<textarea name="address" rows={2} maxLength={300} autoComplete="street-address" defaultValue={business.address} /></label>
        <label>{country === 'IN' ? 'GSTIN' : 'Tax identification number'}<input name="taxId" key={country} maxLength={country === 'IN' ? 15 : 40} defaultValue={country === business.country ? business.taxId : ''} /></label>
      </div>
    </details>
    <ErrorBox>{error}</ErrorBox>
    <button className="button primary" type="submit" disabled={busy}>{busy ? 'Creating workspace…' : 'Create workspace and start trial'} <ArrowRight size={17} /></button>
  </form>;
}

export function BillingShell({ children, logout }) {
  return <div className="billing-shell">
    <header><a href="/" aria-label="BurnRate home"><Brand /></a>{logout && <button className="button secondary" type="button" onClick={logout}>Sign out</button>}</header>
    <main><CornerOrbits /><section className="panel billing-card">{children}</section></main>
  </div>;
}

export function Onboarding({ session, requested, replace, logout, returned }) {
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((value) => value + 1);
  const { data, error } = useData('/billing', version);
  const action = useBillingAction(refresh);
  const selection = requested ?? data?.draft?.selection;
  const pending = data?.pending;
  function complete(value) {
    replace(value);
    window.location.replace('#overview');
  }
  async function check() {
    await api('/billing/reconcile', { method: 'POST' });
    const value = await api('/auth/me');
    if (value.company) complete(value);
  }
  useEffect(() => {
    if (session.company) complete(session);
    else if (returned) void action.run(check);
  }, [session.company?.id, returned]);

  return <BillingShell logout={logout}>
    <h1>Organization details</h1>
    {selection && <p>{planById(selection.plan).name} · {selection.cycle} billing · {trialDays}-day free trial</p>}
    <p>Tell us about your organization to create your workspace and start your trial.</p>
    <ErrorBox>{error || action.error}</ErrorBox>
    {!data && !error && <p role="status">Loading your setup…</p>}
    {pending ? <div className="billing-callout">
      <p>You have a payment authorization from an earlier setup.</p>
      <div className="billing-actions">
        <button className="button secondary" disabled={action.busy} onClick={() => action.run(check)}>Check authorization</button>
        <button className="button secondary" disabled={action.busy} onClick={() => action.run(() => api('/billing/checkout', { method: 'DELETE' }))}>Close authorization</button>
      </div>
    </div> : data?.draft && selection ? <CompanyStep draft={data.draft} selection={selection} complete={complete} /> :
      data && <a className="button secondary" href="/pricing">Choose a BurnRate plan</a>}
  </BillingShell>;
}

let sdk;
function loadCashfree() {
  if (window.Cashfree) return Promise.resolve(window.Cashfree);
  sdk ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://sdk.cashfree.com/js/v3/cashfree.js';
    script.onload = () => window.Cashfree ? resolve(window.Cashfree) : reject(new Error('Cashfree checkout did not load.'));
    script.onerror = () => reject(new Error('Cashfree checkout could not load. Try again.'));
    document.head.append(script);
  }).catch((error) => { sdk = undefined; throw error; });
  return sdk;
}

function checkoutSession() {
  try { return JSON.parse(sessionStorage.getItem(checkoutKey)); }
  catch { return null; }
}

export function HostedCheckout() {
  const [checkout] = useState(checkoutSession);
  const { error, busy, run } = useBillingAction();
  const back = checkout?.destination === 'billing' ? '/#billing=cashfree-return' : '/#onboarding=cashfree-return';
  const razorpay = checkout?.provider === 'razorpay';
  const gateway = gatewayName(checkout?.provider);
  useEffect(() => {
    try { sessionStorage.removeItem(checkoutKey); } catch { /* Storage is optional until checkout. */ }
  }, []);
  return <BillingShell>
    <span className="feature-icon purple"><ShieldCheck size={24} /></span>
    <h1>Continue to {gateway}</h1>
    <p>{razorpay ? 'Open Razorpay in a new tab to authorize your bank mandate. Return here and check authorization when you finish.' :
      'Authorize a supported payment method in Cashfree’s secure checkout. BurnRate will confirm your authorization when you return.'}</p>
    <ErrorBox>{error}</ErrorBox>
    {razorpay && checkout.url && <a className="button primary" href={checkout.url} target="_blank" rel="noopener noreferrer">
      Open Razorpay <ArrowRight size={17} /></a>}
    {!razorpay && checkout?.sessionId && <button type="button" className="button primary" disabled={busy} onClick={() => run(async () => {
      const Cashfree = await loadCashfree();
      const result = await Cashfree({ mode: checkout.mode }).subscriptionsCheckout({
        subsSessionId: checkout.sessionId, redirectTarget: '_self',
      });
      if (result?.error) throw new Error('Cashfree could not complete the authorization. Try again or return to BurnRate.');
    })}>{busy ? 'Opening Cashfree…' : 'Open secure checkout'} <ArrowRight size={17} /></button>}
    <a className="text-link" href={back}>{razorpay ? "Check authorization and return" : "Return to BurnRate"}</a>
  </BillingShell>;
}

export function SubscriptionBanner({ billing, showProfileLink }) {
  const subscription = billing?.subscription;
  if (!subscription || subscription.status === 'active') return null;
  return <aside className="billing-banner" aria-label="Subscription status">
    <div><strong>{subscription.status === 'trialing' ? `${subscription.daysRemaining} day${subscription.daysRemaining === 1 ? '' : 's'} left in your free trial` : statuses[subscription.status]}</strong>
      <p>{subscription.status === 'trialing' ? `Trial ends ${dateTime(subscription.trialEnd)}.` :
        subscription.status === 'cancelled' ? 'Automatic renewal has been stopped.' : 'Check your subscription payment status.'}</p>
    </div>{showProfileLink && <a className="button secondary" href="#profile">Open profile</a>}
  </aside>;
}

export function PlanDetails({ subscription }) {
  if (!subscription) return <p className="plan-empty">No workspace plan selected.</p>;
  const terms = subscription.currentTerms;
  const period = terms.cycle === 'yearly' ? 'year' : 'month';
  const expiry = subscription.paidThrough ?? subscription.trialEnd;
  return <dl className="plan-details">
    <div><dt>Current plan</dt><dd>{planById(terms.plan).name}</dd></div>
    <div><dt>{subscription.paidThrough || subscription.authorized ? 'Plan price' : 'Plan price after trial'}</dt><dd>{money(terms.amountCents, 'INR')} / {period}</dd></div>
    <div><dt>{subscription.paidThrough ? 'Current period ends' : 'Trial ends'}</dt><dd>{dateTime(expiry)}</dd></div>
  </dl>;
}

function UpgradePicker({ billing, recommended, close, refresh }) {
  const { run, busy, error } = useBillingAction(refresh);
  const current = billing.subscription.currentTerms;
  const seats = seatCount(current);
  const workspaces = workspaceCount(current);
  const period = current.cycle === 'yearly' ? 'year' : 'month';
  async function checkout(terms) {
    await run(async () => {
      const response = await api('/billing/upgrade', { method: 'POST', body: { plan: terms.plan, amountCents: terms.amountCents } });
      if (response.status === 'paid') {
        refresh();
        window.location.replace('/#overview');
      } else if (response.url) {
        window.history.replaceState(null, '', `/#profile=billing/upgrade-return.${response.id}`);
        window.location.assign(response.url);
      } else {
        throw new Error('This checkout has ended. Open the plan picker again to retry.');
      }
    });
  }
  return <Modal className="upgrade-dialog" title="Upgrade your plan" description="Choose a higher plan to pay for a new billing period. Your upgrade activates when Razorpay confirms payment."
    close={() => { if (!busy) close(); }}>
    <p className="upgrade-context">{seats} {seats === 1 ? 'user' : 'users'} per workspace · {workspaces} {workspaces === 1 ? 'workspace' : 'workspaces'} · Total includes GST</p>
    {!billing.manageable && <p className="billing-callout">Your workspace owner can upgrade this plan.</p>}
    {billing.manageable && !billing.upgradeAvailable && <p className="billing-callout">Razorpay checkout is unavailable in this environment.</p>}
    <ErrorBox>{error}</ErrorBox>
    <div className="upgrade-grid">
      {plans.map((plan) => {
        const isCurrent = plan.id === current.plan;
        const higher = isPlanUpgrade(current.plan, plan.id);
        const terms = isCurrent ? current : priceTerms({ plan: plan.id, cycle: current.cycle,
          seats: Math.min(seats, plan.seats), workspaces }, billing.taxBps);
        const pending = billing.upgrade?.terms.plan === plan.id;
        return <section className="upgrade-plan" data-recommended={recommended === plan.id && higher || undefined} key={plan.id}>
          <h3>{plan.name}</h3>
          <p>{plan.title}</p>
          <strong className="upgrade-price">{money(terms.amountCents, 'INR')} <small>/ {period}</small></strong>
          <div className="upgrade-inclusions"><strong>{plan.includes}</strong><ul>{plan.highlights.map((feature) => <li key={feature}>{feature}</li>)}</ul></div>
          {higher ? <button type="button" className={`button ${recommended === plan.id ? 'primary' : 'secondary'}`}
            disabled={busy || !billing.manageable || !billing.upgradeAvailable || Boolean(billing.upgrade && !pending) || billing.processing || Boolean(billing.pending)}
            onClick={() => checkout(pending ? billing.upgrade.terms : terms)}>{pending ? 'Resume checkout' : `Upgrade to ${plan.name}`} <ArrowRight size={15} /></button> :
            <span className="upgrade-plan-state">{isCurrent ? 'Current plan' : 'Lower tier'}</span>}
        </section>;
      })}
    </div>
    {billing.manageable && billing.subscription.authorized && <p className="upgrade-context">Set up AutoPay again at the new price after the upgrade.</p>}
    {billing.pending && <p className="billing-callout">Close or finish your pending AutoPay setup before upgrading.</p>}
    {billing.processing && <p className="billing-callout">A payment is processing. You can upgrade once it clears.</p>}
  </Modal>;
}

export function SubscriptionPage({ billing, requested, refresh, returned, user, replace, upgrade, upgradeReturn, unverified }) {
  const subscription = billing.subscription;
  const [selected, setSelected] = useState(() => {
    const initial = requested ?? subscription ?? { plan: 'starter', cycle: 'yearly' };
    return { ...billingSelection(initial.plan, initial.cycle), seats: initial.seats ?? 1, workspaces: workspaceCount(initial) };
  });
  const [showPayment, setShowPayment] = useState(Boolean(billing.pending));
  const [upgradeStatus, setUpgradeStatus] = useState('');
  function openPayment(plan) {
    const initial = plan ?? subscription ?? selected;
    setSelected({ plan: initial.plan, cycle: initial.cycle, seats: initial.seats ?? 1, workspaces: workspaceCount(initial) });
    setShowPayment(true);
  }
  const [confirm, setConfirm] = useState(false);
  const { busy, error, run } = useBillingAction(refresh);
  useEffect(() => {
    if (returned && billing?.manageable) void run(() => api('/billing/reconcile', { method: 'POST' }));
  }, [returned, billing?.manageable]);
  useEffect(() => {
    if (returned && subscription?.authorized && !billing.pending) setShowPayment(false);
  }, [returned, subscription?.authorized, billing.pending]);
  useEffect(() => {
    if (!upgradeReturn || !billing.manageable) return;
    const controller = new AbortController();
    let timer;
    let checks = 0;
    async function check() {
      try {
        const result = await api(`/billing/upgrade/${upgradeReturn}/reconcile`, { method: 'POST', signal: controller.signal });
        if (result.status === 'paid') {
          refresh();
          window.location.replace('/#overview');
        } else if (result.status === 'open' && ++checks < 8) {
          setUpgradeStatus('Waiting for Razorpay to confirm your upgrade.');
          timer = setTimeout(check, 5000);
        } else {
          setUpgradeStatus(result.status === 'open' ? 'Razorpay has yet to confirm payment. You can resume checkout or check again.' : 'This checkout has ended. Choose a plan to start another upgrade.');
          refresh();
        }
      } catch (failure) {
        if (!controller.signal.aborted) setUpgradeStatus(failure.message);
      }
    }
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [upgradeReturn, billing.manageable]);
  const nextPlan = plans.find((plan) => isPlanUpgrade(subscription?.accessPlan, plan.id));
  return <>
    <PageTitle title="Plan and Billing" description="Manage your workspace plan, AutoPay, and payment history." />
    <AccountTabs active="billing" />
    <ErrorBox>{error}</ErrorBox>
    {(upgradeStatus || unverified) && <p className="billing-callout" role="status">{upgradeStatus || 'Razorpay payment could not be confirmed from this return link. Check your upgrade status below.'}</p>}
    {billing.upgrade && <div className="billing-banner">
      <div><strong>{planById(billing.upgrade.terms.plan).name} upgrade checkout</strong><p>Your current plan stays active while payment is pending.</p></div>
      <div className="billing-actions">
        <a className="button secondary" href={`#profile=billing/upgrade-${billing.upgrade.terms.plan}`}>Resume checkout</a>
        <button className="button secondary" type="button" disabled={busy} onClick={() => run(async () => {
          const result = await api(`/billing/upgrade/${billing.upgrade.id}/reconcile`, { method: 'POST' });
          if (result.status === 'paid') window.location.replace('/#overview');
          else setUpgradeStatus(result.status === 'open' ? 'Razorpay is waiting for payment.' : 'This checkout has ended.');
        })}>Check payment</button>
        <button className="button secondary" type="button" disabled={busy} onClick={() => run(() => api('/billing/upgrade', { method: 'DELETE' }))}>Close checkout</button>
      </div>
    </div>}
    {subscription && !subscription.access && <p className="billing-callout" role="status">{billing.processing ? 'Your payment is processing. Workspace access resumes once payment clears.' :
      `Workspace access is paused. ${billing.manageable ? subscription.authorized && !billing.canRetry ? 'Check your AutoPay and payment status here.' : 'Complete your subscription payment to restore access.' : 'Contact your workspace owner to restore access.'}`}</p>}
    {subscription ? <section className="panel panel-padding billing-panel">
      <div className="billing-panel-heading">
        <span className="feature-icon purple"><CreditCard size={22} /></span>
        <div><h2>Your plan</h2><p>{statuses[subscription.status]}{subscription.mode === 'sandbox' ? ` · ${gatewayName(subscription.provider)} sandbox` : ''}</p></div>
      </div>
      <PlanDetails subscription={subscription} />
      <dl className="billing-summary">
        <div><dt>Users per workspace</dt><dd>{seatCount(subscription.currentTerms)}</dd></div>
        <div><dt>Workspaces</dt><dd>{workspaceCount(subscription.currentTerms)}</dd></div>
        {subscription.accessPlan !== subscription.plan && <div><dt>Upcoming plan</dt><dd>{planById(subscription.plan).name}</dd></div>}
        {subscription.nextBillAt && <div><dt>Next billing date</dt><dd>{dateTime(subscription.nextBillAt)}</dd></div>}
        {subscription.status === 'past_due' && subscription.access && subscription.graceUntil && <div><dt>Grace period ends</dt><dd>{dateTime(subscription.graceUntil)}</dd></div>}
        {billing.manageable && <div><dt>Payment method</dt><dd>{subscription.paymentMethod ? `${methodNames[subscription.paymentMethod.method]}${subscription.paymentMethod.last4 ? ' ••' + subscription.paymentMethod.last4 : ''}` : 'AutoPay setup required'}</dd></div>}
      </dl>
      {billing.manageable && <div className="billing-actions">
        {nextPlan && !billing.upgrade && <a className="button primary" href={`#profile=billing/upgrade-${nextPlan.id}`}>Upgrade</a>}
        {subscription.status === 'cancelled' || !subscription.authorized ?
          <button type="button" className="button secondary" disabled={Boolean(billing.upgrade)} onClick={() => openPayment(subscription)}>{subscription.status === 'cancelled' ? 'Resume subscription' : 'Start AutoPay'}</button> :
          <>
            <button type="button" className="button secondary" disabled={billing.processing || Boolean(billing.upgrade)} onClick={() => openPayment(subscription)}>Update AutoPay</button>
            <button type="button" className="button secondary" disabled={Boolean(billing.upgrade)} onClick={() => setConfirm(true)}>Cancel subscription</button>
          </>}
        {billing.canRetry && <button type="button" className="button primary" disabled={busy || Boolean(billing.upgrade)} onClick={() => run(() => api('/billing/retry', { method: 'POST' }))}>Retry payment</button>}
      </div>}
    </section> : <section className="panel panel-padding billing-panel">
      <h2>{requested ? `Start your ${planById(requested.plan).name} trial` : 'Choose a subscription'}</h2>
      {billing.manageable && requested && !billing.pending ? <>
        <p>Start a {trialDays}-day free trial on this workspace with {requested.cycle} billing.</p>
        <button className="button primary" type="button" disabled={busy} onClick={() => run(async () => {
          await api('/billing/trial', { method: 'POST', body: requested });
          replace(await api('/auth/me'));
          window.location.replace('#overview');
        })}>Start your free trial</button>
      </> : billing.manageable && !billing.pending && <a className="button primary" href="/pricing">View plans</a>}
    </section>}
    {billing.manageable && !billing.upgrade && (billing.pending || showPayment) && <section className="panel panel-padding billing-panel">
      <h2>Set up AutoPay</h2>
      {subscription && <p>Your selected plan, users, and workspaces take effect once the payment for them clears.</p>}
      <PaymentSetup billing={billing} selection={selected} onChange={setSelected} refresh={refresh} phone={user.phone} />
      {!billing.pending && <button type="button" className="text-link" onClick={() => setShowPayment(false)}>Close billing setup</button>}
    </section>}
    {billing.manageable && <section className="panel panel-padding billing-panel">
      <h2>Billing history</h2>
      {billing.payments.length ? <div className="table-scroll"><table><thead><tr><th>Billing date</th><th>Payment date</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody>{billing.payments.map(({ _id, terms, dueAt, scheduledAt, settledAt, status }) => <tr key={_id}><td>{dateTime(dueAt ?? settledAt)}</td><td>{dateTime(settledAt ?? scheduledAt)}</td><td>{planById(terms.plan).name}</td><td>{money(terms.amountCents, 'INR')}</td><td>{statuses[status]}</td></tr>)}</tbody>
      </table></div> : <p>Subscription payments will appear here.</p>}
    </section>}
    {subscription && upgrade && <UpgradePicker billing={billing} recommended={upgrade} refresh={refresh} close={() => { window.location.hash = 'profile=billing'; }} />}
    {confirm && <Modal title="Cancel your subscription?" description="Automatic renewal stops. Your trial or paid access continues until its current end date. A payment already submitted may still settle." close={() => setConfirm(false)}>
      <ErrorBox>{error}</ErrorBox><div className="modal-actions">
        <button type="button" className="button secondary" onClick={() => setConfirm(false)}>Keep subscription</button>
        <button type="button" disabled={busy} className="button danger" onClick={async () => {
          if (await run(() => api('/billing/cancel', { method: 'POST' }))) { setConfirm(false); setShowPayment(false); }
        }}>Confirm cancellation</button>
      </div>
    </Modal>}
  </>;
}
