import { AlertTriangle, ArrowDownToLine, ArrowRight, Bell, CalendarDays, ChartNoAxesCombined, ChartPie, CheckCircle2, FileSpreadsheet, FileText, Hourglass, ListOrdered, ShieldCheck, SlidersHorizontal, Trash2, UserPlus, Wallet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { roles } from '../../shared/constants.js';
import { businessDay, project } from '../../shared/finance.js';
import { api, cashFlowLabel, dateLabel, money, projectedMonthlyCashLabel, runwayLabel, signedMoney, today, useData } from './api.js';
import { Categories, Trends } from './dashboard.jsx';
import { Empty, ErrorBox, Forward, Modal, PageTitle } from './ui.jsx';

export function Analytics({ stats, company, months, setMonths }) {
  const [quarterly, setQuarterly] = useState(false);
  const [bar, setBar] = useState(false);
  return <>
    <PageTitle title="Analytics" description="Explore cash trends and see where your money goes.">
      <div className="segmented" aria-label="Trend grouping"><button className={!quarterly ? 'selected' : ''} aria-pressed={!quarterly} onClick={() => setQuarterly(false)}>Monthly</button><button className={quarterly ? 'selected' : ''} aria-pressed={quarterly} onClick={() => setQuarterly(true)}>Quarterly</button></div>
    </PageTitle>
    <div className="analytics-grid">
      <Trends stats={stats} currency={company.currency} months={months} setMonths={setMonths} quarterly={quarterly} />
      <div className="analytics-category"><div className="section-controls"><div className="segmented" aria-label="Category chart style"><button className={!bar ? 'selected' : ''} aria-pressed={!bar} onClick={() => setBar(false)}>Donut</button><button className={bar ? 'selected' : ''} aria-pressed={bar} onClick={() => setBar(true)}>Bar</button></div></div><Categories stats={stats} currency={company.currency} bar={bar} /></div>
    </div>
    <section className="panel recent-panel"><div className="panel-heading"><div><h2>Monthly cash flow</h2><p>Recorded income minus expenses for each month</p></div></div>
      <div className="table-scroll"><table><thead><tr><th>Month</th><th className="numeric">Expenses</th><th className="numeric">Income</th><th className="numeric">Net cash flow</th></tr></thead>
        <tbody>{[...stats.trend].reverse().map((row) => <tr key={row.month}><td>{dateLabel(row.month, { month: 'long', year: 'numeric' })}{row.month === stats.current.month && <small className="table-note">Month to date</small>}</td><td className="numeric amount">{money(row.expense, company.currency, 2)}</td><td className="numeric amount">{money(row.income, company.currency, 2)}</td><td className="numeric amount" data-flow={Math.sign(-row.net)}>{money(-row.net, company.currency, 2)}</td></tr>)}</tbody>
      </table></div>
    </section>
  </>;
}

function ProjectedMonthlyCash({ net, currency }) {
  if (net === null) return <p>Monthly cash flow unavailable</p>;
  return <p className="forecast-flow" data-flow={Math.sign(-net)}>{projectedMonthlyCashLabel(-net, currency)}</p>;
}

function depletionLabel({ depletion, net }) {
  if (depletion) return dateLabel(depletion);
  if (net === null) return 'Unavailable';
  return net <= 0 ? 'None projected' : 'More than 100 years';
}

export function Runway({ stats, company }) {
  const { cash, forecast, current, categories } = stats;
  const { currency } = company;
  const { months: target, gap } = forecast.target;
  const bankReserve = cash.ledger.balance;
  const projected = forecast.net === null ? null : -forecast.net;
  const thresholdScale = Math.max(target, forecast.months ?? 0) * 1.15;
  const thresholdText = gap === null
    ? projected === null ? 'No runway estimate to compare with this threshold.' : 'The runway alert threshold applies when projected expenses exceed income.'
    : gap === 0 ? 'Projected runway is at the alert threshold.' : `${Math.abs(gap).toFixed(1)} months ${gap < 0 ? 'below' : 'above'} the alert threshold.`;
  return <>
    <PageTitle title="Runway forecast" description="Estimate how long your cash will last and what changes when expenses rise or fall.">
      <a className="button secondary" href="#settings"><SlidersHorizontal size={16} /> Workspace settings</a>
    </PageTitle>
    <section className="panel forecast-summary">
      <span className="feature-icon orange"><Hourglass size={22} /></span>
      <div>
        <h2>{runwayLabel(forecast)}</h2>
        {projected === null ? <p>Record an operating transaction to start forecasting.</p> : <ProjectedMonthlyCash net={forecast.net} currency={currency} />}
        {forecast.months !== null && <p>{forecast.depletion ? `Estimated cash depletion on ${depletionLabel(forecast)}.` : 'Projected depletion is more than 100 years away.'}</p>}
      </div>
      <div className="forecast-cash">
        <dl>
          <div><dt>Bank cash reserve</dt><dd data-flow={Math.sign(bankReserve)}>{signedMoney(bankReserve, currency)}</dd></div>
          {cash.balance !== bankReserve && <div><dt>Cash used for runway</dt><dd data-flow={Math.sign(cash.balance)}>{signedMoney(cash.balance, currency)}</dd></div>}
        </dl>
        <small>As of {dateLabel(stats.asOf)}</small>
      </div>
    </section>
    <div className="forecast-details">
      <section className="panel explanatory">
        <h2>Projected monthly cash flow</h2>
        {forecast.provisional && <p>Early estimate based on the current month’s operating pace.</p>}
        {projected === null ? <p>Waiting for operating transactions.</p> : <dl>
          <div><dt>Income</dt><dd>{money(forecast.income, currency)}</dd></div>
          <div><dt>Expenses</dt><dd>{money(forecast.expense, currency)}</dd></div>
          <div><dt>{cashFlowLabel(projected)}</dt><dd data-flow={Math.sign(projected)}>{signedMoney(projected, currency)}</dd></div>
        </dl>}
      </section>
      <section className="panel explanatory">
        <h2>{target}-month alert threshold</h2>
        <p>{thresholdText}</p>
        {gap !== null && <div className="threshold-graphic" data-risk={gap < 0} aria-hidden="true">
          <div className="threshold-rail">
            <span className="threshold-fill" style={{ width: `${forecast.months / thresholdScale * 100}%` }} />
            <span className="threshold-marker" style={{ left: `${target / thresholdScale * 100}%` }} />
          </div>
          <div className="threshold-legend"><span><i />Projected runway</span><span><i />Alert threshold</span></div>
        </div>}
        <Forward href="#settings">View threshold settings</Forward>
      </section>
    </div>
    <div className="scenario-grid">{stats.scenarios.map((scenario) => <section className={`panel scenario ${scenario.change === 0 ? 'scenario-base' : ''}`} key={scenario.change}>
      <h2>{scenario.change === 0 ? 'Current plan' : scenario.change > 0 ? 'Higher costs' : 'Reduced costs'}</h2>
      <p>{scenario.change > 0 ? '+15% expenses' : scenario.change < 0 ? '−15% expenses' : 'Recent spending and income'}</p>
      <strong className="scenario-status">{runwayLabel(scenario)}</strong>
      <ProjectedMonthlyCash net={scenario.net} currency={currency} />
      <dl><div><dt>Estimated depletion</dt><dd>{depletionLabel(scenario)}</dd></div></dl>
    </section>)}</div>
    {forecast.net !== null && <CustomScenario stats={stats} currency={currency} />}
    {current.net > 0 && <section className="panel explanatory burn-breakdown">
      <h2>What drove this month’s cash burn</h2>
      <p>{money(current.expense, currency)} in expenses and {money(current.income, currency)} in income resulted in <b data-flow="-1">{signedMoney(-current.net, currency)}</b> in net cash flow this month.</p>
      <dl>{categories.map(({ name, cents }) => <div key={name}><dt>{name}</dt><dd>{money(cents, currency)}</dd></div>)}</dl>
    </section>}
    <section className="panel explanatory">
      <h2>How the forecast works</h2>
      <p>Runway divides available cash by projected operating cash burn. It uses the bank cash reserve from recorded transactions, or the closing balance from Settings adjusted for cash in and out after the closing date.</p>
      <p>The forecast uses up to three completed months and gives more weight to recent months. Before the first month closes, it uses the current month’s pace.</p>
      <p>Completed months used <strong>{forecast.historyMonths}</strong></p>
    </section>
  </>;
}

function CustomScenario({ stats, currency }) {
  const [cost, setCost] = useState('');
  const [price, setPrice] = useState('');
  const expenseChange = Number(cost);
  const revenueChange = Number(price);
  const valid = Number.isFinite(expenseChange) && Math.abs(expenseChange) <= 999999999999.99 && Number.isFinite(revenueChange) && revenueChange >= -100 && revenueChange <= 1000;
  const scenario = valid ? project(stats.cash.balance, {
    expense: Math.max(0, stats.forecast.expense + Math.round(expenseChange * 100)),
    income: Math.round(stats.forecast.income * ((100 + revenueChange) / 100)),
  }, new Date(stats.asOf)) : null;
  return <section className="panel explanatory burn-breakdown">
    <h2>Custom scenario</h2>
    <p>Model a monthly cost such as a new hire, a change in revenue, or both.</p>
    <div className="form-stack scenario-inputs"><div className="form-row">
      <label>Monthly expense change ({currency})<input type="number" step="0.01" placeholder="0.00" value={cost} onChange={(event) => setCost(event.target.value)} /></label>
      <label>Monthly income change (%)<input type="number" min="-100" max="1000" step="0.1" placeholder="0" value={price} onChange={(event) => setPrice(event.target.value)} /></label>
    </div></div>
    {scenario ? <>
      <div className="custom-scenario-result" aria-live="polite">
        <span>Projected runway</span>
        <strong className="scenario-status">{runwayLabel(scenario)}</strong>
        <ProjectedMonthlyCash net={scenario.net} currency={currency} />
      </div>
      <dl><div><dt>Projected depletion</dt><dd>{depletionLabel(scenario)}</dd></div></dl>
    </> : <ErrorBox>Enter a valid expense change and an income change from −100% to 1,000%.</ErrorBox>}
  </section>;
}

export function Alerts({ stats, company }) {
  return <>
    <PageTitle title="Alerts" description="Review changes that may affect your cash runway.">
      <a className="button secondary" href="#settings"><SlidersHorizontal size={16} /> Alert settings</a>
    </PageTitle>
    <section className="panel alert-panel">
      <div className="panel-heading"><div><h2>Active alerts</h2><p>Runway threshold of {company.threshold} months</p></div><Bell size={20} /></div>
      {stats.alerts.length ? stats.alerts.map((alert) => <article className="alert-row" key={alert.id}><span className={`feature-icon ${alert.level === 'critical' ? 'orange' : 'purple'}`}><AlertTriangle size={20} /></span><div><h3>{alert.title}</h3><p>{alert.message}</p></div><Forward href={alert.id === 'runway' ? '#runway' : '#analytics'}>Review</Forward></article>) :
        <Empty title={stats.forecast.status === 'insufficient' ? 'Waiting for forecast data' : 'No active alerts'}>{stats.forecast.status === 'insufficient' ? 'Record operating transactions to start calculating runway alerts.' : 'Runway and spending are within the alert limits.'}</Empty>}
    </section>
  </>;
}

export function Reports({ company }) {
  const [months, setMonths] = useState('3');
  const [encryptPdf, setEncryptPdf] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [protectedReport, setProtectedReport] = useState(null);
  const pendingDownload = useRef(null);
  const end = businessDay(company);
  const endDate = end.toISOString().slice(0, 10);
  const startDate = months === 'all' ? null : new Date(Date.UTC(
    end.getUTCFullYear(), end.getUTCMonth() + 1 - Number(months), 1,
  )).toISOString().slice(0, 10);

  useEffect(() => () => pendingDownload.current?.abort(), []);

  async function download(format) {
    if (pendingDownload.current) return;
    const controller = new AbortController();
    pendingDownload.current = controller;
    const { signal } = controller;
    const encrypted = format === 'pdf' && encryptPdf;
    const query = new URLSearchParams({ months });
    if (encrypted) query.set('encrypted', 'true');
    setError('');
    setBusy(format);
    try {
      const res = await fetch(`/api/reports/${format}?${query}`, { signal });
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
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      anchor.hidden = true;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (encrypted) setProtectedReport({ filename, password });
    } catch (failure) {
      if (!signal.aborted) setError(failure.message);
    } finally {
      pendingDownload.current = null;
      if (!signal.aborted) setBusy('');
    }
  }
  return <>
    <PageTitle title="Reports" description="Export your workspace finances as a PDF report or an Excel workbook." />
    <div className="reports-layout">
      <section className="panel report-card" aria-labelledby="report-export-title" aria-busy={Boolean(busy)}>
        <h2 id="report-export-title">Export financial report</h2>
        <div className="report-period">
          <span className="feature-icon purple" aria-hidden="true"><CalendarDays size={21} /></span>
          <div className="report-period-copy">
            <label htmlFor="report-duration">Report duration</label>
            <p id="report-coverage" aria-live="polite">
              {!startDate && 'All records through '}
              {startDate && startDate !== endDate && <><time dateTime={startDate}>{dateLabel(startDate)}</time> to </>}
              <time dateTime={endDate}>{dateLabel(endDate)}</time>
            </p>
          </div>
          <select id="report-duration" aria-describedby="report-coverage" value={months} onChange={(event) => setMonths(event.target.value)} disabled={Boolean(busy)}>
            <option value="1">1 month</option>
            <option value="2">2 months</option>
            <option value="3">3 months</option>
            <option value="all">All records</option>
          </select>
        </div>
        <div className="report-formats">
          <section className="report-format report-format-pdf" aria-labelledby="report-pdf-title">
            <span className="feature-icon purple" aria-hidden="true"><FileText size={21} /></span>
            <h3 id="report-pdf-title">PDF report</h3>
            <p>A formatted report for sharing or printing, with optional password protection.</p>
            <fieldset className="report-protection" disabled={Boolean(busy)}>
              <legend>PDF protection</legend>
              <div className="report-protection-options">
                <label><input type="radio" name="pdf-protection" checked={!encryptPdf} onChange={() => setEncryptPdf(false)} /> No password</label>
                <label><input type="radio" name="pdf-protection" checked={encryptPdf} onChange={() => setEncryptPdf(true)} /> Encrypted</label>
              </div>
            </fieldset>
            <button type="button" className="button primary" disabled={Boolean(busy)} onClick={() => download('pdf')}><ArrowDownToLine size={16} aria-hidden="true" />{busy === 'pdf' ? 'Preparing PDF…' : 'Download PDF'}</button>
          </section>
          {protectedReport && <div className="report-password" role="status">
            <div><strong>PDF password</strong><p>Enter this password to open {protectedReport.filename}.</p></div>
            <code>{protectedReport.password}</code>
          </div>}
          <section className="report-format report-format-excel" aria-labelledby="report-excel-title">
            <span className="feature-icon green" aria-hidden="true"><FileSpreadsheet size={21} /></span>
            <h3 id="report-excel-title">Excel workbook</h3>
            <p>An editable workbook for filtering records, comparing months, and analyzing expenses.</p>
            <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => download('xlsx')}><ArrowDownToLine size={16} aria-hidden="true" />{busy === 'xlsx' ? 'Preparing Excel…' : 'Download Excel'}</button>
          </section>
        </div>
        <ErrorBox>{error}</ErrorBox>
      </section>
      <aside className="report-guide" aria-labelledby="report-guide-title">
        <h2 id="report-guide-title">What’s inside</h2>
        <p>Included in both formats</p>
        <ul>
          <li><span className="report-guide-icon" aria-hidden="true"><Wallet size={18} /></span><div><h3>Cash and runway</h3><p>Estimated cash reserve, current burn, and projected runway as of the report date.</p></div></li>
          <li><span className="report-guide-icon" aria-hidden="true"><ChartNoAxesCombined size={18} /></span><div><h3>Cash flow</h3><p>Operating income, expenses, and net cash flow by month for the selected period.</p></div></li>
          <li><span className="report-guide-icon" aria-hidden="true"><ChartPie size={18} /></span><div><h3>Expense breakdown</h3><p>Operating expenses grouped by category.</p></div></li>
          <li><span className="report-guide-icon" aria-hidden="true"><ListOrdered size={18} /></span><div><h3>Transaction ledger</h3><p>Income and expense records in the selected period.</p></div></li>
        </ul>
      </aside>
    </div>
  </>;
}

export function Settings({ session, cash, replace, refreshed, notice }) {
  const { user, company } = session;
  const isAdmin = user.role === 'admin';
  const [version, setVersion] = useState(0);
  const team = useData(isAdmin ? '/team' : null, version);
  const ownerId = team.data?.ownerId ?? company.ownerId;
  const isOwner = ownerId === user.id;
  const [error, setError] = useState('');
  const [teamError, setTeamError] = useState('');
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(null);
  const [transfer, setTransfer] = useState(null);
  const [invite, setInvite] = useState(null);
  const [link, setLink] = useState('');
  const sync = () => setVersion((value) => value + 1);

  async function save(e, success) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = Object.fromEntries(new FormData(e.currentTarget));
      const emailSwitch = e.currentTarget.elements.namedItem('runwayEmail');
      if (emailSwitch && !emailSwitch.disabled) data.runwayEmail = emailSwitch.checked;
      replace(await api('/company', { method: 'PATCH', body: data }));
      refreshed();
      notice(success);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function transferOwnership() {
    setBusy(true);
    setTeamError('');
    try {
      replace(await api(`/team/${transfer.id}/ownership`, { method: 'POST' }));
      setTransfer(null);
      sync();
      notice('Workspace ownership transferred.');
    } catch (failure) {
      setTeamError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateMember(member, method, body) {
    setBusy(true);
    setTeamError('');
    try {
      await api(`/team/${member.id}`, { method, body });
      setRemove(null);
      sync();
      notice(method === 'DELETE' ? 'Team access removed.' : 'Team role updated.');
    } catch (failure) {
      setTeamError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function inviteMember(e) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setTeamError('');
    try {
      const result = await api('/team/invite', { method: 'POST', body: { ...body, sendEmail: body.sendEmail === 'on' } });
      sync();
      if (result.link) setLink(result.link);
      else { setInvite(null); notice('Invitation sent.'); }
    } catch (failure) {
      setTeamError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <PageTitle title="Settings" description="Manage your workspace, cash balance, and team access." />
    <ErrorBox>{error}</ErrorBox>
    <div className="settings-grid">
      <section className="panel settings-card">
        <div className="settings-heading"><span className="feature-icon orange"><Wallet size={21} /></span><div><h2>Cash balance</h2><p>Reconcile cash against an account statement.</p></div></div>
        {cash && <div className="cash-balance-detail">
          <span>Last reconciled bank reserve</span>
          <strong data-flow={cash.reconciledAsOf ? Math.sign(cash.reconciled) : undefined}>{cash.reconciledAsOf ? signedMoney(cash.reconciled, company.currency) : 'Not recorded'}</strong>
          {cash.reconciledAsOf && <span>Recorded on {dateLabel(cash.reconciledAsOf)}</span>}
          <dl>
            <div><dt>Bank cash reserve from transactions</dt><dd data-flow={Math.sign(cash.ledger.balance)}>{signedMoney(cash.ledger.balance, company.currency)}</dd></div>
            <div><dt>Total cash in</dt><dd>{money(cash.ledger.income, company.currency)}</dd></div>
            <div><dt>Total cash out</dt><dd>{money(cash.ledger.expense, company.currency)}</dd></div>
            {cash.reconciledAsOf && <div><dt>Statement-adjusted estimate</dt><dd data-flow={Math.sign(cash.balance)}>{signedMoney(cash.balance, company.currency)}</dd></div>}
          </dl>
        </div>}
        {isAdmin && <form className="form-stack" onSubmit={(event) => save(event, 'Closing cash balance saved.')}>
          <div className="form-row">
            <label>Closing cash balance ({company.currency})<input type="number" name="cash" defaultValue={company.cashAsOf ? (company.cashCents / 100).toFixed(2) : undefined} min="-999999999999.99" max="999999999999.99" step="0.01" placeholder="0.00" required /></label>
            <label>Closing date<input type="date" name="cashAsOf" defaultValue={company.cashAsOf?.slice(0, 10) ?? today(company)} min="1900-01-01" max={today(company)} required /></label>
          </div>
          <p>Enter the balance at the end of that date. Income and expenses dated after it update your estimate automatically.</p>
          <div><button className="button primary" disabled={busy}>Save closing balance</button></div>
        </form>}
      </section>
      <section className="panel settings-card">
        <div className="settings-heading"><span className="feature-icon purple"><SlidersHorizontal size={21} /></span><div><h2>Workspace preferences</h2><p>Company details and runway alerts</p></div></div>
        <form className="form-stack" onSubmit={(event) => save(event, 'Workspace settings saved.')}>
          <label>Company name<input name="name" defaultValue={company.name} maxLength={80} required disabled={!isAdmin} /></label>
          <label>Base currency<input value={company.currency} readOnly /></label>
          <label>Workspace time zone<select name="timeZone" defaultValue={company.timeZone || 'UTC'} disabled={!isAdmin}>
            <option value="UTC">UTC</option><option value="Asia/Kolkata">India Standard Time</option>
          </select></label>
          <label>Runway alert threshold (months)<input name="threshold" type="number" min="1" max="36" step="0.1" defaultValue={company.threshold} required disabled={!isAdmin} /></label>
          <p>Get an alert when projected runway falls below this number of months.</p>
          <label className="checkbox-label"><input type="checkbox" name="runwayEmail" defaultChecked={company.runwayEmail} disabled={!isAdmin || company.demo} /> Email the workspace owner when runway goes below the threshold</label>
          {isAdmin && <div><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button></div>}
        </form>
      </section>
      <section className="panel settings-card profile-card"><div className="settings-heading"><span className="feature-icon purple"><ShieldCheck size={21} /></span><div><h2>Your account</h2><p>{roles[user.role]} access</p></div></div>
        <dl><div><dt>Name</dt><dd>{user.name}</dd></div><div><dt>Email</dt><dd>{company.demo ? 'Demo account' : user.email}</dd></div><div><dt>Workspace</dt><dd>{company.name}</dd></div></dl>
        <Forward href="#profile">Edit your profile</Forward>
        {company.demo && <Forward href="#register">Create your own workspace</Forward>}
      </section>
    </div>
    {isAdmin && <section className="panel team-panel"><div className="panel-heading"><div><h2>Team members</h2><p>Manage access to this workspace</p></div><button className="button secondary" onClick={() => { setLink(''); setTeamError(''); setInvite(true); }}><UserPlus size={16} /> Invite member</button></div>
      {(team.error || (teamError && !invite && !remove && !transfer)) && <div className="panel-padding"><ErrorBox>{team.error || teamError}</ErrorBox></div>}
      <div className="table-scroll"><table><thead><tr><th>Member</th><th>Status</th><th>Role</th><th><span className="sr-only">Team actions</span></th></tr></thead><tbody>{team.data?.members.map((member) => <tr key={member.id}>
        <td><strong>{member.name || member.email}</strong>{member.name && <small className="table-note">{company.demo && member.id === user.id ? 'Demo account' : member.email}</small>}</td>
        <td>{member.verified ? <span className="member-active"><CheckCircle2 size={14} /> Active</span> : 'Invited'}</td>
        <td>{member.id === ownerId ? 'Owner' : member.role === 'admin' && !isOwner ? roles.admin : <select aria-label={`Role for ${member.name || member.email}`} value={member.role} disabled={busy} onChange={(e) => updateMember(member, 'PATCH', { role: e.target.value })}>{isOwner && <option value="admin">{roles.admin}</option>}<option value="finance">{roles.finance}</option><option value="viewer">{roles.viewer}</option></select>}</td>
        <td>{isOwner && member.id !== ownerId && member.role === 'admin' && member.verified && <button className="button secondary" onClick={() => { setTeamError(''); setTransfer(member); }}>Transfer ownership</button>}
          {member.id !== ownerId && (member.role !== 'admin' || isOwner) && <button className="icon-button" aria-label={`Remove ${member.name || member.email}`} onClick={() => { setTeamError(''); setRemove(member); }}><Trash2 size={16} /></button>}</td>
      </tr>)}</tbody></table></div>
    </section>}
    {invite && <Modal title={link ? 'Share invitation link' : 'Invite a team member'} description={link ? 'The recipient can join using this link within 24 hours.' : 'Finance can edit transactions. Viewers can read dashboards and download reports.'} close={() => setInvite(null)}>
      {link ? <div className="form-stack"><label>Invitation link<input value={link} readOnly onFocus={(e) => e.target.select()} /></label><div className="modal-actions"><button className="button secondary" onClick={() => setInvite(null)}>Done</button><button className="button primary" onClick={async () => { try { await navigator.clipboard.writeText(link); notice('Invitation link copied.'); } catch { setTeamError('Select and copy the invitation link above.'); } }}>Copy link</button></div><ErrorBox>{teamError}</ErrorBox></div> :
        <form className="form-stack" onSubmit={inviteMember}><label>Email<input type="email" name="email" required maxLength={254} /></label><label>Role<select name="role"><option value="finance">Finance team</option><option value="viewer">Viewer</option>{isOwner && <option value="admin">Admin</option>}</select></label>
          {!company.demo && <label className="checkbox-label"><input type="checkbox" name="sendEmail" /> Send by email if email delivery is configured</label>}
          <ErrorBox>{teamError}</ErrorBox><div className="modal-actions"><button className="button secondary" type="button" onClick={() => setInvite(null)}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Creating…' : 'Create invitation'} <ArrowRight size={16} /></button></div></form>}
    </Modal>}
    {remove && <Modal title="Remove team access" description={`Remove ${remove.name || remove.email} from this workspace?`} close={() => setRemove(null)}>
      <ErrorBox>{teamError}</ErrorBox><div className="modal-actions"><button className="button secondary" onClick={() => setRemove(null)}>Cancel</button><button className="button danger" disabled={busy} onClick={() => updateMember(remove, 'DELETE')}>Remove access</button></div>
    </Modal>}
    {transfer && <Modal title="Transfer workspace ownership" description={`${transfer.name || transfer.email} will become the owner. You will retain administrator access.`} close={() => setTransfer(null)}>
      <ErrorBox>{teamError}</ErrorBox><div className="modal-actions"><button className="button secondary" onClick={() => setTransfer(null)}>Cancel</button><button className="button primary" disabled={busy} onClick={transferOwnership}>Confirm transfer</button></div>
    </Modal>}
  </>;
}
