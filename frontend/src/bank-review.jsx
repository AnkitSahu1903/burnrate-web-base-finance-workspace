import { Building2, ClipboardList, FileUp, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { categoryOptions } from '../../shared/transaction-category.js';
import { currencies } from '../../shared/constants.js';
import { currencyOptionLabel, currencyLabel } from '../../shared/finance.js';
import { api, dateLabel, money, runwayLabel, today, useData } from './api.js';
import { ErrorBox, Modal } from './ui.jsx';

function spanLabel(minimum, maximum, format) {
  return minimum === maximum ? format(minimum) : `${format(minimum)} to ${format(maximum)}`;
}

function impactLabel(range) {
  const months = range.low === null ? [] : [spanLabel(range.low, range.high, (value) => `${value.toFixed(1)} months`)];
  return [...months, ...range.statuses.map((status) => runwayLabel({ status, months: null }))].join(' or ');
}

function ImportImpact({ impact, currency, reviewing }) {
  if (!impact) return null;
  const { range, limited } = impact;
  return <section className="bank-impact" aria-live="polite">
    <div>
      <h3>Forecast after this review</h3>
      {range ? <p>{reviewing ? range.stable ? 'Runway stays the same across the possible matches.' :
        'The unresolved matches can change runway.' : 'Estimated impact of the transactions being added.'}</p> :
        <p>{limited ? 'Review some matches to narrow the range. BurnRate calculates the combined range for up to eight unresolved rows at a time.' :
          'A combined estimate is unavailable.'}</p>}
    </div>
    {range && <dl className="plan-metrics">
      <div><dt>Estimated cash</dt><dd>{spanLabel(range.cashLow, range.cashHigh, (value) => money(value, currency))}</dd></div>
      <div><dt>Estimated runway</dt><dd>{impactLabel(range)}</dd></div>
    </dl>}
  </section>;
}

const emptyAccount = { bankName: '', name: '', accountNumber: '', ifsc: '' };

function BankAccountFields({ draft, setDraft, busy, addAccount }) {
  const field = (name, limit) => ({
    value: draft[name], onChange: (value) => setDraft({ ...draft, [name]: value.slice(0, limit) }), isDisabled: busy,
    onKeyDown: addAccount ? (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void addAccount();
      }
    } : undefined,
  });
  return <>
    <section className="form-row" aria-label="Bank account names">
      <TextInput label="Bank name" isRequired placeholder="e.g. HDFC Bank" {...field('bankName', 100)} />
      <TextInput label="Account name" isRequired placeholder="e.g. Business current account" {...field('name', 70)} />
    </section>
    <section className="form-row" aria-label="Bank account identifiers">
      <TextInput label="Account number" isOptional inputMode="numeric" {...field('accountNumber', 50)} />
      <TextInput label="IFSC code" isOptional autoCapitalize="characters" placeholder="e.g. HDFC0001234" {...field('ifsc', 11)} />
    </section>
  </>;
}

export function BankAccountModal({ company, multiCurrency, close, complete }) {
  const [draft, setDraft] = useState({ ...emptyAccount, currency: company.currency });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    if (busy || !draft.bankName.trim() || !draft.name.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api('/bank/accounts', { method: 'POST', body: draft });
      complete('Bank account added.');
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  }
  return <Modal title="Add bank account" close={() => { if (!busy) close(); }}>
    <form className="form-stack" onSubmit={submit}>
      <BankAccountFields {...{ draft, setDraft, busy }} />
      {multiCurrency && <label>Account currency<select value={draft.currency} disabled={busy}
        onChange={(event) => setDraft({ ...draft, currency: event.target.value })}>
        {currencies.map((code) => <option key={code} value={code}>{currencyOptionLabel(code)}</option>)}
      </select></label>}
      <ErrorBox>{error}</ErrorBox>
      <section className="modal-actions" aria-label="Bank account actions">
        <Button label="Cancel" onClick={close} isDisabled={busy} />
        <Button label="Add bank account" variant="primary" type="submit" isLoading={busy} isDisabled={!draft.bankName.trim() || !draft.name.trim()} />
      </section>
    </form>
  </Modal>;
}

export function BankAccounts({ data, company, canEdit, open }) {
  if (!data?.accounts.length) return null;
  return <section className="panel panel-padding plan-panel bank-accounts">
    <div className="panel-heading">
      <div><h2>Bank accounts</h2><p>Confirmed closing balances, statement coverage, and rows still to review.</p></div>
      {canEdit && <Button label="Add bank account" icon={<Plus size={16} aria-hidden="true" />} onClick={() => open({ kind: 'bank-account' })} />}
    </div>
    <div className="bank-account-grid">{data.accounts.map((account) => <article key={account.id} className="bank-account">
      <div className="bank-account-heading"><span className="feature-icon green"><Building2 size={17} /></span><div>
        <h3>{account.name}{account.currency && account.currency !== company.currency ? ` (${account.currency})` : ''}</h3>
        {(account.bankName || account.accountLastFour || account.ifsc) && <p>
          {[account.bankName, account.accountLastFour && `Ending in ${account.accountLastFour}`, account.ifsc].filter(Boolean).join(' · ')}
        </p>}

        <p>{account.asOf ? `${money(account.foreignClosing?.cents ?? account.closing, account.currency ?? company.currency)} closing balance on ${dateLabel(account.asOf)}` : 'Closing balance awaiting confirmation'}</p>
        {account.foreignClosing && <p>{money(account.closing, company.currency)} in workspace currency</p>}
      </div></div>
      {account.coverage.length > 0 && <p>Statement dates on file range from {dateLabel(account.coverage[0].start)} to {dateLabel(account.coverage.at(-1).end)}{account.gaps.length > 0 && ', with gaps'}.</p>}
      {account.gaps.length > 0 && <details><summary>{account.gaps.length} {account.gaps.length === 1 ? 'gap' : 'gaps'} in statement coverage</summary>
        <ul>{account.gaps.map(({ start, end }) => <li key={start}>{dateLabel(start)} to {dateLabel(end)}</li>)}</ul>
      </details>}
      <div className="bank-account-actions">
        {canEdit && <button className="button secondary" type="button" onClick={() => open({ kind: 'bank-import', account: account.id })}><FileUp size={15} /> Add statement</button>}
        {account.pending.length > 0 && (canEdit ?
          <button className="button primary" type="button" onClick={() => open({ kind: 'bank-import', account: account.id, pending: account.pending })}>Review {account.pending.length} pending {account.pending.length === 1 ? 'row' : 'rows'}</button> :
          <strong>{account.pending.length} pending {account.pending.length === 1 ? 'row' : 'rows'}</strong>)}
      </div>
    </article>)}</div>
  </section>;
}

export function BankImportModal({ company, multiCurrency, initialAccount, pending = null, close, complete, Breakdown }) {
  const [bankVersion, setBankVersion] = useState(0);
  const bank = useData('/bank', bankVersion);
  const [account, setAccount] = useState(initialAccount ?? '');
  const [newAccount, setNewAccount] = useState(false);
  const [draft, setDraft] = useState(emptyAccount);
  const [newCurrency, setNewCurrency] = useState(company.currency);
  const [rate, setRate] = useState('');
  const [file, setFile] = useState(null);
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);
  const [validation, setValidation] = useState(null);
  const [visibleIssues, setVisibleIssues] = useState(25);
  const [period, setPeriod] = useState({ start: '', end: '' });
  const [closing, setClosing] = useState('');
  const [acceptClosing, setAcceptClosing] = useState(false);
  const [choices, setChoices] = useState({});
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [working, setWorking] = useState('');
  const [refresh, setRefresh] = useState(0);
  const accounts = bank.data?.accounts ?? [];
  const issues = validation?.issues ?? [];
  const records = pending ?? validation?.records ?? [];
  const selected = accounts.find(({ id }) => id === account);
  const currency = selected?.currency ?? company.currency;
  const isForeign = currency !== company.currency;
  const order = validation?.assumedDateOrder;
  const approved = records.length > 0;
  const currentDay = today(company);
  const categories = new Map();
  for (const record of records) {
    const key = `${record.type}:${record.category}`;
    const group = categories.get(key) ?? { type: record.type, name: record.category, cents: 0, count: 0 };
    group.cents += record.foreignAmount?.cents ?? record.cents ?? Math.round(Number(record.amount) * 100);
    group.count++;
    categories.set(key, group);
  }

  useEffect(() => {
    if (!account && accounts.length === 1) setAccount(accounts[0].id);
  }, [account, accounts]);

  const request = selected && approved && (pending || (period.start && period.end && (!isForeign || rate))) ? JSON.stringify({
    account, choices,
    ...(pending ? { reviewIds: pending.map(({ id }) => id) } : {
      records, evidence: validation.evidence, period,
      ...(isForeign && { exchangeRate: rate }),
      ...(acceptClosing && closing !== '' && { closing: { date: period.end, amount: closing } }),
    }),
  }) : '';
  const currentPreview = preview?.request === request && preview.refresh === refresh ? preview : null;
  const checking = Boolean(request && !currentPreview);
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const data = await api('/bank/preview', { method: 'POST', body: JSON.parse(request), signal: controller.signal });
        if (!controller.signal.aborted) setPreview({ ...data, request, refresh });
      } catch (failure) {
        if (!controller.signal.aborted) setPreview({ error: failure.message, request, refresh });
      }
    }, 220);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [request, refresh]);

  async function addAccount() {
    if (working || !draft.bankName.trim() || !draft.name.trim()) return;
    setWorking('account');
    setError('');
    try {
      const saved = await api('/bank/accounts', { method: 'POST', body: { ...draft, currency: newCurrency } });
      setPreview(null);
      setChoices({});
      setAccount(saved.id);
      setNewAccount(false);
      setDraft(emptyAccount);
      setNewCurrency(company.currency);
      setRate('');
      setBankVersion((value) => value + 1);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setWorking('');
    }
  }

  async function checkFile(selectedFile, pdfPassword) {
    setWorking('checking');
    setError('');
    try {
      const { bankTransactions, readBankFile } = await import('./bank-import.js');
      const result = bankTransactions(await readBankFile(selectedFile, pdfPassword), company);
      setValidation(result);
      setNeedsPassword(false);
      setPassword('');
      const dates = result.records.map(({ date }) => date).sort();
      const statementEnd = result.closing?.date >= dates.at(-1) && result.closing.date <= currentDay ? result.closing.date : dates.at(-1);
      setPeriod({ start: dates[0] ?? '', end: statementEnd ?? '' });
      setClosing(result.closing ? (result.closing.cents / 100).toFixed(2) : '');
    } catch (failure) {
      setNeedsPassword(failure.name === 'BankPdfPasswordError');
      setError(failure.message);
    } finally {
      setWorking('');
    }
  }

  function selectFile(chosen) {
    setFile(chosen);
    setPassword('');
    setNeedsPassword(false);
    setValidation(null);
    setVisibleIssues(25);
    setError('');
    setPreview(null);
    setChoices({});
    setAcceptClosing(false);
    if (chosen) void checkFile(chosen);
  }

  function loadSample() {
    const csv = [
      'Date,Description,Amount',
      `${currentDay},Card processing adjustment,-15000.00`,
      `${currentDay},Software tools,-1200.00`,
    ].join('\n');
    selectFile(new File([csv], 'acme-overlapping-statement.csv', { type: 'text/csv' }));
  }

  async function submit(event) {
    event.preventDefault();
    if (working) return;
    if (needsPassword) { await checkFile(file, password); return; }
    if (!currentPreview?.checksum) return;
    setWorking('saving');
    setError('');
    try {
      const result = await api('/bank/import', { method: 'POST', body: { ...JSON.parse(request), checksum: currentPreview.checksum } });
      const messages = [`Imported ${result.imported} ${result.imported === 1 ? 'transaction' : 'transactions'}.`];
      if (result.skipped) messages.push(`Skipped ${result.skipped} already recorded.`);
      if (result.pending) messages.push(`${result.pending} left for review.`);
      complete(messages.join(' '));
    } catch (failure) {
      setError(failure.message);
      if (failure.code === 'RECHECK_STATEMENT') setRefresh((value) => value + 1);
    } finally {
      setWorking('');
    }
  }

  const rows = preview?.statuses ?? [];
  const counts = currentPreview?.counts;
  const impact = currentPreview?.impact;
  const effects = new Map(impact?.effects.map((item) => [item.index, item]) ?? []);
  const previewError = currentPreview?.error;
  return <Modal title={pending ? 'Review pending transactions' : approved ? 'Review bank statement' : 'Import a bank statement'}
    description={pending ? selected?.name : file?.name ?? 'Choose an account and upload a CSV, Excel, or text-based PDF statement.'}
    className="bank-import-preview" close={() => { if (working !== 'saving') close(); }}>
    <form className="form-stack bank-review-form" onSubmit={submit}>
      {!pending && <>
        <div className="bank-account-select">
          <label>Bank account<select value={account} disabled={Boolean(working)} onChange={(event) => { setAccount(event.target.value); setChoices({}); setRate(''); }}>
            <option value="">{bank.loading ? 'Loading accounts…' : 'Select an account'}</option>
            {accounts.map(({ id, name: label, currency: accountCurrency = company.currency }) => <option key={id} value={id}
              disabled={!multiCurrency && accountCurrency !== company.currency}>{label}{accountCurrency !== company.currency ? ` (${accountCurrency})` : ''}</option>)}
          </select></label>
          <button className="button secondary" type="button" onClick={() => setNewAccount(!newAccount)}><Plus size={16} /> Add account</button>
        </div>
        {newAccount && <fieldset className="form-stack bank-account-fields">
          <legend>New bank account</legend>
          <BankAccountFields draft={draft} setDraft={setDraft} busy={Boolean(working)} addAccount={addAccount} />
          {multiCurrency && <label>Account currency<select value={newCurrency} onChange={(event) => setNewCurrency(event.target.value)}>
            {currencies.map((code) => <option key={code} value={code}>{currencyOptionLabel(code)}</option>)}
          </select></label>}
          <section className="modal-actions" aria-label="New account actions">
            <Button label="Cancel" onClick={() => setNewAccount(false)} isDisabled={Boolean(working)} />
            <Button label="Create account" variant="primary" isLoading={working === 'account'}
              isDisabled={Boolean(working) || !draft.bankName.trim() || !draft.name.trim()} onClick={addAccount} />
          </section>
        </fieldset>}
        <label>Statement file<input aria-label="Bank file" type="file" accept=".csv,.xlsx,.pdf" disabled={Boolean(working)}
          onChange={(event) => selectFile(event.target.files?.[0] ?? null)} />
          <small>{selected && `Use a statement in ${currency}. `}5 MB and 1,000 transactions per file. The source file and PDF password stay in your browser.</small>
        </label>
        {company.demo && <button type="button" className="button secondary bank-sample-button" disabled={Boolean(working)} onClick={loadSample}><FileUp size={16} /> Load sample statement</button>}
        {needsPassword && <label>PDF password<input type="password" autoComplete="off" required value={password}
          onChange={(event) => setPassword(event.target.value)} /></label>}
        {working === 'checking' && <p role="status">Reading the statement…</p>}
        {!!issues.length && <div className="bank-file-issues">
          <ErrorBox>Correct these issues before importing.</ErrorBox>
          <ol className="bank-issue-list">{issues.slice(0, visibleIssues).map(({ location, field, message }, index) => <li key={index}>
            <strong>{[location, field].filter(Boolean).join(' · ')}</strong> {message}
          </li>)}</ol>
          {issues.length > visibleIssues && <button type="button" className="text-link" onClick={() => setVisibleIssues(visibleIssues + 25)}>Show more issues</button>}
        </div>}
        {approved && <>
          <div className="form-row">
            <label>Statement start<input aria-label="Statement start" type="date" value={period.start} max={period.end || currentDay} required
              onChange={(event) => setPeriod({ ...period, start: event.target.value })} /></label>
            <label>Statement end<input aria-label="Statement end" type="date" value={period.end} min={period.start} max={currentDay} required
              onChange={(event) => setPeriod({ ...period, end: event.target.value })} /></label>
          </div>
          {isForeign && <label>Statement exchange rate<input type="number" min="0.00000001" max="99999999.99999999" step="0.00000001"
            value={rate} required onChange={(event) => setRate(event.target.value)} />
            <small>Enter how many {company.currency} equal 1 {currency}. This rate applies to new transactions and the confirmed closing balance.</small>
          </label>}
          <div className="bank-closing">
            <label className="checkbox-label"><input type="checkbox" checked={acceptClosing}
              onChange={(event) => setAcceptClosing(event.target.checked)} /> Confirm the closing balance for this account</label>
            {acceptClosing && <label>Closing balance ({currencyLabel(currency)})<input type="number" step="0.01" value={closing} required
              onChange={(event) => setClosing(event.target.value)} /></label>}
            {bank.data?.workspaceBalance && <p>A workspace-wide cash balance currently takes precedence for runway. The account’s closing balance is saved for reconciliation.</p>}
            {selected?.asOf && <p>Latest confirmed close for {selected.name} is {dateLabel(selected.asOf)}.</p>}
          </div>
          {order && <p>Ambiguous dates use {order === 'mdy' ? 'month/day/year' : 'day/month/year'}.</p>}
        </>}
      </>}
      {approved && <>
        <div className="bank-review-status" role="status"><ClipboardList size={18} aria-hidden="true" /><div>
          <strong>{records.length} {records.length === 1 ? 'row' : 'rows'} in this review</strong>
          {checking && request && <p>Checking the account ledger…</p>}
          {!account && <p>Choose an account to check for overlapping transactions.</p>}
          {counts && <p>{counts.duplicate} already recorded · {counts.new} to import · {counts.pending} pending review</p>}
        </div></div>
        <ImportImpact impact={impact} currency={company.currency} reviewing={counts?.pending > 0} />
        {!pending && <Breakdown rows={[...categories.values()]} currency={currency}
          title="Statement totals" description="All rows in the file before overlap decisions" />}
        <div className="table-scroll bank-preview-table" tabIndex={0} role="region" aria-label="Statement review rows">
          <table><thead><tr><th>Transaction</th><th>Category</th><th className="numeric">Amount</th><th>Review</th></tr></thead>
            <tbody>{records.map(({ date, description, type, amount, cents, category, foreignAmount }, index) => {
              const status = rows[index];
              const effect = effects.get(index);
              const suggestion = currentPreview?.suggestions?.[index];
              const selectCategory = (name) => setValidation({ ...validation,
                records: records.map((record, row) => row === index ? { ...record, category: name } : record) });
              return <tr key={pending ? records[index].id : index}>
                <td><div className="table-description"><span>{description}<small>{dateLabel(date)}</small></span></div></td>
                <td>{pending ? category : <select aria-label={`Category for ${description}, row ${index + 1}`} value={category} disabled={!!working}
                  onChange={(event) => selectCategory(event.target.value)}>
                  {categoryOptions(company, type).map((item) => <option key={item}>{item}</option>)}
                </select>}
                  {!pending && suggestion && categoryOptions(company, type).includes(suggestion.category) && (suggestion.category === category ?
                    <small className="table-note">Saved merchant · {suggestion.merchant}</small> :
                    <button className="text-link" type="button" disabled={Boolean(working)} onClick={() => selectCategory(suggestion.category)}>
                      Use {suggestion.category} · {suggestion.merchant}
                    </button>)}
                </td>
                <td className={`numeric amount ${type === 'income' ? 'positive' : ''}`}>{type === 'income' ? '+' : '−'}{money(foreignAmount?.cents ?? cents ?? Math.round(Number(amount) * 100), foreignAmount?.currency ?? currency, 2)}</td>
                <td>{status?.kind === 'review' ? <div className="bank-review-choice">
                  <select aria-label={`Review ${description}, row ${index + 1}`} value={choices[index] ?? 'pending'} disabled={!!working}
                    onChange={(event) => setChoices({ ...choices, [index]: event.target.value })}>
                    <option value="pending">Leave pending</option><option value="duplicate">Already recorded</option><option value="new">Separate payment</option>
                  </select>
                  <small>Possible match · {status.candidates[0].description}{status.candidates.length > 1 && ` and ${status.candidates.length - 1} more`}</small>
                  {effect?.canDuplicate && <small className={effect.changesRunway ? 'plan-warning' : ''}>
                    {effect.changesRunway ? `${runwayLabel(effect.repeated)} if repeated · ${runwayLabel(effect.separate)} if separate` : 'This row alone does not change runway.'}
                  </small>}
                  {effect && !effect.canDuplicate && <small className="plan-warning">The other review choices use the available matching transactions.</small>}
                </div> : status ? <span className={`plan-tag plan-tag-${status.kind}`}>{status.kind === 'duplicate' ? 'Already recorded' : 'New transaction'}</span> : '—'}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </>}
      <ErrorBox>{error || previewError || bank.error || (isForeign && !multiCurrency && 'Importing or reviewing foreign-currency transactions requires Team.')}</ErrorBox>
      <div className="modal-actions">
        <button type="button" className="button secondary" disabled={working === 'saving'} onClick={close}>Close</button>
        {needsPassword ? <button className="button primary" disabled={!!working || !password}>Unlock PDF</button> :
          approved && <button className="button primary" disabled={!!working || !currentPreview?.checksum}>
            {working === 'saving' ? 'Saving…' : pending ? 'Save review' : 'Save statement review'}
          </button>}
      </div>
    </form>
  </Modal>;
}
