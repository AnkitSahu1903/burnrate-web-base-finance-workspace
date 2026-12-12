import { planById } from '../../shared/billing.js';
import { ArrowRight, ArrowUpRight, Check, Eye, EyeOff, Hourglass, ReceiptText, Wallet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from '@astryxdesign/core/Link';
import { Stack } from '@astryxdesign/core/Stack';
import { CheckboxInput } from '@astryxdesign/core/CheckboxInput';
import { Text } from '@astryxdesign/core/Text';
import { authAgreementLabel, authAgreementWording, privacyPolicyId, termsAndConditionsId } from '../../shared/legal.js';

import { currencies } from '../../shared/constants.js';
import { currencyOptionLabel, defaultCurrency } from '../../shared/finance.js';
import { api, shortMoney, useData } from './api.js';
import { GoogleSignIn, googleMessages, useGoogleRedirect } from './google.jsx';
import { native, nativeApiOrigin, nativeLinkHash, nativeStoreBuild } from './native.js';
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
const submitLabels = {
  forgot: 'Send reset link',
  reset: 'Update password',
  verify: 'Verify and sign in',
  register: 'Send verification link',
  invite: 'Accept invite',
  login: 'Sign in',
};

function CashFlowPreview() {
  const latest = sampleCashFlow.at(-1);
  return <figure className="auth-preview" aria-labelledby="preview-title">
    <figcaption className="auth-preview-heading">
      <div className="auth-preview-label">
        <span className="auth-equalizer" aria-hidden="true"><i /><i /><i /><i /></span>
        <strong id="preview-title">Cash flow preview</strong>
      </div>
      <span className="auth-preview-result" aria-label={`September net cash flow, plus ${latest.income - latest.expenses} thousand Indian rupees`}><ArrowUpRight size={14} aria-hidden="true" />+{shortMoney((latest.income - latest.expenses) * 100_000)}</span>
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
    <p className="sr-only">Illustrative income and expenses from April through September. In September, income is {latest.income} thousand Indian rupees and expenses are {latest.expenses} thousand Indian rupees.</p>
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

export function AuthScreen({ route, token, options, onSession, initialError, trial }) {
  const heading = useRef(null);
  const [error, setError] = useState(initialError || (route === 'login' && Object.hasOwn(googleMessages, token) ? googleMessages[token] : ''));
  const [busy, setBusy] = useState(false);
  const { opening, openGoogle } = useGoogleRedirect('start');
  const [delivery, setDelivery] = useState(null);
  const [passwordReset, setPasswordReset] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [emailCode, setEmailCode] = useState(false);
  const [codeEmail, setCodeEmail] = useState('');
  const login = route === 'login';
  const register = route === 'register';
  const googleSetup = route === 'google-setup';
  const setup = useData(googleSetup ? '/auth/google/setup' : null);
  const invitation = route === 'invite';
  const agreementRequired = login || register || googleSetup || invitation;
  const legalAgreement = { accepted: agreed, versions: options?.legalVersions, wording: authAgreementWording };
  const agreementMissing = agreementRequired && (!agreed || !legalAgreement.versions);

  const verifyTrial = route === 'verify-trial';
  const verification = route === 'verify' || verifyTrial;
  const selectedTrial = googleSetup ? setup.data?.trial : trial;
  const trialSignup = register && Boolean(selectedTrial);
  const accountSetup = trialSignup || googleSetup && Boolean(selectedTrial);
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
      if (['login', 'verify', 'invitation', 'demo', 'google/setup', 'email-code/verify'].includes(action)) onSession(data);
      else if (action === 'email-code/send') setCodeEmail(body.email);
      else if (action === 'reset') setPasswordReset(true);
      else if (action === 'register') setDelivery({ ...data, registration: body.trial ? null : body });
      else setDelivery(data);
    } catch (failure) {
      setError(failure.message);
      if (failure.code === 'UNVERIFIED') setUnverified(true);
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    if (agreementMissing || pending || registrationDisabled) return;
    setError('');
    try {
      await openGoogle({ legalAgreement, ...(trial && { trial }) });
    } catch (failure) {
      setError(failure.message);
    }
  }

  const pending = busy || opening;
  const formAction = login && emailCode ? (codeEmail ? 'email-code/verify' : 'email-code/send') : googleSetup ? 'google/setup' : invitation ? 'invitation' : verification ? 'verify' : route;

  const title = forgot ? 'Reset your password' : reset ? (passwordReset ? 'Password updated' : 'Choose a new password') :
    delivery || verification ? 'Verify your email' : accountSetup ? 'Create your BurnRate account' : register || googleSetup ? 'Create a workspace' : invitation ? 'Join your team' : 'Sign in to BurnRate';
  const description = reset ? (passwordReset ? 'Sign in with your new password.' : 'Enter a new password for your BurnRate account.') :
    forgot ? (delivery ? 'If an account exists for that email, you’ll receive a reset link.' : 'Enter your email address to request a password reset link.') :
    delivery && trialSignup ? 'Open the verification link to continue with your trial.' :
    verifyTrial ? 'Confirm your email address to continue setting up your trial.' :
    accountSetup ? `Start your seven-day ${planById(selectedTrial.plan).name} trial with ${selectedTrial.cycle} billing.` :
    delivery?.delivered ? 'Check your inbox for a link to verify your email and set your sign-in password.' :
    delivery ? 'Open the local verification link to set your sign-in password.' :
    register || googleSetup ? 'Choose a company name and the currency you use to track transactions.' :
    invitation ? 'Set a password to accept your team’s invitation.' :
    verification ? 'Choose a password to verify your email and open your workspace.' : null;
  return <div className="auth-layout">
    <header className="auth-intro">
      <a href="/" aria-label="BurnRate home"><Brand /></a>
      <div className="auth-intro-copy">
        <h2>
          {register ? 'Know your ' : 'Know where your '}
          <span>{register ? 'cash position.' : 'cash goes.'}</span>
        </h2>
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
    </header>
    <main className={`auth-main${register ? ' auth-main-register' : ''}`}>
      <AuthAmbientGraphics />
      <div className="auth-card">
        <h1 ref={heading} tabIndex={-1}>{title}</h1>
        {description && <p>{description}</p>}
        <ErrorBox>{error || setup.error || (registrationDisabled ? 'Registration by email is temporarily unavailable.' : '')}</ErrorBox>
        {passwordReset ? <a className="button primary auth-submit" href="#login"><Check size={17} /> Continue to sign in</a> :
          delivery ? <div className="form-stack">
            {delivery.link && <a className="button primary auth-submit" href={native ? nativeLinkHash(delivery.link) || delivery.link : delivery.link}>{forgot ? 'Open local reset link' : 'Open local verification link'} <ArrowRight size={16} /></a>}
            {delivery.registration && <button className="text-link resend" type="button" disabled={pending} onClick={() => perform('register', delivery.registration)}>{busy ? 'Sending…' : 'Send another verification link'} <ArrowRight size={15} /></button>}
            <a className="text-link" href="#login">Back to sign in <ArrowRight size={15} /></a>
          </div> :
          googleSetup && !setup.data ? (setup.loading ? <p role="status">Loading your Google account…</p> : null) :
          <form className="form-stack" aria-busy={pending} onSubmit={(event) => {
            event.preventDefault();
            if (pending || registrationDisabled || agreementMissing) return;
            const body = Object.fromEntries(new FormData(event.currentTarget));
            if (invitation || verification || reset) body.token = token;
            if (trialSignup) body.trial = selectedTrial;
            if (agreementRequired) body.legalAgreement = legalAgreement;
            setUnverified(false);
            perform(formAction, body);
          }}>
            {(register || invitation || googleSetup) && <label>Full name<input name="name" defaultValue={setup.data?.name} maxLength={80} autoComplete="name" required /></label>}
            {(register || googleSetup) && !accountSetup && <div className="form-row"><label>Company name<input name="company" autoComplete="organization" maxLength={80} required /></label><label>Base currency<select name="currency" defaultValue={defaultCurrency}>{currencies.map((item) => <option key={item} value={item}>{currencyOptionLabel(item)}</option>)}</select></label></div>}
            {googleSetup ? <label>Google email<input value={setup.data.email} readOnly /></label> : !invitation && !verification && !reset && <label>Email address<input name="email" type="email" defaultValue={login && emailCode ? codeEmail : undefined} readOnly={login && emailCode && Boolean(codeEmail)} maxLength={254} autoComplete={login ? 'username' : 'email'} autoCapitalize="none" spellCheck={false} required /></label>}
            {login && emailCode && codeEmail && <label>Email code
              <input name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={10} pattern="[0-9]{6,10}" required />
              <small>Enter the code sent to your email.</small>
            </label>}
            {(!login || !emailCode) && (!register || trialSignup) && !forgot && !googleSetup && !verifyTrial && <div className="auth-password">
              <div className="auth-password-heading"><label htmlFor="auth-password">Password</label>
                {login && <a className="text-link" href="#forgot">Forgot password?</a>}
              </div>
              <div className="password-field">
                <input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} minLength={login ? undefined : 10} maxLength={128} autoComplete={login ? 'current-password' : 'new-password'} aria-describedby={login ? undefined : 'password-hint'} required />
                <button type="button" className="icon-button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
              </div>
              {!login && <small id="password-hint">Use at least 10 characters.</small>}
            </div>}
            {agreementRequired && <Stack as="section" className="auth-agreement" direction="horizontal" gap={2} padding={2} vAlign="center" aria-label="Required agreement">
              <CheckboxInput label={authAgreementLabel} isLabelHidden value={agreed} onChange={setAgreed} isRequired isDisabled={pending} />
              <Text as="p" type="body" display="block">
                I accept <Link href={`${native ? nativeApiOrigin : ''}/legal/${privacyPolicyId}`} color="inherit" type="inherit" weight="semibold" hasUnderline>privacy policy</Link>
                {' and '}<Link href={`${native ? nativeApiOrigin : ''}/legal/${termsAndConditionsId}`} color="inherit" type="inherit" weight="semibold" hasUnderline>terms and conditions</Link>.
              </Text>
            </Stack>}
            <button className="button primary auth-submit" type="submit" disabled={pending || registrationDisabled || agreementMissing}>

              {busy ? 'Please wait…' : googleSetup ? (accountSetup ? 'Continue to setup' : 'Create workspace') : verification ? submitLabels.verify : login && emailCode && !codeEmail ? 'Send email code' : submitLabels[route]} <ArrowRight className="forward-icon" size={17} />
            </button>
            {login && options?.supabaseOtpEnabled && <button className="text-link resend" type="button" disabled={pending} onClick={() => {
              setEmailCode(!emailCode);
              setCodeEmail('');
              setError('');
              setUnverified(false);
            }}>{emailCode ? 'Sign in with a password' : 'Sign in with an email code'} <ArrowRight size={15} /></button>}
            {unverified && <button className="text-link resend" type="button" disabled={pending} onClick={(event) => {
              const form = event.currentTarget.form;
              const { email, password } = form.elements;
              if (email.reportValidity() && password.reportValidity()) {
                perform('resend', { email: email.value, password: password.value });
              }
            }}>Resend verification link <ArrowRight size={15} /></button>}
          </form>}
        {!native && (login || register) && !delivery && <GoogleSignIn available={options?.googleEnabled} pending={pending || registrationDisabled || agreementMissing} opening={opening} onContinue={continueWithGoogle} />}
        {login && !delivery && <>
          {!nativeStoreBuild && (!native || !options?.billingRequired) && <p className="auth-switch">New to BurnRate? <a href={options?.billingRequired && !trial ? "/pricing" : "#register"}>{trial ? "Create an account" : "Create a workspace"}</a></p>}
          {nativeStoreBuild && <p className="auth-switch">Use your existing BurnRate account. <a href={`${nativeApiOrigin}/privacy#contact`}>Get help signing in</a> · <a href={`${nativeApiOrigin}/privacy`}>Privacy policy</a></p>}
          {options?.demoEnabled && !trial && <button className="button secondary auth-submit" disabled={pending} onClick={() => perform('demo', {})}>Explore sample workspace <ArrowRight size={16} /></button>}
        </>}
        {register && !delivery && <p className="auth-switch">Already have an account? <a href="#login">Sign in</a></p>}
        {(googleSetup || forgot && !delivery) && <p className="auth-switch"><a href="#login">Back to sign in</a></p>}
      </div>
    </main>
  </div>;
}

export function EmailChangeScreen({ token, hasSession, onChanged }) {
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function confirm() {
    setBusy(true);
    setError('');
    try {
      const response = await api('/auth/profile/email/confirm', { method: 'POST', body: { token } });
      setResult(response);
      if (response.status === 'changed') await onChanged();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  const done = result?.status === 'changed';
  return <div className="billing-shell">
    <header><a href="/" aria-label="BurnRate home"><Brand /></a></header>
    <main><CornerOrbits /><section className="panel billing-card">
      <h1>{done ? 'Email updated' : result ? 'Verify your new email' : 'Confirm your email change'}</h1>
      <ErrorBox>{error}</ErrorBox>
      {done ? <p>Use your new email address the next time you sign in.</p> : result ? <p>{result.link ? 'Open the local link to verify the new address.' : 'Check your new inbox for the verification link.'}</p> :
        <p>Confirm this request to continue updating your BurnRate account.</p>}
      {!result && <button type="button" className="button primary" disabled={busy} onClick={confirm}>{busy ? 'Confirming…' : 'Confirm email change'}</button>}
      {result?.link && <a className="button primary" href={result.link}>Open verification link <ArrowRight size={16} /></a>}
      <a className="text-link" href={hasSession ? '/#profile' : '/#login'}>{hasSession ? 'Back to profile' : 'Back to sign in'}</a>
    </section></main>
  </div>;
}
