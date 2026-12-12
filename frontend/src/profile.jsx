import { ArrowRight, CheckCircle2, CreditCard, Pencil, ShieldCheck, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { GoogleButton, googleMessages, useGoogleRedirect } from './google.jsx';
import { PlanDetails } from './billing.jsx';
import { nativeApiOrigin, nativeStoreBuild } from './native.js';
import { AccountTabs, Avatar, ErrorBox, Modal, PageTitle } from './ui.jsx';

async function preparePhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
    throw new Error('Choose a JPG, PNG, or WebP image up to 10 MB.');
  }
  const reader = new FileReader();
  const image = new Image();
  try {
    image.src = await new Promise((resolve, reject) => {
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } catch {
    throw new Error('This photo could not be opened. Choose another image.');
  }
}

export function Profile({ session, billing, billingError, workspacePaused, replace, notice, googleEnabled, result, embedded }) {
  const { user, company } = session;
  const [editing, setEditing] = useState(result === 'edit');
  const [emailOpen, setEmailOpen] = useState(false);
  const [name, setName] = useState(user.name || '');
  const [phone, setPhone] = useState(user.phone || '');
  const [photo, setPhoto] = useState(undefined);
  const [error, setError] = useState('');
  const [googleError, setGoogleError] = useState(Object.hasOwn(googleMessages, result) ? googleMessages[result] : '');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const { opening: connecting, openGoogle } = useGoogleRedirect('link');

  useEffect(() => {
    if (result === 'edit') openEditor();
  }, [result]);

  function openEditor() {
    setName(user.name || '');
    setPhone(user.phone || '');
    setPhoto(undefined);
    setError('');
    setEditing(true);
  }

  function closeEditor() {
    if (busy || reading) return;
    setEditing(false);
    if (result === 'edit') window.location.replace('#profile');
  }

  async function choosePhoto(event) {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = '';
    if (!file) return;
    setError('');
    setReading(true);
    try {
      setPhoto(await preparePhoto(file));
    } catch (failure) {
      setError(failure.message);
    } finally {
      setReading(false);
    }
  }

  async function save(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const updated = await api('/auth/profile', { method: 'PATCH', body: { name, phone, photo } });
      replace(updated);
      setEditing(false);
      if (result === 'edit') window.location.replace('#profile');
      notice('Profile saved.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function connectGoogle() {
    setGoogleError('');
    try {
      await openGoogle();
    } catch (failure) {
      setGoogleError(failure.message);
    }
  }

  return <>
    {!embedded && <PageTitle title="Profile" />}
    {!company.demo && <AccountTabs active="profile" embedded={embedded} />}
    {workspacePaused && <p className="billing-callout profile-access-note" role="status">Workspace access is paused. Open Plan and Billing above to review your subscription.</p>}
    <div className="profile-page">
      <section className="panel profile-hero" aria-label="Profile overview">
        <Avatar user={user} large />
        <div><h2>{user.name}</h2><p>{company.name} · {profileRoles[user.role]}</p></div>
        <button type="button" className="button secondary" onClick={openEditor}><Pencil size={16} /> Edit profile</button>
      </section>
      {!company.demo && <a className="panel settings-card profile-section profile-plan-link" href="#profile=billing">
        <div className="settings-heading"><span className="feature-icon purple"><CreditCard size={20} aria-hidden="true" /></span><h2>Workspace plan</h2>
          <span className="profile-plan-action">Plan and Billing <ArrowRight size={16} aria-hidden="true" /></span></div>
        {billing ? <PlanDetails subscription={billing.subscription} /> : <p className="plan-empty">{billingError || 'Loading plan…'}</p>}
      </a>}
      <section className="panel settings-card profile-section">
        <div className="settings-heading"><span className="feature-icon purple"><UserRound size={20} /></span><h2>Personal details</h2></div>
        {editing ? (
          <form className="form-stack" onSubmit={save}>
            <ErrorBox>{error}</ErrorBox>
            <div className="profile-photo-row">
              <Avatar user={{ ...user, name }} src={photo} large />
              <div className="photo-controls">
                <label htmlFor="profile-photo">Profile photo</label>
                <input id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={choosePhoto} disabled={busy || reading} aria-describedby="photo-hint" />
                <small id="photo-hint">JPG, PNG, or WebP up to 10 MB</small>
                {(photo || (photo === undefined && user.photoUpdatedAt)) && <button type="button" className="text-link" disabled={busy || reading} onClick={() => setPhoto(null)}>Remove photo</button>}
              </div>
            </div>
            <label>Full name<input name="name" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" maxLength={80} required disabled={busy} /></label>
            <label>Email address<input value={company.demo ? 'Demo account' : user.email} readOnly /></label>
            <label>Phone number<input name="phone" type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} autoComplete="tel" maxLength={30} disabled={busy} /></label>
            <div className="modal-actions">
              <button type="button" className="button secondary" onClick={closeEditor} disabled={busy || reading}>Cancel</button>
              <button className="button primary" disabled={busy || reading}>{busy ? 'Saving…' : 'Save profile'}</button>
            </div>
          </form>
        ) : <>
          <dl className="profile-details">
            <div><dt>Full name</dt><dd>{user.name}</dd></div>
            <div><dt>Email address</dt><dd>{company.demo ? 'Demo account' : user.email}</dd></div>
            <div><dt>Phone number</dt><dd>{user.phone || 'Add a phone number'}</dd></div>
          </dl>
        </>}
        {!company.demo && <div className="profile-email-action">
          {user.pendingEmail && <p>Verification pending for {user.pendingEmail}</p>}
          <button type="button" className="text-link" onClick={() => setEmailOpen(true)}>Change email <ArrowRight size={15} /></button>
        </div>}
      </section>
      {!company.demo && <details className="panel settings-card profile-section profile-sign-in" open={googleError ? true : undefined}>
        <summary><span className="feature-icon purple"><ShieldCheck size={20} /></span> Sign-in options</summary>
        <div className="profile-sign-in-actions">
          <a className="text-link" href="#forgot">Change password <ArrowRight size={15} /></a>
          {nativeStoreBuild && <a className="text-link" href={`${nativeApiOrigin}/privacy`}>Privacy and account support <ArrowRight size={15} /></a>}
          <ErrorBox>{googleError}</ErrorBox>
          {user.googleLinked ? <p className="google-connected" role="status"><CheckCircle2 size={16} /> Google connected</p> : googleEnabled &&
            <GoogleButton onClick={connectGoogle} disabled={connecting} aria-busy={connecting}>Connect Google</GoogleButton>}
        </div>
      </details>}
    </div>
    {emailOpen && <ChangeEmail close={() => setEmailOpen(false)} onRequested={async () => replace(await api('/auth/me'))} />}
  </>;
}

const profileRoles = { admin: 'Admin', finance: 'Finance team', viewer: 'Viewer' };

function ChangeEmail({ close, onRequested }) {
  const [delivery, setDelivery] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function request(event) {
    event.preventDefault();
    const email = new FormData(event.currentTarget).get('email');
    setError('');
    setBusy(true);
    try {
      setDelivery(await api('/auth/profile/email', { method: 'POST', body: { email } }));
      await onRequested();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <Modal title="Change email" description="Confirm the change from your current email, then verify the new address." close={() => { if (!busy) close(); }}>
    <ErrorBox>{error}</ErrorBox>
    {delivery ? <div className="form-stack">
      <p role="status">{delivery.link ? 'Open the local confirmation link to continue.' : 'Check your current inbox for a confirmation link.'}</p>
      {delivery.link && <a className="button primary" href={delivery.link} onClick={close}>Open confirmation link <ArrowRight size={16} /></a>}
    </div> : <form className="form-stack" onSubmit={request}>
      <label>New email address<input type="email" name="email" autoComplete="email" maxLength={254} required /></label>
      <div className="modal-actions"><button className="button primary" disabled={busy}>{busy ? 'Sending…' : 'Send confirmation'}</button></div>
    </form>}
  </Modal>;
}
