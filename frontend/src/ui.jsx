import { AlertCircle, ArrowDown, ArrowRight, ArrowUp, Building2, Cloud, Box, Layers3, Megaphone, Plane, Users, X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { categories } from '../../shared/constants.js';

export function Brand() {
  return <div className="brand"><span className="brand-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.4 2.5c.9 4-2.1 5.1-2.1 8.4 0 1.1.6 1.8 1.4 2.3.1-1.9 1.5-3.1 3-4.3.2 2.5 3.3 4.4 3.3 7.2A7 7 0 0 1 5 16c0-4.1 2.3-6.8 4.5-8.5-.3 2 .2 3.2.6 3.8.1-3.4 2.7-5.2 3.3-8.8Z"/><path fill="#ffab8c" d="M13.7 15.2c.5 1.3 1.5 2.1 1.5 3.2a3.1 3.1 0 0 1-6.2 0c0-1.6 1.2-2.6 2.2-3.5-.1 1 .1 1.7.7 2.2.5-.9 1.2-1.3 1.8-1.9Z"/></svg></span><span>Burn<span>Rate</span></span></div>;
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

export function Empty({ title, children }) {
  return <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}</div>;
}

export function Modal({ title, description, close, children }) {
  const ref = useRef(null);
  const headingId = useId();
  useEffect(() => {
    const previous = document.activeElement;
    const dialog = ref.current;
    dialog.showModal();
    return () => {
      dialog.close();
      previous?.focus();
    };
  }, []);
  return <dialog ref={ref} aria-labelledby={headingId} onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => {
    if (event.target === ref.current) close();
  }}>
    <div className="modal-body">
      <div className="modal-title">
        <div><h2 id={headingId}>{title}</h2>{description && <p>{description}</p>}</div>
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
