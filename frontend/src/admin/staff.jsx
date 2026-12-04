import { useEffect, useState } from 'react';
import { ImagePlus, MailPlus, ShieldCheck } from 'lucide-react';
import { api } from '../api.js';
import { preparePhoto } from '../profile-photo.js';
import { Avatar, ErrorBox, Modal, PageTitle } from '../ui.jsx';
import { adminPath, date, PageBody, Panel, State, Success, Table, titleCase, useAdminPage, Wait } from './common.jsx';
import { LoginArtwork } from './login-art.jsx';

export const staffRole = (value) => value === 'superadmin' ? 'Super admin' : titleCase(value);
export const staffPhotoUrl = (staff) => staff.photoUpdatedAt ? `/api/admin/profile/photo?v=${encodeURIComponent(staff.photoUpdatedAt)}` : null;

export function StaffProfile({ staff, updateStaff }) {
  const [name, setName] = useState(staff.name);
  const [photo, setPhoto] = useState(undefined);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  async function choose(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setReading(true);
    setError('');
    setMessage('');
    try { setPhoto(await preparePhoto(file)); } catch (failure) { setError(failure.message); }
    finally { setReading(false); }
  }
  async function save(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const saved = await api('/admin/profile', { method: 'PATCH', body: { name, photo } });
      updateStaff({ ...staff, ...saved });
      setName(saved.name);
      setPhoto(undefined);
      setMessage('Profile updated.');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  const hasChanges = name.trim() !== staff.name || photo !== undefined;
  return <>
    <PageTitle title="My profile" description="Update how your name and photo appear in BurnRate Admin." />
    <Success>{message}</Success>
    {error && <ErrorBox>{error}</ErrorBox>}
    <div className="ops-detail-grid">
      <Panel title="Edit profile" subtitle="Your photo and display name appear alongside your account activity.">
        <form className="ops-form ops-panel-form ops-profile-form" onSubmit={save}>
          <div className="ops-photo-row"><Avatar user={{ ...staff, name }} src={photo === undefined ? staffPhotoUrl(staff) : photo} large />
            <div><label className="button secondary ops-upload"><ImagePlus size={16} />{reading ? 'Preparing image…' : 'Change photo'}
              <input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" aria-label="Change profile photo" disabled={reading || busy} onChange={choose} /></label>
              <small>JPG, PNG, or WebP up to 10 MB</small>
              {(photo || (photo === undefined && staff.photoUpdatedAt)) && <button className="ops-inline-link ops-remove-photo" type="button" onClick={() => setPhoto(null)}>Remove photo</button>}
            </div></div>
          <label>Display name<input autoComplete="name" value={name} maxLength={80} required onChange={(event) => { setName(event.target.value); setMessage(''); }} /></label>
          <div className="ops-form-actions"><button className="button primary" disabled={!hasChanges || busy || reading} type="submit">{busy ? 'Saving…' : 'Save profile'}</button></div>
        </form>
      </Panel>
      <Panel title="Portal access"><dl className="ops-details"><dt>Role</dt><dd>{staffRole(staff.role)}</dd><dt>Access</dt><dd>By invitation</dd></dl>
        <div className="ops-panel-actions"><a href={adminPath()} className="button secondary">Admin overview</a></div>
      </Panel>
    </div>
  </>;
}

export function StaffAccess() {
  const page = useAdminPage('/admin/staff');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [revoking, setRevoking] = useState(null);
  async function send(body, form) {
    setBusy(true);
    setError('');
    setLink('');
    try {
      const result = await api('/admin/staff/invitations', { method: 'POST', body });
      setLink(result.previewLink || '');
      page.completed(result.message);
      form?.reset();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function revoke() {
    setBusy(true);
    setError('');
    try {
      await api(`/admin/staff/invitations/${revoking._id}/revoke`, { method: 'POST', body: {} });
      setRevoking(null);
      setLink('');
      page.completed('Invitation revoked.');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <>
    <PageTitle title="Invitations" description="Invite teammates to BurnRate Admin and track who has activated their account." />
    <PageBody page={page}>{({ invites, staff, roles }) => <>
      <Panel title="Send an invitation" subtitle="The single-use link expires in 24 hours. Invitees set a password and connect an authenticator during enrollment." className="ops-invite-panel">
        <form className="ops-form ops-panel-form" onSubmit={(event) => {
          event.preventDefault();
          const form = event.currentTarget;
          void send(Object.fromEntries(new FormData(form)), form);
        }}>
          <div className="ops-form-grid"><label>Email address<input type="email" name="email" placeholder="colleague@example.com" required /></label>
            <label>Role<select name="role" defaultValue="support">{roles.map((role) => <option key={role} value={role}>{staffRole(role)}</option>)}</select></label></div>
          {!revoking && error && <ErrorBox>{error}</ErrorBox>}
          <div className="ops-form-actions"><button className="button primary" type="submit" disabled={busy}><MailPlus size={17} />{busy ? 'Sending…' : 'Send invitation'}</button></div>
        </form>
        {link && <div className="ops-callout ops-pending"><MailPlus size={18} /><div><strong>Local invitation link</strong>
          <p><a className="ops-inline-link" href={link} target="_blank" rel="noreferrer">Open enrollment preview</a></p></div></div>}
      </Panel>
      <Panel title="Invitations"><Table headers={['Invitee', 'Role', 'Status', 'Expires', 'Actions']} empty="No invitations yet.">{invites.map((item) =>
        <tr key={item._id}><td>{item.email}<small>Invited by {item.invitedBy}</small></td><td>{staffRole(item.role)}</td>
          <td><State value={item.status} /></td><td>{date(item.expiresAt)}</td><td>
            {roles.includes(item.role) && !['accepted', 'revoked'].includes(item.status) && <div className="ops-row-actions">
              <button type="button" className="button secondary" disabled={busy} onClick={() => send({ email: item.email, role: item.role })}>Resend</button>
              <button type="button" className="button secondary" disabled={busy} onClick={() => { setError(''); setRevoking(item); }}>Revoke</button>
            </div>}
          </td></tr>)}</Table></Panel>
      <Panel title="Access directory"><Table headers={['Name', 'Role', 'Access', 'Joined']}>{staff.map((item) =>
        <tr key={item._id}><td>{item.name}<small>{item.email}</small></td><td>{staffRole(item.role)}</td>
          <td><State value={item.enabled ? 'enabled' : 'restricted'} /></td><td>{date(item.createdAt)}</td></tr>)}</Table></Panel>
    </>}</PageBody>
    {revoking && <Modal title="Revoke invitation" description={`The link sent to ${revoking.email} will stop working.`}
      close={() => { if (!busy) setRevoking(null); }} className="ops-modal">
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="ops-form-actions"><button type="button" className="button secondary" disabled={busy} onClick={() => setRevoking(null)}>Cancel</button>
        <button type="button" className="button danger" disabled={busy} onClick={revoke}>{busy ? 'Revoking…' : 'Revoke link'}</button></div>
    </Modal>}
  </>;
}

export function InviteEnrollment({ token }) {
  const [setup, setSetup] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [accepted, setAccepted] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api('/admin/invite/setup', { method: 'POST', body: { token }, signal: controller.signal }).then(setSetup)
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [token]);
  async function submit(event) {
    event.preventDefault();
    const { name, password, confirmation, code } = Object.fromEntries(new FormData(event.currentTarget));
    if (password !== confirmation) return setError('The passwords do not match.');
    setBusy(true);
    setError('');
    try {
      await api('/admin/invite/accept', { method: 'POST', body: { token, name, password, code } });
      window.history.replaceState(null, '', '/admin#invited');
      setAccepted(true);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <div className="ops-login">
    <LoginArtwork />
    <main className="ops-login-main"><div className="ops-login-form">
      <ShieldCheck className="ops-login-icon" size={22} />
      <h2>{accepted ? 'Your account is ready' : 'Accept invitation'}</h2>
      {error && <ErrorBox>{error}</ErrorBox>}
      {accepted ? <><p>Use the next code from your authenticator when you sign in.</p><a className="button primary" href="/admin">Go to sign in</a></> :
        setup ? <><p>{setup.email} · {staffRole(setup.role)}</p>
          <form className="ops-form" onSubmit={submit}>
            <label>Display name<input name="name" autoComplete="name" required maxLength={80} /></label>
            <label>Password<input type="password" name="password" autoComplete="new-password" required minLength={14} maxLength={128} /></label>
            <label>Confirm password<input type="password" name="confirmation" autoComplete="new-password" required minLength={14} maxLength={128} /></label>
            <div className="ops-callout ops-invite-key"><div><strong>Connect an authenticator</strong>
              <p>Add a time-based account called BurnRate Admin. Use this setup key, then enter the six-digit code it generates.</p>
              <code>{setup.secret}</code></div></div>
            <label>Authenticator code<input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required /></label>
            <button className="button primary" type="submit" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
          </form></> : !error && <Wait message="Checking your invitation…" />}
      {!accepted && <a className="ops-inline-link" href="/admin">Back to sign in</a>}
    </div></main>
  </div>;
}
