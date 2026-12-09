import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral/built';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import { billingSelection, trialHref } from '../../shared/billing.js';
import { HostedCheckout, Onboarding } from './billing.jsx';
import { savedTrial, storeTrial, trialFromHash } from './trial-intent.js';
import { api } from './api.js';
import { native, nativeLinkHash, nativeStoreBuild, openNativeNavigation } from './native.js';
import { AuthScreen, EmailChangeScreen } from './auth.jsx';
import { MarketingLayout, marketingPages } from './marketing/MarketingLayout.jsx';
import { PrivacyPage } from './marketing/PrivacyPage.jsx';
import { Brand, ErrorBox } from './ui.jsx';
import './styles.css';
import './astryx.css';
import './motion.css';
import './native.css';

const privacyPage = { path: '/privacy', label: 'Privacy policy', Content: PrivacyPage };
const AdminApp = lazy(() => import('./admin/index.jsx'));
const Workspace = lazy(() => import('./workspace.jsx'));
const authRoutes = ['login', 'register', 'invite', 'verify', 'verify-trial', 'forgot', 'reset', 'google-setup'];
const readLocation = () => {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const value = window.location.hash.slice(1);
  if (native && (pathname !== '/' || !value || /^(?:start-trial|google-setup|landing-main|burn-rate|how-it-works)(?:=|$)/.test(value))) return { route: 'overview' };
  if (nativeStoreBuild && /^(?:register|verify|verify-trial|invite)(?:=|$)/.test(value)) return { route: 'login' };
  if (pathname === '/payment') {
    const query = new URLSearchParams(window.location.search);
    return { route: 'payment', payment: billingSelection(query.get('plan'), query.get('billing')) };
  }
  if (pathname === '/checkout') return { route: 'checkout' };
  if (/^\/(?:p|legal)\/[a-z0-9-]+$/.test(pathname)) return { route: 'landing', page: { path: pathname, custom: true } };
  const page = marketingPages.find(({ path, legacyHash }) => path === pathname || (pathname === '/' && legacyHash === value));
  if (!page && pathname !== '/') return { route: 'landing', page: { path: pathname, custom: true } };
  if (page || !value || ['landing-main', 'burn-rate', 'how-it-works'].includes(value)) return { route: 'landing', page };
  const [route, secret] = value.split('=');
  if (route === 'profile' && (secret === 'billing' || secret?.startsWith('billing/'))) {
    return { route: 'billing', token: secret.slice('billing/'.length) || undefined };
  }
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
    window.addEventListener('pageshow', change);
    return () => {
      window.removeEventListener('hashchange', change);
      window.removeEventListener('popstate', change);
      window.removeEventListener('pageshow', change);
    };
  }, []);

  useEffect(() => {
    if (!native) return;
    let active = true;
    let cleanup;
    const handleLink = (url) => {
      const hash = nativeLinkHash(url);
      if (active && hash) window.location.hash = hash;
    };
    const handleBack = () => {
      const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
      if (dialog) { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); return true; }
      const sidebar = document.querySelector('.sidebar.sidebar-open .close-sidebar');
      if (sidebar) { sidebar.click(); return true; }
      return false;
    };
    void openNativeNavigation({ handleLink, handleBack }).then((close) => {
      if (active) cleanup = close;
      else close();
    }).catch(() => {});
    return () => { active = false; cleanup?.(); };
  }, []);

  useEffect(() => {
    async function start() {
      const [config, current] = await Promise.allSettled([api('/auth/options'), api('/auth/me')]);
      if (config.status === 'fulfilled') setOptions(config.value);
      if (current.status === 'fulfilled') {
        setSession(current.value);
        rememberAccount(current.value);
      } else if (current.reason.code === 'WORKSPACE_UNAVAILABLE') {
        window.location.replace('/#overview');
        return;
      } else if (current.reason.status !== 401) {
        setError(current.reason.message);
      }
      if (config.status === 'rejected' && (current.status === 'fulfilled' || current.reason.status === 401)) setError(config.reason.message);
      setReady(true);
    }
    void start();
  }, []);

  const onSession = (value) => {
    setError('');
    setSession(value);
    rememberAccount(value);
    const trial = selected || intent;
    if (trial && (value.company || route === 'login' || route === 'start-trial')) {
      window.location.replace(trialHref(trial));
      return;
    }
    setIntent(null);
    storeTrial(null);
    window.location.replace(value.company ? '/#overview' : '/#onboarding');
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
    if (ready && route === 'register' && options.billingRequired && !intent) window.location.replace(native ? '/#login' : '/pricing');
  }, [ready, route, options.billingRequired, intent]);
  useEffect(() => {
    if (route === 'payment') window.location.replace(payment ? trialHref(payment) : '/pricing');
  }, [route, payment?.plan, payment?.cycle]);

  if (route === 'landing') return <MarketingLayout key={page?.path || '/'} page={page} hasSession={Boolean(session)} trialEnabled={options.trialEnrollmentEnabled === true} signupHref="/pricing" />;
  if (route === 'payment') return <AppLoading />;
  if (!ready) return <AppLoading />;
  if (route === 'confirm-email') return <EmailChangeScreen key={token} token={token} hasSession={Boolean(session)}
    onChanged={async () => { if (session) setSession(await api('/auth/me').catch(() => null)); }} />;
  if (route === 'start-trial' && !selected) return <div className="app-loading"><Brand /><a className="button primary" href="/pricing">Choose a BurnRate plan</a></div>;
  if (route === 'register' && options.billingRequired && !intent) return <AppLoading />;
  if (!session || authRoutes.includes(route) || (selected && session.company?.demo)) {
    const authRoute = authRoutes.includes(route) ? route : selected && !recognizedBrowser() ? 'register' : 'login';
    return <AuthScreen key={`${authRoute}:${token || ''}`} route={authRoute} token={token} trial={selected || intent} options={options} onSession={onSession} initialError={error} />;
  }
  if (route === 'checkout') return <HostedCheckout />;
  if (native && !session.company) return <div className="billing-shell">
    <header><Brand /></header><main><section className="panel billing-card">
      <h1>Workspace setup required</h1><p>This account is waiting for its organization details.</p>
      <ErrorBox>{error}</ErrorBox><button className="button secondary" onClick={logout}>Sign out</button>
    </section></main>
  </div>;
  if (!session.company || route === 'onboarding') return <Onboarding session={session} requested={selected || intent} returned={token === 'cashfree-return'}
    replace={(value) => { setSession(value); if (value.company) { storeTrial(null); setIntent(null); } }} logout={logout} />;
  return <Suspense fallback={<AppLoading />}>
    <Workspace key={session.company.id} route={route} token={token} session={session} replace={setSession} logout={logout} options={options}
      accountError={error} requestedPlan={selected} clearTrial={() => { setIntent(null); storeTrial(null); }} />
  </Suspense>;
}

function ConnectionStatus() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return !online && <p className="native-connection" role="status">You’re offline. Connect to refresh your workspace or save changes.</p>;
}

if (native) document.documentElement.classList.add('native-app');
const adminPage = !native && document.querySelector('meta[name="burnrate-admin-portal"]');
createRoot(document.getElementById('root')).render(<Theme theme={neutralTheme} mode="light">{adminPage ? <Suspense fallback={<AppLoading />}><AdminApp /></Suspense> :
  <>{native && <ConnectionStatus />}{!native && /^\/privacy\/?$/.test(window.location.pathname) ? <MarketingLayout page={privacyPage} signupHref="/pricing" /> : <App />}</>}</Theme>);
if (!native && import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/burnrate-sw.js').catch(() => {});
}
