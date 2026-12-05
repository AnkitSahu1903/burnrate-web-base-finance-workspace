import { useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import { api } from '../api.js';
import { ErrorBox, Modal, PageTitle } from '../ui.jsx';
import { adminPath, auditLabel, number, PageBody, Panel, State, Table, time, useAdminPage } from './common.jsx';

export function VerifyAction({ staff, title, description, label = 'Verify and continue', path, body = {}, close, done, mode }) {
  const [password, setPassword] = useState('');
  const [replacement, setReplacement] = useState('');
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (mode === 'password' && replacement !== confirm) return setError('The new passwords do not match.');
    setBusy(true);
    setError('');
    try {
      const result = await api(path, { method: 'POST', body: { ...body, password, reason, ...(mode === 'password' && { replacement }) } });
      done(result);
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function sample() {
    try {
      const result = await api('/admin/website/preview-auth');
      setPassword(result.password);
    } catch (failure) { setError(failure.message); }
  }
  return <Modal title={title} description={description} close={() => { if (!busy) close(); }} className="ops-modal">
    <form className="ops-form" onSubmit={submit}>
      {staff.preview && mode !== 'password' && <button type="button" className="button secondary" onClick={sample}>Fill local preview credentials</button>}
      <label>Current password<input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
      {mode === 'password' && <>
        <label>New password<input type="password" autoComplete="new-password" minLength={14} maxLength={128} required value={replacement} onChange={(event) => setReplacement(event.target.value)} /></label>
        <label>Confirm new password<input type="password" autoComplete="new-password" minLength={14} maxLength={128} required value={confirm} onChange={(event) => setConfirm(event.target.value)} /></label></>}
      {!mode && <label>Reason<input value={reason} onChange={(event) => setReason(event.target.value)} minLength={4} maxLength={480} required /></label>}
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="ops-form-actions"><button type="button" className="button secondary" onClick={close} disabled={busy}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy}>{busy ? 'Verifying…' : label}</button></div>
    </form>
  </Modal>;
}

export function AdminSecurity({ staff }) {
  const page = useAdminPage('/admin/security');
  const [action, setAction] = useState(null);
  const done = () => {
    setAction(null);
    page.completed('Security settings updated.');
  };
  return <>
    <PageTitle title="Admin security" description="Manage access to the master administrator account.">
      <a className="button secondary" href={adminPath('profile')}>My profile</a>
    </PageTitle>
    <PageBody page={page}>{({ sessions, current, activity }) => <>
      <Panel title="Sign-in credentials" subtitle={`${staff.name} · ${staff.email}`}>
        <div className="ops-security-options">
          <div><LockKeyhole size={18} aria-hidden="true" /><span><strong>Password</strong><small>Used to sign in and confirm security changes</small></span>
            <button className="button secondary" type="button" onClick={() => setAction({ title: 'Change password', path: '/admin/security/password', mode: 'password' })}>Change password</button></div>
        </div>
      </Panel>
      <Panel title="Active sessions" subtitle={`${number(sessions.length)} active · Sessions expire automatically`}><Table headers={['Device', 'Started', 'Expires', 'Action']}>{sessions.map((item) => <tr key={item._id}>
        <td>{item.device || 'Browser'}</td><td>{time(item.createdAt)}</td><td>{time(item.expiresAt)}</td>
        <td>{item._id === current ? <State value="enabled" label="Current session" /> :
          <button className="button secondary" type="button" onClick={() => setAction({ title: 'Revoke session', path: `/admin/security/session/${item._id}/revoke` })}>Revoke session</button>}
        </td></tr>)}</Table></Panel>
      <Panel title="Sign-in and security activity"><Table headers={['Event', 'Device', 'When']}>{activity.map((item) =>
        <tr key={item._id}><td>{auditLabel(item.action)}</td><td>{item.after?.device || '—'}</td><td>{time(item.at)}</td></tr>)}</Table></Panel>
    </>}</PageBody>
    {action && <VerifyAction key={action.title} {...action} staff={staff} close={() => setAction(null)} done={done} />}
  </>;
}
