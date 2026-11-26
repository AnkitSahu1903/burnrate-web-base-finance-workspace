import { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, CreditCard, ShieldCheck } from 'lucide-react';
import { billingSelection, planById, plans, trialDays, trialHref } from '../../shared/billing.js';
import { currencies } from '../../shared/constants.js';
import { businessTypes, countries, industries, monthsOfYear } from '../../shared/onboarding.js';
import { api, money, useData } from './api.js';
import { Brand, CornerOrbits, Empty, ErrorBox, Modal, PageTitle } from './ui.jsx';
import './billing.css';

const checkoutKey = 'burnrate-payment-checkout';
const gatewayName = (provider) => provider === 'razorpay' ? 'Razorpay' : 'Cashfree';
const dateTime = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) + ' IST' : '—';
const statuses = {
  trialing: 'Free trial', active: 'Active', past_due: 'Payment due', cancelled: 'Cancelled',
  queued: 'Queued', submitting: 'Submitting', pending: 'Processing', paid: 'Paid', failed: 'Failed',
};
const methodNames = { upi: 'UPI AutoPay', card: 'Card mandate', enach: 'eNACH mandate' };
const sameSelection = (first, second) => first?.plan === second?.plan && first?.cycle === second?.cycle;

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

function CheckoutSummary({ terms, trial, subscription, taxConfigured = true }) {
  const remainingAccess = Math.max(+new Date(subscription?.trialEnd || 0), +new Date(subscription?.paidThrough || 0));
  const renewsAt = subscription?.nextBillAt ?? (remainingAccess > Date.now() ? remainingAccess : null);
  return <dl className="billing-summary">
    <div><dt>Plan</dt><dd>{planById(terms.plan).name} · {terms.cycle}</dd></div>
    {terms.taxCents > 0 && <>
      <div><dt>Subscription price</dt><dd>{money(terms.baseCents, 'INR')}</dd></div>
      <div><dt>Applicable GST</dt><dd>{money(terms.taxCents, 'INR', 2)}</dd></div>
    </>}
    <div><dt>Automatic renewal</dt><dd>{money(terms.amountCents, 'INR')} / {terms.cycle === 'yearly' ? 'year' : 'month'}{!taxConfigured && ' + applicable GST'}</dd></div>
    <div><dt>Payable today</dt><dd className="billing-zero">₹0</dd></div>
    <div><dt>{trial ? 'Trial duration' : 'Next billing date'}</dt><dd>{trial ? `${trialDays} days after authorization` : renewsAt ? dateTime(renewsAt) : 'After authorization'}</dd></div>
  </dl>;
}

function ChoosePlan({ selection, onChange }) {
  return <div className="form-row">
    <label>Plan<select value={selection.plan} onChange={(event) => onChange({ ...selection, plan: event.target.value })}>
      {plans.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
    </select></label>
    <label>Billing period<select value={selection.cycle} onChange={(event) => onChange({ ...selection, cycle: event.target.value })}>
      <option value="monthly">Monthly</option><option value="yearly">Yearly</option>
    </select></label>
  </div>;
}

function PaymentSetup({ billing, selection, onChange, refresh, verified, trial }) {
  const { run, busy, error } = useBillingAction(refresh);
  const pending = ['creating', 'pending'].includes(billing.pending?.status);
  const terms = billing.pending?.terms ?? billing.quotes[selection.plan][selection.cycle];
  const supported = terms.methods?.length !== 0;
  const gateway = gatewayName(billing.provider);
  async function checkout(event) {
    event.preventDefault();
    const phone = new FormData(event.currentTarget).get('phone');
    await run(async () => {
      const response = await api('/billing/checkout', { method: 'POST', body: { selection: { plan: terms.plan, cycle: terms.cycle }, amountCents: terms.amountCents, phone } });
      if (response.confirmed || response.awaiting) return verified();
      try { sessionStorage.setItem(checkoutKey, JSON.stringify(response)); }
      catch { throw new Error('Enable browser storage to continue to secure checkout.'); }
      window.location.assign('/checkout');
    });
  }
  return <div className="form-stack" aria-busy={busy}>
    {billing.mode === 'sandbox' && <p className="billing-callout">{gateway} sandbox · test authorizations only</p>}
    {onChange && !billing.pending && <ChoosePlan selection={selection} onChange={onChange} />}
    <CheckoutSummary terms={terms} trial={trial} subscription={billing.subscription} taxConfigured={billing.taxConfigured || Boolean(billing.pending)} />
    <p>{trial ? `Your trial begins once ${gateway} confirms your mandate. ` : `${gateway} confirms the new mandate before applying your selection. `}
      Collection may take place after the renewal date due to bank processing. Cancel in Subscription & Billing before renewal to stop future billing.</p>
    {billing.pending && <div className="billing-callout">
      <p>{pending ? `Waiting for ${gateway} authorization. You can resume checkout or check its status.` : 'The previous authorization ended. Close it to choose new details or try again.'}</p>
      <div className="billing-actions">
        {pending && <button type="button" className="button secondary" disabled={busy} onClick={() => run(async () => {
          await api('/billing/reconcile', { method: 'POST' });
          await verified();
        })}>Check authorization</button>}
        <button type="button" className="button secondary" disabled={busy} onClick={() => run(() => api('/billing/checkout', { method: 'DELETE' }))}>Close authorization</button>
      </div>
    </div>}
    {billing.checkoutAvailable && terms.methods?.length > 0 && <p>Supported for this price · {terms.methods.map((method) => methodNames[method]).join(', ')}</p>}
    {!billing.checkoutAvailable && <p className="billing-callout" role="status">Payment authorization is temporarily unavailable. Return here to continue when it opens.</p>}
    <ErrorBox>{error || (billing.checkoutAvailable && !supported ? 'Choose another billing period or contact BurnRate for a payment method that supports this price.' : '')}</ErrorBox>
    {billing.checkoutAvailable && supported && (!billing.pending || pending) && <form className="form-stack" onSubmit={checkout}>
      <label>Indian mobile number<input name="phone" type="tel" inputMode="numeric" autoComplete="tel-national" pattern="[6-9][0-9]{9}" maxLength={10} placeholder="10-digit mobile number" required /></label>
      <label className="checkbox-label"><input type="checkbox" required /> I authorize recurring payments of {money(terms.amountCents, 'INR')} {terms.cycle} once billing begins, unless I cancel.</label>
      <button className="button primary" type="submit" disabled={busy}><ShieldCheck size={17} />{busy ? `Opening ${gateway}…` : `Authorize with ${gateway}`}</button>
    </form>}
  </div>;
}

function CompanyStep({ draft, selection, refresh }) {
  const { busy, error, run } = useBillingAction(refresh);
  const [country, setCountry] = useState(draft.business?.country ?? 'IN');
  const business = draft.business ?? {};
  return <form className="form-stack" aria-busy={busy} onSubmit={(event) => {
    event.preventDefault();
    const business = Object.fromEntries(new FormData(event.currentTarget));
    business.financialYearStart = Number(business.financialYearStart);
    void run(() => api('/billing/onboarding', { method: 'PATCH', body: { business, selection } }));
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
    <button className="button primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save and continue'} <ArrowRight size={17} /></button>
  </form>;
}

export function BillingShell({ children, logout }) {
  return <div className="billing-shell">
    <header><a href="/" aria-label="BurnRate home"><Brand /></a>{logout && <button className="button secondary" type="button" onClick={logout}>Sign out</button>}</header>
    <main><CornerOrbits /><section className="panel billing-card">{children}</section></main>
  </div>;
}

export function PaymentReview({ selection }) {
  const query = selection ? new URLSearchParams({ plan: selection.plan, billing: selection.cycle }) : null;
  const { data, error, loading } = useData(query ? `/billing/quote?${query}` : null);
  useEffect(() => { document.title = 'Payment | BurnRate'; }, []);

  return <BillingShell>
    <span className="feature-icon purple"><CreditCard aria-hidden="true" size={24} /></span>
    <h1>Review your payment</h1>
    {selection ? <>
      <p>Review the {planById(selection.plan).name} package, then continue to your account and company details.</p>
      <ErrorBox>{error}</ErrorBox>
      {loading && <p role="status">Loading your payment summary…</p>}
      {data && <div className="form-stack">
        <CheckoutSummary terms={data.terms} trial taxConfigured={data.taxConfigured} />
        <p>Your trial starts when {gatewayName(data.provider)} confirms your payment authorization. Cancel before the trial ends to stop automatic renewal.</p>
        {!data.checkoutAvailable && <p className="billing-callout">You can save your account and company details now. Payment authorization will be available once payment setup is complete.</p>}
        <a className="button primary" href={trialHref(selection)}>Continue setup <ArrowRight aria-hidden="true" size={17} /></a>
      </div>}
    </> : <p>Choose a package and billing period to see your payment details.</p>}
    <a className="text-link" href="/pricing">Back to pricing</a>
  </BillingShell>;
}

export function Onboarding({ session, requested, replace, logout, returned }) {
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(false);
  const [checking, setChecking] = useState(returned);
  const [returnError, setReturnError] = useState('');
  const refresh = () => setVersion((value) => value + 1);
  const { data, error } = useData('/billing', version);
  const draft = data?.draft;
  const selection = draft?.selection ?? requested;
  const step = draft?.step === 2 && !editing ? 2 : 1;
  async function verify() {
    const current = await api('/auth/me');
    replace(current);
    refresh();
  }

  useEffect(() => {
    if (!requested || !draft || data.pending || sameSelection(requested, draft.selection)) return;
    let ignore = false;
    api('/billing/onboarding', { method: 'PATCH', body: { selection: requested } })
      .then(() => { if (!ignore) refresh(); }, (failure) => { if (!ignore) setReturnError(failure.message); });
    return () => { ignore = true; };
  }, [requested?.plan, requested?.cycle, draft?.selection?.plan, draft?.selection?.cycle, data?.pending?.status]);

  useEffect(() => {
    if (!returned) return;
    let ignore = false;
    api('/billing/reconcile', { method: 'POST' }).then(() => api('/auth/me')).then((current) => {
      if (ignore) return;
      replace(current);
      refresh();
    }).catch((failure) => { if (!ignore) setReturnError(failure.message); }).finally(() => {
      if (!ignore) setChecking(false);
    });
    return () => { ignore = true; };
  }, [returned]);

  useEffect(() => {
    if (session.company || !data?.pending || !['creating', 'pending'].includes(data.pending.status)) return;
    const timer = setInterval(() => verify().catch(() => {}), 8000);
    return () => clearInterval(timer);
  }, [session.company?.id, data?.pending?.status]);
  const savePlan = async (next) => {
    try {
      await api('/billing/onboarding', { method: 'PATCH', body: { selection: next } });
      setReturnError('');
      if (window.location.hash.startsWith('#start-trial=')) window.location.replace('#onboarding');
      refresh();
    } catch (failure) { setReturnError(failure.message); }
  };

  if (session.company) return <BillingShell logout={logout}>
    <ol className="billing-steps" aria-label="Setup progress"><li><span>1</span> Company</li><li><span>2</span> Authorization</li><li aria-current="step"><span>3</span> Workspace</li></ol>
    <span className="feature-icon green"><CheckCircle2 size={24} /></span>
    <h1>Welcome to {session.company.name}</h1>
    <p>Your workspace is ready. Record your first transaction or import your existing ledger.</p>
    <a className="button primary" href="#overview">Enter your workspace <ArrowRight size={17} /></a>
  </BillingShell>;
  return <BillingShell logout={logout}>
    <ol className="billing-steps" aria-label="Setup progress">
      <li aria-current={step === 1 ? 'step' : undefined}><span>1</span> Company</li>
      <li aria-current={step === 2 ? 'step' : undefined}><span>2</span> Authorization</li>
      <li><span>3</span> Workspace</li>
    </ol>
    <h1>{step === 1 ? 'Set up your company' : 'Authorize your trial'}</h1>
    {selection && <p>{planById(selection.plan).name} · {selection.cycle} billing · 7-day free trial</p>}
    <ErrorBox>{returnError || error}</ErrorBox>
    {!data || checking ? <p role="status">{checking ? 'Checking payment authorization…' : 'Loading your setup…'}</p> : draft && selection ? (
      step === 1 ? <CompanyStep draft={draft} selection={selection} refresh={() => { setEditing(false); refresh(); }} /> :
        <><PaymentSetup billing={data} selection={selection} onChange={savePlan} trial refresh={refresh} verified={verify} />
          {!data.pending && <button type="button" className="text-link" onClick={() => setEditing(true)}>Edit company details</button>}</>
    ) : <a className="button secondary" href="/pricing">Choose a BurnRate plan</a>}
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

export function SubscriptionBanner({ billing }) {
  const subscription = billing?.subscription;
  if (!subscription || subscription.status === 'active') return null;
  return <aside className="billing-banner" aria-label="Subscription status">
    <div><strong>{subscription.status === 'trialing' ? `${subscription.daysRemaining} day${subscription.daysRemaining === 1 ? '' : 's'} left in your free trial` : statuses[subscription.status]}</strong>
      <p>{subscription.status === 'trialing' ? `Trial ends ${dateTime(subscription.trialEnd)}.` :
        subscription.status === 'cancelled' ? 'Automatic renewal has been stopped.' : 'Check your subscription payment status.'}</p>
    </div><a className="button secondary" href="#billing">Subscription &amp; Billing</a>
  </aside>;
}

export function SubscriptionPage({ billing, requested, refresh, returned }) {
  const [selected, setSelected] = useState(() => requested || billing?.subscription || { plan: 'starter', cycle: 'yearly' });
  const [showPayment, setShowPayment] = useState(Boolean(requested || billing?.pending));
  const [confirm, setConfirm] = useState(false);
  const { busy, error, run } = useBillingAction(refresh);
  const subscription = billing?.subscription;
  const verify = () => Promise.resolve(refresh());
  useEffect(() => {
    if (returned && billing?.manageable) void run(() => api('/billing/reconcile', { method: 'POST' }));
  }, [returned, billing?.manageable]);
  if (!billing) return <Empty title="Loading subscription…" />;
  return <>
    <PageTitle title="Subscription & Billing" description="Manage your workspace plan, recurring authorization, and billing history." />
    <ErrorBox>{error}</ErrorBox>
    {subscription ? <section className="panel panel-padding billing-panel">
      <div className="billing-panel-heading">
        <span className="feature-icon purple"><CreditCard size={22} /></span>
        <div><h2>{planById(subscription.plan).name}</h2><p>{statuses[subscription.status]}{subscription.mode === 'sandbox' ? ` · ${gatewayName(subscription.provider)} sandbox` : ''}</p></div>
      </div>
      <dl className="billing-summary">
        <div><dt>Subscription price</dt><dd>{money(subscription.amountCents, 'INR')} {subscription.cycle}</dd></div>
        {subscription.trialStart && <div><dt>Trial started</dt><dd>{dateTime(subscription.trialStart)}</dd></div>}
        {subscription.trialEnd && <div><dt>Trial expiration</dt><dd>{dateTime(subscription.trialEnd)}</dd></div>}
        {subscription.status === 'trialing' && <div><dt>Days remaining</dt><dd>{subscription.daysRemaining}</dd></div>}
        <div><dt>Next billing date</dt><dd>{dateTime(subscription.nextBillAt)}</dd></div>
        {subscription.paidThrough && <div><dt>Paid access through</dt><dd>{dateTime(subscription.paidThrough)}</dd></div>}
        {subscription.status === 'past_due' && <div><dt>Grace period ends</dt><dd>{dateTime(subscription.graceUntil)}</dd></div>}
        {billing.manageable && <div><dt>Payment method</dt><dd>{subscription.paymentMethod ? `${methodNames[subscription.paymentMethod.method]}${subscription.paymentMethod.last4 ? ' ••' + subscription.paymentMethod.last4 : ''}` : 'Awaiting authorization'}</dd></div>}
      </dl>
      {billing.manageable && <div className="billing-actions">
        {subscription.status !== 'cancelled' ? <>
          <button type="button" className="button secondary" onClick={() => { setSelected(subscription); setShowPayment(true); }}>Update payment method</button>
          <button type="button" className="button secondary" onClick={() => { setSelected(requested || subscription); setShowPayment(true); }}>Change plan</button>
          <button type="button" className="button secondary" onClick={() => setConfirm(true)}>Cancel subscription</button>
        </> : <button type="button" className="button primary" onClick={() => { setSelected(subscription); setShowPayment(true); }}>Resume subscription</button>}
        {billing.canRetry && <button type="button" className="button primary" disabled={busy} onClick={() => run(() => api('/billing/retry', { method: 'POST' }))}>Retry payment</button>}
      </div>}
    </section> : <section className="panel panel-padding billing-panel"><h2>Choose a subscription</h2>
      <p>{billing.checkoutAvailable ? 'This workspace uses its original access. The owner can select a subscription to start managed billing.' : 'This workspace uses its original access. Subscription enrollment opens after payment setup is complete.'}</p>
      {billing.checkoutAvailable && billing.manageable && !showPayment && <button className="button primary" type="button" onClick={() => setShowPayment(true)}>Choose plan</button>}
    </section>}
    {billing.manageable && (billing.pending || showPayment) && <section className="panel panel-padding billing-panel">
      <h2>{subscription ? 'Authorize your billing selection' : 'Authorize your plan'}</h2>
      {subscription && <p>Plan changes take effect after authorization. Your current access window stays in place and the new price applies to the next eligible renewal. The new authorization costs ₹0 today. Prices apply without proration.</p>}
      <PaymentSetup billing={billing} selection={billingSelection(selected.plan, selected.cycle)} onChange={setSelected}
        refresh={refresh} verified={verify} trial={!subscription} />
      {!billing.pending && <button type="button" className="text-link" onClick={() => setShowPayment(false)}>Close billing setup</button>}
    </section>}
    {billing.manageable && <section className="panel panel-padding billing-panel">
      <h2>Billing history</h2>
      {billing.payments.length ? <div className="table-scroll"><table><thead><tr><th>Renewal date</th><th>Payment processing date</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody>{billing.payments.map(({ _id, terms, dueAt, scheduledAt, status }) => <tr key={_id}><td>{dateTime(dueAt)}</td><td>{dateTime(scheduledAt)}</td><td>{planById(terms.plan).name}</td><td>{money(terms.amountCents, 'INR')}</td><td>{statuses[status]}</td></tr>)}</tbody>
      </table></div> : <p>Subscription payments will appear here.</p>}
    </section>}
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
