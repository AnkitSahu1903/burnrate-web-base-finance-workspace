import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowRight, CreditCard, ReceiptText, ShieldCheck } from 'lucide-react';
import { basePrice, planById, plans, priceTerms, seatCount, trialDays, validWorkspaceCount, workspaceCount } from '../../shared/billing.js';
import { currencies } from '../../shared/constants.js';
import { businessTypes, countries, industries, monthsOfYear } from '../../shared/onboarding.js';
import { api, money, useData } from './api.js';
import { AccountTabs, Brand, CornerOrbits, ErrorBox, Modal, PageTitle } from './ui.jsx';
import './billing.css';

const checkoutKey = 'burnrate-payment-checkout';
const razorpayOnboardingReturn = '#onboarding=razorpay-return';
const dateTime = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) + ' IST' : '—';
const statuses = {
  trialing: 'Free trial', active: 'Active', past_due: 'Payment due', cancelled: 'Cancelled',
  queued: 'Queued', submitting: 'Submitting', pending: 'Processing', paid: 'Paid', failed: 'Failed',
};

function useBillingAction(refresh) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(action) {
    if (running.current) return false;
    running.current = true;
    setBusy(true);
    setError('');
    try {
      await action();
      return true;
    } catch (failure) {
      setError(failure.message);
      return false;
    } finally {
      running.current = false;
      refresh?.();
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function useGatewayNavigation() {
  const [link, setLink] = useState('');
  function open(url, returnHash) {
    setLink(url);
    window.history.replaceState(null, '', returnHash);
    window.location.assign(url);
  }
  return { link, open, clear: () => setLink('') };
}

function GatewayLink({ url }) {
  return url && <p className="billing-launch" role="status">
    Opening Razorpay… <a className="text-link" href={url}>Open checkout</a> if the page stays here.
  </p>;
}

function clearCheckoutSession() {
  try { sessionStorage.removeItem(checkoutKey); } catch { /* Storage is optional on return. */ }
}

function CheckoutSummary({ terms, taxBps }) {
  return <aside className="billing-order-summary" aria-label="Order summary" aria-live="polite">
    <h3>Order summary</h3>
    <dl className="billing-summary">
      <div><dt>Package</dt><dd>{planById(terms.plan).name} · {terms.cycle}</dd></div>
      <div><dt>Subtotal</dt><dd>{money(terms.baseCents, 'INR')}</dd></div>
      <div><dt>GST{taxBps == null ? '' : ` (${taxBps / 100}%)`}</dt><dd>{money(terms.taxCents, 'INR')}</dd></div>
      <div className="billing-total"><dt>Total due</dt><dd>{money(terms.amountCents, 'INR')}</dd></div>
    </dl>
  </aside>;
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
  const fromGateway = returned || window.location.hash === razorpayOnboardingReturn;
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
    if (fromGateway) clearCheckoutSession();
    if (session.company) complete(session);
    else if (fromGateway) void action.run(check);
  }, [session.company?.id, fromGateway]);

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
  const back = checkout?.destination === 'onboarding' ? '/#onboarding=cashfree-return' : '/#profile=billing/cashfree-return';
  if (!checkout?.sessionId || checkout.provider === 'razorpay') return <BillingShell>
    <h1>Checkout has ended</h1>
    <a className="button primary" href={back}>Return to Plan and Billing <ArrowRight size={17} /></a>
  </BillingShell>;
  return <BillingShell>
    <span className="feature-icon purple"><ShieldCheck size={24} /></span>
    <h1>Continue to Cashfree</h1>
    <p>Authorize a supported payment method in Cashfree’s secure checkout. BurnRate will confirm your authorization when you return.</p>
    <ErrorBox>{error}</ErrorBox>
    <button type="button" className="button primary" disabled={busy} onClick={() => run(async () => {
      const Cashfree = await loadCashfree();
      const result = await Cashfree({ mode: checkout.mode }).subscriptionsCheckout({
        subsSessionId: checkout.sessionId, redirectTarget: '_self',
      });
      if (result?.error) throw new Error('Cashfree could not complete the authorization. Try again or return to BurnRate.');
    })}>{busy ? 'Opening Cashfree…' : 'Open secure checkout'} <ArrowRight size={17} /></button>
    <a className="text-link" href={back}>Return to BurnRate</a>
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

let razorpayScript;
function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  razorpayScript ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    function fail() {
      clearTimeout(timer);
      script.remove();
      reject(new Error('Razorpay Checkout could not load. Try again.'));
    }
    const timer = setTimeout(fail, 12_000);
    script.onload = () => {
      if (!window.Razorpay) return fail();
      clearTimeout(timer);
      resolve(window.Razorpay);
    };
    script.onerror = fail;
    document.head.append(script);
  }).catch((error) => { razorpayScript = undefined; throw error; });
  return razorpayScript;
}

function UpgradePicker({ billing, recommended, close, refresh }) {
  const { run, busy, error } = useBillingAction(refresh);
  const navigation = useGatewayNavigation();
  const checkout = billing.upgrade;
  const [gatewayOpen, setGatewayOpen] = useState(false);
  const [gatewayMessage, setGatewayMessage] = useState('');
  const current = billing.subscription.currentTerms;
  const [selection, setSelection] = useState(() => {
    const plan = planById(recommended) ?? planById(current.plan);
    return { plan: plan.id, cycle: current.cycle, seats: Math.min(current.seats ?? 1, plan.seats), workspaces: workspaceCount(current) };
  });
  const quantities = { ...selection, workspaces: Number(selection.workspaces) };
  const terms = validWorkspaceCount(quantities) ? priceTerms(quantities, billing.taxBps) : null;
  const seatLimit = planById(selection.plan).seats;
  const available = billing.manageable && billing.upgradeAvailable && !billing.processing;

  function choose(plan) {
    setSelection({ ...selection, plan: plan.id, seats: Math.min(selection.seats, plan.seats) });
  }

  function openStandard(Razorpay, response) {
    let verifying = false;
    let failed = false;
    const instance = new Razorpay({
      key: response.key_id,
      order_id: response.order_id,
      amount: response.amount,
      currency: response.currency,
      name: 'BurnRate',
      description: 'Workspace package',
      theme: { color: '#5b44c4' },
      handler: async ({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) => {
        verifying = true;
        try {
          const result = await api('/billing/verify-payment', {
            method: 'POST', body: { razorpay_order_id, razorpay_payment_id, razorpay_signature },
          });
          refresh();
          window.location.replace(result.status === 'paid' ? '#overview' : `#profile=billing/upgrade-return.${result.id}`);
        } catch (failure) {
          setGatewayMessage(failure.message);
          setGatewayOpen(false);
        }
      },
      modal: { ondismiss() {
        if (verifying) return;
        setGatewayMessage(failed ? 'Payment failed. Resume checkout to try again.' : 'Checkout closed. You can resume this order.');
        setGatewayOpen(false);
      } },
    });
    instance.on('payment.failed', () => {
      failed = true;
      setGatewayMessage('Payment failed. You can retry in Razorpay.');
    });
    // Razorpay inserts its own overlay outside the native package dialog.
    flushSync(() => setGatewayOpen(true));
    try { instance.open(); } catch (failure) {
      setGatewayOpen(false);
      throw failure;
    }
  }

  function continuePayment(path, body) {
    return run(async () => {
      navigation.clear();
      setGatewayMessage('');
      const Razorpay = !checkout || checkout.standardCheckout ? await loadRazorpay() : null;
      const response = await api(path, { method: 'POST', body });
      if (response.status === 'paid') {
        refresh();
        window.location.replace('#overview');
      } else if (response.order_id && response.key_id && Razorpay) {
        openStandard(Razorpay, response);
      } else if (response.url) {
        navigation.open(response.url, `#profile=billing/upgrade-return.${response.id}`);
      } else if (response.status === 'open') {
        window.location.replace(`#profile=billing/upgrade-return.${response.id}`);
      } else {
        throw new Error('This checkout has ended. Start a new payment to try again.');
      }
    });
  }

  if (gatewayOpen) return gatewayMessage && <p className="billing-callout" role="status">{gatewayMessage}</p>;
  return <Modal className="upgrade-dialog" title={checkout ? 'Resume package payment' : 'Choose a package'}
    description={checkout ? 'Continue with your saved package and total.' : 'Choose your package and quantities, then pay for one billing period on Razorpay.'}
    close={() => { if (!busy) close(); }}>
    <ErrorBox>{error}</ErrorBox>
    {gatewayMessage && <p className="billing-callout" role="status">{gatewayMessage}</p>}
    <GatewayLink url={navigation.link} />
    {!billing.upgradeAvailable && <p className="billing-callout">Razorpay checkout is unavailable right now.</p>}
    {billing.processing && <p className="billing-callout">Your previous payment is processing. You can pay for a package once it clears.</p>}
    {!billing.manageable && <p className="billing-callout">Only the workspace owner can pay for a package.</p>}
    {checkout ? <>
      <p className="upgrade-context">{planById(checkout.terms.plan).name} · {checkout.terms.cycle} · {seatCount(checkout.terms)} {seatCount(checkout.terms) === 1 ? 'user' : 'users'} per workspace · {workspaceCount(checkout.terms)} {workspaceCount(checkout.terms) === 1 ? 'workspace' : 'workspaces'}</p>
      <CheckoutSummary terms={checkout.terms} />
      <div className="billing-actions">
        <button type="button" className="button primary" disabled={busy || !available} onClick={() =>
          continuePayment(`/billing/upgrade/${checkout.id}/resume`)}>Resume on Razorpay <ArrowRight size={16} /></button>
        {!checkout.standardCheckout && <button type="button" className="button secondary" disabled={busy || !billing.manageable} onClick={() => run(async () => {
          await api('/billing/upgrade', { method: 'DELETE' });
          navigation.clear();
        })}>Close checkout</button>}
      </div>
    </> : <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      if (!terms || !available) return;
      void continuePayment('/billing/create-order', { selection: quantities, amount: terms.amountCents, currency: 'INR' });
    }}>
      <fieldset className="billing-package-options" disabled={busy}>
        <legend>Package</legend>
        <div className="upgrade-grid">
          {plans.map((plan) => <label className="upgrade-plan" data-recommended={selection.plan === plan.id || undefined} key={plan.id}>
            <span className="billing-package-label">
              <input type="radio" name="package" value={plan.id} checked={selection.plan === plan.id} onChange={() => choose(plan)} />
              <strong>{plan.name}</strong>
              {current.plan === plan.id && <span className="billing-status">Current</span>}
            </span>
            <span className="upgrade-price">{money(basePrice({ plan: plan.id, cycle: selection.cycle }), 'INR')}
              <small> / user / {selection.cycle === 'yearly' ? 'year' : 'month'}</small></span>
            <span className="upgrade-context">{plan.description}</span>
          </label>)}
        </div>
      </fieldset>
      <div className="billing-checkout-grid">
        <div className="form-stack">
          <label>Billing period<select value={selection.cycle} disabled={busy} onChange={(event) => setSelection({ ...selection, cycle: event.target.value })}>
            <option value="monthly">Monthly</option><option value="yearly">Yearly</option>
          </select></label>
          <div className="form-row">
            <label>Users per workspace<select value={selection.seats} disabled={busy} onChange={(event) => setSelection({ ...selection, seats: Number(event.target.value) })}>
              {Array.from({ length: seatLimit }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
            </select></label>
            <label>Workspaces<input type="number" min={1} step={1} required value={selection.workspaces} disabled={busy}
              onChange={(event) => setSelection({ ...selection, workspaces: event.target.value })} /></label>
          </div>
          {!terms && <p className="billing-callout">Enter a valid number of workspaces.</p>}
        </div>
        {terms && <CheckoutSummary terms={terms} taxBps={billing.taxBps} />}
      </div>
      <p className="upgrade-context">Your selected package starts when Razorpay confirms payment.
        {billing.subscription.authorized && ' This payment replaces your existing automatic renewal.'}</p>
      <div className="billing-actions">
        <button type="submit" className="button primary" disabled={busy || !available || !terms}>
          {busy ? 'Opening Razorpay…' : terms ? `Pay ${money(terms.amountCents, 'INR')} on Razorpay` : 'Continue to Razorpay'} <ArrowRight size={16} />
        </button>
      </div>
    </form>}
  </Modal>;
}

export function SubscriptionPage({ billing, requested, refresh, returned, replace, upgrade, upgradeReturn, unverified }) {
  const { subscription, processing } = billing;
  const terms = subscription?.currentTerms;
  const [paymentStatus, setPaymentStatus] = useState('');
  const { busy, error, run } = useBillingAction(refresh);

  useEffect(() => {
    if (returned) clearCheckoutSession();
  }, [returned]);

  useEffect(() => {
    if (!upgradeReturn || !billing.manageable) return;
    const controller = new AbortController();
    let timer;
    let checks = 0;
    setPaymentStatus('Confirming your Razorpay payment…');
    async function check() {
      try {
        const result = await api(`/billing/upgrade/${upgradeReturn}/reconcile`, { method: 'POST', signal: controller.signal });
        if (result.status === 'paid') {
          refresh();
          window.location.replace('#overview');
        } else if (result.status === 'open' && ++checks < 8) {
          timer = setTimeout(check, 5000);
        } else {
          setPaymentStatus(result.status === 'open' ? 'Razorpay is waiting for payment. Use Upgrade to resume checkout.' : 'This checkout has ended.');
          refresh();
        }
      } catch (failure) {
        if (controller.signal.aborted) return;
        if ((!failure.status || failure.status >= 500) && ++checks < 8) timer = setTimeout(check, 5000);
        else setPaymentStatus(failure.message);
      }
    }
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
      setPaymentStatus('');
    };
  }, [upgradeReturn, billing.manageable]);

  const renewalDate = subscription?.paidThrough ?? subscription?.trialEnd;
  return <div className="billing-dashboard">
    <PageTitle title="Plan and Billing" description="Your workspace subscription and payments." />
    <AccountTabs active="billing" />
    <ErrorBox>{error}</ErrorBox>
    {unverified && <p className="billing-callout" role="status">Razorpay could not verify this return link. Use Upgrade to check the outstanding payment.</p>}
    {paymentStatus && <p className="billing-callout" role="status">{paymentStatus}</p>}
    {subscription ? <div className="billing-overview">
      <section className="panel billing-plan-card" aria-label="Current plan">
        <div className="billing-card-top">
          <span className="feature-icon purple"><CreditCard size={21} /></span>
          <div className="billing-badges">
            {billing.mode === 'sandbox' && <span className="billing-status">Test mode</span>}
            <span className="billing-status" data-status={subscription.status}>{statuses[subscription.status] ?? subscription.status}</span>
          </div>
        </div>
        <h2>{planById(terms.plan).name}</h2>
        <p className="billing-plan-price">{money(terms.amountCents, 'INR')} <span>/ {terms.cycle === 'yearly' ? 'year' : 'month'}</span></p>
        <dl className="billing-plan-facts">
          <div><dt>Users per workspace</dt><dd>{seatCount(terms)}</dd></div>
          <div><dt>Workspaces</dt><dd>{workspaceCount(terms)}</dd></div>
          {renewalDate && <div><dt>{subscription.paidThrough ? 'Paid through' : 'Trial ends'}</dt><dd>{dateTime(renewalDate)}</dd></div>}
          {subscription.nextBillAt && <div><dt>Next debit</dt><dd>{dateTime(subscription.nextBillAt)}</dd></div>}
          {subscription.accessPlan !== subscription.plan && <div><dt>Upcoming plan</dt><dd>{planById(subscription.plan).name}</dd></div>}
        </dl>
      </section>
      <section className="panel billing-payment-card" aria-label="Payment actions">
        <span className="feature-icon purple"><ShieldCheck size={21} /></span>
        <h2>{processing ? 'Payment processing' : billing.upgrade ? 'Checkout ready' : 'Choose a package'}</h2>
        <p>{!billing.manageable ? 'Your workspace owner manages billing.' : processing ? 'BurnRate will update your plan after the payment clears.' :
          billing.upgrade ? 'You can resume your Razorpay checkout.' : 'Choose Starter, Growth, or Team and pay on Razorpay.'}</p>
        {billing.manageable && !processing && <a className="button primary" href="#profile=billing/upgrade">Upgrade <ArrowRight size={16} /></a>}
      </section>
    </div> : <section className="panel panel-padding billing-panel">
      <h2>{requested ? `Start your ${planById(requested.plan).name} trial` : 'Choose a subscription'}</h2>
      {billing.manageable && (requested ? <>
        <p>Start a {trialDays}-day free trial on this workspace with {requested.cycle} billing.</p>
        <button className="button primary" type="button" disabled={busy} onClick={() => run(async () => {
          await api('/billing/trial', { method: 'POST', body: requested });
          replace(await api('/auth/me'));
          window.location.replace('#overview');
        })}>Start your free trial</button>
      </> : <a className="button primary" href="/pricing">View plans</a>)}
    </section>}
    {billing.manageable && <section className="panel billing-history">
      <div className="billing-history-heading"><ReceiptText size={19} /><h2>Payment history</h2></div>
      {billing.payments.length ? <div className="table-scroll"><table><thead><tr><th>Payment date</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody>{billing.payments.map(({ _id, terms, dueAt, scheduledAt, settledAt, status }) => <tr key={_id}>
          <td>{dateTime(settledAt ?? scheduledAt ?? dueAt)}</td><td>{planById(terms.plan).name}</td><td>{money(terms.amountCents, 'INR')}</td>
          <td><span className="billing-status" data-status={status}>{statuses[status] ?? status}</span></td>
        </tr>)}</tbody>
      </table></div> : <p>Completed and attempted payments will appear here.</p>}
    </section>}
    {subscription && upgrade && <UpgradePicker billing={billing} recommended={upgrade} refresh={refresh} close={() => { window.location.hash = 'profile=billing'; }} />}
  </div>;
}
