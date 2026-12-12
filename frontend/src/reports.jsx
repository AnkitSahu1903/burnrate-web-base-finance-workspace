import { ArrowDownToLine, FileSpreadsheet, FileText } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { useEffect, useRef, useState } from 'react';
import { fiscalYearLabel, monthStart } from '../../shared/finance.js';
import { apiResponse, dateLabel, money, useData } from './api.js';
import { native, shareNativeFile } from './native.js';
import { ErrorBox, PageTitle } from './ui.jsx';

const scopeOptions = [
  { key: 'all', label: 'All', previewLabel: 'All transactions', description: 'Income, expenses, cash balance, and runway.' },
  { key: 'income', label: 'Credits', previewLabel: 'Credits only', description: 'All credits, including sales and funding.' },
  { key: 'expense', label: 'Debits', previewLabel: 'Debits only', description: 'All recorded debits.' },
];
const reportContentType = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function previewReport(history, months, scope) {
  if (!history) return null;
  const { asOf: end } = history;
  const since = months === 'all' ? history.fiscalStart : monthStart(new Date(end), 1 - Number(months)).toISOString().slice(0, 10);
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

export function Reports({ company, version, passwordProtection = true, showUpgrade, fiscal, fiscalControl }) {
  const [duration, setDuration] = useState(null);
  const [scope, setScope] = useState('all');
  const [encryptPdf, setEncryptPdf] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [protectedReport, setProtectedReport] = useState(null);
  const [retry, setRetry] = useState(0);
  const pendingDownload = useRef(null);
  const { data: history, loading, error: historyError } = useData(`/reports/history?fiscalYear=${fiscal.year}`, `${version}:${retry}:${company.timeZone}`);
  const maxMonths = history?.maxMonths ?? 0;
  const months = !duration || duration === 'all' || !maxMonths ? 'all' : String(Math.min(duration, maxMonths));
  const preview = previewReport(history, months, scope);
  const canDownload = Boolean(!loading && preview && (scope === 'all' || preview.count > 0));
  const selectedScope = scopeOptions.find(({ key }) => key === scope);

  useEffect(() => () => pendingDownload.current?.abort(), []);

  async function download(format) {
    if (!canDownload || pendingDownload.current) return;
    const controller = new AbortController();
    pendingDownload.current = controller;
    const { signal } = controller;
    const encrypted = format === 'pdf' && passwordProtection && encryptPdf;
    const query = new URLSearchParams({ months, scope, fiscalYear: fiscal.year });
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
      const contentType = res.headers.get('content-type')?.split(';')[0].trim();
      if (contentType !== reportContentType[format]) throw new Error('The server returned an unexpected report format. Try again.');
      if (encrypted && !/^[A-Za-z0-9]{8}$/.test(password || '')) {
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
    <PageTitle title="Reports" description="Export your financial records as a PDF or Excel workbook.">{fiscalControl}</PageTitle>
    <section className="reports-layout" aria-label="Report builder">
      <Card className="panel report-card" padding={0}>
        <section aria-labelledby="report-filters-title">
          <h2 id="report-filters-title">Configure report</h2>
          <label className="report-field">
            <span>Reporting period</span>
            <select aria-describedby="report-history" value={months} onChange={(event) => setDuration(event.target.value)} disabled={loading || !maxMonths || Boolean(busy)}>
              <option value="all">{fiscalYearLabel(fiscal.year)}</option>
              {Array.from({ length: Math.max(0, maxMonths - 1) }, (_, index) => index + 1).map((count) => (
                <option key={count} value={count}>{count === 1 ? 'Final month of period' : `Last ${count} months of period`}</option>
              ))}
            </select>
          </label>
          <p className="report-help" id="report-history">
            {loading && 'Checking transaction history…'}
            {!loading && history?.firstDate && <>Records start on <time dateTime={history.firstDate}>{dateLabel(history.firstDate)}</time>.</>}
            {!loading && history && !history.firstDate && 'There are no recorded transactions in this fiscal year.'}
          </p>
          {historyError && <section className="report-history-error" aria-label="Report history error">
            <ErrorBox>{historyError}</ErrorBox><Button label="Retry" size="sm" onClick={() => setRetry((value) => value + 1)} />
          </section>}
          <section className="report-field" aria-label="Transaction selection">
            <p className="report-field-label" aria-hidden="true">Transactions to include</p>
            <SegmentedControl label="Transactions to include" value={scope} onChange={setScope} isDisabled={Boolean(busy)}>
              {scopeOptions.map(({ key, label }) => <SegmentedControlItem key={key} value={key} label={label} />)}
            </SegmentedControl>
            <p className="report-help">{selectedScope.description}</p>
          </section>
          <section className="report-security" aria-label="PDF security">
            {passwordProtection ? <label className="report-protection"><input type="checkbox" checked={encryptPdf} onChange={(event) => setEncryptPdf(event.target.checked)} disabled={Boolean(busy)} /> Password-protect PDF</label> :
              <Button label="Password-protect PDF" size="sm" variant="ghost" onClick={() => showUpgrade('Password-protect PDF', 'team')} />}
            <p className="report-help">Applies to PDF downloads.</p>
          </section>
        </section>
      </Card>
      <Card className="panel report-output" padding={0}>
        <section className="report-preview" aria-labelledby="report-preview-title">
          <h2 id="report-preview-title">Export preview</h2>
          <section aria-live="polite" aria-busy={loading} aria-label="Selected report contents">
            {preview ? <>
              <p className="report-coverage">
                {preview.start && preview.start !== preview.end && <><time dateTime={preview.start}>{dateLabel(preview.start)}</time> to </>}
                {!preview.start && 'Through '}
                <time dateTime={preview.end}>{dateLabel(preview.end)}</time> · {selectedScope.previewLabel}
              </p>
              <dl className="report-preview-metrics">
                <div><dt>{scope === 'all' ? 'Net cash movement' : 'Total amount'}</dt><dd>{money(preview.cents, company.currency)}</dd></div>
                <div><dt>Matching transactions</dt><dd>{preview.count.toLocaleString()}</dd></div>
              </dl>
              {!preview.count && maxMonths > 0 && <p className="report-no-matches">
                {scope === 'all' ? 'No transactions in this period.' : 'No matches. Choose a different period or transaction type.'}
              </p>}
            </> : <p className="report-preview-message">{historyError ? 'Reload transaction history to preview the export.' : 'Loading transaction history…'}</p>}
          </section>
        </section>
        <section className="report-downloads" aria-labelledby="report-download-title" aria-busy={Boolean(busy)}>
          <h2 id="report-download-title">Download report</h2>
          <ul className="report-formats">
            {[{ key: 'pdf', Icon: FileText, title: 'PDF', help: 'For sharing or printing' },
              { key: 'xlsx', Icon: FileSpreadsheet, title: 'Excel', help: 'Editable workbook' }].map(({ key, Icon, title, help }) => <li className="report-format" key={key}>
              <Icon size={19} aria-hidden="true" />
              <div><h3>{title}</h3><p>{help}</p></div>
              <Button label={`Download ${title}`} variant={key === 'pdf' ? 'primary' : 'secondary'} isLoading={busy === key}
                isDisabled={!canDownload || Boolean(busy && busy !== key)} onClick={() => download(key)} icon={<ArrowDownToLine size={15} aria-hidden="true" />} />
            </li>)}
          </ul>
          {protectedReport && <div className="report-password" role="status">
            <div><strong>PDF password</strong><p>Enter this password to open {protectedReport.filename}.</p></div>
            <code>{protectedReport.password}</code>
          </div>}
          <ErrorBox>{error}</ErrorBox>
        </section>
      </Card>
    </section>
  </>;
}
