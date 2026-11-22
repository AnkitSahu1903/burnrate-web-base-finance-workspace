import { ArrowDownToLine, ChevronLeft, ChevronRight, Edit3, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { categories, incomeCategories } from '../../shared/constants.js';
import { api, cashFlowLabel, dateLabel, money, today, useData } from './api.js';
import { CategoryIcon, Empty, ErrorBox, Modal, PageTitle } from './ui.jsx';

export function Ledger({ records, currency, canEdit, open }) {
  if (!records?.length) return <Empty title="No transactions to show">Transactions will appear here as you record them.</Empty>;
  return <div className="table-scroll"><table><thead><tr><th>Transaction</th><th>Category</th><th>Date</th><th className="numeric">Amount</th>{canEdit && <th className="table-action"><span className="sr-only">Edit</span></th>}</tr></thead>
    <tbody>{records.map((item) => <tr key={item.id}>
      <td><div className="table-description"><CategoryIcon category={item.category} /><span>{item.description}{item.notes && <small>{item.notes}</small>}</span></div></td>
      <td><span className="category-tag">{item.category}</span></td>
      <td className="muted nowrap">{dateLabel(item.date)}</td>
      <td className={`numeric amount ${item.type === 'income' ? 'positive' : ''}`}>{item.type === 'income' ? '+' : '−'}{money(item.cents, currency, 2)}</td>
      {canEdit && <td className="table-action"><button className="icon-button" title="Edit transaction" aria-label={`Edit ${item.description}`} onClick={() => open(item)}><Edit3 size={16} /></button></td>}
    </tr>)}</tbody>
  </table></div>;
}

export function Transactions({ company, version, canEdit, open }) {
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [range, setRange] = useState({ from: '', to: '' });
  const query = new URLSearchParams({ page, size: 15 });
  if (q.trim()) query.set('q', q.trim());
  if (type) query.set('type', type);
  if (category) query.set('category', category);
  Object.entries(range).forEach(([key, value]) => { if (value) query.set(key, value); });
  const { data, loading, error } = useData(`/transactions?${query}`, version);
  const totals = data?.totals;
  const pages = Math.max(1, Math.ceil((data?.total || 0) / 15));
  useEffect(() => {
    if (!loading && data?.page === page && page > pages) setPage(pages);
  }, [data, loading, page, pages]);
  const filter = (setter) => (e) => { setter(e.target.value); setPage(1); };
  const choices = [...(type !== 'income' ? categories.map(({ name }) => name) : []), ...(type !== 'expense' ? incomeCategories : [])];

  return <>
    <PageTitle title="Transactions" description="Record and organize expenses and income for your company.">
      {canEdit && <>
        <button className="button secondary" onClick={() => open({ kind: 'import' })}><Upload size={16} /> Import CSV</button>
        <button className="button primary" onClick={() => open({ kind: 'entry' })}><Plus size={18} /> Add transaction</button>
      </>}
    </PageTitle>
    <section className="panel ledger-panel">
      <div className="filters">
        <label className="search-field"><Search size={17} /><input value={q} maxLength={120} onChange={filter(setQ)} aria-label="Search transactions" placeholder="Search transactions" /></label>
        <select aria-label="Transaction type" value={type} onChange={(e) => { filter(setType)(e); setCategory(''); }}><option value="">All types</option><option value="expense">Expenses</option><option value="income">Income</option></select>
        <select aria-label="Category" value={category} onChange={filter(setCategory)}><option value="">All categories</option>{choices.map((name) => <option key={name}>{name}</option>)}</select>
        <label className="date-filter">From<input aria-label="From date" type="date" value={range.from} onChange={(e) => { setRange({ ...range, from: e.target.value }); setPage(1); }} /></label>
        <label className="date-filter">To<input aria-label="To date" type="date" value={range.to} onChange={(e) => { setRange({ ...range, to: e.target.value }); setPage(1); }} /></label>
      </div>
      {totals && <div className="transaction-totals" aria-label="Totals across matching transactions" aria-busy={loading}>
        <div><span>Income</span><strong>{money(totals.income, company.currency)}</strong></div>
        <div><span>Expenses</span><strong>{money(totals.expense, company.currency)}</strong></div>
        <div><span>{data.total ? cashFlowLabel(totals.netChange) : 'Net cash flow'}</span><strong data-flow={Math.sign(totals.netChange)}>{money(totals.netChange, company.currency)}</strong></div>
      </div>}
      {error ? <div className="panel-padding"><ErrorBox>{error}</ErrorBox></div> : loading && !data ? <Empty title="Loading transactions…" /> : (
        <Ledger records={data?.records} currency={company.currency} canEdit={canEdit} open={(record) => open({ kind: 'entry', record })} />
      )}
      <div className="pagination"><span>{data?.total ?? 0} transactions</span><div><button className="icon-button" onClick={() => setPage(page - 1)} disabled={page <= 1 || loading} aria-label="Previous page"><ChevronLeft size={18} /></button><span>Page {page} of {Math.max(pages, page)}</span><button className="icon-button" onClick={() => setPage(page + 1)} disabled={page >= pages || loading} aria-label="Next page"><ChevronRight size={18} /></button></div></div>
    </section>
  </>;
}

export function EntryModal({ record, company, close, complete }) {
  const [type, setType] = useState(record?.type || 'expense');
  const [category, setCategory] = useState(record?.category || '');
  const [date, setDate] = useState(record?.date ?? today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const options = type === 'expense' ? categories.map(({ name }) => name) : incomeCategories;
  const closingDate = company.cashAsOf?.slice(0, 10);
  const cashImpact = closingDate && date <= closingDate ?
    `This date is covered by the closing balance on ${dateLabel(closingDate)}. The transaction still counts in reports.` :
    type === 'income' ? 'Income increases the estimated cash balance.' : 'Expenses reduce the estimated cash balance.';

  async function mutate(method, body) {
    setBusy(true);
    setError('');
    try {
      await api(`/transactions${record ? `/${record.id}` : ''}`, { method, body });
      complete(method === 'DELETE' ? 'Transaction deleted.' : record ? 'Transaction updated.' : 'Transaction added.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <Modal title={record ? 'Edit transaction' : 'Add transaction'} description={`Amounts are recorded in ${company.currency}.`} close={close}>
    {confirm ? <div className="form-stack"><p>Delete “{record.description}” from your company ledger?</p><ErrorBox>{error}</ErrorBox><div className="modal-actions"><button className="button secondary" onClick={() => setConfirm(false)}>Keep transaction</button><button className="button danger" disabled={busy} onClick={() => mutate('DELETE')}>Delete transaction</button></div></div> :
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); mutate(record ? 'PATCH' : 'POST', Object.fromEntries(new FormData(e.currentTarget))); }}>
        <div className="form-row">
          <label>Type<select name="type" value={type} onChange={(e) => { setType(e.target.value); setCategory(''); }}><option value="expense">Expense</option><option value="income">Income</option></select></label>
          <label>Category<select name="category" value={category} onChange={(e) => setCategory(e.target.value)} required><option value="">Choose category</option>{options.map((name) => <option key={name}>{name}</option>)}</select></label>
        </div>
        <label>Description<input name="description" maxLength={120} required placeholder={type === 'income' ? 'e.g. Client payment' : 'e.g. Cloud hosting'} defaultValue={record?.description} /></label>
        <div className="form-row">
          <label>Amount ({company.currency})<input type="number" name="amount" min="0.01" max="999999999999.99" step="0.01" required placeholder="0.00" defaultValue={record ? (record.cents / 100).toFixed(2) : ''} /></label>
          <label>Date<input type="date" name="date" min="1900-01-01" max={today()} value={date} onChange={(event) => setDate(event.target.value)} required /></label>
        </div>
        {date && <p>{cashImpact}</p>}
        <label>Notes (optional)<textarea name="notes" rows="3" maxLength={500} defaultValue={record?.notes} /></label>
        <ErrorBox>{error}</ErrorBox>
        <div className="modal-actions">{record && <button className="button text-danger" type="button" onClick={() => setConfirm(true)}><Trash2 size={16} /> Delete</button>}
          <button className="button secondary" type="button" onClick={close}>Cancel</button>
          <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save transaction'}</button>
        </div>
      </form>}
  </Modal>;
}

export function ImportModal({ close, complete }) {
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    if (!file || file.size > 500_000) { setError('Choose a CSV file under 500 KB.'); return; }
    setError('');
    setBusy(true);
    try {
      const data = await api('/transactions/import', { method: 'POST', body: { csv: await file.text() } });
      complete(`Imported ${data.imported} transaction${data.imported === 1 ? '' : 's'}. Skipped ${data.skipped} duplicate${data.skipped === 1 ? '' : 's'}.`);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <Modal title="Import transactions" description="Upload a UTF-8 CSV with up to 1,000 records in your workspace currency." close={close}>
    <form className="form-stack" onSubmit={submit}>
      <a className="button secondary template-link" href="/burnrate-template.csv" download><ArrowDownToLine size={16} /> Download CSV template</a>
      <label className="upload-field">CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0])} required /></label>
      <p className="form-note">Use description, category, date, and amount. Include type for income and add notes if needed. Dates use YYYY-MM-DD. Identical imported rows are skipped.</p>
      <ErrorBox>{error}</ErrorBox>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Importing…' : 'Import CSV'}</button></div>
    </form>
  </Modal>;
}
