import { AlertCircle, ArrowDown, ArrowRight, ArrowUp, Building2, Cloud, Box, CreditCard, Layers3, Megaphone, Plane, UserRound, Users, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Stack } from '@astryxdesign/core/Stack';
import brandSymbol from './assets/burnrate-symbol.png';
import brandWordmark from './assets/burnrate-wordmark.png';
import { categories } from '../../shared/constants.js';
import { apiResponse } from './api.js';
import { native } from './native.js';

export function Brand() {
  return <Stack as="span" className="brand" direction="horizontal" gap={2} vAlign="center">
    <img className="brand-icon" src={brandSymbol} width="192" height="192" alt="" />
    <img className="brand-wordmark" src={brandWordmark} width="768" height="126" alt="BurnRate" />
  </Stack>;
}

export function CornerOrbits() {
  return <>
    <div className="auth-orbit auth-orbit-violet"><i /><i /></div>
    <div className="auth-orbit auth-orbit-mint"><i /><i /></div>
  </>;
}

export function Avatar({ user, src, large }) {
  const [failed, setFailed] = useState(null);
  const [privatePhoto, setPrivatePhoto] = useState(null);
  const photoPath = src === undefined && user.photoUpdatedAt ? `/auth/profile/photo?v=${encodeURIComponent(user.photoUpdatedAt)}` : '';
  useEffect(() => {
    if (!native || !photoPath) return;
    const controller = new AbortController();
    let objectUrl;
    void apiResponse(photoPath, { signal: controller.signal }).then((response) => response.ok ? response.blob() : null).then((blob) => {
      if (!blob || controller.signal.aborted) return;
      objectUrl = URL.createObjectURL(blob);
      setPrivatePhoto({ path: photoPath, url: objectUrl });
    }).catch(() => {});
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [photoPath]);
  const image = src ?? (photoPath ? native ? privatePhoto?.path === photoPath && privatePhoto.url : `/api${photoPath}` : null);
  const initials = user.name?.trim().split(/\s+/).slice(0, 2).map((name) => [...name][0]).join('').toUpperCase() || 'U';
  return <span className={`avatar${large ? ' avatar-large' : ''}`} aria-hidden="true">
    {image && image !== failed ? <img src={image} alt="" onError={() => setFailed(image)} /> : initials}
  </span>;
}

const categoryIcons = { users: Users, server: Cloud, megaphone: Megaphone, layers: Layers3, building: Building2, plane: Plane, box: Box };

export function CategoryIcon({ category }) {
  const item = categories.find(({ name }) => category === name);
  const Icon = categoryIcons[item?.icon] || Box;
  return <span className="category-icon" style={{ '--category': item?.color || '#49b9a0' }}><Icon size={16} /></span>;
}

export function ErrorBox({ children }) {
  return children ? <div className="error-box" role="alert"><AlertCircle size={17} />{children}</div> : null;
}

export function useNavigationDrawer(isOpen, setOpen) {
  const trigger = useRef(null);
  const sidebar = useRef(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!isOpen) {
      if (wasOpen.current) trigger.current?.focus();
      wasOpen.current = false;
      return;
    }
    wasOpen.current = true;
    const drawer = sidebar.current;
    const focusClose = () => {
      if (!drawer?.contains(document.activeElement)) drawer?.querySelector('[data-close-navigation]')?.focus();
    };
    const focusFrame = requestAnimationFrame(focusClose);
    drawer?.addEventListener('transitionend', focusClose);
    const close = (event) => { if (event.key === 'Escape') setOpen(false); };
    const viewport = window.matchMedia('(max-width: 820px)');
    const resize = () => { if (!viewport.matches) setOpen(false); };
    window.addEventListener('keydown', close);
    viewport.addEventListener('change', resize);
    return () => {
      cancelAnimationFrame(focusFrame);
      drawer?.removeEventListener('transitionend', focusClose);
      window.removeEventListener('keydown', close);
      viewport.removeEventListener('change', resize);
    };
  }, [isOpen, setOpen]);
  return { trigger, sidebar };
}

export function Empty({ title, children }) {
  return <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function Modal({ title, description, close, children, className, returnFocusRef, initialFocusRef }) {
  const ref = useRef(null);
  const headingId = useId();
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    dialog.showModal();
    initialFocusRef?.current?.focus();
    return () => {
      dialog.close();
      (returnFocusRef?.current ?? previous)?.focus();
    };
  }, [initialFocusRef, returnFocusRef]);
  return <dialog ref={ref} className={className} aria-labelledby={headingId} aria-describedby={description ? `${headingId}-description` : undefined} onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => {
    if (event.target === ref.current) close();
  }}>
    <div className="modal-body">
      <div className="modal-title">
        <div><h2 id={headingId}>{title}</h2>{description && <p id={`${headingId}-description`}>{description}</p>}</div>
        <button type="button" className="icon-button" onClick={close} aria-label="Close"><X size={20} /></button>
      </div>
      {children}
    </div>
  </dialog>;
}

export function PageTitle({ title, description, children }) {
  return <section className="page-title">
    <div><h1>{title}</h1><p>{description}</p></div>
    {children && <div className="page-actions">{children}</div>}
  </section>;
}

export function AccountTabs({ active }) {
  return <nav className="account-tabs profile-tabs" aria-label="Profile sections">
    <a href="#profile" aria-current={active === 'profile' ? 'page' : undefined}><UserRound size={16} aria-hidden="true" /> Profile</a>
    <a href="#profile=billing" aria-current={active === 'billing' ? 'page' : undefined}><CreditCard size={16} aria-hidden="true" /> Plan and Billing</a>
  </nav>;
}

export function Delta({ current, previous, goodWhenUp = false }) {
  if (!previous || current === previous) return <span className="metric-detail">{current === previous && current !== 0 ? 'Unchanged vs. last month' : 'Month to date'}</span>;
  const change = Math.round((current - previous) / Math.abs(previous) * 1000) / 10;
  const increased = current > previous;
  const Icon = increased ? ArrowUp : ArrowDown;
  return <span className="delta-line"><span className={increased === goodWhenUp ? 'delta good' : 'delta bad'}><Icon size={12} />{Math.abs(change)}%</span><span>vs. same period last month</span></span>;
}

export function Forward({ children, href }) {
  return <a className="text-link" href={href}>{children}<ArrowRight size={15} /></a>;
}
