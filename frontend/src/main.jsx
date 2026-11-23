import { ArrowUpRight, Bell, Building2, ChartNoAxesCombined, ChevronDown, ChevronRight, CircleHelp, FileText, Hourglass, LayoutGrid, LogOut, Menu, ReceiptText, Settings as SettingsIcon, Sparkles, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import { api, useData } from './api.js';
import { AuthScreen } from './auth.jsx';
import { Dashboard } from './dashboard.jsx';
import { Alerts, Analytics, Reports, Runway, Settings } from './pages.jsx';
import { Profile } from './profile.jsx';
import { EntryModal, ImportModal, Transactions } from './transactions.jsx';
import { Avatar, Brand, Empty, ErrorBox } from './ui.jsx';
import './styles.css';
import './motion.css';

const routes = {
  overview: { label: 'Overview', Icon: LayoutGrid },
  transactions: { label: 'Transactions', Icon: ReceiptText },
  analytics: { label: 'Analytics', Icon: ChartNoAxesCombined },
  runway: { label: 'Runway forecast', Icon: Hourglass },
  alerts: { label: 'Alerts', Icon: Bell },
  reports: { label: 'Reports', Icon: FileText },
  settings: { label: 'Settings', Icon: SettingsIcon },
  profile: { label: 'Profile', Icon: UserRound },
};
const authRoutes = ['login', 'register', 'invite', 'verify', 'forgot', 'reset', 'google-setup'];
const readHash = () => {
  const value = window.location.hash.slice(1);
  const [route, secret] = value.split('=');
  return { route: Object.hasOwn(routes, route) || authRoutes.includes(route) ? route : 'overview', token: secret };
};

function Navigation({ items, route, onNavigate, count }) {
  return items.map((key) => {
    const { Icon, label } = routes[key];
    return <a href={`#${key}`} key={key} className={`nav-link ${route === key ? 'active' : ''}`} aria-current={route === key ? 'page' : undefined} onClick={onNavigate}><Icon size={18} strokeWidth={1.8} /><span>{label}</span>{key === 'alerts' && count > 0 && <b className="nav-count">{count}</b>}</a>;
  });
}

function Sidebar({ company, route, count, mobile, setMobile }) {
  return <>
    {mobile && <button className="mobile-overlay" onClick={() => setMobile(false)} aria-label="Close navigation" />}
    <aside className={`sidebar ${mobile ? 'sidebar-open' : ''}`}>
      <div className="side-head"><a href="#overview" onClick={() => setMobile(false)} aria-label="BurnRate overview"><Brand /></a><button className="icon-button close-sidebar" onClick={() => setMobile(false)} aria-label="Close navigation"><X size={20} /></button></div>
      <a className="workspace-card" href="#settings" onClick={() => setMobile(false)}>
        <span className="workspace-icon"><Building2 size={18} /></span><span><strong>{company.name}</strong><small>{company.demo ? 'Demo workspace' : 'Company workspace'}</small></span><ChevronRight size={15} className="workspace-chevron" />
      </a>
      <nav aria-label="Workspace navigation">
        <p>Workspace</p>
        <Navigation items={['overview', 'transactions', 'analytics', 'runway']} route={route} count={count} onNavigate={() => setMobile(false)} />
        <p>Management</p>
        <Navigation items={['alerts', 'reports', 'settings']} route={route} count={count} onNavigate={() => setMobile(false)} />
      </nav>
      <div className="feedback">
        {company.demo ? <div className="demo-tip"><span className="demo-tip-icon"><Sparkles size={16} /></span><strong>Make it yours</strong><p>Create a workspace to track your company’s finances.</p><a href="#register" onClick={() => setMobile(false)}>Create workspace <ArrowUpRight size={14} /></a></div> :
          <a href="#runway" onClick={() => setMobile(false)} className="nav-link"><CircleHelp size={18} /><span>Forecast guide</span></a>}
      </div>
    </aside>
  </>;
}

function Header({ route, user, company, count, logout, setMobile }) {
  const menu = useRef(null);
  useEffect(() => {
    const dismiss = (event) => { if (!menu.current?.contains(event.target)) menu.current?.removeAttribute('open'); };
    const esc = (event) => { if (event.key === 'Escape') menu.current?.removeAttribute('open'); };
    document.addEventListener('click', dismiss);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('click', dismiss); document.removeEventListener('keydown', esc); };
  }, []);
  const close = () => menu.current?.removeAttribute('open');
  return <header className="topbar">
    <div className="breadcrumb"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobile(true)}><Menu size={23} /></button><a href="#overview">Workspace</a><ChevronRight size={14} /><strong>{routes[route].label}</strong></div>
    <div className="top-actions">
      <a href="#alerts" className="icon-button notification" aria-label={count ? `${count} active alerts` : 'Alerts'}><Bell size={20} />{count > 0 && <i />}</a>
      <div className="profile-control">
        <a href="#profile" className="profile" aria-label={`Open profile for ${user.name}`} aria-current={route === 'profile' ? 'page' : undefined} onClick={close}><Avatar user={user} /><span className="profile-name"><strong>{user.name}</strong><small>{user.role === 'admin' ? 'Admin' : user.role === 'finance' ? 'Finance team' : 'Viewer'}</small></span></a>
        <details className="profile-menu" ref={menu}>
          <summary className="icon-button profile-menu-toggle" aria-label="Account options"><ChevronDown size={15} /></summary>
          <div className="profile-popover"><a href="#profile" onClick={close}><UserRound size={16} /> Profile</a><a href="#settings" onClick={close}><SettingsIcon size={16} /> Settings</a>{company.demo && <a href="#login" onClick={close}>Sign in to your workspace</a>}<button onClick={logout}><LogOut size={16} /> Sign out</button></div>
        </details>
      </div>
    </div>
  </header>;
}

function Workspace({ route, token, session, replace, logout, options }) {
  const [months, setMonths] = useState(6);
  const [version, setVersion] = useState(0);
  const [mobile, setMobile] = useState(false);
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState('');
  const changed = () => setVersion((value) => value + 1);
  const stats = useData(`/analytics?months=${months}`, version);
  const recent = useData(route === 'overview' ? '/transactions?size=5' : null, version);
  const { user, company } = session;
  const canEdit = user.role !== 'viewer';

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  const complete = (message) => { setModal(null); changed(); setToast(message); };
  let content;
  if (route === 'transactions') content = <Transactions company={company} version={version} canEdit={canEdit} open={setModal} />;
  else if (route === 'reports') content = <Reports />;
  else if (route === 'settings') content = <Settings session={session} cash={stats.data?.cash} replace={replace} refreshed={changed} notice={setToast} />;
  else if (route === 'profile') content = <Profile session={session} replace={replace} notice={setToast} googleEnabled={options.googleEnabled} result={token} />;
  else if (stats.error) content = <div className="panel panel-padding"><ErrorBox>{stats.error}</ErrorBox><button className="button secondary" onClick={changed}>Retry</button></div>;
  else if (!stats.data) content = <div className="panel"><Empty title="Loading workspace…" /></div>;
  else {
    const props = { stats: stats.data, company, months, setMonths };
    if (route === 'analytics') content = <Analytics {...props} />;
    else if (route === 'runway') content = <Runway {...props} />;
    else if (route === 'alerts') content = <Alerts {...props} />;
    else content = <Dashboard {...props} recent={recent.data?.records} canEdit={canEdit} open={setModal} edit={(record) => setModal({ kind: 'entry', record })} />;
  }
  const count = stats.data?.alerts.length ?? 0;
  return <div className="app-shell">
    <Sidebar {...{ company, route, count, mobile, setMobile }} />
    <div className="workspace-main">
      <Header {...{ route, user, company, count, logout, setMobile }} />
      <main className="content route-content" id="main-content" key={route}>{content}</main>
    </div>
    {modal?.kind === 'entry' && <EntryModal record={modal.record} company={company} close={() => setModal(null)} complete={complete} />}
    {modal?.kind === 'import' && <ImportModal close={() => setModal(null)} complete={complete} />}
    {toast && <div className="toast" role="status">{toast}<button className="icon-button" onClick={() => setToast('')} aria-label="Dismiss message"><X size={16} /></button></div>}
  </div>;
}

function App() {
  const [location, setLocation] = useState(readHash);
  const [session, setSession] = useState(null);
  const [options, setOptions] = useState({});
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const change = () => setLocation(readHash());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  useEffect(() => {
    async function start() {
      try {
        const config = await api('/auth/options');
        setOptions(config);
        const current = await api('/auth/me').catch((failure) => {
          if (failure.status === 401) return null;
          throw failure;
        });
        const allowSample = config.demoEnabled && !window.location.hash && !sessionStorage.getItem('burnrate-signed-out');
        setSession(current || (allowSample ? await api('/auth/demo', { method: 'POST', body: {} }) : null));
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
      sessionStorage.setItem('burnrate-signed-out', '1');
      setSession(null);
      window.location.hash = 'login';
    } catch (failure) {
      setError(failure.message);
    }
  }

  if (!ready) return <div className="app-loading"><Brand /><p role="status">Opening BurnRate…</p></div>;
  const { route, token } = location;
  if (!session || authRoutes.includes(route)) {
    const authRoute = authRoutes.includes(route) ? route : 'login';
    return <AuthScreen key={`${authRoute}:${token || ''}`} route={authRoute} token={token} options={options} onSession={onSession} initialError={error} />;
  }
  return <>
    {error && <ErrorBox>{error}</ErrorBox>}
    <Workspace key={session.company.id} route={route} token={token} session={session} replace={setSession} logout={logout} options={options} />
  </>;
}

createRoot(document.getElementById('root')).render(<App />);
