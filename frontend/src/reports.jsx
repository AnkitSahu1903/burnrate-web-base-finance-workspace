import { ArrowDownLeft, ArrowDownToLine, ArrowUpRight, CalendarDays, FileSpreadsheet, FileText, Layers } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { monthStart } from '../../shared/finance.js';
import { reportScopes } from '../../shared/report-scopes.js';
import { apiResponse, dateLabel, money, useData } from './api.js';
import { native, shareNativeFile } from './native.js';
import { ErrorBox, PageTitle } from './ui.jsx';

const scopeOptions = [
  { key: 'all', Icon: Layers, color: 'purple', description: 'Income, expenses, cash balance, and runway' },
  { key: 'income', Icon: ArrowDownLeft, color: 'green', description: 'All credits, including sales and funding' },
  { key: 'expense', Icon: ArrowUpRight, color: 'purple', description: 'All recorded debits' },
];

function previewReport(history, months, scope) {
  if (!history) return null;
  const { asOf: end } = history;
  const since = months === 'all' ? null : monthStart(new Date(end), 1 - Number(months)).toISOString().slice(0, 10);
  const firstMonth = since?.slice(0, 7);
  const matching = history.months.filter((row) => (
    (!firstMonth || row.month >= firstMonth) &&
    (scope === 'all' || row.scope === scope || (scope === 'income' && row.scope === 'sales'))
  ));
  let count = 0;
  let cents = 0;
  for (const row of matching) {
    count += row.count;
    cents += scope === 'all' && row.scope === 'expense' ? -row.cents : row.cents;
  }
  return { start: since ?? matching[0]?.firstDate, end, count, cents };
}

export function Reports({ company, version, passwordProtection = true, showUpgrade }) {
  const [duration, setDuration] = useState(null);
  const [scope, setScope] = useState('all');
  const [encryptPdf, setEncryptPdf] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [protectedReport, setProtectedReport] = useState(null);
  const [retry, setRetry] = useState(0);
  const pendingDownload = useRef(null);
  const { data: history, loading, error: historyError } = useData('/reports/history', `${version}:${retry}:${company.timeZone}`);
  const maxMonths = history?.maxMonths ?? 0;
  const months = duration === 'all' || !maxMonths ? 'all' : String(Math.min(duration ?? 3, maxMonths));
  const preview = previewReport(history, months, scope);
  const canDownload = !loading && preview && (scope === 'all' || preview.count > 0) && !busy;

  useEffect(() => () => pendingDownload.current?.abort(), []);

  async function download(format) {
    if (!canDownload || pendingDownload.current) return;
    const controller = new AbortController();
    pendingDownload.current = controller;
    const { signal } = controller;
    const encrypted = format === 'pdf' && passwordProtection && encryptPdf;
    const query = new URLSearchParams({ months, scope });
    if (encrypted) query.set('encrypted', 'true');
    setError('');
    setBusy(format);
    try {
      const res = await apiResponse(`/reports/${format}?${query}`, { signal });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.message || 'Could not download the report.');
      }
      const password = res.headers.get('X-Report-Password');
      if (encrypted && (!/^[A-Za-z0-9]{8}$/.test(password || '') || !res.headers.get('content-type')?.startsWith('application/pdf'))) {
        throw new Error('Could not download a password-protected PDF. Try again.');
      }
      const filename = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || `burnrate-financial-report.${format}`;
      const blob = await res.blob();
      if (signal.aborted) return;
      if (native) await shareNativeFile(blob, filename);
      else {
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        anchor.hidden = true;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      if (encrypted) setProtectedReport({ filename, password });
    } catch (failure) {
      if (!signal.aborted) setError(failure.message);
    } finally {
      pendingDownload.current = null;
      if (!signal.aborted) setBusy('');
    }
  }

  return <>
    <PageTitle title="Reports" description="Choose a period and transaction type, then download a PDF or Excel report." />
    <div className="reports-layout">
      <section className="panel report-card" aria-labelledby="report-filters-title">
        <h2 id="report-filters-title">Report filters</h2>
        <div className="report-period">
          <span className="feature-icon purple" aria-hidden="true"><CalendarDays size={21} /></span>
          <div>
            <label htmlFor="report-duration">Reporting period</label>
            <p id="report-history">
              {loading && 'Checking transaction history…'}
              {!loading && history?.firstDate && <>Records start on <time dateTime={history.firstDate}>{dateLabel(history.firstDate)}</time>.</>}
              {!loading && history && !maxMonths && 'There are no recorded transactions yet.'}
            </p>
          </div>
          <select id="report-duration" aria-describedby="report-history" value={months} onChange={(event) => setDuration(event.target.value)} disabled={loading || !maxMonths || Boolean(busy)}>
            {Array.from({ length: maxMonths }, (_, index) => index + 1).map((count) => (
              <option key={count} value={count}>{count === 1 ? 'This month' : `Last ${count} months`}</option>
            ))}
            <option value="all">All history</option>
          </select>
        </div>
        {historyError && <div className="report-history-error">
          <ErrorBox>{historyError}</ErrorBox>
          <button type="button" className="button secondary" onClick={() => setRetry((value) => value + 1)}>Retry</button>
        </div>}
        <fieldset className="report-scope" disabled={Boolean(busy)}>
          <legend>Transactions to include</legend>
          <div className="report-scope-options">
            {scopeOptions.map(({ key, Icon, color, description }) => <label key={key} className="report-scope-option">
              <span className={`feature-icon ${color}`} aria-hidden="true"><Icon size={18} /></span>
              <input type="radio" name="report-scope" value={key} checked={scope === key} onChange={() => setScope(key)} />
              <span className="report-scope-copy"><strong>{reportScopes[key]}</strong><span>{description}</span></span>
            </label>)}
          </div>
        </fieldset>
      </section>
      <div className="report-output">
        <section className="report-preview" aria-labelledby="report-preview-title">
          <h2 id="report-preview-title">Export preview</h2>
          <div aria-live="polite" aria-busy={loading}>
            {preview ? <>
              <p className="report-preview-scope">{reportScopes[scope]}</p>
              <p className="report-coverage">
                {preview.start && preview.start !== preview.end && <><time dateTime={preview.start}>{dateLabel(preview.start)}</time> to </>}
                {!preview.start && 'Through '}
                <time dateTime={preview.end}>{dateLabel(preview.end)}</time>
              </p>
              <dl>
                <div><dt>Matching transactions</dt><dd>{preview.count.toLocaleString()}</dd></div>
                <div><dt>{scope === 'all' ? 'Net cash movement' : 'Total amount'}</dt><dd>{money(preview.cents, company.currency)}</dd></div>
              </dl>
              {!preview.count && maxMonths > 0 && <p className="report-no-matches">
                {scope === 'all' ? 'No transactions in this period.' : 'No matches. Choose a different period or transaction type.'}
              </p>}
            </> : <p className="report-preview-message">{historyError ? 'Reload transaction history to preview the export.' : 'Loading transaction history…'}</p>}
          </div>
        </section>
        <section className="panel report-downloads" aria-labelledby="report-download-title" aria-busy={Boolean(busy)}>
          <h2 id="report-download-title">Download report</h2>
          <div className="report-format">
            <span className="feature-icon purple" aria-hidden="true"><FileText size={19} /></span>
            <div><h3>PDF</h3><p>For sharing or printing</p></div>
            <button type="button" className="button primary" disabled={!canDownload} onClick={() => download('pdf')}>
              <ArrowDownToLine size={16} aria-hidden="true" />{busy === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}
            </button>
            {passwordProtection ? <label className="report-protection"><input type="checkbox" checked={encryptPdf} onChange={(event) => setEncryptPdf(event.target.checked)} disabled={Boolean(busy)} /> Password-protect PDF</label> :
              <button type="button" className="button secondary" onClick={() => showUpgrade('Password-protect PDF', 'team')}>Password-protect PDF</button>}
          </div>
          <div className="report-format">
            <span className="feature-icon green" aria-hidden="true"><FileSpreadsheet size={19} /></span>
            <div><h3>Excel</h3><p>Editable workbook</p></div>
            <button type="button" className="button secondary" disabled={!canDownload} onClick={() => download('xlsx')}>
              <ArrowDownToLine size={16} aria-hidden="true" />{busy === 'xlsx' ? 'Preparing Excel…' : 'Download Excel'}
            </button>
          </div>
          {protectedReport && <div className="report-password" role="status">
            <div><strong>PDF password</strong><p>Enter this password to open {protectedReport.filename}.</p></div>
            <code>{protectedReport.password}</code>
          </div>}
          <ErrorBox>{error}</ErrorBox>
        </section>
      </div>
    </div>
  </>;
}
