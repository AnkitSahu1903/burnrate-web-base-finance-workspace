import { useState } from 'react';
import { ChevronLeft, ChevronRight, CircleCheck, LoaderCircle } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { Table as AstryxTable } from '@astryxdesign/core/Table';
import { api, money } from '../api.js';
import { Empty, ErrorBox, Modal } from '../ui.jsx';
import { useAdminCache, useAdminData } from './data.jsx';

const portalPath = document.querySelector('meta[name="burnrate-admin-portal"]').content;
export const adminPath = (section = '') => section ? `${portalPath}#${section}` : portalPath;
export function AdminLink({ to, request, children, ...props }) {
  const cache = useAdminCache();
  const prepare = () => { if (request) void cache.load(request).catch(() => {}); };
  return <a {...props} href={adminPath(to)} onFocus={prepare} onPointerDown={prepare}>{children}</a>;
}
export const cash = (value) => money(value ?? 0, 'INR');
export const number = (value) => value == null ? '—' : new Intl.NumberFormat('en-IN').format(value);
export const date = (value) => value ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value)) : '—';
export const time = (value) => value ? new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '—';

export function titleCase(value) {
  return value?.replace(/[-_]/g, ' ').replace(/^./, (character) => character.toUpperCase()) ?? '—';
}

export function auditLabel(action) {
  return action.split('.').map((part) => part === 'staff' ? 'Account' : titleCase(part)).join(' · ');
}

export function State({ value, label }) {
  const tone = ['active', 'enabled', 'paid', 'resolved', 'completed', 'accepted', 'verified', 'healthy'].includes(value) ? 'good' :
    ['past_due', 'restricted', 'failed', 'rejected', 'high', 'unavailable'].includes(value) ? 'issue' :
      ['new', 'open', 'scheduled', 'pending', 'queued', 'trialing', 'acknowledged', 'paused', 'medium', 'submitting'].includes(value) ? 'attention' : 'neutral';
  return <span className={`ops-state ${tone}`}><i />{label ?? titleCase(value)}</span>;
}

export function Wait({ message = 'Loading details…' }) {
  return <div className="panel ops-loading" role="status"><LoaderCircle size={18} />{message}</div>;
}

export function Panel({ title, subtitle, action, children, className = '' }) {
  return <section className={`panel ops-panel ${className}`}>
    {title && <div className="ops-panel-heading"><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>{action}</div>}
    {children}
  </section>;
}

export function Table({ headers, children, empty = 'No records match these filters.', label = 'Results', className = '' }) {
  return children?.length ? <AstryxTable className={`ops-table ${className}`} aria-label={label} density="compact" hasHover>
    <thead><tr>{headers.map((header) => {
      const { name, className } = typeof header === 'string' ? { name: header } : header;
      return <th scope="col" key={name} className={className}>{name}</th>;
    })}</tr></thead>
    <tbody>{children}</tbody>
  </AstryxTable> : <Empty title={empty} />;
}

export function Pagination({ data, setPage }) {
  const first = (data.page - 1) * data.size + 1;
  const last = Math.min(data.page * data.size, data.total);
  if (!data.total || data.total <= data.size) return null;
  return <nav className="ops-pagination" aria-label="Result pages"><small>{first}–{last} of {number(data.total)}</small>
    <div><Button label="Previous page" size="sm" variant="ghost" isIconOnly isDisabled={data.page === 1} onClick={() => setPage(data.page - 1)} icon={<ChevronLeft size={17} aria-hidden="true" />} />
      <Button label="Next page" size="sm" variant="ghost" isIconOnly isDisabled={last >= data.total} onClick={() => setPage(data.page + 1)} icon={<ChevronRight size={17} aria-hidden="true" />} /></div>
  </nav>;
}

export function Select({ label, value, onChange, children }) {
  return <label className="ops-select"><span className="sr-only">{label}</span><select value={value} onChange={(event) => onChange(event.target.value)}>{children}</select></label>;
}

export function DirectoryLink({ id, children }) {
  return <a className="ops-table-link" href={adminPath(`customers/${id}`)}>{children}</a>;
}

export function Success({ children }) {
  return children ? <div className="ops-success" role="status"><CircleCheck size={17} />{children}</div> : null;
}

export function ReasonModal({ action, close, completed }) {
  const [reason, setReason] = useState('');
  const [value, setValue] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    setPending(true);
    setError('');
    try {
      const result = await api(action.path, { method: 'POST', body: { ...action.body, reason, ...action.fields?.(value) } });
      completed(result?.message ?? action.success ?? 'Change saved.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setPending(false);
    }
  }
  return <Modal title={action.title} description={action.description} close={() => { if (!pending) close(); }} className="ops-modal">
    <form className="ops-form" onSubmit={submit}>
      {action.input && <label>{action.input.label}<input type={action.input.type ?? 'text'} onChange={(event) => setValue(event.target.value)} value={value} required /></label>}
      <label>Reason<textarea rows={3} value={reason} onChange={(event) => setReason(event.target.value)} minLength={4} maxLength={480} placeholder="Add context for the audit log" required /></label>
      {error && <ErrorBox>{error}</ErrorBox>}
      <div className="ops-form-actions"><button className="button secondary" type="button" onClick={close} disabled={pending}>Cancel</button>
        <button className={`button ${action.danger ? 'danger' : 'primary'}`} type="submit" disabled={pending}>{pending ? 'Working…' : action.confirm ?? 'Save change'}</button></div>
    </form>
  </Modal>;
}

export function useAdminPage(path, options) {
  const [revision, setRevision] = useState(0);
  const [action, setAction] = useState(null);
  const [message, setMessage] = useState('');
  const status = useAdminData(path, revision, options);
  const cache = useAdminCache();
  const refresh = () => { if (path) cache.invalidate(path); setRevision((current) => current + 1); };
  return { ...status, refresh, action, setAction, message, note: setMessage, completed: (value) => {
    setAction(null);
    setMessage(value);
    cache.invalidate();
    refresh();
  } };
}

export function PageBody({ page, children }) {
  return <>
    <Success>{page.message}</Success>
    {page.error && <div className="ops-row-actions"><ErrorBox>{page.error}</ErrorBox><button type="button" className="button secondary" onClick={page.refresh}>Retry</button></div>}
    {page.loading && !page.data ? <Wait /> : page.data ? children(page.data) : null}
    {page.action && <ReasonModal key={page.action.title} action={page.action} close={() => page.setAction(null)} completed={page.completed} />}
  </>;
}
