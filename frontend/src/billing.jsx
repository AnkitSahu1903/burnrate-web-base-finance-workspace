import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, CreditCard, LayoutGrid, LockKeyhole, Pencil, ReceiptText, ShieldCheck, Tag } from 'lucide-react';
import { basePrice, discountedTerms, planById, plans, priceTerms, seatCount, trialDays, validWorkspaceCount, workspaceCount } from '../../shared/billing.js';
import { currencies } from '../../shared/constants.js';
import { businessTypes, countries, industries, monthsOfYear } from '../../shared/onboarding.js';
import { api, money, useData } from './api.js';
import { AccountTabs, Brand, CornerOrbits, ErrorBox, PageTitle } from './ui.jsx';
import './billing.css';

const checkoutKey = 'burnrate-payment-checkout';
const razorpayOnboardingReturn = '#onboarding=razorpay-return';
const billingHref = '#profile=billing';
const billingSections = [
  { id: 'overview', label: 'Overview', href: billingHref, Icon: LayoutGrid },
  { id: 'payments', label: 'Payments', href: `${billingHref}/payments`, Icon: ReceiptText },
  { id: 'checkout', label: 'Checkout', href: `${billingHref}/checkout`, Icon: CreditCard },
];
const periodLabel = (cycle) => cycle === 'yearly' ? 'year' : 'month';
const dateTime = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value)) + ' IST' : '—';
const historyDate = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });
const historyTime = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' });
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
  return { busy, error, run, clearError: () => setError('') };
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

function CheckoutSummary({ terms, taxBps, promo, quoteError, editButton, editor, children }) {
  const seats = terms && seatCount(terms);
  const workspaces = terms && workspaceCount(terms);
  return <aside className="panel billing-order-summary" aria-label="Order summary">
    <div className="billing-summary-heading"><h3>Order summary</h3>{editButton}</div>
    {terms && <div className="billing-summary-plan"><strong>{planById(terms.plan).name} · {terms.cycle === 'yearly' ? 'Yearly' : 'Monthly'}</strong>
      <p>{seats} {seats === 1 ? 'user' : 'users'} per workspace · {workspaces} {workspaces === 1 ? 'workspace' : 'workspaces'}</p></div>}
    {editor}
    {terms ?
      <dl className="billing-summary">
        <div><dt>Subtotal</dt><dd>{money(terms.baseCents + (promo?.discountCents ?? 0), 'INR')}</dd></div>
        {promo && <div className="billing-discount"><dt>Promo discount</dt><dd>−{money(promo.discountCents, 'INR')}</dd></div>}
        <div><dt>GST{taxBps == null ? '' : ` (${taxBps / 100}%)`}</dt><dd>{money(terms.taxCents, 'INR')}</dd></div>
        <div className="billing-total"><dt>Total due</dt><dd aria-live="polite"><span key={terms.amountCents}>{money(terms.amountCents, 'INR')}</span></dd></div>
      </dl> : quoteError ? <p className="billing-promo-error" role="status">{quoteError}</p> :
      <p className="billing-summary-placeholder">Enter a valid workspace count to see your total.</p>}
    {children}
  </aside>;
}

function CheckoutPackageEditor({ selection, busy, error, save, close }) {
  const [draft, setDraft] = useState(selection);
  const planInput = useRef(null);
  const seatLimit = planById(draft.plan).seats;
  const quantities = { ...draft, workspaces: Number(draft.workspaces) };
  const valid = validWorkspaceCount(quantities);

  useEffect(() => { planInput.current?.focus(); }, []);

  return <form className="billing-order-editor" aria-label="Edit order" aria-busy={busy} onSubmit={(event) => {
    event.preventDefault();
    if (valid && !busy) save(quantities);
  }} onKeyDown={(event) => {
    if (event.key === 'Escape' && !busy) close();
  }}>
    <fieldset className="form-stack billing-edit-fields" disabled={busy}>
      <legend className="sr-only">Package details</legend>
      <label>Plan<select ref={planInput} value={draft.plan} onChange={(event) => {
        const plan = planById(event.target.value);
        setDraft({ ...draft, plan: plan.id, seats: Math.min(draft.seats, plan.seats) });
      }}>
        {plans.map((plan) => <option key={plan.id} value={plan.id}>{plan.name}</option>)}
      </select></label>
      <label>Users per workspace<select value={draft.seats} onChange={(event) => setDraft({ ...draft, seats: Number(event.target.value) })}>
        {Array.from({ length: seatLimit }, (_, index) => <option key={index + 1}>{index + 1}</option>)}
      </select></label>
      <label>Workspaces<input type="number" min={1} step={1} required value={draft.workspaces} aria-invalid={valid ? undefined : true}
        onChange={(event) => setDraft({ ...draft, workspaces: event.target.value })} /></label>
    </fieldset>
    {!valid && <p className="billing-promo-error">Enter a valid number of workspaces.</p>}
    <ErrorBox>{error}</ErrorBox>
    <div className="billing-edit-actions">
      <button className="button secondary" type="button" onClick={close} disabled={busy}>Cancel</button>
      <button className="button primary" type="submit" disabled={busy || !valid}>
        <Check size={14} aria-hidden="true" /> {busy ? 'Updating…' : 'Update order'}
      </button>
    </div>
  </form>;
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

export function BillingShell({ children, logout, checkout }) {
  return <div className="billing-shell">
    <header><a href="/" aria-label="BurnRate home"><Brand /></a>{logout && <button className="button secondary" type="button" onClick={logout}>Sign out</button>}</header>
    <main><CornerOrbits /><section className={`panel billing-card${checkout ? ' hosted-checkout-card' : ''}`}>{children}</section></main>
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
  if (!checkout?.sessionId || checkout.provider === 'razorpay') return <BillingShell checkout>
    <span className="feature-icon purple"><CreditCard size={22} aria-hidden="true" /></span>
    <h1>Checkout has ended</h1>
    <a className="button secondary" href={back}><ArrowLeft size={16} aria-hidden="true" /> Return to {checkout?.destination === 'onboarding' ? 'setup' : 'Plan and Billing'}</a>
  </BillingShell>;
  return <BillingShell checkout>
    <span className="feature-icon purple"><ShieldCheck size={22} aria-hidden="true" /></span>
    <h1>Continue to Cashfree</h1>
    <p>Authorize your payment method on Cashfree. BurnRate will confirm it when you return.</p>
    <ErrorBox>{error}</ErrorBox>
    <button type="button" className="button primary" disabled={busy} onClick={() => run(async () => {
      const Cashfree = await loadCashfree();
      const result = await Cashfree({ mode: checkout.mode }).subscriptionsCheckout({
        subsSessionId: checkout.sessionId, redirectTarget: '_self',
      });
      if (result?.error) throw new Error('Cashfree could not complete the authorization. Try again or return to BurnRate.');
    })}>{busy ? 'Opening Cashfree…' : 'Open secure checkout'} <ArrowRight size={17} /></button>
    <a className="text-link" href={back}><ArrowLeft size={14} aria-hidden="true" /> Return to BurnRate</a>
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
  const expiry = subscription.paidThrough ?? subscription.trialEnd;
  return <dl className="plan-details">
    <div><dt>Current plan</dt><dd>{planById(terms.plan).name}</dd></div>
    <div><dt>{subscription.paidThrough || subscription.authorized ? 'Plan price' : 'Plan price after trial'}</dt><dd>{money(terms.amountCents, 'INR')} / {periodLabel(terms.cycle)}</dd></div>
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

function BillingCheckout({ billing, checkout, recommended, refresh, initiallyEditing }) {
  const { run, busy, error } = useBillingAction(refresh);
  const promoAction = useBillingAction();
  const editAction = useBillingAction();
  const editButton = useRef(null);
  const navigation = useGatewayNavigation();
  const [gatewayOpen, setGatewayOpen] = useState(false);
  const [gatewayMessage, setGatewayMessage] = useState('');
  const [promoDraft, setPromoDraft] = useState('');
  const [promoChange, setPromoChange] = useState(undefined);
  const [editing, setEditing] = useState(initiallyEditing);
  const [orderSelection, setOrderSelection] = useState(null);
  const [editNotice, setEditNotice] = useState('');
  const current = billing.subscription.currentTerms;
  const [selection, setSelection] = useState(() => {
    const plan = planById(recommended) ?? planById(current.plan);
    return { plan: plan.id, cycle: current.cycle, seats: Math.min(seatCount(current), plan.seats), workspaces: workspaceCount(current) };
  });
  const savedSelection = checkout && { plan: checkout.terms.plan, cycle: checkout.terms.cycle,
    seats: seatCount(checkout.terms), workspaces: workspaceCount(checkout.terms) };
  const quantities = orderSelection ?? savedSelection ?? { ...selection, workspaces: Number(selection.workspaces) };
  const savedPrice = checkout && !orderSelection && promoChange === undefined;
  const lockedPrice = checkout?.standardCheckout && checkout.status === 'open' && checkout.priceLocked !== false;
  const promo = savedPrice ? checkout.promo : promoChange;
  const taxBps = promoChange?.taxBps ?? billing.taxBps;
  const regularTerms = validWorkspaceCount(quantities) ? priceTerms(quantities, taxBps) : null;
  const discounted = savedPrice ? checkout.promo : promo && regularTerms ? discountedTerms(regularTerms, taxBps, promo) : null;
  const terms = savedPrice ? checkout.terms : promo ? discounted?.terms : regularTerms;
  const seatLimit = planById(selection.plan).seats;
  const available = billing.upgradeAvailable && !billing.processing && checkout?.status !== 'paid';
  const disabled = busy || gatewayOpen;
  const selectionDisabled = disabled || promoAction.busy || editAction.busy || (editing && !lockedPrice);

  function closeEditor() {
    setEditing(false);
    requestAnimationFrame(() => editButton.current?.focus());
  }

  function checkPaymentStatus() {
    void editAction.run(async () => {
      setEditNotice('');
      const result = await api(`/billing/upgrade/${checkout.id}/reconcile`, { method: 'POST' });
      if (result.status === 'paid') window.location.replace('#overview');
      else if (result.status === 'open') setEditNotice('This order is still open at its saved total.');
      else window.location.replace(`${billingHref}/checkout.${checkout.id}`);
      refresh();
    });
  }

  async function quotePromo(code, selection) {
    const quote = await api('/billing/promo', { method: 'POST', body: { code, selection } });
    return { ...quote.promo, taxBps: quote.taxBps };
  }

  function saveOrder(next) {
    if (next.plan === quantities.plan && next.seats === quantities.seats && next.workspaces === quantities.workspaces) {
      closeEditor();
      return;
    }
    void editAction.run(async () => {
      setEditNotice('');
      if (promo) {
        try {
          setPromoChange(await quotePromo(promo.code, next));
        } catch (failure) {
          if (!['INVALID_PROMO_CODE', 'PROMO_AMOUNT_TOO_HIGH'].includes(failure.code)) throw failure;
          setPromoChange(null);
          setEditNotice('The previous promo code could not be applied to this order. Review the updated total before paying.');
        }
      }
      if (checkout) setOrderSelection(next);
      else setSelection(next);
      closeEditor();
    });
  }

  function choose(plan) {
    setSelection({ ...selection, plan: plan.id, seats: Math.min(selection.seats, plan.seats) });
  }

  function applyPromo(event) {
    event.preventDefault();
    if (!promoDraft.trim() || !regularTerms || selectionDisabled || lockedPrice) return;
    void promoAction.run(async () => {
      setPromoChange(await quotePromo(promoDraft, quantities));
      setEditNotice('');
      setPromoDraft('');
    });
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
      retry: { enabled: false },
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
        setGatewayMessage(failed ? 'Payment failed. Review your order and try again.' : 'Checkout closed. You can try paying again.');
        setGatewayOpen(false);
      } },
    });
    instance.on('payment.failed', () => {
      failed = true;
      setGatewayMessage('Payment failed. Review your order and try again.');
    });
    setGatewayOpen(true);
    try { instance.open(); } catch (failure) {
      setGatewayOpen(false);
      throw failure;
    }
  }

  function pay(event) {
    event.preventDefault();
    if (!terms || !available || selectionDisabled) return;
    return run(async () => {
      navigation.clear();
      setGatewayMessage('');
      const Razorpay = lockedPrice ? await loadRazorpay() : null;
      const response = lockedPrice ? await api(`/billing/upgrade/${checkout.id}/resume`, { method: 'POST' }) :
        await api('/billing/plan-payment', { method: 'POST', body: {
          selection: quantities, amountCents: terms.amountCents, promoCode: promo?.code, checkoutId: checkout?.id,
        } });
      if (response.status === 'paid') {
        refresh();
        window.location.replace('#overview');
      } else if (response.order_id && response.key_id && Razorpay) {
        openStandard(Razorpay, response);
      } else if (response.url) {
        navigation.open(response.url, `${billingHref}/checkout.${response.id}`);
      } else if (response.status === 'open') {
        window.location.replace(`#profile=billing/upgrade-return.${response.id}`);
      } else {
        throw new Error('This payment has ended. Review your order and try again.');
      }
    });
  }

  const notices = <>
    <ErrorBox>{error}</ErrorBox>
    {gatewayMessage && <p className="billing-callout" role="status">{gatewayMessage}</p>}
    <GatewayLink url={navigation.link} />
    {!billing.upgradeAvailable && <p className="billing-callout" role="status">Razorpay checkout is unavailable right now.</p>}
    {billing.processing && <p className="billing-callout" role="status">You can make another payment once your previous payment clears.</p>}
  </>;
  const paymentLabel = busy ? 'Opening Razorpay…' : gatewayOpen ? 'Razorpay checkout open' :
    terms ? `Pay ${money(terms.amountCents, 'INR')}` : 'Pay';
  const paymentButton = <button type={checkout ? 'button' : 'submit'} className="button primary billing-pay-button"
    form={checkout ? undefined : 'billing-package-form'}
    disabled={selectionDisabled || !available || !terms}
    onClick={checkout ? pay : undefined}>
    {paymentLabel} <ArrowRight size={16} aria-hidden="true" />
  </button>;

  return <div className={checkout ? 'billing-checkout-review' : 'billing-checkout-grid'}>
    {!checkout && <form className="panel billing-checkout-form" id="billing-package-form" aria-busy={busy} onSubmit={pay}>
      <div className="billing-section-heading">
        <h2>Choose your plan</h2>
        <p>Select a plan and set how many users and workspaces you need.</p>
      </div>
      {notices}
      <fieldset className="billing-package-options" disabled={selectionDisabled}>
        <legend className="sr-only">Plan</legend>
        {plans.map((plan) => <label className="billing-package" key={plan.id}>
          <input type="radio" name="package" value={plan.id} checked={selection.plan === plan.id} onChange={() => choose(plan)} />
          <span className="billing-package-name">
            <strong>{plan.name}</strong>
            {current.plan === plan.id && <span className="billing-status">Current</span>}
          </span>
          <span className="billing-package-price">{money(basePrice({ plan: plan.id, cycle: selection.cycle }), 'INR')}
            <small> / user / {periodLabel(selection.cycle)}</small></span>
        </label>)}
      </fieldset>
      <div className="form-stack billing-quantities">
        <label>Billing period<select value={selection.cycle} disabled={selectionDisabled} onChange={(event) => setSelection({ ...selection, cycle: event.target.value })}>
          <option value="monthly">Monthly</option><option value="yearly">Yearly</option>
        </select></label>
        <label>Users per workspace<select value={selection.seats} disabled={selectionDisabled} onChange={(event) => setSelection({ ...selection, seats: Number(event.target.value) })}>
          {Array.from({ length: seatLimit }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
        </select></label>
        <label>Workspaces<input type="number" min={1} step={1} required value={selection.workspaces} disabled={selectionDisabled}
          aria-invalid={regularTerms ? undefined : true} onChange={(event) => setSelection({ ...selection, workspaces: event.target.value })} /></label>
      </div>
    </form>}
    <CheckoutSummary terms={terms} taxBps={savedPrice ? undefined : taxBps} promo={discounted}
      editButton={<button type="button" className="billing-edit-button" ref={editButton}
        aria-controls="billing-order-editor" aria-expanded={editing} disabled={disabled || promoAction.busy || editAction.busy}
        onClick={() => {
          if (editing) closeEditor();
          else { editAction.clearError(); setEditing(true); }
        }}><Pencil size={14} aria-hidden="true" /> Edit</button>}
      editor={<div id="billing-order-editor" hidden={!editing}>
        {editing && (lockedPrice ? <div className="billing-order-editor" aria-label="Locked order">
          <p className="billing-edit-lock"><LockKeyhole size={16} aria-hidden="true" /> Razorpay has locked the total for this order.</p>
          <ErrorBox>{editAction.error}</ErrorBox>
          <button className="button secondary billing-edit-check" type="button" disabled={disabled || editAction.busy} onClick={checkPaymentStatus}>
            {editAction.busy ? 'Checking…' : 'Check payment status'}
          </button>
        </div> : <CheckoutPackageEditor selection={checkout ? quantities : selection} busy={editAction.busy} error={editAction.error}
          save={saveOrder} close={closeEditor} />)}
      </div>}
      quoteError={promo && regularTerms && !discounted ? 'Choose a larger package or remove the promo code. At least ₹1 must remain payable.' : undefined}>
      {checkout && notices}
      {editNotice && <p className="billing-callout" role="status">{editNotice}</p>}
      {promo ? <div className="billing-promo billing-promo-active">
        {discounted ? <p className="billing-promo-applied" role="status"><Check size={15} aria-hidden="true" /> {promo.code} applied
          {promo.percent ? ` · ${promo.percent}% off` : promo.amountPaise ? ` · ${money(promo.amountPaise, 'INR')} off` : ''}</p> :
          <p className="billing-promo-applied"><Tag size={15} aria-hidden="true" /> {promo.code}</p>}
        {!lockedPrice && <button className="text-link" type="button" disabled={selectionDisabled} onClick={() => setPromoChange(null)}>Remove</button>}
      </div> : <form className="billing-promo" onSubmit={applyPromo} aria-busy={promoAction.busy}>
        <label htmlFor="billing-promo-code"><Tag size={15} aria-hidden="true" /> Promo code</label>
        <div className="billing-promo-field">
          <input id="billing-promo-code" value={promoDraft} maxLength={32} autoComplete="off" autoCapitalize="characters" spellCheck={false}
            disabled={selectionDisabled || lockedPrice} placeholder="Enter code" aria-invalid={promoAction.error ? true : undefined}
            aria-describedby={promoAction.error ? 'billing-promo-error' : undefined} onChange={(event) => {
              setPromoDraft(event.target.value);
              promoAction.clearError();
            }} />
          <button className="button secondary" type="submit" disabled={selectionDisabled || lockedPrice || !regularTerms || !promoDraft.trim()}>
            {promoAction.busy ? 'Applying…' : 'Apply'}
          </button>
        </div>
        {promoAction.error && <p className="billing-promo-error" id="billing-promo-error" role="alert">{promoAction.error}</p>}
      </form>}
      {paymentButton}
      <BillingPaymentNote />
      {billing.subscription.authorized && <p className="billing-renewal-note">This payment replaces your existing automatic renewal.</p>}
    </CheckoutSummary>
  </div>;
}

function BillingPaymentNote() {
  return <p className="billing-payment-note"><LockKeyhole size={14} aria-hidden="true" /> Secure payment via Razorpay</p>;
}

function BillingStatus({ status }) {
  return <span className="billing-status" data-status={status}>{statuses[status] ?? status}</span>;
}

function BillingOverview({ billing }) {
  const { subscription, processing } = billing;
  const terms = subscription.currentTerms;
  const renewalDate = subscription.paidThrough ?? subscription.trialEnd;
  return <div className="billing-overview">
    <section className="panel billing-plan-card" aria-label="Current plan">
      <div className="billing-plan-header">
        <div className="billing-card-top">
          <span className="billing-plan-label"><CreditCard size={17} aria-hidden="true" /> Current plan</span>
          <div className="billing-badges">
            {billing.mode === 'sandbox' && <span className="billing-status">Test mode</span>}
            <BillingStatus status={subscription.status} />
          </div>
        </div>
        <h2>{planById(terms.plan).name}</h2>
        <p className="billing-plan-price">{money(terms.amountCents, 'INR')} <span>/ {periodLabel(terms.cycle)}</span></p>
      </div>
      <dl className="billing-plan-facts">
        <div><dt>Users per workspace</dt><dd>{seatCount(terms)}</dd></div>
        <div><dt>Workspaces</dt><dd>{workspaceCount(terms)}</dd></div>
        {renewalDate && <div><dt>{subscription.paidThrough ? 'Paid through' : 'Trial ends'}</dt><dd>{dateTime(renewalDate)}</dd></div>}
        {subscription.nextBillAt && <div><dt>Next debit</dt><dd>{dateTime(subscription.nextBillAt)}</dd></div>}
        {subscription.accessPlan !== subscription.plan && <div><dt>Upcoming plan</dt><dd>{planById(subscription.plan).name}</dd></div>}
      </dl>
    </section>
    <section className="panel billing-payment-card">
      <span className="feature-icon purple"><ShieldCheck size={21} aria-hidden="true" /></span>
      <div className="billing-section-heading">
        <h2>{processing ? 'Payment processing' : billing.upgrade ? 'Review your order' : 'Manage your plan'}</h2>
        <p>{!billing.manageable ? 'Your workspace owner manages billing.' : processing ? 'Your plan will update after the payment clears.' :
          billing.upgrade ? 'See your selected plan and the total due.' : 'Change your plan, billing period, or workspace limits.'}</p>
      </div>
      {billing.manageable && !processing && <div className="billing-actions">
        <a className="button primary" href={billingSections[2].href}>
          {billing.upgrade ? 'Review order' : 'Choose a plan'} <ArrowRight size={16} aria-hidden="true" />
        </a>
        {billing.upgrade && <a className="button secondary" href={`${billingHref}/checkout-edit`}><Pencil size={15} aria-hidden="true" /> Edit order</a>}
      </div>}
    </section>
  </div>;
}

function BillingPayments({ billing }) {
  return <section className="panel billing-history">
    <div className="billing-section-heading">
      <h2>Payment history</h2>
      <p>Review charges and their status.</p>
    </div>
    {!billing.manageable ? <p className="billing-owner-note">Payment history is available to the workspace owner.</p> :
      billing.payments.length ? <div className="table-scroll"><table>
        <thead><tr><th scope="col">Payment date</th><th scope="col">Plan</th><th scope="col">Amount</th><th scope="col">Status</th></tr></thead>
        <tbody>{billing.payments.map(({ _id, terms, dueAt, scheduledAt, settledAt, status }) => <tr key={_id}>
          <td><BillingPaymentDate value={settledAt ?? scheduledAt ?? dueAt} /></td>
          <td><strong>{planById(terms.plan).name}</strong></td>
          <td className="billing-history-amount">{money(terms.amountCents, 'INR')}</td>
          <td><BillingStatus status={status} /></td>
        </tr>)}</tbody>
      </table></div> : <div className="billing-history-empty">
        <span className="feature-icon purple"><ReceiptText size={21} aria-hidden="true" /></span>
        <h3>No payments yet</h3>
        <p>Your payments will appear here when you make them.</p>
      </div>}
  </section>;
}

function BillingPaymentDate({ value }) {
  if (!value) return '—';
  const date = new Date(value);
  return <time className="billing-history-date" dateTime={value}>
    <span>{historyDate.format(date)}</span>{' '}<span>{historyTime.format(date)} IST</span>
  </time>;
}

function BillingEnrollment({ billing, requested, startTrial, busy }) {
  return <section className="panel billing-payment-card">
    <span className="feature-icon purple"><CreditCard size={21} aria-hidden="true" /></span>
    <div className="billing-section-heading">
      <h2>{requested ? `Start your ${planById(requested.plan).name} trial` : 'Choose a subscription'}</h2>
      <p>{!billing.manageable ? 'Your workspace owner can choose a plan.' : requested ?
        `Start a ${trialDays}-day free trial with ${requested.cycle} billing.` : 'Pick a plan for your workspace to get started.'}</p>
    </div>
    {billing.manageable && (requested ?
      <button className="button primary" type="button" disabled={busy} onClick={startTrial}>
        {busy ? 'Starting trial…' : 'Start your free trial'} <ArrowRight size={16} aria-hidden="true" />
      </button> :
      <a className="button primary" href="/pricing">View plans <ArrowRight size={16} aria-hidden="true" /></a>)}
  </section>;
}

export function SubscriptionPage({ billing, loadError, outsidePlan, requested, refresh, replace, token, suggestedPlan }) {
  const [paymentStatus, setPaymentStatus] = useState('');
  const { busy, error, run } = useBillingAction(refresh);
  const manageable = billing?.manageable;
  const returned = token === 'checkout-return' || token === 'cashfree-return';
  const upgradeReturn = /^upgrade-return\.([a-f0-9]{24})$/.exec(token)?.[1];
  const reviewId = /^checkout\.([a-f0-9]{24})$/.exec(token)?.[1] ?? upgradeReturn;
  const reviewPath = manageable && reviewId ? `/billing/upgrade/${reviewId}` : null;
  const review = useData(reviewPath, billing);
  const reviewedCheckout = reviewPath && review.data?.id === reviewId ? review.data : null;
  const checkout = reviewId ? reviewedCheckout : billing?.upgrade;
  const initiallyEditing = token === 'checkout-edit';
  const unverified = token === 'upgrade-unverified';
  const recommended = plans.find(({ id }) => token === `upgrade-${id}`)?.id ?? suggestedPlan;
  const section = token === 'payments' || returned ? 'payments' :
    token === 'checkout' || initiallyEditing || token === 'upgrade' || recommended || reviewId || unverified ? 'checkout' : 'overview';

  useEffect(() => { window.scrollTo(0, 0); }, [section]);

  useEffect(() => {
    if (returned) clearCheckoutSession();
  }, [returned]);

  useEffect(() => {
    if (reviewedCheckout?.status === 'paid') window.location.replace('#overview');
  }, [reviewedCheckout?.status]);

  useEffect(() => {
    if (!upgradeReturn || !manageable) return;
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
          setPaymentStatus(result.status === 'open' ? 'Razorpay is waiting for payment. Review your order below.' : 'This payment attempt has ended. Review your order to try again.');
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
  }, [upgradeReturn, manageable]);

  function startTrial() {
    return run(async () => {
      await api('/billing/trial', { method: 'POST', body: requested });
      replace(await api('/auth/me'));
      window.location.replace('#overview');
    });
  }

  let content;
  if (loadError) content = <section className="panel billing-payment-card">
    <ErrorBox>{loadError}</ErrorBox>
    <button type="button" className="button secondary" onClick={refresh}>Retry</button>
  </section>;
  else if (!billing) content = <p className="panel billing-loading" role="status">Loading billing details…</p>;
  else if (section === 'payments') content = <BillingPayments billing={billing} />;
  else if (!billing.subscription) content = <BillingEnrollment {...{ billing, requested, startTrial, busy }} />;
  else if (!checkout && reviewPath) content = review.error ? <section className="panel billing-payment-card">
    <ErrorBox>{review.error}</ErrorBox>
    <button type="button" className="button secondary" onClick={refresh}>Retry</button>
    <a className="text-link" href={billingSections[2].href}>Go to Checkout</a>
  </section> : <p className="panel billing-loading" role="status">Loading your order…</p>;
  else if (section === 'checkout') content = manageable ?
    <BillingCheckout key={checkout?.id ?? recommended ?? 'checkout'} {...{ billing, checkout, recommended, refresh, initiallyEditing }} /> :
    <section className="panel billing-payment-card">
      <div className="billing-section-heading"><h2>Checkout</h2><p>Your workspace owner can make payments and change your plan.</p></div>
    </section>;
  else content = <BillingOverview billing={billing} />;

  return <div className="billing-dashboard">
    <PageTitle title="Plan and Billing" description="Manage your workspace subscription and payments." />
    <AccountTabs active="billing" />
    <nav className="billing-tabs" aria-label="Billing sections">
      {billingSections.map(({ id, label, href, Icon }) => <a key={id} href={href} aria-current={section === id ? 'page' : undefined}>
        <Icon size={17} aria-hidden="true" /> {label}
      </a>)}
    </nav>
    <ErrorBox>{error}</ErrorBox>
    {outsidePlan && <p className="billing-callout" role="status">This workspace is outside your subscription. Switch to your primary workspace or add capacity in checkout.</p>}
    {unverified && <p className="billing-callout" role="status">Razorpay could not verify this return link. Review your order below.</p>}
    {paymentStatus && <p className="billing-callout" role="status">{paymentStatus}</p>}
    {content}
  </div>;
}
