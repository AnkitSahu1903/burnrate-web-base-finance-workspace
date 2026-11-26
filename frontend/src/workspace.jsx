import { ArrowUpRight, Bell, Building2, ChartNoAxesCombined, ChevronDown, ChevronRight, FileText, Hourglass, LayoutGrid, LockKeyhole, LogOut, Menu, Plus, ReceiptText, Settings as SettingsIcon, Sparkles, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isPlanUpgrade, planAccess, planById } from '../../shared/billing.js';
import { PlanDetails, SubscriptionBanner, SubscriptionPage } from './billing.jsx';
import { api, useData } from './api.js';
import { Dashboard } from './dashboard.jsx';
import { Alerts, Analytics, Runway, Settings } from './pages.jsx';
import { Reports } from './reports.jsx';
import { Profile } from './profile.jsx';
import { BankImportModal, EntryModal, ImportModal, Transactions } from './transactions.jsx';
import { AccountTabs, Avatar, Brand, Empty, ErrorBox, Modal, PageTitle } from './ui.jsx';
import { native } from './native.js';

const workspacePages = {
  overview: { label: 'Overview', Icon: LayoutGrid },
  transactions: { label: 'Transactions', Icon: ReceiptText },
  analytics: { label: 'Analytics', Icon: ChartNoAxesCombined },
  runway: { label: 'Runway forecast', Icon: Hourglass },
  alerts: { label: 'Alerts', Icon: Bell },
  reports: { label: 'Reports', Icon: FileText },
  settings: { label: 'Settings', Icon: SettingsIcon },
  profile: { label: 'Profile', Icon: UserRound },
  billing: { label: 'Plan and Billing' },
};

const growthPages = ['analytics', 'runway', 'alerts', 'reports'];

function Navigation({ items, route, onNavigate, count, allowed, features }) {
  return items.map((key) => {
    const { Icon, label } = workspacePages[key];
    const locked = !allowed || growthPages.includes(key) && !features.growth;
    return <a href={`#${key}`} key={key} className={`nav-link ${route === key ? 'active' : ''}`} aria-current={route === key ? 'page' : undefined} onClick={onNavigate}><Icon size={18} strokeWidth={1.8} /><span>{label}</span>{locked && <LockKeyhole size={13} className="nav-lock" aria-label="Locked" />}{key === 'alerts' && count > 0 && <b className="nav-count">{count}</b>}</a>;
  });
}

const workspaceHref = (id) => `/?workspace=${encodeURIComponent(id)}#overview`;

function Sidebar({ company, route, count, mobile, setMobile, allowed, features, workspaces, addWorkspace }) {
  const close = () => setMobile(false);
  return <>
    {mobile && <button className="mobile-overlay" onClick={() => setMobile(false)} aria-label="Close navigation" />}
    <aside className={`sidebar ${mobile ? 'sidebar-open' : ''}`}>
      <div className="side-head"><a href="#overview" onClick={() => setMobile(false)} aria-label="BurnRate overview"><Brand /></a><button className="icon-button close-sidebar" onClick={() => setMobile(false)} aria-label="Close navigation"><X size={20} /></button></div>
      {workspaces && (workspaces.canCreate || workspaces.items.length > 1 || company.billingSlot && workspaces.items.length > 0) ?
        <details className="workspace-picker">
          <summary className="workspace-card">
            <span className="workspace-icon"><Building2 size={18} /></span><span><strong>{company.name}</strong><small>Switch workspace</small></span><ChevronDown size={15} className="workspace-chevron" />
          </summary>
          <div className="workspace-picker-items">
            {workspaces.items.map(({ id, name }) => <a className="nav-link" href={workspaceHref(id)} key={id} aria-current={id === company.id ? 'true' : undefined}>{name}</a>)}
            {workspaces.canCreate && <button type="button" className="nav-link" onClick={addWorkspace}><Plus size={16} /> Add workspace</button>}
          </div>
        </details> :
        <a className="workspace-card" href="#settings" onClick={close}>
          <span className="workspace-icon"><Building2 size={18} /></span><span><strong>{company.name}</strong><small>{company.demo ? 'Demo workspace' : 'Company workspace'}</small></span><ChevronRight size={15} className="workspace-chevron" />
        </a>}
      <nav aria-label="Workspace navigation">
        <p>Workspace</p>
        <Navigation items={['overview', 'transactions', 'analytics', 'runway']} {...{ route, count, allowed, features }} onNavigate={close} />
        <p>Management</p>
        <Navigation items={['alerts', 'reports', 'settings']} {...{ route, count, allowed, features }} onNavigate={close} />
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
    <div className="breadcrumb"><button className="icon-button mobile-menu" aria-label="Open navigation" onClick={() => setMobile(true)}><Menu size={23} /></button>
      {route === 'billing' ? <a href="#profile">Profile</a> : <a href="#overview">Workspace</a>}
      <ChevronRight size={14} /><strong>{workspacePages[route].label}</strong></div>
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
  const managed = billing?.managed || company.billingManaged;
  const endsAt = Math.max(+new Date(subscription?.trialEnd ?? 0), +new Date(subscription?.paidThrough ?? 0),
    subscription?.access && (!subscription.trialEnd || subscription.paidThrough) && subscription.status !== 'cancelled' ? +new Date(subscription.graceUntil ?? 0) : 0);
  const included = !company.billingSlot || company.billingSlot <= subscription?.workspaceLimit;
  const allowed = !managed || Boolean(included && subscription?.access && endsAt > Date.now());
  const isOwner = company.ownerId === user.id;
  const workspaces = useData(isOwner && managed && subscription?.access ? '/workspaces' : null, billingVersion);
  const [workspaceError, setWorkspaceError] = useState('');
  const [addingWorkspace, setAddingWorkspace] = useState(false);
  const [upgradeFeature, setUpgradeFeature] = useState(null);
  const existing = requestedPlan && billing && allowed && (!billing.manageable ||
    (subscription?.accessPlan === requestedPlan.plan && subscription?.cycle === requestedPlan.cycle));
  const accountPage = requestedRoute === 'profile' || requestedRoute === 'billing';
  const waitingForBilling = !accountPage && !requestedPlan && managed && billingRequest.loading && !billing;
  const route = requestedPlan ? existing ? 'overview' : 'billing' :
    !allowed && !accountPage && !waitingForBilling ? 'profile' : Object.hasOwn(workspacePages, requestedRoute) ? requestedRoute : 'overview';
  const lockedRoute = allowed && growthPages.includes(route) && !features.growth;
  const stats = useData(allowed && !lockedRoute && !['billing', 'profile'].includes(route) ? `/analytics?months=${months}` : null, `${version}:${features.growth}`);
  const recent = useData(allowed && route === 'overview' ? '/transactions?size=5' : null, version);
  const canEdit = allowed && user.role !== 'viewer';

  useEffect(() => {
    if (!existing) return;
    clearTrial();
    window.location.replace('#overview');
  }, [existing]);

  useEffect(() => {
    if (billingRequest.status === 401) void logout();
  }, [billingRequest.status]);

  useEffect(() => {
    if (company.demo) return;
    const refreshOnReturn = () => { if (document.visibilityState === 'visible') refreshBilling(); };
    const duration = endsAt > Date.now() ? Math.min(60_000, endsAt - Date.now() + 50) : billing?.processing ? 8_000 : 60_000;
    const timer = setTimeout(refreshBilling, duration);
    document.addEventListener('visibilitychange', refreshOnReturn);
    window.addEventListener('pageshow', refreshOnReturn);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refreshOnReturn);
      window.removeEventListener('pageshow', refreshOnReturn);
    };
  }, [billingVersion, company.demo, endsAt, billing?.processing]);

  useEffect(() => {
    if (!allowed) {
      setModal(null);
      setUpgradeFeature(null);
    }
  }, [allowed]);

  const upgrade = lockedRoute ? { name: workspacePages[route].label, plan: 'growth' } : upgradeFeature;
  const showUpgrade = (name, plan = 'growth') => setUpgradeFeature({ name, plan });
  function closeUpgrade() {
    setUpgradeFeature(null);
    if (lockedRoute) window.location.hash = 'overview';
  }
  async function createWorkspace(event) {
    event.preventDefault();
    setAddingWorkspace(true);
    setWorkspaceError('');
    try {
      const data = await api('/workspaces', { method: 'POST', body: { name: new FormData(event.currentTarget).get('name') } });
      window.location.assign(workspaceHref(data.id));
    } catch (failure) {
      setWorkspaceError(failure.message);
      setAddingWorkspace(false);
    }
  }

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => { window.scrollTo(0, 0); }, [route]);
  useEffect(() => {
    if (!native) return;
    const refresh = () => {
      if (document.visibilityState === 'visible') changed();
    };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, []);
  const complete = (message) => { setModal(null); changed(); setToast(message); };
  const profile = <Profile session={session} billing={billing} workspacePaused={Boolean(billing && !allowed)} replace={replace} notice={setToast}
    googleEnabled={!native && options.googleEnabled} result={requestedRoute === 'profile' ? token : undefined} embedded={route === 'settings'} />;
  let content;
  if (waitingForBilling) content = <Empty title="Loading workspace…" />;
  else if (route === 'billing') content = billingRequest.error ? <div className="panel panel-padding"><ErrorBox>{billingRequest.error}</ErrorBox>
    <button type="button" className="button secondary" onClick={refreshBilling}>Retry</button></div> :
    native && billing ? <><PageTitle title="Plan and Billing" /><AccountTabs active="billing" />
      {!allowed && <p className="billing-callout" role="status">Workspace access is paused. Contact your workspace owner to check your access.</p>}
      <section className="panel panel-padding billing-panel"><h2>Workspace plan</h2><PlanDetails subscription={subscription} /></section>
    </> : billing ? <>{subscription?.access && !included && <p className="billing-callout">This workspace is outside your subscription. Switch to your primary workspace or add capacity in billing.</p>}
      <SubscriptionPage billing={billing} requested={requestedPlan} refresh={refreshBilling} returned={['checkout-return', 'cashfree-return'].includes(token)}
        upgradeReturn={/^upgrade-return\.[a-f0-9]{24}$/.test(token) ? token.slice(15) : null} unverified={token === 'upgrade-unverified'}
        replace={replace} upgrade={token === 'upgrade' || ['starter', 'growth', 'team'].find((plan) => token === `upgrade-${plan}`) ||
          (!token && isPlanUpgrade(subscription?.accessPlan, requestedPlan?.plan) ? requestedPlan.plan : null)} /></> : <Empty title="Loading plan…" />;
  else if (lockedRoute) content = <div className="panel panel-padding"><Empty title={workspacePages[route].label}>Included with Growth and Team.</Empty></div>;
  else if (route === 'transactions') content = <Transactions company={company} version={version} canEdit={canEdit} open={setModal} activity={features.team} showUpgrade={showUpgrade} />;
  else if (route === 'reports') content = <Reports company={company} version={version} passwordProtection={features.team} showUpgrade={showUpgrade} />;
  else if (route === 'settings') content = <Settings section={token} session={session} cash={stats.data?.cash} cashError={stats.error}
    replace={replace} refreshed={changed} notice={setToast} features={features} showUpgrade={showUpgrade} profile={profile} />;
  else if (route === 'profile') content = profile;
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
    <Sidebar {...{ company, route, count, mobile, setMobile, allowed, features }} workspaces={subscription?.access ? workspaces.data : null}
      addWorkspace={() => { setMobile(false); setWorkspaceError(''); setModal({ kind: 'workspace' }); }} />
    <div className="workspace-main">
      <Header {...{ route, user, company, count, logout, setMobile }} showAlerts={allowed} />
      <main className="content route-content" id="main-content" key={route}>{route !== 'billing' && <SubscriptionBanner billing={billing} showProfileLink={!['profile', 'settings'].includes(route)} />}{content}</main>
    </div>
    {canEdit && modal?.kind === 'entry' && <EntryModal record={modal.record} company={company} close={() => setModal(null)} complete={complete} />}
    {canEdit && modal?.kind === 'import' && <ImportModal close={() => setModal(null)} complete={complete} />}
    {canEdit && modal?.kind === 'bank-import' && <BankImportModal company={company} close={() => setModal(null)} complete={complete} />}
    {allowed && modal?.kind === 'workspace' && <Modal title="Add workspace" description="Create a separate workspace under your organization’s subscription." close={() => { if (!addingWorkspace) setModal(null); }}>
      <form className="form-stack" onSubmit={createWorkspace}>
        <label>Workspace name<input name="name" autoComplete="organization" maxLength={80} required /></label>
        <ErrorBox>{workspaceError}</ErrorBox>
        <div className="modal-actions"><button type="submit" className="button primary" disabled={addingWorkspace}>{addingWorkspace ? 'Creating…' : 'Create workspace'}</button></div>
      </form>
    </Modal>}
    {upgrade && <Modal title={upgrade.name} description={native ? 'This feature isn’t included in your workspace plan.' :
      `Your package doesn’t include this feature. Upgrade to ${upgrade.plan === 'team' ? 'Team' : 'Growth or Team'} to use it.`} close={closeUpgrade}>
      <div className="modal-actions">
        <button type="button" className="button secondary" onClick={closeUpgrade}>Close</button>
        {!native && <a className="button primary" href={`#profile=billing/upgrade-${upgrade.plan}`} onClick={() => setUpgradeFeature(null)}>Upgrade to {planById(upgrade.plan).name}</a>}
      </div>
    </Modal>}
    {toast && <div className="toast" role="status">{toast}<button className="icon-button" onClick={() => setToast('')} aria-label="Dismiss message"><X size={16} /></button></div>}
  </div>;
}
