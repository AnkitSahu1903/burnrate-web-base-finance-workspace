import { ArrowDownToLine, ChevronLeft, ChevronRight, CircleCheck, Edit3, FileUp, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { expenseCategories, incomeCategories } from '../../shared/constants.js';
import { nonOperatingCategories } from '../../shared/finance.js';
import { fallbackCategory } from '../../shared/transaction-category.js';
import { api, cashFlowLabel, dateLabel, money, signedMoney, today, useData } from './api.js';
import { CategoryIcon, Empty, ErrorBox, Modal, PageTitle } from './ui.jsx';

export function Ledger({ records, currency, canEdit, open }) {
  if (!records?.length) return <Empty title="No transactions to show">Transactions will appear here as you record them.</Empty>;
  return <div className="table-scroll"><table><thead><tr><th>Transaction</th><th>Category</th><th>Date</th><th className="numeric">Amount</th>{canEdit && <th className="table-action"><span className="sr-only">Edit</span></th>}</tr></thead>
    <tbody>{records.map((item) => <tr key={item.id}>
      <td><div className="table-description"><CategoryIcon category={item.category} /><span>{item.description}{item.notes && <small>{item.notes}</small>}</span></div></td>
      <td><span className="category-tag">{item.category}</span>{item.excludeFromBurn && <small className="table-note">Excluded from burn</small>}</td>
      <td className="muted nowrap">{dateLabel(item.date)}</td>
      <td className={`numeric amount ${item.type === 'income' ? 'positive' : ''}`}>{item.type === 'income' ? '+' : '−'}{money(item.cents, currency, 2)}</td>
      {canEdit && <td className="table-action"><button className="icon-button" title="Edit transaction" aria-label={`Edit ${item.description}`} onClick={() => open(item)}><Edit3 size={16} /></button></td>}
    </tr>)}</tbody>
  </table></div>;
}

export function TransactionBreakdown({ rows, currency, title, description }) {
  if (!rows?.length) return null;
  const groups = ['income', 'expense'].map((type) => {
    const categories = rows.filter((row) => row.type === type).sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
    return { type, categories, total: categories.reduce((sum, category) => sum + category.cents, 0) };
  });
  const net = groups[0].total - groups[1].total;
  return <section className="panel transaction-breakdown">
    <div className="panel-heading">
      <div><h2>{title}</h2><p>{description}</p></div>
      <div className="breakdown-net"><span>Net cash movement</span><strong data-flow={Math.sign(net)}>{signedMoney(net, currency)}</strong></div>
    </div>
    <div className="breakdown-columns">
      {groups.map(({ type, categories, total }) => <div className="breakdown-group" key={type}>
        <h3>{type === 'income' ? 'Money in' : 'Money out'} <span>{money(total, currency)}</span></h3>
        {categories.length ? <ul>{categories.map(({ name, cents, count }) => <li key={name}>
          <span>{name}<small>{count} {count === 1 ? 'transaction' : 'transactions'}{nonOperatingCategories.includes(name) && ' · Excluded from burn'}</small></span>
          <strong>{money(cents, currency)}</strong>
        </li>)}</ul> : <p>No {type === 'income' ? 'inflows' : 'outflows'}</p>}
      </div>)}
    </div>
  </section>;
}

export function Transactions({ company, version, canEdit, open, activity = true, showUpgrade }) {
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  const [range, setRange] = useState({ from: '', to: '' });
  const [showActivity, setShowActivity] = useState(false);
  const history = useData(activity && showActivity ? '/transactions/activity' : null, version);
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
  const choices = [...new Set([...(type !== 'income' ? expenseCategories : []), ...(type !== 'expense' ? incomeCategories : [])])];
  const fields = { description: 'Description', category: 'Category', type: 'Type', date: 'Date', cents: 'Amount', notes: 'Notes', excludeFromBurn: 'Exclude from burn' };
  const auditValue = (key, value) => value == null || value === '' ? '—' : key === 'cents' ? money(value, company.currency) :
    key === 'date' ? dateLabel(value) : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value;

  return <>
    <PageTitle title="Transactions" description="Record and organize expenses and income for your company.">
      <button className="button secondary" onClick={() => activity ? setShowActivity(true) : showUpgrade('Transaction activity', 'team')}>Activity</button>
      {canEdit && <>
        <button className="button secondary" onClick={() => open({ kind: 'import' })}><Upload size={16} /> Import CSV</button>
        <button className="button secondary bank-import-button" onClick={() => open({ kind: 'bank-import' })}><FileUp size={16} /> Import bank file</button>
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
        <div><span>Operating income</span><strong>{money(totals.income, company.currency)}</strong></div>
        <div><span>Operating expenses</span><strong>{money(totals.expense, company.currency)}</strong></div>
        <div><span>{data.total ? cashFlowLabel(totals.netChange) : 'Net cash flow'}</span><strong data-flow={Math.sign(totals.netChange)}>{money(totals.netChange, company.currency)}</strong></div>
      </div>}
      {totals && data.cashMovement !== totals.netChange && <p className="form-note panel-padding">Net cash movement including funding and other exclusions {money(data.cashMovement, company.currency)}</p>}
      {error ? <div className="panel-padding"><ErrorBox>{error}</ErrorBox></div> : loading && !data ? <Empty title="Loading transactions…" /> : (
        <Ledger records={data?.records} currency={company.currency} canEdit={canEdit} open={(record) => open({ kind: 'entry', record })} />
      )}
      <div className="pagination"><span>{data?.total ?? 0} transactions</span><div><button className="icon-button" onClick={() => setPage(page - 1)} disabled={page <= 1 || loading} aria-label="Previous page"><ChevronLeft size={18} /></button><span>Page {page} of {Math.max(pages, page)}</span><button className="icon-button" onClick={() => setPage(page + 1)} disabled={page >= pages || loading} aria-label="Next page"><ChevronRight size={18} /></button></div></div>
    </section>
    {activity && showActivity && <Modal title="Transaction activity" description="The 50 most recent recorded changes, including deleted transactions." close={() => setShowActivity(false)}>
      <ErrorBox>{history.error}</ErrorBox>
      {history.loading ? <p>Loading activity…</p> : history.data?.activity.length ? <ol className="activity-list">
        {history.data.activity.map((item, index) => <li key={`${item.id}-${item.at}-${index}`}>
          <strong>{item.description}</strong>
          <small>{item.by.name} {item.action} · {new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: company.timeZone || 'UTC' }).format(new Date(item.at))}</small>
          {item.changes && <ul>{Object.entries(item.changes).map(([key, values]) => <li key={key}>{fields[key]} {auditValue(key, values.before)} → {auditValue(key, values.after)}</li>)}</ul>}
        </li>)}
      </ol> : <Empty title="No activity recorded yet" />}
    </Modal>}
  </>;
}

export function EntryModal({ record, company, close, complete }) {
  const [type, setType] = useState(record?.type || 'expense');
  const [category, setCategory] = useState(record?.category || '');
  const [date, setDate] = useState(record?.date ?? today(company));
  const [excludeFromBurn, setExcludeFromBurn] = useState(Boolean(record?.excludeFromBurn) && !nonOperatingCategories.includes(record?.category));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const options = type === 'expense' ? expenseCategories : incomeCategories;
  const automaticExclusion = nonOperatingCategories.includes(category);
  const closingDate = company.cashAsOf?.slice(0, 10);
  const cashImpact = closingDate && date <= closingDate ?
    `This transaction updates the bank cash reserve. The statement-adjusted estimate uses the closing balance from ${dateLabel(closingDate)} for this date.` :
    type === 'income' ? 'Income increases the bank cash reserve.' : 'Expenses reduce the bank cash reserve.';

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
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); mutate(record ? 'PATCH' : 'POST', { ...Object.fromEntries(new FormData(e.currentTarget)), excludeFromBurn }); }}>
        <div className="form-row">
          <label>Type<select name="type" value={type} onChange={(e) => { setType(e.target.value); setCategory(''); }}><option value="expense">Expense</option><option value="income">Income</option></select></label>
          <label>Category<select name="category" value={category} onChange={(e) => setCategory(e.target.value)} required><option value="">Choose category</option>{options.map((name) => <option key={name}>{name}</option>)}</select></label>
        </div>
        <label>Description<input name="description" maxLength={120} required placeholder={type === 'income' ? 'e.g. Client payment' : 'e.g. Cloud hosting'} defaultValue={record?.description} /></label>
        <div className="form-row">
          <label>Amount ({company.currency})<input type="number" name="amount" min="0.01" max="999999999999.99" step="0.01" required placeholder="0.00" defaultValue={record ? (record.cents / 100).toFixed(2) : ''} /></label>
          <label>Date<input type="date" name="date" min="1900-01-01" max={today(company)} value={date} onChange={(event) => setDate(event.target.value)} required /></label>
        </div>
        {date && <p>{cashImpact}</p>}
        <label className="checkbox-label"><input type="checkbox" checked={excludeFromBurn || automaticExclusion} disabled={automaticExclusion} onChange={(event) => setExcludeFromBurn(event.target.checked)} /> Exclude from operating burn and runway</label>
        {automaticExclusion && <p>This category counts toward cash movement and is excluded from operating burn and runway.</p>}
        {record?.createdBy && <p>Added by {record.createdBy.name}{record.updatedBy ? ` · Last changed by ${record.updatedBy.name}` : ''}</p>}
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
  const [newBatch, setNewBatch] = useState(false);
  const [batchId] = useState(() => globalThis.crypto.randomUUID());
  async function submit(e) {
    e.preventDefault();
    if (!file || file.size > 500_000) { setError('Choose a CSV file under 500 KB.'); return; }
    setError('');
    setBusy(true);
    try {
      const data = await api('/transactions/import', { method: 'POST', body: { csv: await file.text(), ...(newBatch ? { batchId } : {}) } });
      complete(`Imported ${data.imported} transaction${data.imported === 1 ? '' : 's'}. Skipped ${data.skipped} already imported.`);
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
      <p className="form-note">Use description, category, date, and amount. Optional columns are type, notes, and excludeFromBurn. Repeated rows are kept. Re-uploading the same file skips rows already imported.</p>
      <label className="checkbox-label"><input type="checkbox" checked={newBatch} onChange={(event) => setNewBatch(event.target.checked)} /> Import as a new batch if this file represents separate payments</label>
      <ErrorBox>{error}</ErrorBox>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Importing…' : 'Import CSV'}</button></div>
    </form>
  </Modal>;
}

export function BankImportModal({ company, close, complete }) {
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [validation, setValidation] = useState(null);
  const [visibleIssues, setVisibleIssues] = useState(25);
  const [error, setError] = useState('');
  const [working, setWorking] = useState('');
  const issues = validation?.issues ?? [];
  const records = validation?.records ?? [];
  const approved = records.length > 0;
  const categories = new Map();
  let reviewCount = 0;
  for (const { type, category, amount } of records) {
    const key = `${type}:${category}`;
    const group = categories.get(key) ?? { type, name: category, cents: 0, count: 0 };
    group.cents += Math.round(Number(amount) * 100);
    group.count++;
    categories.set(key, group);
    if (category === fallbackCategory(type)) reviewCount++;
  }

  function changeCategory(index, category) {
    setValidation((current) => ({ ...current, records: current.records.map((record, row) => row === index ? { ...record, category } : record) }));
  }

  async function checkFile(selectedFile, pdfPassword) {
    setWorking('checking');
    setError('');
    try {
      const { bankTransactions, readBankFile } = await import('./bank-import.js');
      const source = await readBankFile(selectedFile, pdfPassword);
      setValidation(bankTransactions(source, company));
      setNeedsPassword(false);
      setPassword('');
    } catch (failure) {
      setNeedsPassword(failure.name === 'BankPdfPasswordError');
      setError(failure.message);
    } finally {
      setWorking('');
    }
  }

  function selectFile(event) {
    const selected = event.target.files?.[0];
    setFile(selected);
    setPassword('');
    setNeedsPassword(false);
    setValidation(null);
    setVisibleIssues(25);
    setError('');
    if (selected) checkFile(selected);
  }

  async function submit(event) {
    event.preventDefault();
    if (working) return;
    if (needsPassword) { await checkFile(file, password); return; }
    if (!approved) return;
    setWorking('saving');
    setError('');
    try {
      const { imported, skipped } = await api('/transactions/import/bank', { method: 'POST', body: { records } });
      complete(`Imported ${imported} transaction${imported === 1 ? '' : 's'}.${skipped ? ` Skipped ${skipped} already imported.` : ''}`);
    } catch (failure) {
      setError(failure.status === 413 ? 'These transactions are too large for one import. Export a shorter date range and try again.' : failure.message);
    } finally {
      setWorking('');
    }
  }

  return <Modal title={approved ? 'Review bank transactions' : 'Import bank file'}
    description={approved ? file.name : `Upload a bank statement, transaction sheet, or balance sheet with transaction details in ${company.currency}.`}
    className={approved ? 'bank-import-preview' : undefined} close={() => { if (working !== 'saving') close(); }}>
    <form className="form-stack" onSubmit={submit}>
      <label>Bank file<input type="file" accept=".csv,.xlsx,.pdf,text/csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        disabled={Boolean(working)} onChange={selectFile} /><small>PDF, Excel (.xlsx), or CSV · Up to 5 MB and 1,000 transactions</small></label>
      {needsPassword && <label>PDF password<input type="password" autoComplete="off" required value={password} disabled={Boolean(working)}
        onChange={(event) => setPassword(event.target.value)} /><small>The password is used in your browser to open the file.</small></label>}
      <div className="bank-validation-status" role="status">
        {working === 'checking' && <p className="form-note">Analyzing transactions…</p>}
        {approved && <div className="bank-approval"><CircleCheck size={18} aria-hidden="true" /><div>
          <strong>{records.length} {records.length === 1 ? 'transaction' : 'transactions'} ready for review</strong>
          {validation.skipped > 0 && <p>Skipped {validation.skipped} zero-amount {validation.skipped === 1 ? 'row' : 'rows'}.</p>}
        </div></div>}
      </div>
      {issues.length > 0 && <div className="bank-file-issues">
        <ErrorBox>File needs corrections. {issues.length} {issues.length === 1 ? 'issue' : 'issues'} found.</ErrorBox>
        <ol className="bank-issue-list" tabIndex={0} aria-label="File validation issues">
          {issues.slice(0, visibleIssues).map(({ location, field, message }, index) => <li key={index}>
            {location && <strong>{location}{field && ` · ${field}`}</strong>}
            <span>{message}</span>
          </li>)}
        </ol>
        {issues.length > visibleIssues && <button type="button" className="text-link" onClick={() => setVisibleIssues(visibleIssues + 25)}>
          Show {Math.min(25, issues.length - visibleIssues)} more issues
        </button>}
      </div>}
      {approved && <>
        <TransactionBreakdown rows={[...categories.values()]} currency={company.currency} title="File summary" description="Totals across the transactions below" />
        {reviewCount > 0 && <p>Review {reviewCount} {reviewCount === 1 ? 'transaction' : 'transactions'} in Other or Other income.</p>}
        <div className="table-scroll bank-preview-table" tabIndex={0} role="region" aria-label="Extracted transactions">
          <table><thead><tr><th>Transaction</th><th>Category</th><th className="numeric">Amount</th></tr></thead>
            <tbody>{records.map(({ date, description, notes, type, amount, category }, index) => <tr key={index}>
              <td><div className="table-description"><span>{description}<small>{dateLabel(date)}{notes && ` · ${notes}`}</small></span></div></td>
              <td><select aria-label={`Category for ${description}, row ${index + 1}`} value={category} disabled={Boolean(working)}
                onChange={(event) => changeCategory(index, event.target.value)}>
                {(type === 'income' ? incomeCategories : expenseCategories).map((name) => <option key={name}>{name}</option>)}
              </select></td>
              <td className={`numeric amount ${type === 'income' ? 'positive' : ''}`}>{type === 'income' ? '+' : '−'}{money(Math.round(Number(amount) * 100), company.currency, 2)}</td>
            </tr>)}</tbody>
          </table>
        </div>
        {validation.assumedDateOrder && <p>Dates that could be read in two ways use your workspace convention ({validation.assumedDateOrder === 'mdy' ? 'month/day/year' : 'day/month/year'}).</p>}
      </>}
      {!file && <p>Opening balances, closing balances, and totals are skipped. For scanned PDFs, use the bank’s Excel or CSV export.</p>}
      <ErrorBox>{error}</ErrorBox>
      <div className="modal-actions">
        <button type="button" className="button secondary" disabled={working === 'saving'} onClick={close}>Cancel</button>
        {needsPassword && <button className="button primary" disabled={Boolean(working) || !password}>{working === 'checking' ? 'Checking PDF…' : 'Unlock PDF'}</button>}
        {approved && <button className="button primary" disabled={Boolean(working)}>{working === 'saving' ? 'Importing…' : 'Import transactions'}</button>}
      </div>
    </form>
  </Modal>;
}
