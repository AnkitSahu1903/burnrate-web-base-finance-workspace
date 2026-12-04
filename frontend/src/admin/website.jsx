import { useEffect, useState } from 'react';
import { CalendarClock, Eye, History, Image, LockKeyhole, Save } from 'lucide-react';
import { mergeCms } from '../../../shared/cms.js';
import { api, useData } from '../api.js';
import { ErrorBox, Modal, PageTitle } from '../ui.jsx';
import { AssetLibrary } from './cms-editors.jsx';
import WebsiteBoard from './website-board.jsx';
import { adminPath, date, PageBody, time, useAdminPage } from './common.jsx';

function PublishModal({ revision, action, preview, cancel, done }) {
  const [scheduled, setScheduled] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function sample() {
    setError('');
    try {
      const fields = await api('/admin/website/preview-auth');
      setPassword(fields.password);
      setCode(fields.code);
    } catch (failure) { setError(failure.message); }
  }
  async function publish(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await api('/admin/website/publish', { method: 'POST', body: {
        revision, password, code, reason, ...(action.restoreVersion !== undefined && { restoreVersion: action.restoreVersion }),
        ...(scheduled && { publishAt: new Date(scheduled).toISOString() }), ...(action.cancelSchedule && { cancelSchedule: true }),
      } });
      done(action.cancelSchedule ? 'Scheduled publication cancelled.' : result.scheduledAt ?
        `Publication scheduled for ${time(result.scheduledAt)}.` : `Website version ${result.version} is live.`);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <Modal title={action.title} description="Confirm your password and a fresh authenticator code to change the live website and new checkout quotes."
    close={() => { if (!busy) cancel(); }} className="ops-modal">
    <form className="ops-form" onSubmit={publish}>
      {preview && <button className="button secondary" type="button" onClick={sample}>Fill local preview credentials</button>}
      <label>Password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
      <label>Authenticator code<input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
        value={code} onChange={(event) => setCode(event.target.value)} required /></label>
      {action.schedule && <label>Publish on<input type="datetime-local" value={scheduled} onChange={(event) => setScheduled(event.target.value)} required /></label>}
      <label>Publishing reason<textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} minLength={4} maxLength={480} required /></label>
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="ops-form-actions"><button type="button" className="button secondary" onClick={cancel} disabled={busy}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy}><LockKeyhole size={16} />{busy ? 'Publishing…' : action.cancelSchedule ? 'Verify and cancel' : action.schedule ? 'Verify and schedule' : 'Verify and publish'}</button></div>
    </form>
  </Modal>;
}

function VersionChanges({ version, close }) {
  const { data, loading, error } = useData(`/admin/website/versions/${version}`);
  return <Modal title={`Version ${version} changes`} description="Compare the changes with the previously published version."
    close={close} className="ops-modal ops-version-modal">
    {loading && <p role="status">Loading changes…</p>}
    {error && <ErrorBox>{error}</ErrorBox>}
    {data && <div className="site-editor-releases">{!data.items.length ? <p>No changes in this version.</p> : data.items.map((change) =>
      <details key={change.label}><summary>{change.label}</summary>
        <div className="ops-form-grid"><div><strong>Before</strong><pre>{change.before ?? '—'}</pre></div>
          <div><strong>Published</strong><pre>{change.after ?? '—'}</pre></div></div>
      </details>)}</div>}
  </Modal>;
}

const modes = {
  pages: { title: 'Page management', caption: 'Edit page copy, publishing schedules, and sharing metadata.', path: '/' },
  home: { title: 'Homepage management', caption: 'Edit the homepage and adjust its sections.', path: '/' },
  branding: { title: 'Appearance & branding', caption: 'Manage the public brand, typography, colours, and media.', path: '/' },
  navigation: { title: 'Navigation management', caption: 'Manage public header, mobile, and footer links.', path: '/' },
  products: { title: 'Products & features', caption: 'Manage visible product information and plan associations.', path: '/features' },
  pricing: { title: 'Pricing & subscriptions', caption: 'Manage the approved package prices and review customer subscriptions.', path: '/pricing' },
  contact: { title: 'Contact forms & leads', caption: 'Configure the contact form and how enquiries reach your team.', path: '/contact' },
  announcements: { title: 'Announcements & popups', caption: 'Create scheduled notices and connect offers to active promo codes.', path: '/' },
  legal: { title: 'Legal & compliance', caption: 'Publish approved policy text and record version-specific acceptance.', path: '/' },
  technical: { title: 'Website technical controls', caption: 'Manage availability, redirects, and approved public settings.', path: '/' },
};

function snapshot(data) {
  const value = data.draft ?? data.live;
  return value.cms.design ? value : { ...value, cms: mergeCms(value.cms) };
}

function WebsiteEditor({ data, staff, page, mode, settings }) {
  const [draft, setDraft] = useState(() => snapshot(data));
  const assets = useAdminPage('/admin/website/assets');
  const [dialog, setDialog] = useState('');
  const [viewVersion, setViewVersion] = useState(null);
  const [publish, setPublish] = useState(null);
  const [error, setError] = useState('');
  const [savingRevision, setSavingRevision] = useState(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(snapshot(data));
  const busy = savingRevision === data.revision;
  useEffect(() => { setDraft(snapshot(data)); }, [data]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event) => { event.preventDefault(); event.returnValue = ''; };
    const protect = (event) => {
      const link = event.target.closest('a');
      const href = link?.getAttribute('href');
      if (!href || link.target === '_blank' || !(href === '/admin' || href.startsWith('/admin#'))) return;
      if (!window.confirm('Leave the editor and discard unsaved changes?')) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    document.addEventListener('click', protect, true);
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', protect, true); };
  }, [dirty]);

  async function save() {
    setSavingRevision(data.revision);
    setError('');
    try {
      await api('/admin/website/draft', { method: 'POST', body: { revision: data.revision, draft, reason: 'Saved website canvas edits' } });
      page.completed('Draft saved. Publish it when you are ready.');
    } catch (failure) {
      setError(failure.message);
      setSavingRevision(null);
    }
  }

  const library = assets.data ?? [];
  return <>
    <div className="site-editor-release-bar ops-website-status panel">
      <div className="ops-website-live"><strong>{dirty ? 'Unsaved changes' : data.draft ? 'Draft saved' : 'Live website'}</strong>
        <small>{data.scheduled ? `Scheduled for ${time(data.scheduled.at)}` : `Live version ${data.version}${data.publishedAt ? ` · ${date(data.publishedAt)}` : ''}`}</small></div>
      <div className="ops-row-actions">
        <button className="button secondary" type="button" onClick={() => setDialog('media')}><Image size={16} />Media</button>
        <button className="button secondary" type="button" onClick={() => setDialog('history')}><History size={16} />Versions</button>
        <button className="button secondary" type="button" disabled={!dirty || busy} onClick={save}><Save size={16} />{busy ? 'Saving…' : 'Save draft'}</button>
        <button className="button primary" type="button" disabled={!data.draft || dirty || busy || Boolean(data.scheduled)}
          onClick={() => setPublish({ title: 'Publish website draft' })}><LockKeyhole size={16} />Publish</button>
      </div>
    </div>
    {(error || page.error) && <div className="ops-row-actions">
      {error && <ErrorBox>{error}</ErrorBox>}
      <button type="button" className="button secondary" onClick={() => {
        if (!dirty || window.confirm('Discard unsaved changes and reload the latest draft?')) {
          setError(''); setSavingRevision(null); page.refresh();
        }
      }}>Reload draft</button>
    </div>}
    <div className="site-editor-viewport" inert={busy ? '' : undefined} aria-busy={busy}>
      <WebsiteBoard draft={draft} setDraft={setDraft} mode={mode} initialPath={settings.path} assets={library} />
    </div>
    {dialog === 'media' && <Modal title="Media library" close={() => setDialog('')} className="ops-modal">
      <AssetLibrary items={library} refresh={assets.refresh} />
    </Modal>}
    {dialog === 'history' && <Modal title="Publishing and versions" close={() => setDialog('')} className="ops-modal ops-version-modal">
      <div className="site-editor-releases">
        <div className="ops-row-actions">
          {data.scheduled ? <button className="button secondary" type="button" onClick={() => {
            setDialog(''); setPublish({ title: 'Cancel scheduled publication', cancelSchedule: true });
          }}>Cancel schedule</button> : <button className="button secondary" type="button" disabled={!data.draft || dirty}
            onClick={() => { setDialog(''); setPublish({ title: 'Schedule publication', schedule: true }); }}><CalendarClock size={16} />Schedule</button>}
        </div>
        {[...data.history, { version: 0, actor: 'BurnRate', reason: 'Original website' }].map((item) => <article key={item.version}>
          <div><strong>Version {item.version}{item.version === data.version ? ' · Live' : ''}</strong>
            <p className="muted">{item.reason}{item.at && ` · ${date(item.at)}`}</p></div>
          <div className="ops-row-actions">
            {item.version > 0 && <button type="button" className="button secondary" onClick={() => { setDialog(''); setViewVersion(item.version); }}>View changes</button>}
            <button type="button" className="button secondary" disabled={item.version === data.version || dirty} onClick={() => {
              setDialog(''); setPublish({ title: `Restore version ${item.version}`, restoreVersion: item.version });
            }}>Restore</button>
          </div>
        </article>)}
      </div>
    </Modal>}
    {viewVersion && <VersionChanges version={viewVersion} close={() => setViewVersion(null)} />}
    {publish && <PublishModal action={publish} revision={data.revision} preview={staff.preview && staff.email === 'preview.superadmin@burnrate.invalid'}
      cancel={() => setPublish(null)} done={(message) => { setPublish(null); page.completed(message); }} />}
  </>;
}

export function WebsiteEditorPage({ staff, mode = 'pages' }) {
  const page = useAdminPage('/admin/website');
  const settings = modes[mode];
  return <>
    <PageTitle title={settings.title} description={settings.caption}>
      {mode === 'pricing' && <a className="button secondary" href={adminPath('subscriptions')}>Subscriptions</a>}
      {mode === 'contact' && <a className="button secondary" href={adminPath('leads')}>Enquiry inbox</a>}
      {mode === 'technical' && <><a className="button secondary" href={adminPath('settings')}>Feature flags</a><a className="button secondary" href={adminPath('health')}>Service health</a></>}
      <a href={settings.path} target="_blank" rel="noreferrer" className="button secondary"><Eye size={16} />Live website</a>
    </PageTitle>
    <PageBody page={page}>{(data) => <WebsiteEditor data={data} staff={staff} page={page} mode={mode} settings={settings} />}</PageBody>
  </>;
}
