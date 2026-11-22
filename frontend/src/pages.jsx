import { AlertTriangle, ArrowDownToLine, ArrowRight, Bell, CalendarDays, CheckCircle2, FileSpreadsheet, FileText, Hourglass, ShieldCheck, SlidersHorizontal, Trash2, UserPlus, Wallet } from 'lucide-react';
import { useState } from 'react';
import { roles } from '../../shared/constants.js';
import { api, dateLabel, money, today, useData } from './api.js';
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
    <section className="panel recent-panel"><div className="panel-heading"><div><h2>Monthly cash flow</h2><p>Gross burn, income, and net burn by month</p></div></div>
      <div className="table-scroll"><table><thead><tr><th>Month</th><th className="numeric">Gross burn</th><th className="numeric">Income</th><th className="numeric">Net burn</th></tr></thead>
        <tbody>{[...stats.trend].reverse().map((row) => <tr key={row.month}><td>{dateLabel(row.month, { month: 'long', year: 'numeric' })}{row.month === stats.current.month && <small className="table-note">Month to date</small>}</td>{['expense', 'income', 'net'].map((name) => <td key={name} className="numeric amount">{money(row[name], company.currency, 2)}</td>)}</tr>)}</tbody>
      </table></div>
    </section>
  </>;
}

function estimateText(result) {
  if (result.months !== null) return `${result.months.toFixed(1)} months`;
  return result.status === 'cash-positive' ? 'Cash-positive' : 'Insufficient history';
}

export function Runway({ stats, company }) {
  const { forecast } = stats;
  return <>
    <PageTitle title="Runway forecast" description="Estimate how long your cash will last across spending scenarios.">
      <a className="button secondary" href="#settings"><SlidersHorizontal size={16} /> Workspace settings</a>
    </PageTitle>
    <section className="panel forecast-summary">
      <span className="feature-icon orange"><Hourglass size={22} /></span>
      <div><h2>{estimateText(forecast)}</h2><p>{forecast.depletion ? `Estimated cash depletion on ${dateLabel(forecast.depletion)}` : forecast.status === 'cash-positive' ? 'Projected income covers spending.' : forecast.months !== null ? 'Projected depletion is over 100 years away.' : 'Record transactions in a completed month to start forecasting.'}</p></div>
      <div className="forecast-cash"><span>Cash balance</span><strong>{money(company.cashCents, company.currency)}</strong><small>As of {dateLabel(company.cashAsOf.slice(0, 10))}</small></div>
    </section>
    <div className="scenario-grid">{stats.scenarios.map((scenario) => <section className={`panel scenario ${scenario.change === 0 ? 'scenario-base' : ''}`} key={scenario.change}>
      <h2>{scenario.change === 0 ? 'Current plan' : scenario.change > 0 ? 'Higher costs' : 'Reduced costs'}</h2>
      <p>{scenario.change > 0 ? '+15% expenses' : scenario.change < 0 ? '−15% expenses' : 'Recent spending and income'}</p>
      <strong>{estimateText(scenario)}</strong>
      <dl><div><dt>Estimated monthly net burn</dt><dd>{scenario.net === null ? '—' : money(scenario.net, company.currency)}</dd></div><div><dt>Estimated depletion</dt><dd>{scenario.depletion ? dateLabel(scenario.depletion) : '—'}</dd></div></dl>
    </section>)}</div>
    <section className="panel explanatory"><h2>How the forecast works</h2><p>The forecast divides the recorded cash balance by projected monthly net burn. It weights recent completed months more heavily and uses up to three months of history. Scenario estimates hold income constant and adjust expenses. Keep the cash balance current for a meaningful estimate.</p><p>Completed months in the calculation <strong>{forecast.historyMonths}</strong></p></section>
  </>;
}

export function Alerts({ stats, company }) {
  return <>
    <PageTitle title="Alerts" description="Review changes that may affect your cash runway.">
      <a className="button secondary" href="#settings"><SlidersHorizontal size={16} /> Alert settings</a>
    </PageTitle>
    <section className="panel alert-panel">
      <div className="panel-heading"><div><h2>Active alerts</h2><p>Runway threshold of {company.threshold} months</p></div><Bell size={20} /></div>
      {stats.alerts.length ? stats.alerts.map((alert) => <article className="alert-row" key={alert.id}><span className={`feature-icon ${alert.level === 'critical' ? 'orange' : 'purple'}`}><AlertTriangle size={20} /></span><div><h3>{alert.title}</h3><p>{alert.message}</p></div><Forward href={alert.id === 'runway' ? '#runway' : '#analytics'}>Review</Forward></article>) :
        <Empty title={stats.forecast.status === 'insufficient' ? 'Waiting for forecast data' : 'No active alerts'}>{stats.forecast.status === 'insufficient' ? 'Runway alerts need at least one completed month of transactions.' : 'Runway and spending are within the alert limits.'}</Empty>}
    </section>
  </>;
}

export function Reports() {
  const [months, setMonths] = useState(6);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function download(format) {
    setError('');
    setBusy(format);
    try {
      const res = await fetch(`/api/reports/${format}?months=${months}`);
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.message || 'Could not download the report.');
      }
      const url = URL.createObjectURL(await res.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = res.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1] || `burnrate-summary.${format}`;
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy('');
    }
  }
  return <>
    <PageTitle title="Reports" description="Download a summary of cash balance, burn, runway, and spending.">
      <label className="range-select"><CalendarDays size={15} /><select aria-label="Report period" value={months} onChange={(e) => setMonths(Number(e.target.value))}><option value={3}>Last 3 months</option><option value={6}>Last 6 months</option><option value={12}>Last 12 months</option></select></label>
    </PageTitle>
    <ErrorBox>{error}</ErrorBox>
    <div className="report-grid">{[
      { Icon: FileText, title: 'PDF summary', format: 'pdf', color: 'orange', content: 'A formatted snapshot for finance reviews and sharing with stakeholders.' },
      { Icon: FileSpreadsheet, title: 'Excel workbook', format: 'xlsx', color: 'green', content: 'Editable summary, monthly trend, and category breakdown worksheets.' },
    ].map(({ Icon, title, format, color, content }) => <section className="panel report-card" key={format}><span className={`feature-icon ${color}`}><Icon size={23} /></span><h2>{title}</h2><p>{content}</p><button className="button secondary" disabled={Boolean(busy)} onClick={() => download(format)}><ArrowDownToLine size={16} />{busy === format ? 'Preparing…' : `Download ${format === 'pdf' ? 'PDF' : 'Excel'}`}</button></section>)}</div>
  </>;
}

export function Settings({ session, replace, refreshed, notice }) {
  const { user, company } = session;
  const isAdmin = user.role === 'admin';
  const [version, setVersion] = useState(0);
  const team = useData(isAdmin ? '/team' : null, version);
  const [error, setError] = useState('');
  const [teamError, setTeamError] = useState('');
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(null);
  const [invite, setInvite] = useState(null);
  const [link, setLink] = useState('');
  const sync = () => setVersion((value) => value + 1);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = Object.fromEntries(new FormData(e.currentTarget));
      replace(await api('/company', { method: 'PATCH', body: data }));
      refreshed();
      notice('Workspace settings saved.');
    } catch (failure) {
      setError(failure.message);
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
    <div className="settings-grid">
      <section className="panel settings-card">
        <div className="settings-heading"><span className="feature-icon orange"><Wallet size={21} /></span><div><h2>Workspace preferences</h2><p>Cash and alert settings for {company.name}</p></div></div>
        <form className="form-stack" onSubmit={save}>
          <label>Company name<input name="name" defaultValue={company.name} maxLength={80} required disabled={!isAdmin} /></label>
          <label>Base currency<input value={company.currency} readOnly /></label>
          <div className="form-row">
            <label>Cash balance<input type="number" name="cash" defaultValue={(company.cashCents / 100).toFixed(2)} min="0" max="999999999999.99" step="0.01" required disabled={!isAdmin} /></label>
            <label>As of date<input type="date" name="cashAsOf" defaultValue={company.cashAsOf.slice(0, 10)} min="1900-01-01" max={today()} required disabled={!isAdmin} /></label>
          </div>
          <label>Runway alert threshold (months)<input name="threshold" type="number" min="1" max="36" step="0.1" defaultValue={company.threshold} required disabled={!isAdmin} /></label>
          <ErrorBox>{error}</ErrorBox>
          {isAdmin && <div><button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</button></div>}
        </form>
      </section>
      <section className="panel settings-card profile-card"><div className="settings-heading"><span className="feature-icon purple"><ShieldCheck size={21} /></span><div><h2>Your account</h2><p>{roles[user.role]} access</p></div></div>
        <dl><div><dt>Name</dt><dd>{user.name}</dd></div><div><dt>Email</dt><dd>{company.demo ? 'Demo account' : user.email}</dd></div><div><dt>Workspace</dt><dd>{company.name}</dd></div></dl>
        {company.demo && <Forward href="#register">Create your own workspace</Forward>}
      </section>
    </div>
    {isAdmin && <section className="panel team-panel"><div className="panel-heading"><div><h2>Team members</h2><p>Manage access to this workspace</p></div><button className="button secondary" onClick={() => { setLink(''); setTeamError(''); setInvite(true); }}><UserPlus size={16} /> Invite member</button></div>
      {(team.error || (teamError && !invite && !remove)) && <div className="panel-padding"><ErrorBox>{team.error || teamError}</ErrorBox></div>}
      <div className="table-scroll"><table><thead><tr><th>Member</th><th>Status</th><th>Role</th><th><span className="sr-only">Remove</span></th></tr></thead><tbody>{team.data?.members.map((member) => <tr key={member.id}>
        <td><strong>{member.name || member.email}</strong>{member.name && <small className="table-note">{company.demo && member.id === user.id ? 'Demo account' : member.email}</small>}</td>
        <td>{member.verified ? <span className="member-active"><CheckCircle2 size={14} /> Active</span> : 'Invited'}</td>
        <td>{member.role === 'admin' ? roles.admin : <select aria-label={`Role for ${member.name || member.email}`} value={member.role} disabled={busy} onChange={(e) => updateMember(member, 'PATCH', { role: e.target.value })}><option value="finance">{roles.finance}</option><option value="viewer">{roles.viewer}</option></select>}</td>
        <td>{member.role !== 'admin' && <button className="icon-button" aria-label={`Remove ${member.name || member.email}`} onClick={() => { setTeamError(''); setRemove(member); }}><Trash2 size={16} /></button>}</td>
      </tr>)}</tbody></table></div>
    </section>}
    {invite && <Modal title={link ? 'Share invitation link' : 'Invite a team member'} description={link ? 'The recipient can join using this link within 24 hours.' : 'Finance can edit transactions. Viewers can read dashboards and download reports.'} close={() => setInvite(null)}>
      {link ? <div className="form-stack"><label>Invitation link<input value={link} readOnly onFocus={(e) => e.target.select()} /></label><div className="modal-actions"><button className="button secondary" onClick={() => setInvite(null)}>Done</button><button className="button primary" onClick={async () => { try { await navigator.clipboard.writeText(link); notice('Invitation link copied.'); } catch { setTeamError('Select and copy the invitation link above.'); } }}>Copy link</button></div><ErrorBox>{teamError}</ErrorBox></div> :
        <form className="form-stack" onSubmit={inviteMember}><label>Email<input type="email" name="email" required maxLength={254} /></label><label>Role<select name="role"><option value="finance">Finance team</option><option value="viewer">Viewer</option></select></label>
          {!company.demo && <label className="checkbox-label"><input type="checkbox" name="sendEmail" /> Send by email if email delivery is configured</label>}
          <ErrorBox>{teamError}</ErrorBox><div className="modal-actions"><button className="button secondary" type="button" onClick={() => setInvite(null)}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Creating…' : 'Create invitation'} <ArrowRight size={16} /></button></div></form>}
    </Modal>}
    {remove && <Modal title="Remove team access" description={`Remove ${remove.name || remove.email} from this workspace?`} close={() => setRemove(null)}>
      <ErrorBox>{teamError}</ErrorBox><div className="modal-actions"><button className="button secondary" onClick={() => setRemove(null)}>Cancel</button><button className="button danger" disabled={busy} onClick={() => updateMember(remove, 'DELETE')}>Remove access</button></div>
    </Modal>}
  </>;
}
