import { ArrowUpRight, Bell, Building2, ChartNoAxesCombined, ChevronDown, ChevronRight, CreditCard, FileText, Hourglass, LayoutGrid, LogOut, Menu, ReceiptText, Settings as SettingsIcon, Sparkles, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { planAccess } from '../../shared/billing.js';
import { SubscriptionBanner, SubscriptionPage } from './billing.jsx';
import { useData } from './api.js';
import { Dashboard } from './dashboard.jsx';
import { Alerts, Analytics, Runway, Settings } from './pages.jsx';
import { Reports } from './reports.jsx';
import { Profile } from './profile.jsx';
import { BankImportModal, EntryModal, ImportModal, Transactions } from './transactions.jsx';
import { Avatar, Brand, Empty, ErrorBox } from './ui.jsx';

const workspacePages = {
  overview: { label: 'Overview', Icon: LayoutGrid },
  transactions: { label: 'Transactions', Icon: ReceiptText },
  analytics: { label: 'Analytics', Icon: ChartNoAxesCombined },
  runway: { label: 'Runway forecast', Icon: Hourglass },
  alerts: { label: 'Alerts', Icon: Bell },
  reports: { label: 'Reports', Icon: FileText },
  settings: { label: 'Settings', Icon: SettingsIcon },
  profile: { label: 'Profile', Icon: UserRound },
  billing: { label: 'Subscription & Billing', Icon: CreditCard },
};

function Navigation({ items, route, onNavigate, count }) {
  return items.map((key) => {
    const { Icon, label } = workspacePages[key];
    return <a href={`#${key}`} key={key} className={`nav-link ${route === key ? 'active' : ''}`} aria-current={route === key ? 'page' : undefined} onClick={onNavigate}><Icon size={18} strokeWidth={1.8} /><span>{label}</span>{key === 'alerts' && count > 0 && <b className="nav-count">{count}</b>}</a>;
  });
}

function Sidebar({ company, route, count, mobile, setMobile, allowed, features }) {
  return <>
    {mobile && <button className="mobile-overlay" onClick={() => setMobile(false)} aria-label="Close navigation" />}
    <aside className={`sidebar ${mobile ? 'sidebar-open' : ''}`}>
      <div className="side-head"><a href="#overview" onClick={() => setMobile(false)} aria-label="BurnRate overview"><Brand /></a><button className="icon-button close-sidebar" onClick={() => setMobile(false)} aria-label="Close navigation"><X size={20} /></button></div>
      <a className="workspace-card" href="#settings" onClick={() => setMobile(false)}>
        <span className="workspace-icon"><Building2 size={18} /></span><span><strong>{company.name}</strong><small>{company.demo ? 'Demo workspace' : 'Company workspace'}</small></span><ChevronRight size={15} className="workspace-chevron" />
      </a>
      <nav aria-label="Workspace navigation">
        {allowed && <><p>Workspace</p>
          <Navigation items={features.growth ? ['overview', 'transactions', 'analytics', 'runway'] : ['overview', 'transactions']} route={route} count={count} onNavigate={() => setMobile(false)} />
        </>}
        <p>Management</p>
        <Navigation items={[...(allowed ? features.growth ? ['alerts', 'reports', 'settings'] : ['settings'] : []), ...(!company.demo ? ['billing'] : [])]}
          route={route} count={count} onNavigate={() => setMobile(false)} />
      </nav>
      {company.demo && <div className="feedback">
        <div className="demo-tip"><span className="demo-tip-icon"><Sparkles size={16} /></span><strong>Make it yours</strong><p>Create a workspace to track your company’s finances.</p><a href="#register" onClick={() => setMobile(false)}>Create workspace <ArrowUpRight size={14} /></a></div>
      </div>}
    </aside>
  </>;
}

function Header({ route, user, company, count, logout, setMobile, showAlerts }) {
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
    <div className="breadcrumb"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobile(true)}><Menu size={23} /></button><a href="#overview">Workspace</a><ChevronRight size={14} /><strong>{workspacePages[route].label}</strong></div>
    <div className="top-actions">
      {showAlerts && <a href="#alerts" className="icon-button notification" aria-label={count ? `${count} active alerts` : 'Alerts'}><Bell size={20} />{count > 0 && <i />}</a>}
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

export default function Workspace({ route: requestedRoute, token, session, replace, logout, options, requestedPlan, clearTrial }) {
  const { user, company } = session;
  const [months, setMonths] = useState(6);
  const [version, setVersion] = useState(0);
  const [mobile, setMobile] = useState(false);
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState('');
  const changed = () => setVersion((value) => value + 1);
  const [billingVersion, setBillingVersion] = useState(0);
  const refreshBilling = () => setBillingVersion((value) => value + 1);
  const billingRequest = useData(company.demo ? null : '/billing', billingVersion);
  const billing = billingRequest.data;
  const subscription = billing?.subscription;
  const features = subscription?.features ?? planAccess();
  const allowed = !(billing?.managed || company.billingManaged) || Boolean(subscription?.access);
  const existing = requestedPlan && billing && allowed && (!billing.manageable ||
    (['active', 'trialing'].includes(subscription?.status) && subscription?.plan === requestedPlan.plan && subscription?.cycle === requestedPlan.cycle));
  const route = requestedPlan ? existing ? 'overview' : 'billing' :
    !allowed && requestedRoute !== 'profile' ? 'billing' : Object.hasOwn(workspacePages, requestedRoute) ? requestedRoute : 'overview';
  const needsGrowth = ['analytics', 'runway', 'alerts', 'reports'].includes(route);
  const stats = useData(allowed && route !== 'billing' ? `/analytics?months=${months}` : null, `${version}:${features.growth}`);
  const recent = useData(allowed && route === 'overview' ? '/transactions?size=5' : null, version);
  const canEdit = allowed && user.role !== 'viewer';

  useEffect(() => {
    if (!existing) return;
    clearTrial();
    window.location.replace('#overview');
  }, [existing]);

  useEffect(() => {
    if (company.demo) return;
    const refreshOnReturn = () => { if (document.visibilityState === 'visible') refreshBilling(); };
    const boundary = subscription?.status === 'trialing' ? subscription.trialEnd : subscription?.graceUntil;
    const duration = boundary && +new Date(boundary) > Date.now() ? Math.min(60_000, +new Date(boundary) - Date.now() + 100) : 60_000;
    const timer = setTimeout(refreshBilling, duration);
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => { clearTimeout(timer); document.removeEventListener('visibilitychange', refreshOnReturn); };
  }, [billingVersion, company.demo, subscription?.trialEnd, subscription?.graceUntil, subscription?.status]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  const complete = (message) => { setModal(null); changed(); setToast(message); };
  let content;
  if (route === 'billing') content = billingRequest.error ? <div className="panel panel-padding"><ErrorBox>{billingRequest.error}</ErrorBox>
    <button type="button" className="button secondary" onClick={refreshBilling}>Retry</button></div> :
    billing ? <SubscriptionPage billing={billing} requested={requestedPlan} refresh={refreshBilling} returned={token === 'cashfree-return'} /> : <Empty title="Loading subscription…" />;
  else if (needsGrowth && !features.growth) content = <div className="panel panel-padding"><Empty title="Available with Growth and Team">
    <a className="button secondary" href="#billing">View your subscription</a></Empty></div>;
  else if (route === 'transactions') content = <Transactions company={company} version={version} canEdit={canEdit} open={setModal} activity={features.team} />;
  else if (route === 'reports') content = <Reports company={company} version={version} passwordProtection={features.team} />;
  else if (route === 'settings') content = <Settings session={session} cash={stats.data?.cash} replace={replace} refreshed={changed} notice={setToast} features={features} />;
  else if (route === 'profile') content = <Profile session={session} replace={replace} notice={setToast} googleEnabled={options.googleEnabled} result={token} />;
  else if (stats.error) content = <div className="panel panel-padding"><ErrorBox>{stats.error}</ErrorBox><button className="button secondary" onClick={changed}>Retry</button></div>;
  else if (!stats.data || (features.growth && !stats.data.trend)) content = <div className="panel"><Empty title="Loading workspace…" /></div>;
  else {
    const props = { stats: stats.data, company, months, setMonths, features };
    if (route === 'analytics') content = <Analytics {...props} />;
    else if (route === 'runway') content = <Runway {...props} />;
    else if (route === 'alerts') content = <Alerts {...props} />;
    else content = <Dashboard {...props} recent={recent.data?.records} canEdit={canEdit} open={setModal} edit={(record) => setModal({ kind: 'entry', record })} />;
  }
  const count = stats.data?.alerts?.length ?? 0;
  return <div className="app-shell">
    <Sidebar {...{ company, route, count, mobile, setMobile, allowed, features }} />
    <div className="workspace-main">
      <Header {...{ route, user, company, count, logout, setMobile }} showAlerts={allowed && features.growth} />
      <main className="content route-content" id="main-content" key={route}>{route !== 'billing' && <SubscriptionBanner billing={billing} />}{content}</main>
    </div>
    {canEdit && modal?.kind === 'entry' && <EntryModal record={modal.record} company={company} close={() => setModal(null)} complete={complete} />}
    {canEdit && modal?.kind === 'import' && <ImportModal close={() => setModal(null)} complete={complete} />}
    {canEdit && modal?.kind === 'bank-import' && <BankImportModal company={company} close={() => setModal(null)} complete={complete} />}
    {toast && <div className="toast" role="status">{toast}<button className="icon-button" onClick={() => setToast('')} aria-label="Dismiss message"><X size={16} /></button></div>}
  </div>;
}
