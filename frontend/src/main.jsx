import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import { billingSelection, trialHref } from '../../shared/billing.js';
import { HostedCheckout, Onboarding, PaymentReview } from './billing.jsx';
import { savedTrial, storeTrial, trialFromHash } from './trial-intent.js';
import { api } from './api.js';
import { AuthScreen } from './auth.jsx';
import { MarketingLayout, marketingPages } from './marketing/MarketingLayout.jsx';
import { Brand, ErrorBox } from './ui.jsx';
import './styles.css';
import './motion.css';

const Workspace = lazy(() => import('./workspace.jsx'));
const authRoutes = ['login', 'register', 'invite', 'verify', 'verify-trial', 'forgot', 'reset', 'google-setup'];
const readLocation = () => {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const value = window.location.hash.slice(1);
  if (pathname === '/payment') {
    const query = new URLSearchParams(window.location.search);
    return { route: 'payment', payment: billingSelection(query.get('plan'), query.get('billing')) };
  }
  if (pathname === '/checkout') return { route: 'checkout' };
  const page = marketingPages.find(({ path, legacyHash }) => path === pathname || (pathname === '/' && legacyHash === value));
  if (page || !value || value === 'landing-main' || value === 'burn-rate') return { route: 'landing', page };
  const [route, secret] = value.split('=');
  return { route: route || 'overview', token: secret };
};

function AppLoading() {
  return <div className="app-loading"><Brand /><p role="status">Opening BurnRate…</p></div>;
}

function recognizedBrowser() {
  try { return localStorage.getItem('burnrate-signed-in') === 'true'; } catch { return false; }
}

function rememberAccount(value) {
  if (value?.company?.demo || !value) return;
  try { localStorage.setItem('burnrate-signed-in', 'true'); } catch { /* Browser storage is optional. */ }
}

function App() {
  const [location, setLocation] = useState(readLocation);
  const [session, setSession] = useState(null);
  const [options, setOptions] = useState({});
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const { route, token, page, payment } = location;
  const selected = route === 'start-trial' ? trialFromHash(token) : null;
  const [intent, setIntent] = useState(() => selected || savedTrial());

  useEffect(() => {
    if (!selected) return;
    setIntent(selected);
    storeTrial(selected);
  }, [selected?.plan, selected?.cycle]);

  useEffect(() => {
    const change = () => setLocation(readLocation());
    window.addEventListener('hashchange', change);
    window.addEventListener('popstate', change);
    return () => {
      window.removeEventListener('hashchange', change);
      window.removeEventListener('popstate', change);
    };
  }, []);

  useEffect(() => {
    async function start() {
      try {
        const [config, current] = await Promise.all([
          api('/auth/options'),
          api('/auth/me').catch((failure) => {
            if (failure.status === 401) return null;
            throw failure;
          }),
        ]);
        setOptions(config);
        setSession(current);
        rememberAccount(current);
      } catch (failure) {
        setError(failure.message);
      } finally {
        setReady(true);
      }
    }
    void start();
  }, []);

  const onSession = (value) => {
    setSession(value);
    rememberAccount(value);
    const trial = selected || intent;
    if (trial && (value.company || route === 'login' || route === 'start-trial')) {
      window.location.replace(trialHref(trial));
      return;
    }
    setIntent(null);
    storeTrial(null);
    window.location.replace(value.company ? '#overview' : '#onboarding');
  };
  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
      setSession(null);
      setIntent(null);
      storeTrial(null);
      window.location.hash = 'login';
    } catch (failure) {
      setError(failure.message);
    }
  }

  useEffect(() => {
    if (ready && route === 'register' && options.billingRequired && !intent) window.location.replace('/pricing');
  }, [ready, route, options.billingRequired, intent]);

  if (route === 'landing') return <MarketingLayout key={page?.path || '/'} page={page} hasSession={Boolean(session)} trialEnabled={options.trialEnrollmentEnabled === true} signupHref={options.billingRequired ? "/pricing" : "/#register"} />;
  if (route === 'payment') return <PaymentReview selection={payment} />;
  if (!ready) return <AppLoading />;
  if (route === 'start-trial' && !selected) return <div className="app-loading"><Brand /><a className="button primary" href="/pricing">Choose a BurnRate plan</a></div>;
  if (route === 'register' && options.billingRequired && !intent) return <AppLoading />;
  if (!session || authRoutes.includes(route) || (selected && session.company?.demo)) {
    const authRoute = authRoutes.includes(route) ? route : selected && !recognizedBrowser() ? 'register' : 'login';
    return <AuthScreen key={`${authRoute}:${token || ''}`} route={authRoute} token={token} trial={selected || intent} options={options} onSession={onSession} initialError={error} />;
  }
  if (route === 'checkout') return <HostedCheckout />;
  if (!session.company || route === 'onboarding') return <Onboarding session={session} requested={selected} returned={token === 'cashfree-return'}
    replace={(value) => { setSession(value); if (value.company) { storeTrial(null); setIntent(null); } }} logout={logout} />;
  return <Suspense fallback={<AppLoading />}>
    {error && <ErrorBox>{error}</ErrorBox>}
    <Workspace key={session.company.id} route={route} token={token} session={session} replace={setSession} logout={logout} options={options} requestedPlan={selected} clearTrial={() => { setIntent(null); storeTrial(null); }} />
  </Suspense>;
}

createRoot(document.getElementById('root')).render(<App />);
