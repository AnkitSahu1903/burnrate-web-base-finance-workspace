import { businessDay, currencyOptionLabel, fiscalPeriod, fiscalYearOf } from '../../shared/finance.js';
import { ArrowUpRight, Bell, Building2, ChartNoAxesCombined, ChevronDown, ChevronRight, CreditCard, FileText, Hourglass, LayoutGrid, LockKeyhole, LogOut, Menu, Plus, ReceiptText, Settings as SettingsIcon, Sparkles, UserRound, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isPlanUpgrade, planAccess, planById } from '../../shared/billing.js';
import { PlanDetails, SubscriptionBanner, SubscriptionPage } from './billing.jsx';
import { currencies } from '../../shared/constants.js';
import { api, useData, useLedgerRefresh } from './api.js';
import { Dashboard } from './dashboard.jsx';
import { FiscalYearControl } from './FiscalYearControl.jsx';
import { Alerts, Analytics, Runway, Settings } from './pages.jsx';
import { Reports } from './reports.jsx';
import { Profile } from './profile.jsx';
import { EntryModal, ImportModal, TransactionBreakdown, Transactions } from './transactions.jsx';
import { BankAccountModal, BankImportModal } from './bank-review.jsx';
import { AccountTabs, Avatar, Brand, Empty, ErrorBox, Modal, PageTitle, useNavigationDrawer } from './ui.jsx';
import { WorkspaceTour, workspaceTourSteps } from './workspace-tour.jsx';
import { native } from './native.js';
import { WorkspaceList, workspaceHref } from './workspaces.jsx';
import './planning.css';

const workspacePages = {
  overview: { label: 'Overview', Icon: LayoutGrid },
  transactions: { label: 'Transactions', Icon: ReceiptText },
  analytics: { label: 'Analytics', Icon: ChartNoAxesCombined },
  runway: { label: 'Runway forecast', Icon: Hourglass },
  alerts: { label: 'Alerts', Icon: Bell },
  reports: { label: 'Reports', Icon: FileText },
  settings: { label: 'Settings', Icon: SettingsIcon },
  workspaces: { label: 'Workspaces', Icon: Building2, independent: true },
  profile: { label: 'Profile', Icon: UserRound },
  billing: { label: 'Plan and Billing' },
};

const growthPages = ['analytics', 'runway', 'alerts', 'reports'];
const tourIndexForRoute = (route) => workspaceTourSteps.findIndex((step, index) => index > 0 && step.route === route);

function Navigation({ items, route, onNavigate, allowed, features, tourRoute, selectTourRoute }) {
  return items.map((key) => {
    const { Icon, label, href, independent } = workspacePages[key];
    const locked = !independent && (!allowed || growthPages.includes(key) && !features.growth);
    return <a href={href ?? `#${key}`} key={key} className={`nav-link ${route === key ? 'active' : ''}`} aria-current={route === key ? 'page' : undefined} data-tour-target={tourRoute === key || undefined}
      aria-describedby={tourRoute === key ? 'workspace-tour-title' : undefined} onClick={(event) => {
        if (tourRoute && !independent && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          selectTourRoute(key);
        }
        onNavigate();
      }}><Icon size={18} strokeWidth={1.8} /><span>{label}</span>{locked && <LockKeyhole size={13} className="nav-lock" aria-label="Locked" />}</a>;
  });
}

function Sidebar({ company, route, mobile, setMobile, allowed, features, workspaces, addWorkspace, sidebarRef, tourRoute, selectTourRoute }) {
  const close = () => setMobile(false);
  return <>
    {mobile && <button type="button" className="mobile-overlay" onClick={close} aria-label="Close navigation" tabIndex={-1} />}
    <aside id="workspace-sidebar" ref={sidebarRef} className={`sidebar ${mobile ? 'sidebar-open' : ''}`}>
      <div className="side-head"><a href="#overview" onClick={close} aria-label="BurnRate overview"><Brand /></a><button type="button" className="icon-button close-sidebar" onClick={close} aria-label="Close navigation" data-close-navigation><X size={20} /></button></div>
      {workspaces && (workspaces.canCreate || workspaces.items.length > 1 || company.billingSlot && workspaces.items.length > 0) ?
        <details className="workspace-picker">
          <summary className="workspace-card">
            <span className="workspace-icon"><Building2 size={18} /></span><span><strong>{company.name}</strong><small>Switch workspace</small></span><ChevronDown size={15} className="workspace-chevron" />
          </summary>
          <div className="workspace-picker-items">
            {workspaces.items.map(({ id, name }) => <a className="nav-link" href={workspaceHref(id)} key={id} aria-current={id === company.id ? 'true' : undefined}>{name}</a>)}
            {workspaces.canCreate && <button type="button" className="nav-link" onClick={addWorkspace}><Plus size={16} /> Add workspace</button>}
            {!native && <a className="nav-link" href="#workspaces" onClick={close}>Manage workspaces</a>}
          </div>
        </details> :
        <a className="workspace-card" href={native || company.demo ? '#settings' : '#workspaces'} onClick={close}>
          <span className="workspace-icon"><Building2 size={18} /></span><span><strong>{company.name}</strong><small>{company.demo ? 'Demo workspace' : 'Company workspace'}</small></span><ChevronRight size={15} className="workspace-chevron" />
        </a>}
      <nav aria-label="Workspace navigation">
        <p>Workspace</p>
        <Navigation items={['overview', 'transactions', 'analytics', 'runway']} {...{ route, allowed, features, tourRoute, selectTourRoute }} onNavigate={close} />
        <p>Management</p>
        <Navigation items={native || company.demo ? ['reports', 'alerts', 'settings'] : ['reports', 'alerts', 'workspaces', 'settings']}
          {...{ route, allowed, features, tourRoute, selectTourRoute }} onNavigate={close} />
      </nav>
      {company.demo && <div className="feedback">
        <div className="demo-tip"><span className="demo-tip-icon"><Sparkles size={16} /></span><strong>Make it yours</strong><p>Create a workspace to track your company’s finances.</p><a href="#register" onClick={() => setMobile(false)}>Create workspace <ArrowUpRight size={14} /></a></div>
      </div>}
    </aside>
  </>;
}

function Header({ route, pageLabel, user, company, count, logout, mobile, setMobile, showAlerts, menuTrigger, fiscalControl, openTour, showTour }) {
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
    <div className="breadcrumb"><button ref={menuTrigger} type="button" className="icon-button mobile-menu" aria-label="Open navigation" aria-controls="workspace-sidebar" aria-expanded={mobile || showTour} disabled={showTour} onClick={() => setMobile(true)}><Menu size={23} /></button>
      {route === 'billing' ? <a href="#profile">Profile</a> : <a href="#overview">Workspace</a>}
      <ChevronRight size={14} /><strong>{pageLabel}</strong></div>
    <div className="top-actions">
      {fiscalControl}
      {showAlerts && <a href="#alerts" className="icon-button notification" aria-current={route === 'alerts' ? 'page' : undefined} aria-label={count ? `${count} active alerts` : 'Alerts'}><Bell size={20} />{count > 0 && <i />}</a>}
      <div className="profile-control">
        <a href="#profile" className="profile" aria-label={`Open profile for ${user.name}`} aria-current={route === 'profile' ? 'page' : undefined} onClick={close}><Avatar user={user} /><span className="profile-name"><strong>{user.name}</strong><small>{user.role === 'admin' ? 'Admin' : user.role === 'finance' ? 'Finance team' : 'Viewer'}</small></span></a>
        <details className="profile-menu" ref={menu}>
          <summary className="icon-button profile-menu-toggle" aria-label="Account options"><ChevronDown size={15} /></summary>
          <div className="profile-popover">
            <a href="#profile" onClick={close}><UserRound size={16} /> Profile</a>
            {!company.demo && <a href="#profile=billing" onClick={close}><CreditCard size={16} /> Plan and Billing</a>}
            <a href="#settings" onClick={close}><SettingsIcon size={16} /> Settings</a>
            {openTour && <button type="button" onClick={() => { close(); openTour(); }}><Sparkles size={16} /> Getting started</button>}
            {company.demo && <a href="#login" onClick={close}>Sign in to your workspace</a>}
            <button onClick={logout}><LogOut size={16} /> Sign out</button>
          </div>
        </details>
      </div>
    </div>
  </header>;
}

export default function Workspace({ route: requestedRoute, token, session, replace, logout, options, accountError, requestedPlan, clearTrial }) {
  const { user, company } = session;
  const [months, setMonths] = useState(12);
  const fiscalKey = `burnrate-fiscal-year:${user.id}:${company.id}`;
  const [selectedYear, setSelectedYear] = useState(() => {
    try { return Number(sessionStorage.getItem(fiscalKey)) || null; } catch { return null; }
  });
  const [mobile, setMobile] = useState(false);
  const drawer = useNavigationDrawer(mobile, setMobile);
  const [modal, setModal] = useState(null);
  const [tourIndex, setTourIndex] = useState(null);
  const tourReturnHash = useRef(null);
  const main = useRef(null);
  const [toast, setToast] = useState('');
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
  const workspaces = useData(isOwner && managed && (!native || subscription?.access) ? '/workspaces' : null, billingVersion);
  const [workspaceError, setWorkspaceError] = useState('');
  const [addingWorkspace, setAddingWorkspace] = useState(false);
  function addWorkspace() {
    setMobile(false);
    setWorkspaceError('');
    setModal({ kind: 'workspace' });
  }
  const [upgradeFeature, setUpgradeFeature] = useState(null);
  const existing = requestedPlan && billing && allowed && (!billing.manageable ||
    (subscription?.accessPlan === requestedPlan.plan && subscription?.cycle === requestedPlan.cycle));
  const accountPage = ['profile', 'billing', 'workspaces'].includes(requestedRoute);
  const pendingAccess = !accountPage && !requestedPlan && managed && !billing;
  const route = requestedPlan ? existing ? 'overview' : 'billing' :
    (!allowed && !accountPage && !pendingAccess) || (company.demo && requestedRoute === 'billing') ? 'profile' :
      Object.hasOwn(workspacePages, requestedRoute) && !(native && requestedRoute === 'workspaces') ? requestedRoute : 'overview';
  const pageLabel = !native && route === 'billing' && ['payments', 'checkout-return', 'cashfree-return'].includes(token)
    ? 'Payments' : workspacePages[route].label;
  const lockedRoute = allowed && growthPages.includes(route) && !features.growth;
  const showWorkspaceData = allowed && !lockedRoute && !['billing', 'profile', 'workspaces'].includes(route);
  const [version, changed] = useLedgerRefresh(showWorkspaceData);
  const day = businessDay(company);
  const currentYear = fiscalYearOf(day);
  const periodPage = ['overview', 'analytics', 'transactions', 'reports', 'runway', 'alerts'].includes(route);
  const validYear = Number.isInteger(selectedYear) && selectedYear >= 1899 && selectedYear <= currentYear;
  const fiscal = fiscalPeriod(day, periodPage && validYear ? selectedYear : currentYear);
  const trendMonths = route === 'overview' || route === 'runway' ? 12 : months;
  const stats = useData(showWorkspaceData ? `/analytics?months=${trendMonths}&fiscalYear=${fiscal.year}` : null, `${version}:${features.growth}`, { keepPreviousData: true });
  const fiscalStats = stats.data?.fiscalYear?.year === fiscal.year ? stats.data : null;
  const oldest = stats.data?.fiscalYear?.firstEntry;
  const firstYear = oldest ? Math.min(currentYear - 1, fiscalYearOf(new Date(oldest)), fiscal.year) : Math.min(currentYear - 1, fiscal.year);
  const selectFiscalYear = (year) => {
    setSelectedYear(year === currentYear ? null : year);
    try {
      if (year === currentYear) sessionStorage.removeItem(fiscalKey);
      else sessionStorage.setItem(fiscalKey, String(year));
    } catch { /* Browser storage is optional. */ }
  };
  const fiscalControl = showWorkspaceData && periodPage && <FiscalYearControl year={fiscal.year}
    {...{ currentYear, firstYear }} onChange={selectFiscalYear} />;
  const canEdit = allowed && user.role !== 'viewer';

  useEffect(() => {
    if (!existing) return;
    clearTrial();
    window.location.replace('#overview');
  }, [existing]);

  useEffect(() => {
    if (billingRequest.status === 401 || stats.status === 401) void logout();
  }, [billingRequest.status, stats.status]);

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

  const canOpenTour = !native && allowed && !company.demo && !requestedPlan;
  const showTour = canOpenTour && (tourIndex !== null || user.workspaceTourPending && route === 'overview');
  const tourRoute = showTour && tourIndex > 0 ? workspaceTourSteps[tourIndex].route : null;

  useEffect(() => {
    if (!tourRoute || tourRoute === route) return;
    const next = tourIndexForRoute(route);
    setTourIndex(next === -1 ? null : next);
    if (next === -1) tourReturnHash.current = null;
  }, [route, tourRoute]);

  function setTourLocation(hash) {
    if (window.location.hash === hash) return;
    window.history.replaceState(window.history.state, '', hash);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  }

  function goToTourStep(index) {
    tourReturnHash.current ??= window.location.hash;
    setTourIndex(index);
    setTourLocation(`#${workspaceTourSteps[index].route}`);
  }

  function closeTour(completed) {
    setTourIndex(null);
    if (tourReturnHash.current) setTourLocation(tourReturnHash.current);
    tourReturnHash.current = null;
    if (completed) replace((current) => current?.user.id === user.id
      ? { ...current, user: { ...current.user, workspaceTourPending: false } }
      : current);
    requestAnimationFrame(() => main.current?.focus({ preventScroll: true }));
  }

  const upgrade = lockedRoute && !showTour ? { name: workspacePages[route].label, plan: 'growth' } : upgradeFeature;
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
      const body = Object.fromEntries(new FormData(event.currentTarget));
      const data = await api('/workspaces', { method: 'POST', body });
      window.location.assign(workspaceHref(data.id));
    } catch (failure) {
      setWorkspaceError(failure.message);
      setAddingWorkspace(false);
      if (failure.code === 'WORKSPACE_LIMIT') refreshBilling();
    }
  }

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 3600);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    document.title = `${pageLabel} | BurnRate`;
  }, [pageLabel]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route]);
  useEffect(() => { setModal(null); setUpgradeFeature(null); setMobile(false); }, [requestedRoute, token]);
  const complete = (message) => { setModal(null); changed(); setToast(message); };
  const profile = <Profile session={session} billing={billing} billingError={billingRequest.error} workspacePaused={Boolean(billing && !allowed)} replace={replace} notice={setToast}
    googleEnabled={!native && options.googleEnabled} result={requestedRoute === 'profile' ? token : undefined} embedded={route === 'settings'} />;
  let content;
  if (pendingAccess) content = billingRequest.error ? <div className="panel panel-padding">
    <ErrorBox>{billingRequest.error}</ErrorBox>
    <button type="button" className="button secondary" onClick={refreshBilling}>Retry billing status</button>
  </div> : <Empty title="Loading workspace…" />;
  else if (route === 'billing' && native) content = billingRequest.error ? <div className="panel panel-padding"><ErrorBox>{billingRequest.error}</ErrorBox>
    <button type="button" className="button secondary" onClick={refreshBilling}>Retry</button></div> :
    billing ? <><PageTitle title="Plan and Billing" /><AccountTabs active="billing" />
      {!allowed && <p className="billing-callout" role="status">Workspace access is paused. Contact your workspace owner to check your access.</p>}
      <section className="panel panel-padding billing-panel"><h2>Workspace plan</h2><PlanDetails subscription={subscription} /></section>
    </> : <Empty title="Loading plan…" />;
  else if (route === 'billing') content = <SubscriptionPage billing={billing} loadError={billingRequest.error}
    outsidePlan={Boolean(subscription?.access && !included)} requested={requestedPlan} refresh={refreshBilling} token={token}
    replace={replace} suggestedPlan={!token && isPlanUpgrade(subscription?.accessPlan, requestedPlan?.plan) ? requestedPlan.plan : null} />;
  else if (route === 'workspaces') content = <WorkspaceList {...{ company, workspaces, billing, isOwner, allowed, addWorkspace }} refresh={refreshBilling} />;
  else if (lockedRoute) content = <div className="panel panel-padding"><Empty title={workspacePages[route].label}>Included with Growth and Team.</Empty></div>;
  else if (route === 'transactions') content = <Transactions key={`${token ?? 'ledger'}:${fiscal.year}`} token={token} company={company} version={version} retry={changed}
    canEdit={canEdit} open={setModal} multiCurrency={features.multiCurrency} activity={features.team} showUpgrade={showUpgrade} fiscal={fiscal} />;
  else if (route === 'reports') content = <Reports key={fiscal.year} company={company} version={version} passwordProtection={features.team} showUpgrade={showUpgrade} fiscal={fiscal} />;
  else if (route === 'settings') content = <Settings section={token} session={session} cash={fiscalStats?.cash} cashError={stats.error}
    replace={replace} refreshed={changed} notice={setToast} features={features} showUpgrade={showUpgrade} profile={profile} version={version} />;
  else if (route === 'profile') content = profile;
  else if (route === 'runway') content = <Runway stats={fiscalStats?.trend ? fiscalStats : null} statsError={stats.error}
    company={company} section={token} version={version} canEdit={canEdit} changed={changed} notice={setToast} year={fiscal.year} currentYear={currentYear} />;
  else if (route === 'overview') content = <Dashboard stats={features.growth && !fiscalStats?.trend ? null : fiscalStats}
    {...{ company, canEdit, features }} error={stats.error} retry={changed} refreshing={stats.loading}
    open={setModal} edit={(record) => setModal({ kind: 'entry', record })} />;
  else if (stats.error) content = <div className="panel panel-padding"><ErrorBox>{stats.error}</ErrorBox><button className="button secondary" onClick={changed}>Retry</button></div>;
  else if (!fiscalStats || (features.growth && !fiscalStats.trend)) content = <section className="panel panel-padding"><Empty title="Loading workspace…" /></section>;
  else {
    const props = { stats: fiscalStats, company, months, setMonths, features, refreshing: stats.loading };
    if (route === 'analytics') content = <Analytics {...props} version={version} section={token} />;
    else content = <Alerts {...props} historical={fiscal.year !== currentYear} />;
  }
  const count = fiscalStats?.fiscalYear.year === currentYear ? fiscalStats.alerts?.length ?? 0 : 0;
  return <div className="app-shell" data-workspace-tour={Boolean(tourRoute) || undefined}>
    <Sidebar {...{ company, route, mobile, setMobile, allowed, features, addWorkspace }} sidebarRef={drawer.sidebar} tourRoute={tourRoute}
      selectTourRoute={(key) => goToTourStep(tourIndexForRoute(key))} workspaces={subscription?.access ? workspaces.data : null} />
    <div className="workspace-main" inert={mobile}>
      <Header {...{ route, pageLabel, user, company, count, logout, mobile, setMobile, fiscalControl }} menuTrigger={drawer.trigger} showAlerts={allowed} showTour={showTour}
        openTour={canOpenTour && !showTour ? () => goToTourStep(0) : undefined} />
      <main className="content route-content" id="main-content" ref={main} tabIndex={-1} key={route}>
        <ErrorBox>{accountError}</ErrorBox>
        <div className="workspace-greeting">
          <span className="workspace-icon" aria-hidden="true"><Building2 size={21} /></span>
          <div>
            <p className="workspace-greeting-name">Hello{user.name && <>, <bdi>{user.name}</bdi></>}</p>
            <p className="workspace-greeting-company"><bdi>{company.name}</bdi></p>
          </div>
        </div>
        {route !== 'billing' && <SubscriptionBanner billing={billing} showProfileLink={!['profile', 'settings'].includes(route)} />}
        {content}
      </main>
    </div>
    {showTour && <WorkspaceTour index={tourIndex ?? 0} goToStep={goToTourStep} sidebarRef={drawer.sidebar} pending={user.workspaceTourPending} close={closeTour} />}
    {canEdit && modal?.kind === 'entry' && <EntryModal fiscal={fiscal} record={modal.record} company={company} multiCurrency={features.multiCurrency} close={() => setModal(null)} complete={complete} />}
    {canEdit && modal?.kind === 'import' && <ImportModal multiCurrency={features.multiCurrency} close={() => setModal(null)} complete={complete} />}
    {canEdit && modal?.kind === 'bank-account' && <BankAccountModal company={company} multiCurrency={features.multiCurrency} close={() => setModal(null)} complete={complete} />}
    {canEdit && modal?.kind === 'bank-import' && <BankImportModal Breakdown={TransactionBreakdown} company={company} multiCurrency={features.multiCurrency} initialAccount={modal.account} pending={modal.pending} close={() => setModal(null)} complete={complete} />}
    {modal?.kind === 'workspace' && <Modal title="Create workspace" description="Start a separate ledger, team, and set of workspace connections under the same subscription." close={() => { if (!addingWorkspace) setModal(null); }}>
      <form className="form-stack" onSubmit={createWorkspace}>
        <label>Workspace name<input name="name" autoComplete="organization" maxLength={80} required /></label>
        {!native && <div className="form-row">
          <label>Base currency<select name="currency" defaultValue={company.currency}>{currencies.map((currency) => <option key={currency} value={currency}>{currencyOptionLabel(currency)}</option>)}</select></label>
          <label>Time zone<select name="timeZone" defaultValue={company.timeZone}>
            <option value="UTC">UTC</option><option value="Asia/Kolkata">India Standard Time</option>
          </select></label>
        </div>}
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
