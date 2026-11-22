import { ArrowRight, ArrowUpRight, Check, Eye, EyeOff, Hourglass, Pause, Play, ReceiptText, Wallet } from 'lucide-react';
import { useState } from 'react';
import { currencies } from '../../shared/constants.js';
import { api } from './api.js';
import { Brand, ErrorBox } from './ui.jsx';

const sampleCashFlow = [
  { month: 'Apr', income: 32, expenses: 47 },
  { month: 'May', income: 43, expenses: 45 },
  { month: 'Jun', income: 38, expenses: 52 },
  { month: 'Jul', income: 54, expenses: 49 },
  { month: 'Aug', income: 57, expenses: 43 },
  { month: 'Sep', income: 72, expenses: 41 },
];
const sampleScale = 80;

function CashFlowPreview() {
  const latest = sampleCashFlow.at(-1);
  return <figure className="auth-preview" aria-labelledby="preview-title">
    <figcaption className="auth-preview-heading">
      <div><span>Sample data</span><strong id="preview-title">Cash flow</strong></div>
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
    <div className="auth-orbit auth-orbit-violet"><i /><i /></div>
    <div className="auth-orbit auth-orbit-mint"><i /><i /></div>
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

export function AuthScreen({ route, token, options, onSession, initialError, motionPaused, toggleMotion }) {
  const [error, setError] = useState(initialError || '');
  const [busy, setBusy] = useState(false);
  const [delivery, setDelivery] = useState(null);
  const [verified, setVerified] = useState(false);
  const [unverified, setUnverified] = useState(null);
  const [showPassword, setShowPassword] = useState(false);
  const login = route === 'login';
  const register = route === 'register';
  const invitation = route === 'invite';
  const verification = route === 'verify';
  const MotionIcon = motionPaused ? Play : Pause;

  async function perform(action, body) {
    setError('');
    setBusy(true);
    try {
      const data = await api(`/auth/${action}`, { method: 'POST', body });
      if (['login', 'invitation', 'demo'].includes(action)) onSession(data);
      else if (action === 'verify') setVerified(true);
      else setDelivery(data);
    } catch (failure) {
      setError(failure.message);
      if (failure.code === 'UNVERIFIED') setUnverified(body);
    } finally {
      setBusy(false);
    }
  }

  const title = delivery || verification ? (verified ? 'Email verified' : 'Verify your email') : register ? 'Create a workspace' : invitation ? 'Join your team' : 'Sign in';
  const description = verified ? 'Your email is verified. Sign in to open your workspace.' :
    delivery?.delivered ? 'Check your inbox for a verification link.' :
    delivery ? 'Use the local verification link to activate your account.' :
    register ? 'Enter your details to set up your company’s workspace.' :
    invitation ? 'Set a password to accept your team’s invitation.' :
    verification ? 'Confirm your email address to activate your account.' : 'Open your company’s finance workspace.';
  return <div className="auth-layout" data-motion-paused={motionPaused}>
    <section className="auth-intro" aria-labelledby="product-heading">
      <a href="#login" aria-label="BurnRate sign in"><Brand /></a>
      <div className="auth-intro-copy">
        <h1 id="product-heading">Know where your cash goes.</h1>
        <p>BurnRate is a finance workspace for small teams. Track income and expenses, keep your cash balance current, and plan how long it will last.</p>
        <CashFlowPreview />
        <ul className="auth-features">
          <li><ReceiptText size={20} /><div><strong>Organize transactions</strong><span>Log income and expenses or import a CSV.</span></div></li>
          <li><Wallet size={20} /><div><strong>Track your cash balance</strong><span>Start from a reconciled balance and see what changed.</span></div></li>
          <li><Hourglass size={20} /><div><strong>Plan your runway</strong><span>Compare spending scenarios and set a cash runway alert.</span></div></li>
        </ul>
      </div>
    </section>
    <main className="auth-main">
      <AuthAmbientGraphics />
      <div className="auth-card">
      <h2>{title}</h2>
      <p>{description}</p>
      <ErrorBox>{error}</ErrorBox>
      {verified ? <a className="button primary auth-submit" href="#login"><Check size={17} /> Continue to sign in</a> :
        delivery ? <div className="form-stack">{delivery.link && <a className="button primary auth-submit" href={delivery.link}>Open local verification link <ArrowRight size={16} /></a>}<a className="text-link" href="#login">Back to sign in <ArrowRight size={15} /></a></div> :
        verification ? <button className="button primary auth-submit" disabled={busy} onClick={() => perform('verify', { token })}>{busy ? 'Verifying…' : 'Verify email'}</button> :
        <form className="form-stack" aria-busy={busy} onSubmit={(event) => {
          event.preventDefault();
          const body = Object.fromEntries(new FormData(event.currentTarget));
          if (invitation) body.token = token;
          setUnverified(null);
          perform(register ? 'register' : invitation ? 'invitation' : 'login', body);
        }}>
          {(register || invitation) && <label>Full name<input name="name" maxLength={80} autoComplete="name" required /></label>}
          {register && <div className="form-row"><label>Company name<input name="company" autoComplete="organization" maxLength={80} required /></label><label>Base currency<select name="currency" defaultValue="USD">{currencies.map((item) => <option key={item}>{item}</option>)}</select></label></div>}
          {!invitation && <label>Email address<input name="email" type="email" maxLength={254} autoComplete={login ? 'username' : 'email'} autoCapitalize="none" spellCheck={false} required /></label>}
          <div className="auth-password">
            <label htmlFor="auth-password">Password</label>
            <div className="password-field">
              <input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} minLength={login ? undefined : 10} maxLength={128} autoComplete={login ? 'current-password' : 'new-password'} aria-describedby={login ? undefined : 'password-hint'} required />
              <button type="button" className="icon-button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </div>
            {!login && <small id="password-hint">Use at least 10 characters.</small>}
          </div>
          <button className="button primary auth-submit" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create workspace' : invitation ? 'Accept invite' : 'Sign in'} <ArrowRight className="forward-icon" size={17} /></button>
        </form>}
      {unverified && !delivery && <button className="text-link resend" disabled={busy} onClick={() => perform('resend', unverified)}>Resend verification link <ArrowRight size={15} /></button>}
      {login && !delivery && <>
        <p className="auth-switch">New to BurnRate? <a href="#register">Create a workspace</a></p>
        {options?.demoEnabled && <button className="button secondary auth-submit" disabled={busy} onClick={() => perform('demo', {})}>Explore sample workspace <ArrowRight size={16} /></button>}
      </>}
      {register && !delivery && <p className="auth-switch">Already have an account? <a href="#login">Sign in</a></p>}
      </div>
      <button type="button" className="auth-motion-control" onClick={toggleMotion}>
        <MotionIcon size={14} aria-hidden="true" /> {motionPaused ? 'Resume' : 'Pause'} background motion
      </button>
    </main>
  </div>;
}
