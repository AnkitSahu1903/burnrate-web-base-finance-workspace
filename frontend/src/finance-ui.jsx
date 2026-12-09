import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { api, dateLabel, money, signedMoney } from './api.js';
import { Empty, ErrorBox } from './ui.jsx';

export const entryLink = (id) => `#transactions=${encodeURIComponent(new URLSearchParams({ entry: id }))}`;
export const ledgerLink = (filters) => `#transactions=${encodeURIComponent(new URLSearchParams(filters))}`;
export const amountValue = (cents) => (cents / 100).toFixed(2);
export const dayLabel = (day) => day ? dateLabel(day) : 'Within minimum';

export function FinanceSection({ title, description, children, action }) {
  return <section className="panel panel-padding plan-panel" aria-label={title}>
    <Stack gap={3}>
      <header className="panel-heading">
        <section><h2>{title}</h2>{description && <p>{description}</p>}</section>
        {action}
      </header>
      {children}
    </Stack>
  </section>;
}

export function FinanceRequest({ request, retry, loadingTitle, children }) {
  if (request.error) return <Stack gap={2}><ErrorBox>{request.error}</ErrorBox><Button label="Retry" onClick={retry} /></Stack>;
  if (!request.data) return <Empty title={loadingTitle} />;
  return children(request.data);
}

export function useFinanceAction() {
  const [result, setResult] = useState({ error: '', busy: false });
  async function run(action) {
    setResult({ error: '', busy: true });
    try {
      await action();
      setResult({ error: '', busy: false });
    } catch (error) {
      setResult({ error: error.message, busy: false });
    }
  }
  return { ...result, run };
}

export function Assumptions({ notes }) {
  if (!notes?.length) return null;
  return <details className="cleared-payments">
    <summary>Assumptions and missing inputs</summary>
    <ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul>
  </details>;
}

export function SpendingChanges({ spending, asOf, currency }) {
  if (!spending.rows.length) return <Empty title="No operating spending changes in comparable periods" />;
  const current = asOf.slice(0, 8);
  const previous = new Date(Date.UTC(Number(asOf.slice(0, 4)), Number(asOf.slice(5, 7)) - 2, 1)).toISOString().slice(0, 8);
  const date = String(spending.day).padStart(2, '0');
  const link = (category, month) => ledgerLink({ category, type: 'expense', from: month + '01', to: month + date });
  return <section className="table-scroll">
    <table aria-label="Comparable operating spending changes">
      <thead><tr><th>Category</th><th className="numeric">Previous month</th><th className="numeric">This month</th><th className="numeric">Change</th></tr></thead>
      <tbody>{spending.rows.map((item) => <tr key={item.name}><th scope="row">{item.name}</th>
        <td className="numeric"><a className="text-link" href={link(item.name, previous)}>{money(item.previous, currency)}</a></td>
        <td className="numeric"><a className="text-link" href={link(item.name, current)}>{money(item.current, currency)}</a></td>
        <td className="numeric">{signedMoney(item.delta, currency)}</td>
      </tr>)}</tbody>
    </table>
  </section>;
}

export const postFinance = (path, body) => api(path, { method: 'POST', body });
