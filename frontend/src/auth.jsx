import { ArrowRight, Check, Flame } from 'lucide-react';
import { useState } from 'react';
import { currencies } from '../../shared/constants.js';
import { api } from './api.js';
import { Brand, ErrorBox } from './ui.jsx';

export function AuthScreen({ route, token, options, onSession, initialError }) {
  const [error, setError] = useState(initialError || '');
  const [busy, setBusy] = useState(false);
  const [delivery, setDelivery] = useState(null);
  const [verified, setVerified] = useState(false);
  const [unverified, setUnverified] = useState(null);
  const login = route === 'login';
  const register = route === 'register';
  const invitation = route === 'invite';
  const verification = route === 'verify';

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

  const title = delivery ? 'Verify your email' : verified ? 'Email verified' : register ? 'Create a workspace' : invitation ? 'Join your team' : verification ? 'Verify your email' : 'Welcome to BurnRate';
  return <div className="auth-layout">
    <aside className="auth-art"><a href="#login"><Brand /></a>
      <div className="auth-art-text"><span className="auth-art-icon"><Flame size={29} /></span><h1>See where your<br />cash goes.</h1><p>Track company spending and see how long your cash will last.</p></div>
      <div className="auth-decoration" aria-hidden="true"><i /><i /><i /></div>
    </aside>
    <main className="auth-main"><div className="auth-card">
      <a className="small-brand" href="#login"><Brand /></a>
      <h2>{title}</h2>
      <p>{delivery ? 'Open the verification link to activate your account.' : verified ? 'Your workspace is ready. Sign in to get started.' : login ? 'Sign in to your finance workspace.' : register ? 'Set up your company’s finance workspace.' : invitation ? 'Set up your account to accept the invitation.' : 'Confirm your email address to activate your account.'}</p>
      <ErrorBox>{error}</ErrorBox>
      {verified ? <a className="button primary auth-submit" href="#login"><Check size={17} /> Continue to sign in</a> :
        delivery ? <div className="form-stack">{delivery.link && <a className="button primary auth-submit" href={delivery.link}>Open local verification link <ArrowRight size={16} /></a>}<a className="text-link" href="#login">Back to sign in <ArrowRight size={15} /></a></div> :
        verification ? <button className="button primary auth-submit" disabled={busy} onClick={() => perform('verify', { token })}>{busy ? 'Verifying…' : 'Verify email'}</button> :
        <form className="form-stack" onSubmit={(event) => {
          event.preventDefault();
          const body = Object.fromEntries(new FormData(event.currentTarget));
          if (invitation) body.token = token;
          setUnverified(null);
          perform(register ? 'register' : invitation ? 'invitation' : 'login', body);
        }}>
          {(register || invitation) && <label>Full name<input name="name" maxLength={80} autoComplete="name" required /></label>}
          {register && <div className="form-row"><label>Company name<input name="company" autoComplete="organization" maxLength={80} required /></label><label>Base currency<select name="currency" defaultValue="USD">{currencies.map((item) => <option key={item}>{item}</option>)}</select></label></div>}
          {!invitation && <label>Email address<input name="email" type="email" maxLength={254} autoComplete="email" required /></label>}
          <label>Password<input name="password" type="password" minLength={10} maxLength={128} autoComplete={login ? 'current-password' : 'new-password'} required />{!login && <small>At least 10 characters.</small>}</label>
          <button className="button primary auth-submit" disabled={busy}>{busy ? 'Please wait…' : register ? 'Create workspace' : invitation ? 'Accept invite' : 'Sign in'} <ArrowRight size={17} /></button>
        </form>}
      {unverified && !delivery && <button className="text-link resend" disabled={busy} onClick={() => perform('resend', unverified)}>Resend verification link <ArrowRight size={15} /></button>}
      {login && !delivery && <>
        <p className="auth-switch">New to BurnRate? <a href="#register">Create a workspace</a></p>
        {options?.demoEnabled && <button className="button secondary auth-submit" disabled={busy} onClick={() => perform('demo', {})}>Explore sample workspace <ArrowRight size={16} /></button>}
      </>}
      {register && !delivery && <p className="auth-switch">Already have an account? <a href="#login">Sign in</a></p>}
    </div></main>
  </div>;
}
