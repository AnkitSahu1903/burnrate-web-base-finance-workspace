import { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import { SpeedInsights } from '@vercel/speed-insights/react';
import { api } from './api.js';
import { AuthScreen } from './auth.jsx';
import { MarketingLayout, marketingPages } from './marketing/MarketingLayout.jsx';
import { Brand, ErrorBox } from './ui.jsx';
import './styles.css';
import './motion.css';

const Workspace = lazy(() => import('./workspace.jsx'));
const authRoutes = ['login', 'register', 'invite', 'verify', 'forgot', 'reset', 'google-setup'];
const readLocation = () => {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const value = window.location.hash.slice(1);
  const page = marketingPages.find(({ path, legacyHash }) => path === pathname || (pathname === '/' && legacyHash === value));
  if (page || !value || value === 'landing-main' || value === 'burn-rate') return { route: 'landing', page };
  const [route, secret] = value.split('=');
  return { route: route || 'overview', token: secret };
};

function AppLoading() {
  return <div className="app-loading"><Brand /><p role="status">Opening BurnRate…</p></div>;
}

function App() {
  const [location, setLocation] = useState(readLocation);
  const [session, setSession] = useState(null);
  const [options, setOptions] = useState({});
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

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
    window.location.hash = 'overview';
  };
  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' });
      setSession(null);
      window.location.hash = 'login';
    } catch (failure) {
      setError(failure.message);
    }
  }

  const { route, token, page } = location;
  if (route === 'landing') return <><MarketingLayout key={page?.path || '/'} page={page} hasSession={Boolean(session)} /><SpeedInsights /></>;
  if (!ready) return <AppLoading />;
  if (!session || authRoutes.includes(route)) {
    const authRoute = authRoutes.includes(route) ? route : 'login';
    return <><AuthScreen key={`${authRoute}:${token || ''}`} route={authRoute} token={token} options={options} onSession={onSession} initialError={error} /><SpeedInsights /></>;
  }
  return <Suspense fallback={<AppLoading />}>
    {error && <ErrorBox>{error}</ErrorBox>}
    <Workspace key={session.company.id} route={route} token={token} session={session} replace={setSession} logout={logout} options={options} />
    <SpeedInsights />
  </Suspense>;
}

createRoot(document.getElementById('root')).render(<App />);
