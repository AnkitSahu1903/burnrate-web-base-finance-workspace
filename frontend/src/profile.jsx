import { CheckCircle2, UserRound } from 'lucide-react';
import { useState } from 'react';
import { api } from './api.js';
import { GoogleButton, googleMessages } from './google.jsx';
import { Avatar, ErrorBox, PageTitle } from './ui.jsx';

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

export function Profile({ session, replace, notice, googleEnabled, result }) {
  const { user, company } = session;
  const [name, setName] = useState(user.name || '');
  const [photo, setPhoto] = useState(undefined);
  const [error, setError] = useState('');
  const [googleError, setGoogleError] = useState(Object.hasOwn(googleMessages, result) ? googleMessages[result] : '');
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [connecting, setConnecting] = useState(false);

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
      const updated = await api('/auth/profile', { method: 'PATCH', body: { name, photo } });
      replace(updated);
      setName(updated.user.name);
      setPhoto(undefined);
      notice('Profile saved.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function connectGoogle() {
    setGoogleError('');
    setConnecting(true);
    try {
      const { url } = await api('/auth/google/link', { method: 'POST' });
      window.location.assign(url);
    } catch (failure) {
      setGoogleError(failure.message);
      setConnecting(false);
    }
  }

  return <>
    <PageTitle title="Profile" description="Manage your personal details and sign-in options." />
    <div className="profile-grid">
      <section className="panel settings-card">
        <div className="settings-heading"><span className="feature-icon purple"><UserRound size={21} /></span><h2>Personal details</h2></div>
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
          <div><button className="button primary" disabled={busy || reading}>{busy ? 'Saving…' : 'Save profile'}</button></div>
        </form>
      </section>
      <section className="panel settings-card sign-in-card">
        <div className="settings-heading"><h2>Sign-in options</h2></div>
        <div className="form-stack">
          <label>Account email<input value={company.demo ? 'Demo account' : user.email} readOnly /></label>
          <ErrorBox>{googleError}</ErrorBox>
          {user.googleLinked ? <p className="google-connected" role="status"><CheckCircle2 size={16} /> Google connected</p> : googleEnabled && !company.demo && <div>
            <GoogleButton onClick={connectGoogle} disabled={connecting}>{connecting ? 'Opening Google…' : 'Connect Google'}</GoogleButton>
          </div>}
        </div>
      </section>
    </div>
  </>;
}
