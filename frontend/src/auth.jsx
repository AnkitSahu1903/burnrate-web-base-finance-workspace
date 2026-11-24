import { ArrowRight, ArrowUpRight, Check, Eye, EyeOff, Hourglass, ReceiptText, Wallet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { currencies } from '../../shared/constants.js';
import { api, useData } from './api.js';
import { GoogleButton, googleMessages } from './google.jsx';
import { Brand, CornerOrbits, ErrorBox } from './ui.jsx';

const sampleCashFlow = [
  { month: 'Apr', income: 32, expenses: 47 },
  { month: 'May', income: 43, expenses: 45 },
  { month: 'Jun', income: 38, expenses: 52 },
  { month: 'Jul', income: 54, expenses: 49 },
  { month: 'Aug', income: 57, expenses: 43 },
  { month: 'Sep', income: 72, expenses: 41 },
];
const sampleScale = 80;
const authFeatures = [
  { title: 'Transactions', description: 'Log income and expenses or import a CSV.', Icon: ReceiptText },
  { title: 'Cash balance', description: 'Reconcile your balance and see what changed.', Icon: Wallet },
  { title: 'Runway forecasts', description: 'Compare spending plans and set an alert.', Icon: Hourglass },
];

function CashFlowPreview() {
  const latest = sampleCashFlow.at(-1);
  return <figure className="auth-preview" aria-labelledby="preview-title">
    <figcaption className="auth-preview-heading">
      <div className="auth-preview-label">
        <span className="auth-equalizer" aria-hidden="true"><i /><i /><i /><i /></span>
        <strong id="preview-title">Cash flow preview</strong>
      </div>
      <span className="auth-preview-result" aria-label={`September net cash flow, plus ${latest.income - latest.expenses} thousand US dollars`}><ArrowUpRight size={14} aria-hidden="true" />+${latest.income - latest.expenses}k</span>
    </figcaption>
    <div className="auth-preview-plot" aria-hidden="true">
      {sampleCashFlow.map(({ month, income, expenses }, index) => <div className="auth-preview-month" key={month} style={{ '--point': index }}>
        <div className="auth-preview-bars">
          <i className="preview-expense" style={{ height: `${expenses / sampleScale * 100}%` }} />
          <i className="preview-income" style={{ height: `${income / sampleScale * 100}%` }} />
        </div>
        <span>{month}</span>
      </div>)}
    </div>
    <p className="sr-only">Illustrative income and expenses from April through September. In September, income is {latest.income} thousand US dollars and expenses are {latest.expenses} thousand US dollars.</p>
    <ul className="auth-preview-legend" aria-hidden="true"><li><i className="preview-expense" />Expenses</li><li><i className="preview-income" />Income</li></ul>
  </figure>;
}

function AuthAmbientGraphics() {
  return <div className="auth-ambient" aria-hidden="true">
    <CornerOrbits />
    <div className="auth-ambient-widget auth-ambient-allocation">
      <div className="auth-allocation-ring" />
      <div className="auth-allocation-legend"><i /><i /><i /></div>
    </div>
    <div className="auth-ambient-widget auth-ambient-trend">
      <div className="auth-trend-bars">
        {[32, 49, 43, 68, 86].map((height, order) => <i key={height} style={{ height: `${height}%`, '--bar-order': order }} />)}
      </div>
      <ArrowUpRight size={19} />
    </div>
  </div>;
}

export function AuthScreen({ route, token, options, onSession, initialError }) {
  const heading = useRef(null);
  const [error, setError] = useState(initialError || (route === 'login' && Object.hasOwn(googleMessages, token) ? googleMessages[token] : ''));
  const [busy, setBusy] = useState(false);
  const [openingGoogle, setOpeningGoogle] = useState(false);
  const [delivery, setDelivery] = useState(null);
  const [verified, setVerified] = useState(false);
  const [unverified, setUnverified] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const login = route === 'login';
  const register = route === 'register';
  const googleSetup = route === 'google-setup';
  const setup = useData(googleSetup ? '/auth/google/setup' : null);
  const invitation = route === 'invite';
  const verification = route === 'verify';
  const forgot = route === 'forgot';
  const reset = route === 'reset';
  const registrationDisabled = register && options?.registrationEnabled === false;

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
  }, []);

  async function perform(action, body) {
    setError('');
    setBusy(true);
    try {
      const data = await api(`/auth/${action}`, { method: 'POST', body });
      if (['login', 'invitation', 'demo', 'google/setup'].includes(action)) onSession(data);
      else if (action === 'verify' || action === 'reset') setVerified(true);
      else if (action === 'register') setDelivery({ ...data, registration: body });
      else setDelivery(data);
    } catch (failure) {
      setError(failure.message);
      if (failure.code === 'UNVERIFIED') setUnverified(body);
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    setError('');
    setOpeningGoogle(true);
    try {
      const { url } = await api('/auth/google/start', { method: 'POST' });
      window.location.assign(url);
    } catch (failure) {
      setError(failure.message);
      setOpeningGoogle(false);
    }
  }

  const pending = busy || openingGoogle;

  const title = forgot ? 'Recover your account' : reset ? (verified ? 'Password updated' : 'Choose a new password') :
    delivery || verification ? (verified ? 'Email verified' : 'Verify your email') : register || googleSetup ? 'Create a workspace' : invitation ? 'Join your team' : 'Sign in';
  const description = reset ? (verified ? 'Sign in with your new password.' : 'Enter a new password for your BurnRate account.') :
    forgot ? (delivery ? 'If an account exists for that email, you’ll receive a reset link.' : 'Enter your email address to request a password reset link.') :
    verified ? 'Your email is verified. Sign in to open your workspace.' :
    delivery?.delivered ? 'Check your inbox for a link to verify your email and set your sign-in password.' :
    delivery ? 'Open the local verification link to set your sign-in password.' :
    register || googleSetup ? 'Choose a company name and the currency you use to track transactions.' :
    invitation ? 'Set a password to accept your team’s invitation.' :
    verification ? 'Set the password you’ll use to sign in to BurnRate.' : 'Open your company’s finance workspace.';
  return <div className="auth-layout">
    <section className="auth-intro" aria-labelledby="product-heading">
      <a href="/" aria-label="BurnRate home"><Brand /></a>
      <div className="auth-intro-copy">
        <h1 id="product-heading">
          {register ? 'Know your ' : 'Know where your '}
          <span>{register ? 'cash position.' : 'cash goes.'}</span>
        </h1>
        <p>{register ?
          'Set up a finance workspace for your team. Record income and expenses, reconcile your cash balance, and see how long your funds could last.' :
          'Bring income, expenses, and cash runway into one workspace. See what changed and what it means for the months ahead.'}</p>
        <CashFlowPreview />
        <ul className="auth-features">
          {authFeatures.map(({ title, description, Icon }) => <li key={title}>
            <span className="auth-feature-icon"><Icon size={17} aria-hidden="true" /></span>
            <strong>{title}</strong>
            <span className="auth-feature-description">{description}</span>
          </li>)}
        </ul>
      </div>
    </section>
    <main className={`auth-main${register ? ' auth-main-register' : ''}`}>
      <AuthAmbientGraphics />
      <div className="auth-card">
      <h2 ref={heading} tabIndex={-1}>{title}</h2>
      <p>{description}</p>
      <ErrorBox>{error || setup.error || (registrationDisabled ? 'Registration by email is temporarily unavailable.' : '')}</ErrorBox>
      {verified ? <a className="button primary auth-submit" href="#login"><Check size={17} /> Continue to sign in</a> :
        delivery ? <div className="form-stack">
          {delivery.link && <a className="button primary auth-submit" href={delivery.link}>{forgot ? 'Open local reset link' : 'Open local verification link'} <ArrowRight size={16} /></a>}
          {delivery.registration && <button className="text-link resend" type="button" disabled={pending} onClick={() => perform('register', delivery.registration)}>{busy ? 'Sending…' : 'Send another verification link'} <ArrowRight size={15} /></button>}
          <a className="text-link" href="#login">Back to sign in <ArrowRight size={15} /></a>
        </div> :
        googleSetup && !setup.data ? (setup.loading ? <p role="status">Loading your Google account…</p> : null) :
        <form className="form-stack" aria-busy={pending} onSubmit={(event) => {
          event.preventDefault();
          if (pending) return;
          const body = Object.fromEntries(new FormData(event.currentTarget));
          if (invitation || verification || reset) body.token = token;
          setUnverified(null);
          perform(forgot ? 'forgot' : reset ? 'reset' : verification ? 'verify' : googleSetup ? 'google/setup' : register ? 'register' : invitation ? 'invitation' : 'login', body);
        }}>
          {(register || invitation || googleSetup) && <label>Full name<input name="name" defaultValue={setup.data?.name} maxLength={80} autoComplete="name" required /></label>}
          {(register || googleSetup) && <div className="form-row"><label>Company name<input name="company" autoComplete="organization" maxLength={80} required /></label><label>Base currency<select name="currency" defaultValue="USD">{currencies.map((item) => <option key={item}>{item}</option>)}</select></label></div>}
          {googleSetup ? <label>Google email<input value={setup.data.email} readOnly /></label> : !invitation && !verification && !reset && <label>Email address<input name="email" type="email" maxLength={254} autoComplete={login ? 'username' : 'email'} autoCapitalize="none" spellCheck={false} required /></label>}
          {!register && !forgot && !googleSetup && <div className="auth-password">
            <label htmlFor="auth-password">Password</label>
            <div className="password-field">
              <input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} minLength={login ? undefined : 10} maxLength={128} autoComplete={login ? 'current-password' : 'new-password'} aria-describedby={login ? undefined : 'password-hint'} required />
              <button type="button" className="icon-button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div>
            {!login && <small id="password-hint">Use at least 10 characters.</small>}
          </div>}
          {login && <a className="text-link" href="#forgot">Forgot password?</a>}
          <button className="button primary auth-submit" disabled={pending || registrationDisabled}>{busy ? 'Please wait…' : forgot ? 'Send reset link' : reset ? 'Update password' : verification ? 'Verify email and save password' : register ? 'Send verification link' : googleSetup ? 'Create workspace' : invitation ? 'Accept invite' : 'Sign in'} <ArrowRight className="forward-icon" size={17} /></button>
        </form>}
      {unverified && !delivery && <button className="text-link resend" disabled={pending} onClick={() => perform('resend', unverified)}>Resend verification link <ArrowRight size={15} /></button>}
      {(login || register) && !delivery && options?.googleEnabled && <div className="auth-google">
        <div className="auth-divider"><span>or</span></div>
        <GoogleButton className="auth-submit" onClick={continueWithGoogle} disabled={pending}>{openingGoogle ? 'Opening Google…' : 'Continue with Google'}</GoogleButton>
      </div>}
      {login && !delivery && <>
        <p className="auth-switch">New to BurnRate? <a href="#register">Create a workspace</a></p>
        {options?.demoEnabled && <button className="button secondary auth-submit" disabled={pending} onClick={() => perform('demo', {})}>Explore sample workspace <ArrowRight size={16} /></button>}
      </>}
      {register && !delivery && <p className="auth-switch">Already have an account? <a href="#login">Sign in</a></p>}
      {(googleSetup || forgot && !delivery) && <p className="auth-switch"><a href="#login">Back to sign in</a></p>}
      </div>
    </main>
  </div>;
}
