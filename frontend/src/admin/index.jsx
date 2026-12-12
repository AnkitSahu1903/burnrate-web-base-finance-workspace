import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Activity, ArrowLeft, ArrowRight, Bell, ChevronDown, ChevronRight, CircleAlert, CreditCard, Eye, EyeOff, FileText, Globe2, House, LayoutDashboard, Link2, LockKeyhole, LogOut, Mail, Megaphone, Menu, Package, PanelLeftClose, PanelLeftOpen, Palette, ReceiptText, Search, ScrollText, Settings2, ShieldCheck, Tags, UserRoundPlus, Users, X } from 'lucide-react';
import { api } from '../api.js';
import { Avatar, Brand, ErrorBox, Modal, useNavigationDrawer } from '../ui.jsx';
import { AdminLink, adminPath, Wait } from './common.jsx';
import { AdminDataProvider, useAdminData } from './data.jsx';
import Overview from './overview.jsx';
import { Directory, WorkspaceDetails } from './customers.jsx';
import { NewPromotion, Promotions } from './promotions.jsx';
import { ActivityPage, Audit, Billing, IncidentDetails, PaymentDetails, ServiceHealth, Settings } from './operations.jsx';
import { describeIncident } from './incidents.js';
import { InviteEnrollment, StaffAccess, StaffProfile, staffPhotoUrl, staffRole } from './staff.jsx';
import { Leads, Subscriptions, WebsiteAnalytics } from './business.jsx';
import { AdminSecurity } from './security.jsx';
import { LoginArtwork } from './login-art.jsx';
import './admin.css';

const WebsiteEditorPage = lazy(() => import('./website.jsx'));

const groups = [
  { label: 'Operations', items: [
    { key: 'customers', label: 'Users & workspaces', Icon: Users, permission: 'directory' },
    { key: 'subscriptions', label: 'Subscriptions', Icon: CreditCard, permission: 'billing' },
    { key: 'billing', label: 'Payments', Icon: ReceiptText, permission: 'billing' },
    { key: 'leads', label: 'Enquiry inbox', Icon: Mail, permission: 'leads' },
    { key: 'health', label: 'Service health', Icon: CircleAlert, permission: 'incidents' },
    { key: 'activity', label: 'Product activity', Icon: Activity, permission: 'activity' },
  ] },
  { label: 'Website', items: [
    { key: 'website', mode: 'pages', label: 'Pages', Icon: FileText, permission: 'website' },
    { key: 'homepage', mode: 'home', label: 'Homepage', Icon: House, permission: 'website' },
    { key: 'branding', mode: 'branding', label: 'Appearance & branding', Icon: Palette, permission: 'website' },
    { key: 'navigation', mode: 'navigation', label: 'Navigation', Icon: Link2, permission: 'website' },
    { key: 'products', mode: 'products', label: 'Products & features', Icon: Package, permission: 'website' },
  ] },
  { label: 'Business', items: [
    { key: 'pricing', mode: 'pricing', label: 'Pricing & subscriptions', Icon: CreditCard, permission: 'website' },
    { key: 'promotions', label: 'Promotions & discounts', Icon: Tags, permission: 'promotions' },
    { key: 'contact', mode: 'contact', label: 'Contact forms & leads', Icon: Mail, permission: 'website' },
    { key: 'announcements', mode: 'announcements', label: 'Announcements & popups', Icon: Megaphone, permission: 'website' },
  ] },
  { label: 'Analytics & compliance', items: [
    { key: 'analytics', label: 'Website analytics', Icon: Activity, permission: 'website-analytics' },
    { key: 'legal', mode: 'legal', label: 'Legal & compliance', Icon: ShieldCheck, permission: 'website' },
  ] },
  { label: 'Administration', items: [
    { key: 'technical', mode: 'technical', label: 'Technical controls', Icon: Settings2, permission: 'website' },
    { key: 'security', label: 'Admin security', Icon: LockKeyhole, permission: 'security' },
    { key: 'invitations', label: 'Invitations', Icon: UserRoundPlus, permission: 'invitations' },
    { key: 'audit', label: 'Audit log', Icon: ScrollText, permission: 'audit' },
    { key: 'settings', label: 'Feature flags', Icon: Settings2, permission: 'settings' },
  ] },
];
const dashboard = { key: 'overview', label: 'Dashboard', Icon: LayoutDashboard };

function ModuleLink({ item: { key, label, Icon, mode }, active, onClick }) {
  return <AdminLink className={`nav-link${active ? ' active' : ''}`} to={key} request={mode ? '/admin/website' : undefined}
    aria-current={active ? 'page' : undefined} onClick={onClick}>
    <Icon size={17} strokeWidth={1.7} aria-hidden="true" />{label}
  </AdminLink>;
}

function NavigationSearch({ items, close, returnFocusRef }) {
  const [query, setQuery] = useState('');
  const searchInput = useRef(null);
  const words = query.trim().toLowerCase().split(/\s+/);
  const results = items.filter(({ key, label }) => words.every((word) => `${label} ${key}`.toLowerCase().includes(word)));
  return <Modal title="Find an admin module" close={close} initialFocusRef={searchInput} returnFocusRef={returnFocusRef} className="ops-search-modal">
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!results.length) return;
      window.location.assign(adminPath(results[0].key));
      close();
    }}>
      <label className="ops-search"><Search size={17} aria-hidden="true" />
        <input type="search" aria-label="Search admin modules" ref={searchInput} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search modules" />
      </label>
    </form>
    <p className="sr-only" role="status">{results.length} {results.length === 1 ? 'module matches' : 'modules match'}</p>
    <section className="ops-search-results" aria-label="Matching modules">{results.length ? results.map((item) => <ModuleLink key={item.key} item={item} onClick={close} />) : <p>No matching modules</p>}</section>
  </Modal>;
}

function Notifications({ close, staff, returnFocusRef }) {
  const { data, loading, error } = useAdminData('/admin/overview?days=7&plan=');
  const allowed = (permission) => staff.permissions.includes(permission);
  const unread = allowed('leads') ? data?.siteMetrics?.unread : 0;
  const scheduled = allowed('website') && data?.siteMetrics?.scheduled;
  const alerts = allowed('incidents') ? data?.alerts ?? [] : [];
  return <Modal title="Operations notifications" close={close} returnFocusRef={returnFocusRef} className="ops-search-modal">
    {loading && <p role="status">Loading notifications…</p>}{error && <ErrorBox>{error}</ErrorBox>}
    {data && <section className="ops-search-results" aria-label="Notifications">
      {!!unread && <ModuleLink item={{ key: 'leads?state=new', label: `${unread} unread ${unread === 1 ? 'enquiry' : 'enquiries'}`, Icon: Mail }} onClick={close} />}
      {scheduled && <ModuleLink item={{ key: 'website', label: 'Website publication scheduled', Icon: FileText }} onClick={close} />}
      {alerts.map((item) => <ModuleLink key={item._id} item={{ key: `health/${item._id}`, label: describeIncident(item).headline, Icon: CircleAlert }} onClick={close} />)}
      {!unread && !scheduled && !alerts.length && <p>No notifications requiring attention.</p>}
    </section>}
  </Modal>;
}

function readSection() {
  const [path, search] = window.location.hash.slice(1).split('?');
  const [section = 'overview', first, second] = (path || 'overview').split('/');
  return { section: section === 'staff' ? 'invitations' : section, first, second, query: new URLSearchParams(search), key: window.location.hash };
}

function Login({ preview, disabled, onLogin, initialError, singleMaster }) {
  const [error, setError] = useState(initialError ?? '');
  const [busy, setBusy] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const pending = useRef(false);
  const [role, setRole] = useState('superadmin');
  const [verification, setVerification] = useState(null);
  async function signIn(path, body) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api(path, { method: 'POST', body });
      if (result.verification) setVerification(result);
      else onLogin(result);
    } catch (failure) {
      setError(failure.message);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const endpoint = verification ? `/admin/mfa/${verification.verification}` : '/admin/session';
    void signIn(endpoint, fields);
  }
  return <section className="ops-login" aria-label="BurnRate Admin">
    <LoginArtwork />
    <main className="ops-login-main">
      <section className="ops-login-form" aria-labelledby="ops-sign-in">
        <header>
          <p className="ops-sign-in-context"><ShieldCheck size={17} aria-hidden="true" /> Staff portal</p>
          <h1 id="ops-sign-in">{verification ? 'Verify your identity' : 'Admin sign-in'}</h1>
          <p>{verification?.verification === 'email' ? 'Enter the code sent to your admin email address.' :
            verification ? 'Enter a code from your authenticator app.' : 'Enter your admin email address and password.'}</p>
        </header>
        {error && <ErrorBox>{error}</ErrorBox>}
        {!disabled && <form key={verification?.verification ?? 'password'} className="ops-form ops-sign-in-fields" onSubmit={submit} aria-busy={busy}>
          {verification ? <>
            {verification.setupKey && <>
              <p>Add BurnRate Admin to your authenticator app using this setup key.</p>
              <label>Authenticator setup key<input readOnly value={verification.setupKey} /></label>
            </>}
            <label>Verification code<input type="text" name="code" inputMode="numeric" autoComplete="one-time-code"
              minLength={6} maxLength={verification.verification === 'email' ? 10 : 6} pattern="[0-9]{6,10}" required /></label>
          </> : <>
          <label>Email address<input type="email" name="email" autoComplete="username" required /></label>
          <section className="ops-password-field">
            <label>Password<input type={showPassword ? 'text' : 'password'} name="password" autoComplete="current-password" required /></label>
            <Button label={showPassword ? 'Hide password' : 'Show password'} isIconOnly variant="ghost"
              className="ops-password-toggle" icon={showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              onClick={() => setShowPassword((visible) => !visible)} />
          </section>
          </>}
          <Button variant="primary" width="100%" size="lg" type="submit" isLoading={busy}
            label={busy ? 'Checking…' : verification ? 'Verify code' : 'Sign in'} endContent={<ArrowRight size={17} aria-hidden="true" />} />
          {verification && <button type="button" className="ops-inline-link" disabled={busy}
            onClick={() => { setVerification(null); setShowPassword(false); setError(''); }}>Restart sign-in</button>}
        </form>}
        {preview && <section className="ops-preview-login" aria-label="Local preview">
          <label htmlFor="ops-preview-role">Preview role</label><select id="ops-preview-role" value={role} disabled={busy} onChange={(event) => setRole(event.target.value)}>
            <option value="superadmin">Master Super Admin</option>{!singleMaster && <><option value="administrator">Administrator</option><option value="reviewer">Release reviewer</option><option value="support">Support</option><option value="billing">Billing</option><option value="engineering">Engineering</option></>}
          </select>
          <Button label="Open local preview" isDisabled={busy} onClick={() => signIn('/admin/preview-session', { role })} />
        </section>}
        <a className="ops-inline-link ops-login-back" href="/"><ArrowLeft size={16} aria-hidden="true" /> Back to BurnRate</a>
      </section>
    </main>
  </section>;
}

function Content({ route, staff, navigation, updateStaff }) {
  const { section, first, second, query } = route;
  const selected = navigation.find(({ key }) => key === section);
  if (selected?.mode) return <Suspense fallback={<Wait message="Opening website editor…" />}><WebsiteEditorPage staff={staff} mode={selected.mode} /></Suspense>;
  if (section !== 'profile' && !selected) return <div className="panel ops-panel ops-missing"><h1>Page unavailable</h1><a className="button secondary" href={adminPath()}>Back to overview</a></div>;
  switch (section) {
    case 'customers': return first ? <WorkspaceDetails id={first} staff={staff} /> : <Directory staff={staff} view={query.get('view')} />;
    case 'activity': return <ActivityPage staff={staff} />;
    case 'promotions': return first ? <NewPromotion id={first === 'new' ? null : first} /> : <Promotions />;
    case 'billing': return first && second ? <PaymentDetails kind={first} id={second} staff={staff} query={query} /> : <Billing query={query} />;
    case 'health': return first ? <IncidentDetails id={first} /> : <ServiceHealth initialState={query.get('state') ?? ''} key={route.key} />;
    case 'invitations': return <StaffAccess />;
    case 'leads': return <Leads id={first} query={query} staff={staff} />;
    case 'analytics': return <WebsiteAnalytics days={query.get('days')} />;
    case 'subscriptions': return <Subscriptions id={first} staff={staff} query={query} />;
    case 'security': return <AdminSecurity staff={staff} />;
    case 'profile': return <StaffProfile staff={staff} updateStaff={updateStaff} />;
    case 'settings': return <Settings staff={staff} />;
    case 'audit': return <Audit />;
    default: return <Overview staff={staff} />;
  }
}

export default function AdminApp() {
  const [staff, setStaff] = useState(null);
  const [options, setOptions] = useState(null);
  const [route, setRoute] = useState(readSection);
  const [menu, setMenu] = useState(false);
  const drawer = useNavigationDrawer(menu, setMenu);
  const [collapsed, setCollapsed] = useState(false);
  const [expanded, setExpanded] = useState(null);
  const searchTrigger = useRef(null);
  const notificationsTrigger = useRef(null);
  const [dialog, setDialog] = useState('');
  const [error, setError] = useState('');
  const signedIn = Boolean(staff);
  useEffect(() => {
    if (!signedIn || menu) return;
    const openSearch = (event) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.shiftKey ||
          !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      setDialog((open) => open === 'notifications' ? open : 'search');
    };
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, [signedIn, menu]);
  useEffect(() => {
    document.title = 'BurnRate Admin';
    const update = () => { setRoute(readSection()); setMenu(false); window.scrollTo(0, 0); };
    const expired = () => {
      setDialog('');
      setMenu(false);
      setError('Your admin session expired. Sign in to continue.');
      setStaff(null);
    };
    window.addEventListener('hashchange', update);
    window.addEventListener('burnrate-staff-expired', expired);
    async function boot() {
      try {
        const [result, session] = await Promise.all([
          api('/admin/options'),
          api('/admin/session').catch((failure) => { if (![401, 404].includes(failure.status)) throw failure; return null; }),
        ]);
        setStaff(session && { ...session, preview: result.preview });
        setOptions(result);
      } catch (failure) {
        setOptions({ disabled: true });
        setError(failure.status === 404 ? 'The admin portal is unavailable on this environment.' : failure.message);
      }
    }
    void boot();
    return () => { window.removeEventListener('hashchange', update); window.removeEventListener('burnrate-staff-expired', expired); };
  }, []);
  async function logout() {
    try {
      await api('/admin/logout', { method: 'POST' });
      setError('');
      setDialog('');
      setMenu(false);
      setStaff(null);
      window.history.replaceState(null, '', adminPath());
      setRoute(readSection());
    } catch (failure) {
      setError(failure.message);
    }
  }
  if (options && !options.disabled && route.section === 'invite') return <InviteEnrollment key={route.first} token={route.first} />;
  if (!options) return <main className="app-loading"><Brand /><Wait message="Opening BurnRate Admin…" /></main>;
  if (!staff) return <Login preview={options.preview} disabled={options.disabled} onLogin={(session) => { setError(''); setStaff({ ...session, preview: options.preview }); }} initialError={error} singleMaster={options.singleMaster} />;
  const visible = ({ permission }) => !permission || staff.permissions.includes(permission);
  const sideGroups = groups.map(({ label, items }) => ({ label, items: items.filter(visible) })).filter(({ items }) => items.length);
  const navigation = [dashboard, ...sideGroups.flatMap(({ items }) => items)];
  const active = navigation.find(({ key }) => route.section === key);
  const activeGroup = sideGroups.find(({ items }) => items.includes(active))?.label;
  const openGroup = expanded?.route === route ? expanded.label : activeGroup;
  const closeMenu = () => setMenu(false);
  return <AdminDataProvider key={staff.email}><section className={`app-shell ops-shell ${collapsed ? 'ops-sidebar-collapsed' : ''}`} aria-label="BurnRate Admin">
    {menu && <button className="mobile-overlay" aria-label="Close navigation" tabIndex={-1} type="button" onClick={closeMenu} />}
    <aside id="admin-sidebar" ref={drawer.sidebar} className={`sidebar ops-sidebar ${menu ? 'sidebar-open' : ''}`}>
      <header className="side-head"><a href={adminPath()} onClick={closeMenu} aria-label="BurnRate admin dashboard"><Brand /></a>
        <button type="button" className="icon-button ops-mobile-toggle" onClick={closeMenu} aria-label="Close navigation" data-close-navigation><X size={20} /></button>
      </header>
      {staff.preview && <p className="ops-preview-indicator">Local preview</p>}
      <nav aria-label="Admin navigation">
        <ModuleLink item={dashboard} active={active === dashboard} onClick={closeMenu} />
        {sideGroups.map(({ label, items }, index) => {
          const open = openGroup === label;
          return <section className="ops-nav-group" key={label}>
            <button type="button" className="ops-group-toggle" aria-expanded={open} aria-controls={`ops-nav-${index}`}
              data-current={activeGroup === label} onClick={() => setExpanded({ route, label: open ? null : label })}>
              {label}<ChevronDown size={16} aria-hidden="true" />
            </button>
            <ul id={`ops-nav-${index}`} className="ops-nav-items" hidden={!open}>
              {items.map((item) => <li key={item.key}><ModuleLink item={item} active={active === item} onClick={closeMenu} /></li>)}
            </ul>
          </section>;
        })}
      </nav>
      <footer className="ops-sidebar-footer">
        <button type="button" className="nav-link" onClick={logout}><LogOut size={17} aria-hidden="true" />Sign out</button>
      </footer>
    </aside>
    <section className="workspace-main" inert={menu}>
      <header className="topbar ops-topbar"><nav className="breadcrumb" aria-label="Current location">
        <button ref={drawer.trigger} type="button" className="icon-button ops-mobile-toggle" onClick={() => setMenu(true)} aria-label="Open navigation" aria-controls="admin-sidebar" aria-expanded={menu}><Menu size={20} /></button>
        <button type="button" className="icon-button ops-desktop-toggle" onClick={() => setCollapsed(!collapsed)} aria-controls="admin-sidebar" aria-expanded={!collapsed} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</button>
        <a href={adminPath()}>Admin portal</a><ChevronRight size={15} aria-hidden="true" /><strong>{route.section === 'profile' ? 'My profile' : active?.label ?? 'Unavailable'}</strong>
      </nav>
      <section className="ops-top-actions" aria-label="Admin tools">
        <Button ref={searchTrigger} className="ops-top-search" label="Search admin modules" aria-label="Search admin modules" aria-keyshortcuts="Control+K Meta+K"
          icon={<Search size={17} aria-hidden="true" />} onClick={() => setDialog('search')}><b className="ops-search-label">Search</b></Button>
        <a className="icon-button" href="/" target="_blank" rel="noreferrer" aria-label="Open public website" title="Open public website"><Globe2 size={18} /></a>
        <button ref={notificationsTrigger} type="button" className="icon-button" onClick={() => setDialog('notifications')} aria-label="Notifications"><Bell size={18} /></button>
        <a className="ops-staff" href={adminPath('profile')} aria-label="Open profile">
          <Avatar user={staff} src={staffPhotoUrl(staff)} /><b className="ops-staff-name"><strong>{staff.name}</strong><small>{staffRole(staff.role)}</small></b></a>
      </section></header>
      <main className="content ops-content" key={route.key}>
        {error && <ErrorBox>{error}</ErrorBox>}
        <Content route={route} staff={staff} navigation={navigation} updateStaff={setStaff} />
      </main>
    </section>
    {dialog === 'search' && <NavigationSearch returnFocusRef={searchTrigger} items={navigation} close={() => setDialog('')} />}
    {dialog === 'notifications' && <Notifications returnFocusRef={notificationsTrigger} staff={staff} close={() => setDialog('')} />}
  </section></AdminDataProvider>;
}
