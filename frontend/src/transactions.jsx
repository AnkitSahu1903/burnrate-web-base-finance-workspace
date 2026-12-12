import { ArrowDownToLine, Building2, ChevronLeft, ChevronRight, Edit3, FileUp, History, ListFilter, Plus, ReceiptText, Search, Trash2, Upload, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { categoryOptions } from '../../shared/transaction-category.js';
import { currencies } from '../../shared/constants.js';
import { currencyOptionLabel, currencyLabel, dateKey, nonOperatingCategories } from '../../shared/finance.js';
import { api, cashFlowLabel, dateLabel, money, signedMoney, today, useData } from './api.js';
import { BankAccounts } from './bank-review.jsx';
import { CategoryIcon, Empty, ErrorBox, Modal, PageTitle } from './ui.jsx';
import { ViewTabs } from './ViewTabs.jsx';
import { TransactionInbox } from './transaction-inbox.jsx';

export function Ledger({ records, currency, canEdit, open, compact = false }) {
  if (!records?.length) return <Empty title="No transactions to show">Transactions will appear here as you record them.</Empty>;
  return <div className="table-scroll"><table className="ledger-table" data-compact={compact || undefined}><thead><tr><th>Transaction</th><th className="ledger-detail-column">Category</th><th className="ledger-detail-column">Date</th><th className="numeric">Amount</th>{canEdit && <th className="table-action"><span className="sr-only">Edit</span></th>}</tr></thead>
    <tbody>{records.map((item) => <tr key={item.id}>
      <td><div className="table-description"><CategoryIcon category={item.category} /><span>{item.description}{!compact && item.notes && <small>{item.notes}</small>}
        <small className="ledger-compact-detail">{item.category} · {dateLabel(item.date)}{item.excludeFromBurn && ' · Excluded from burn'}</small>
      </span></div></td>
      <td className="ledger-detail-column"><span className="category-tag">{item.category}</span>{item.excludeFromBurn && <small className="table-note">Excluded from burn</small>}</td>
      <td className="ledger-detail-column muted nowrap">{dateLabel(item.date)}</td>
      <td className={`numeric amount ${item.type === 'income' ? 'positive' : ''}`}>{item.type === 'income' ? '+' : '−'}{money(item.foreignAmount?.cents ?? item.cents, item.foreignAmount?.currency ?? currency, 2)}
        {item.foreignAmount && <small className="table-note">{money(item.cents, currency, 2)} in workspace currency</small>}</td>
      {canEdit && <td className="table-action"><Button size="sm" variant="ghost" isIconOnly label={`Edit ${item.description}`}
        icon={<Edit3 size={15} aria-hidden="true" />} onClick={() => open(item)} /></td>}
    </tr>)}</tbody>
  </table></div>;
}

export function TransactionBreakdown({ rows = [], currency, title, description, embedded = false, links }) {
  const groups = ['income', 'expense'].map((type) => {
    const categories = rows.filter((row) => row.type === type).sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));
    return { type, categories, total: categories.reduce((sum, category) => sum + category.cents, 0) };
  });
  const net = groups[0].total - groups[1].total;
  return <section className={embedded ? 'transaction-breakdown breakdown-embedded' : 'panel transaction-breakdown'}>
    <header className="panel-heading">
      {title && <section><h2>{title}</h2><p>{description}</p></section>}
      {(embedded || rows.length > 0) && <p className="breakdown-net">Net movement <strong data-flow={Math.sign(net)}>{signedMoney(net, currency)}</strong></p>}
    </header>
    {!embedded && !rows.length ? <Empty title="No cash movement in this period" /> :
    <section className="breakdown-columns" aria-label="Transaction totals by direction">
      {groups.map(({ type, categories, total }) => {
        const label = type === 'income' ? 'Income' : 'Expenses';
        return <section className="breakdown-group" data-direction={type} key={type}>
          <h3>{links?.[type] ? <a href={links[type]}>{label}</a> : label} <strong>{money(total, currency)}</strong></h3>
          {categories.length ? <ul>{categories.map(({ name, cents, count }) => <li key={name}>
            <p>{name}<small>{count} {count === 1 ? 'transaction' : 'transactions'}{nonOperatingCategories.includes(name) && ' · Excluded from burn'}</small></p>
            <strong>{money(cents, currency)}</strong>
          </li>)}</ul> : <p>No {type === 'income' ? 'inflows' : 'outflows'}</p>}
        </section>;
      })}
    </section>}
  </section>;
}

function transactionFilters(token, company) {
  let params;
  try {
    params = new URLSearchParams(decodeURIComponent(token ?? ''));
  } catch {
    params = new URLSearchParams();
  }
  const type = ['income', 'expense'].includes(params.get('type')) ? params.get('type') : '';
  const category = params.get('category');
  const categories = type ? categoryOptions(company, type, true) : ['expense', 'income'].flatMap((key) => categoryOptions(company, key, true));
  const date = (key) => {
    const value = params.get(key) ?? '';
    const parsed = new Date(value);
    return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(+parsed) &&
      parsed.toISOString().slice(0, 10) === value && value >= '1900-01-01' && value <= today(company) ? value : '';
  };
  const from = date('from');
  const to = date('to');
  const entry = params.get('entry') ?? '';
  return {
    q: (params.get('q') ?? '').slice(0, 120), type, category: categories.includes(category) ? category : '',
    entry: /^[0-9a-f]{24}$/i.test(entry) ? entry : '', range: from && to && from > to ? { from: '', to: '' } : { from, to },
  };
}

export function Transactions({ company, token, version, retry, canEdit, open, activity = true, showUpgrade, fiscal, fiscalControl }) {
  const filtersId = useId();
  const [view, setView] = useState(['bank', 'inbox'].includes(token) ? token : 'ledger');
  const [initial] = useState(() => transactionFilters(token, company));
  const [q, setQ] = useState(initial.q);
  const [type, setType] = useState(initial.type);
  const [account, setAccount] = useState('');
  const [category, setCategory] = useState(initial.category);
  const [entry, setEntry] = useState(initial.entry);
  const [page, setPage] = useState(1);
  const [range, setRange] = useState(initial.range);
  const [showActivity, setShowActivity] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const bank = useData('/bank', version);
  const { year, start, day } = fiscal;
  const history = useData(activity && showActivity ? `/transactions/activity?fiscalYear=${year}` : null, version);
  const invalidRange = Boolean(range.from && range.to && range.from > range.to);
  const query = new URLSearchParams({ page, size: 15, fiscalYear: year });
  if (q.trim()) query.set('q', q.trim());
  if (type) query.set('type', type);
  if (account) query.set('account', account);
  if (entry) query.set('entry', entry);
  if (category) query.set('category', category);
  Object.entries(range).forEach(([key, value]) => { if (value) query.set(key, value); });
  const { data, loading, error } = useData(view !== 'ledger' || invalidRange ? null : `/transactions?${query}`, version);
  const totals = data?.totals;
  const pages = Math.max(1, Math.ceil((data?.total || 0) / 15));
  useEffect(() => {
    if (!loading && data?.page === page && page > pages) setPage(pages);
  }, [data, loading, page, pages]);
  const filter = (setter) => (value) => { setter(value); setEntry(''); setPage(1); };
  const filtered = Boolean(q || type || account || category || entry || range.from || range.to);
  const activeFilters = [type === 'income' ? 'Income' : type === 'expense' ? 'Expenses' : '', category,
    bank.data?.accounts.find(({ id }) => id === account)?.name || (account ? 'Bank account selected' : ''),
    range.from || range.to ? [range.from && `From ${dateLabel(range.from)}`, range.to && `Through ${dateLabel(range.to)}`].filter(Boolean).join(' · ') : ''].filter(Boolean);
  function clearFilters() {
    setQ('');
    setType('');
    setAccount('');
    setCategory('');
    setEntry('');
    setRange({ from: '', to: '' });
    setPage(1);
    if (token && token !== 'bank') window.location.hash = 'transactions';
  }
  const choices = [...new Set((type ? [type] : ['expense', 'income']).flatMap((key) => categoryOptions(company, key, true)))];
  const fields = { description: 'Description', category: 'Category', type: 'Type', date: 'Date', cents: 'Amount', notes: 'Notes', excludeFromBurn: 'Exclude from burn' };
  const auditValue = (key, value) => value == null || value === '' ? '—' : key === 'cents' ? money(value, company.currency) :
    key === 'date' ? dateLabel(value) : typeof value === 'boolean' ? (value ? 'Yes' : 'No') : value;

  const ledger = <section className="panel ledger-panel" aria-label="Transaction ledger">
      {token && token !== 'bank' && filtered && <p className="panel-padding insight-ledger-note">{entry ? 'Showing the transaction linked from an insight.' : 'Filters from the insight are applied.'}</p>}
      <section className="ledger-toolbar" aria-label="Search and filters">
        <TextInput type="search" label="Search transactions" isLabelHidden value={q} onChange={(value) => filter(setQ)(value.slice(0, 120))}
          placeholder="Search transactions" startIcon={<Search size={16} aria-hidden="true" />} hasClear containerClassName="ledger-search" />
        <Button label={activeFilters.length ? `Filters (${activeFilters.length})` : 'Filters'} aria-expanded={showFilters} aria-controls={filtersId}
          icon={<ListFilter size={16} aria-hidden="true" />} onClick={() => setShowFilters(!showFilters)} />
        {filtered && <Button label="Clear filters" size="sm" variant="ghost" icon={<X size={14} aria-hidden="true" />} onClick={clearFilters} />}
        {data && <p className="ledger-result-count" role="status">{data.total} {data.total === 1 ? 'transaction' : 'transactions'}</p>}
      </section>
      {!showFilters && activeFilters.length > 0 && <p className="ledger-active-filters">Filtered by {activeFilters.join(' · ')}</p>}
      <fieldset id={filtersId} className="ledger-filter-fields" hidden={!showFilters}>
        <legend className="sr-only">Transaction filters</legend>
        <label>Type<select aria-label="Transaction type" value={type} onChange={(event) => { filter(setType)(event.target.value); setCategory(''); }}>
          <option value="">All types</option><option value="expense">Expenses</option><option value="income">Income</option>
        </select></label>
        <label>Category<select aria-label="Category" value={category} onChange={(event) => filter(setCategory)(event.target.value)}>
          <option value="">All categories</option>{choices.map((name) => <option key={name}>{name}</option>)}
        </select></label>
        {bank.data?.accounts.length > 0 && <label>Bank account<select aria-label="Bank account" value={account} onChange={(event) => filter(setAccount)(event.target.value)}>
          <option value="">All accounts</option>{bank.data.accounts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </select></label>}
        <label>From date<input type="date" min={dateKey(start)} max={dateKey(day)} value={range.from} onChange={(event) => filter(setRange)({ ...range, from: event.target.value })} /></label>
        <label>To date<input type="date" min={dateKey(start)} max={dateKey(day)} value={range.to} onChange={(event) => filter(setRange)({ ...range, to: event.target.value })} /></label>
      </fieldset>
      {totals && <div className="transaction-totals" aria-label="Totals across matching transactions" aria-busy={loading}>
        <div><span>Operating income</span><strong>{money(totals.income, company.currency)}</strong></div>
        <div><span>Operating expenses</span><strong>{money(totals.expense, company.currency)}</strong></div>
        <div><span>{data.total ? cashFlowLabel(totals.netChange) : 'Net cash flow'}</span><strong data-flow={Math.sign(totals.netChange)}>{money(totals.netChange, company.currency)}</strong></div>
      </div>}
      {totals && data.cashMovement !== totals.netChange && <p className="form-note panel-padding">Net cash movement including funding and other exclusions {money(data.cashMovement, company.currency)}</p>}
      {invalidRange ? <div className="panel-padding"><ErrorBox>The start date must be on or before the end date.</ErrorBox></div> :
        error ? <div className="panel-padding"><ErrorBox>{error}</ErrorBox><button type="button" className="button secondary" onClick={retry}>Retry transactions</button></div> : loading && !data ? <Empty title="Loading transactions…" /> : (
        !data?.records.length && filtered ? <Empty title="No matching transactions">Change or clear the filters to see more results.</Empty> :
          <Ledger records={data?.records} currency={company.currency} canEdit={canEdit} open={(record) => open({ kind: 'entry', record })} />
      )}
      {data && pages > 1 && <nav className="pagination" aria-label="Transaction pages">
        <span>Page {page} of {pages}</span>
        <div><Button label="Previous page" size="sm" variant="ghost" isIconOnly isDisabled={page <= 1 || loading}
          icon={<ChevronLeft size={17} aria-hidden="true" />} onClick={() => setPage(page - 1)} />
          <Button label="Next page" size="sm" variant="ghost" isIconOnly isDisabled={page >= pages || loading}
            icon={<ChevronRight size={17} aria-hidden="true" />} onClick={() => setPage(page + 1)} /></div>
      </nav>}
    </section>;
  const bankAccounts = bank.error ? <section className="panel panel-padding">
    <ErrorBox>{bank.error}</ErrorBox><Button label="Retry bank accounts" onClick={retry} />
  </section> : bank.loading ? <Empty title="Loading bank accounts…" /> : bank.data?.accounts.length ?
    <BankAccounts data={bank.data} {...{ company, canEdit, open }} /> : <section className="panel panel-padding">
      <Empty title="No bank accounts yet">Import a statement to track balances, coverage and transactions by account.</Empty>
      {canEdit && <Button label="Add bank account" variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={() => open({ kind: 'bank-account' })} />}
    </section>;

  return <>
    <PageTitle title="Transactions" description="Record money in and out, import statements, and review your bank accounts.">
      {fiscalControl}
      <Button label="Activity" variant="ghost" icon={<History size={16} aria-hidden="true" />} onClick={() => activity ? setShowActivity(true) : showUpgrade('Transaction activity', 'team')} />
      {canEdit && <>
        <Button label="Import CSV" icon={<Upload size={16} aria-hidden="true" />} onClick={() => open({ kind: 'import' })} />
        <Button label="Import bank file" icon={<FileUp size={16} aria-hidden="true" />} onClick={() => open({ kind: 'bank-import' })} />
        <Button label="Add transaction" variant="primary" icon={<Plus size={18} aria-hidden="true" />} onClick={() => open({ kind: 'entry' })} />
      </>}
    </PageTitle>
    <ViewTabs label="Transaction views" value={view} onChange={setView} views={[
      { key: 'ledger', label: 'Ledger', icon: <ReceiptText size={16} aria-hidden="true" />, content: ledger },
      { key: 'inbox', label: 'Inbox', content: <TransactionInbox {...{ company, version, canEdit, retry }} /> },
      { key: 'bank', label: 'Bank accounts', icon: <Building2 size={16} aria-hidden="true" />, content: bankAccounts },
    ]} />
    {activity && showActivity && <Modal title="Transaction activity" description="The 50 most recent recorded changes, including deleted transactions." close={() => setShowActivity(false)}>
      <ErrorBox>{history.error}</ErrorBox>
      {history.error ? <button type="button" className="button secondary" onClick={retry}>Retry activity</button> : history.loading ? <p>Loading activity…</p> : history.data?.activity.length ? <ol className="activity-list">
        {history.data.activity.map((item, index) => <li key={`${item.id}-${item.at}-${index}`}>
          <strong>{item.description}</strong>
          <small>{item.by.name} {item.action} · {new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short', timeZone: company.timeZone || 'UTC' }).format(new Date(item.at))}</small>
          {item.changes && <ul>{Object.entries(item.changes).map(([key, values]) => <li key={key}>{fields[key]} {auditValue(key, values.before)} → {auditValue(key, values.after)}</li>)}</ul>}
        </li>)}
      </ol> : <Empty title="No activity recorded yet" />}
    </Modal>}
  </>;
}

export function EntryModal({ record, company, multiCurrency, fiscal, close, complete }) {
  const [type, setType] = useState(record?.type || 'expense');
  const [category, setCategory] = useState(record?.category || '');
  const [date, setDate] = useState(record?.date ?? dateKey(fiscal.day));
  const [excludeFromBurn, setExcludeFromBurn] = useState(Boolean(record?.excludeFromBurn) && !nonOperatingCategories.includes(record?.category));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(false);
  const options = categoryOptions(company, type);
  if (record?.type === type && !options.includes(record.category)) options.push(record.category);
  const automaticExclusion = nonOperatingCategories.includes(category);
  const { data: bank } = useData('/bank');
  const [account, setAccount] = useState(record?.bankAccount ?? '');
  const [currency, setCurrency] = useState(record?.foreignAmount?.currency ?? company.currency);
  const [amount, setAmount] = useState(record ? ((record.foreignAmount?.cents ?? record.cents) / 100).toFixed(2) : '');
  const [rate, setRate] = useState(record?.foreignAmount?.rate ?? '');
  const isForeign = currency !== company.currency;
  const currencyLocked = isForeign && !multiCurrency;
  const selectedAccount = bank?.accounts.find(({ id }) => id === account);
  const closingDate = bank?.workspaceBalance === false ? selectedAccount?.asOf :
    company.cashAsOf?.slice(0, 10);
  const cashImpact = closingDate && date <= closingDate ?
    `Cash on hand uses the closing balance from ${dateLabel(closingDate)}. This transaction still appears in your recorded cash movement.` :
    type === 'income' ? 'Income increases recorded cash.' : 'Expenses reduce recorded cash.';

  function changeCurrency(value) {
    if (value === currency) return;
    setCurrency(value);
    setAmount('');
    setRate('');
  }

  function changeBankAccount(value) {
    setAccount(value);
    const selected = bank?.accounts.find(({ id }) => id === value);
    if (selected) changeCurrency(selected.currency ?? company.currency);
  }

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

  return <Modal title={record ? 'Edit transaction' : 'Add transaction'} close={close}>
    {confirm ? <div className="form-stack"><p>Delete “{record.description}” from your company ledger?</p><ErrorBox>{error}</ErrorBox><div className="modal-actions"><button className="button secondary" onClick={() => setConfirm(false)}>Keep transaction</button><button className="button danger" disabled={busy} onClick={() => mutate('DELETE')}>Delete transaction</button></div></div> :
      <form className="form-stack" onSubmit={(e) => { e.preventDefault(); mutate(record ? 'PATCH' : 'POST', { ...Object.fromEntries(new FormData(e.currentTarget)), currency, excludeFromBurn, fiscalYear: String(fiscal.year) }); }}>
        <div className="form-row">
          <label>Type<select name="type" value={type} onChange={(e) => { setType(e.target.value); setCategory(''); }}><option value="expense">Expense</option><option value="income">Income</option></select></label>
          <label>Category<select name="category" value={category} onChange={(e) => setCategory(e.target.value)} required><option value="">Choose category</option>{options.map((name) => <option key={name}>{name}</option>)}</select></label>
        </div>
        <label>Description<input name="description" maxLength={120} required placeholder={type === 'income' ? 'e.g. Client payment' : 'e.g. Cloud hosting'} defaultValue={record?.description} /></label>
        {multiCurrency && <label>Currency<select value={currency} disabled={Boolean(account)} onChange={(event) => changeCurrency(event.target.value)}>
          {currencies.map((code) => <option key={code} value={code}>{currencyOptionLabel(code)}</option>)}
        </select>{account && <small>Uses the selected bank account’s currency.</small>}</label>}
        <div className="form-row">
          <label>Amount ({currencyLabel(currency)})<input type="number" name="amount" min="0.01" max="999999999999.99" step="0.01" required placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
          <label>Date<input type="date" name="date" min={dateKey(fiscal.start)} max={dateKey(fiscal.day)} value={date} onChange={(event) => setDate(event.target.value)} required /></label>
        </div>
        {bank?.accounts.length > 0 && <label>Bank account<select name="bankAccount" value={account} onChange={(event) => changeBankAccount(event.target.value)}>
          <option value="">Unassigned</option>{bank.accounts.map(({ id, name, currency: accountCurrency = company.currency }) =>
            <option key={id} value={id} disabled={!multiCurrency && accountCurrency !== company.currency}>{name}{accountCurrency !== company.currency ? ` (${accountCurrency})` : ''}</option>)}
        </select></label>}
        {isForeign && <label>Exchange rate<input type="number" name="exchangeRate" min="0.00000001" max="99999999.99999999" step="0.00000001"
          value={rate} onChange={(event) => setRate(event.target.value)} required />
          <small>Enter how many {company.currency} equal 1 {currency} on the transaction date.</small>
        </label>}
        {currencyLocked && <p>Editing a foreign-currency transaction requires Team.</p>}
        {date && <p>{cashImpact}</p>}
        <label className="checkbox-label"><input type="checkbox" checked={excludeFromBurn || automaticExclusion} disabled={automaticExclusion} onChange={(event) => setExcludeFromBurn(event.target.checked)} /> Exclude from operating burn and runway</label>
        {automaticExclusion && <p>This category counts toward cash movement and is excluded from operating burn and runway.</p>}
        {record?.createdBy && <p>Added by {record.createdBy.name}{record.updatedBy ? ` · Last changed by ${record.updatedBy.name}` : ''}</p>}
        <label>Notes (optional)<textarea name="notes" rows="3" maxLength={500} defaultValue={record?.notes} /></label>
        <ErrorBox>{error}</ErrorBox>
        <div className="modal-actions">{record && <button className="button text-danger" type="button" onClick={() => setConfirm(true)}><Trash2 size={16} /> Delete</button>}
          <button className="button secondary" type="button" onClick={close}>Cancel</button>
          <button className="button primary" disabled={busy || currencyLocked || Boolean(account && !bank)}>{busy ? 'Saving…' : 'Save transaction'}</button>
        </div>
      </form>}
  </Modal>;
}

export function ImportModal({ multiCurrency, close, complete }) {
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
  return <Modal title="Import transactions" description={multiCurrency ? 'Upload a UTF-8 CSV with up to 1,000 records.' : 'Upload a UTF-8 CSV with up to 1,000 records in your workspace currency.'} close={close}>
    <form className="form-stack" onSubmit={submit}>
      <a className="button secondary template-link" href="/burnrate-template.csv" download><ArrowDownToLine size={16} /> Download CSV template</a>
      <label className="upload-field">CSV file<input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0])} required /></label>
      <p className="form-note">Use description, category, date, and amount. Optional columns are type, notes, and excludeFromBurn.{multiCurrency && ' Include currency and exchangeRate for amounts outside the workspace currency.'} Repeated rows are kept. Re-uploading the same file skips rows already imported.</p>
      <label className="checkbox-label"><input type="checkbox" checked={newBatch} onChange={(event) => setNewBatch(event.target.checked)} /> Import as a new batch if this file represents separate payments</label>
      <ErrorBox>{error}</ErrorBox>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Importing…' : 'Import CSV'}</button></div>
    </form>
  </Modal>;
}
