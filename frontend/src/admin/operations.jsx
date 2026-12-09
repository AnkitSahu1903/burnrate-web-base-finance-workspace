import { VerifyAction } from './security.jsx';
import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { AlertTriangle, Check, CircleGauge, Database, Mail, ScrollText } from 'lucide-react';
import { MetricSummary } from '../MetricSummary.jsx';
import { ViewTabs } from '../ViewTabs.jsx';
import { PageTitle } from '../ui.jsx';
import { adminPath, auditLabel, cash, date, DirectoryLink, number, PageBody, Pagination, Panel, Select, State, Table, time, titleCase, useAdminPage } from './common.jsx';
import { describeIncident, incidentPriorityLabels, incidentStatusLabels, incidentTime } from './incidents.js';

const paymentStates = ['open', 'pending', 'paid', 'failed', 'expired', 'cancelled'];
const paymentViews = [
  { key: 'checkout', label: 'Checkouts', title: 'Package checkouts' },
  { key: 'renewal', label: 'Renewals', title: 'Recurring renewals' },
];

export function Billing({ query }) {
  const initialState = query.get('state');
  const [state, setState] = useState(paymentStates.includes(initialState) ? initialState : '');
  const [view, setView] = useState(query.get('view') === 'renewal' ? 'renewal' : 'checkout');
  const company = query.get('company') ?? '';
  const days = query.get('days') ?? '';
  const plan = query.get('plan') ?? '';
  const page = useAdminPage(`/admin/billing?${new URLSearchParams({ state, company, days, plan })}`);
  const returnQuery = new URLSearchParams();
  if (state) returnQuery.set('state', state);
  if (company) returnQuery.set('company', company);
  if (days) returnQuery.set('days', days);
  if (plan) returnQuery.set('plan', plan);
  const detailSearch = returnQuery.size ? `?${returnQuery}` : '';

  function changeState(nextState) {
    if (['failed', 'pending'].includes(nextState)) setView('renewal');
    if (['open', 'expired'].includes(nextState)) setView('checkout');
    setState(nextState);
  }

  return <>
    <PageTitle title="Payments" description="Review recent checkouts, renewals, and gateway activity.">
      {(company || days || plan) && <Button label="Clear filters" href={adminPath('billing')} />}
      <Select label="Payment status" value={state} onChange={changeState}>
        <option value="">All statuses</option>{paymentStates.map((status) => <option value={status} key={status}>{titleCase(status)}</option>)}
      </Select>
    </PageTitle>
    {(days || plan) && <p className="muted">{[days && `Last ${days} days`, plan && titleCase(plan)].filter(Boolean).join(' · ')}</p>}
    <PageBody page={page}>{({ checkouts, renewals, companies, overdue }) => {
      const names = new Map(companies.map(({ _id, name }) => [_id, name]));
      const rowsByView = { checkout: checkouts, renewal: renewals };
      return <>
        <MetricSummary label="Payment summary" items={[
          { label: 'Checkouts shown', value: number(checkouts.length) },
          { label: 'Renewals shown', value: number(renewals.length) },
          { label: 'Older open checkouts', value: number(overdue), hint: 'Over 45 minutes · all workspaces' },
        ]} />
        <div>
          <ViewTabs label="Payment records" value={view} onChange={setView} views={paymentViews.map(({ key, label, title }) => ({
            key, label, content: <Panel title={title} subtitle={company ? `Workspace filter · ${names.get(company) ?? 'Selected workspace'}` : undefined}>
              <Table label={title} className="ops-payments-table" headers={paymentColumns} empty={`No ${label.toLowerCase()} match these filters.`}>
                {rowsByView[key].map((item) => {
                  const name = names.get(item.company) ?? 'Workspace';
                  const plan = `${titleCase(item.terms.plan)} · ${titleCase(item.terms.cycle)}`;
                  return <tr key={item._id}>
                    <td><DirectoryLink id={item.company}>{name}</DirectoryLink>
                      <small className="ops-payment-compact">{plan}</small><small className="ops-payment-compact">{date(item.createdAt)}</small>
                    </td>
                    <td className="ops-payment-wide">{plan}</td>
                    <td className="ops-numeric">{cash(item.terms.amountCents)}{item.promo?.code && <small>{item.promo.code}</small>}</td>
                    <td><State value={item.status} /></td>
                    <td className="ops-payment-wide">{date(item.createdAt)}</td>
                    <td><Button size="sm" variant="ghost" label="Details" aria-label={`Payment details for ${name}`}
                      href={adminPath(`billing/${key}/${item._id}${detailSearch}`)} /></td>
                  </tr>;
                })}
              </Table>
            </Panel>,
          }))} />
        </div>
      </>;
    }}</PageBody>
  </>;
}

const paymentColumns = [
  'Workspace', { name: 'Plan', className: 'ops-payment-wide' }, { name: 'Amount', className: 'ops-numeric' },
  'Status', { name: 'Created', className: 'ops-payment-wide' }, 'Payment',
];

export function PaymentDetails({ kind, id, staff, query }) {
  const page = useAdminPage(`/admin/billing/${kind}/${id}`);
  const returnQuery = new URLSearchParams(query);
  if (kind === 'renewal') returnQuery.set('view', kind);
  return <>
    <a className="ops-back" href={adminPath(`billing${returnQuery.size ? `?${returnQuery}` : ''}`)}>Payments</a>
    <PageBody page={page}>{({ payment, company, events }) => <>
      <PageTitle title={kind === 'checkout' ? 'Checkout details' : 'Renewal details'} description={company?.name}>
        {((kind === 'checkout' && payment.status === 'open') || (kind === 'renewal' && payment.status === 'failed')) &&
          <Button variant="primary" label={kind === 'checkout' ? 'Check gateway status' : 'Queue renewal retry'} onClick={() => page.setAction({
            title: kind === 'checkout' ? 'Check gateway status' : 'Retry confirmed failed renewal', path: `/admin/billing/${kind}/${id}/reconcile`,
            description: staff.preview ? 'The local preview records this action against the sample payment.' :
              kind === 'checkout' ? 'Recheck settlement using the payment gateway and apply verified changes.' : 'Ask the billing worker to retry this confirmed failed payment.',
            confirm: kind === 'checkout' ? 'Check status' : 'Queue retry',
          })} />}
      </PageTitle>
      <div className="ops-section-grid">
        <Panel title="Payment summary" action={<State value={payment.status} />}><dl className="ops-details">
          <dt>Workspace</dt><dd><DirectoryLink id={payment.company}>{company?.name}</DirectoryLink></dd>
          <dt>Reference</dt><dd className="ops-id">{payment.reference ?? payment._id}</dd><dt>Plan</dt><dd>{titleCase(payment.terms.plan)}</dd>
          <dt>Amount</dt><dd>{cash(payment.terms.amountCents)}</dd><dt>Created</dt><dd>{time(payment.createdAt)}</dd><dt>Settled</dt><dd>{time(payment.settledAt)}</dd>
        </dl></Panel>
        <Panel title="Subscription timeline"><Table headers={['Event', 'When']} empty="No recorded billing events.">{events.map((item) =>
          <tr key={item._id}><td>{titleCase(item.type)}</td><td>{time(item.at)}</td></tr>)}</Table></Panel>
      </div>
    </>}</PageBody>
  </>;
}

export function ActivityPage({ staff }) {
  const [days, setDays] = useState('30');
  const [selected, setSelected] = useState('');
  const page = useAdminPage(`/admin/activity?days=${days}`);
  return <>
    <PageTitle title="Product activity" description="See which workflows customers complete and where they get stuck.">
      <Select label="Activity period" value={days} onChange={setDays}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></Select>
    </PageTitle>
    <PageBody page={page}>{({ events, companies, counts }) => <div className="ops-detail-grid">
      <Panel title="Recent events" action={<Select label="Filter recent events" value={selected} onChange={setSelected}><option value="">All events</option>{counts.map(({ _id }) => <option value={_id} key={_id}>{_id}</option>)}</Select>}>
        <Table headers={['Event', 'Workspace', 'Outcome', 'When']}>{events.filter((item) => !selected || selected === item.type).map((item) => {
          const company = companies.find(({ _id }) => _id === item.company);
          return <tr key={item._id}><td>{item.type}</td><td>{company ? staff.permissions.includes('directory') ? <DirectoryLink id={company._id}>{company.name}</DirectoryLink> : company.name : '—'}</td>
            <td><State value={item.outcome} /></td><td>{time(item.at)}</td></tr>;
        })}</Table>
      </Panel>
      <Panel title="Workflow totals" subtitle="Tracked actions in the selected period"><div className="ops-list">{counts.map((item) =>
        <div key={item._id}><span>{item._id}</span><strong>{number(item.count)}</strong></div>)}</div></Panel>
    </div>}</PageBody>
  </>;
}

export function ServiceHealth({ initialState }) {
  const [state, setState] = useState(initialState);
  const page = useAdminPage(`/admin/incidents?${new URLSearchParams({ state })}`);
  return <>
    <PageTitle title="Service health" description="Review what failed, when it happened, and which workspaces were recorded.">
      <Select label="Issue status" value={state} onChange={setState}>
        <option value="">All issues</option>
        <option value="unresolved">Unresolved</option>
        {Object.entries(incidentStatusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select>
    </PageTitle>
    <PageBody page={page}>{({ items, impact, services, rejectedEmail, emailPending }) => {
      const worker = services.find(({ _id }) => _id === 'Billing worker');
      const bursts = items.filter((item) => item.status !== 'resolved' && (impact.find(({ _id }) => _id === item._id)?.lastHour ?? 0) >= 5);
      return <>
        <div className="ops-service-grid">
          <Panel title="API & database"><div className="ops-service"><Database size={21} /><div><State value="healthy" /><small>Connected for this request</small></div></div></Panel>
          <Panel title="Billing worker"><div className="ops-service"><CircleGauge size={21} /><div><State value={worker && Date.now() - +new Date(worker.at) < 180_000 ? 'healthy' : worker ? 'unavailable' : 'neutral'} label={worker ? undefined : 'No heartbeat yet'} /><small>{worker ? `Last run ${time(worker.at)}` : 'No recent worker run recorded'}</small></div></div></Panel>
          <Panel title="Email delivery"><div className="ops-service"><Mail size={21} /><div><strong>{number(rejectedEmail)} delivery issue{rejectedEmail === 1 ? '' : 's'}</strong><small>Past 24 hours · {number(emailPending)} stuck</small></div></div></Panel>
        </div>
        {bursts.length > 0 && <div className="ops-callout"><AlertTriangle size={18} /><div><strong>Elevated error activity</strong>
          <p>{bursts.map((item) => describeIncident(item).headline).join(' · ')}. Each occurred at least five times in the last hour.</p></div></div>}
        <Panel title="Recorded service issues"><Table headers={['What happened', 'Priority', 'Status', 'Occurrences', 'Workspaces logged', 'Last seen']}
          empty="No service issues match this status.">{items.map((item) => {
          const { headline, description } = describeIncident(item);
          return <tr key={item._id}><td><a className="ops-table-link" href={adminPath(`health/${item._id}`)}>{headline}</a>
            <small>{item.area}</small>{description && <small>{description}</small>}</td>
            <td><State value={item.severity} label={incidentPriorityLabels[item.severity]} /></td>
            <td><State value={item.status} label={incidentStatusLabels[item.status]} /></td><td>{number(item.count)}</td>
            <td>{number(impact.find(({ _id }) => _id === item._id)?.affected ?? 0)}</td><td>{incidentTime(item.lastAt)}</td></tr>;
        })}</Table></Panel>
      </>;
    }}</PageBody>
  </>;
}

export function IncidentDetails({ id }) {
  const page = useAdminPage(`/admin/incidents/${id}`);
  return <>
    <a className="ops-back" href={adminPath('health')}>Service health</a>
    <PageBody page={page}>{({ item, events }) => {
      const { headline, description, followUp } = describeIncident(item);
      return <>
        <PageTitle title={headline} description={description ?? item.area}>
          {item.status !== 'resolved' && <>
            {item.status === 'open' && <button className="button secondary" type="button" onClick={() => page.setAction({
              title: 'Start review', confirm: 'Start review', path: `/admin/incidents/${id}/state`, body: { status: 'acknowledged' },
              description: 'Let other admins know this issue is being investigated.', success: 'Issue marked in review.',
            })}>Start review</button>}
            <button className="button primary" type="button" onClick={() => page.setAction({
              title: 'Mark issue resolved', confirm: 'Mark resolved', path: `/admin/incidents/${id}/state`, body: { status: 'resolved' },
              description: 'Record what you verified or fixed. A new occurrence will reopen the issue.', success: 'Issue marked resolved.',
            })}>Mark resolved</button>
          </>}
        </PageTitle>
        <div className="ops-detail-grid">
          <Panel title="Occurrence history"><Table headers={['When', 'Request ID', 'Related record', 'App version']} empty="No occurrence details are available.">{events.map((event) =>
            <tr key={event._id}><td>{incidentTime(event.at)}</td><td className="ops-id">{event.requestId ?? '—'}</td><td className="ops-id">{event.reference ?? '—'}</td><td>{event.appVersion ?? '—'}</td></tr>)}</Table></Panel>
          <Panel title="Issue details" action={<State value={item.status} label={incidentStatusLabels[item.status]} />}>
            <dl className="ops-details">
              <dt>Affected service</dt><dd>{item.area}</dd>
              <dt>Priority</dt><dd><State value={item.severity} label={incidentPriorityLabels[item.severity]} /></dd>
              <dt>First seen</dt><dd>{incidentTime(item.firstAt)}</dd>
              <dt>Last seen</dt><dd>{incidentTime(item.lastAt)}</dd>
              <dt>Occurrences</dt><dd>{number(item.count)}</dd>
              <dt>Error code</dt><dd className="ops-id">{item.code ?? '—'}</dd>
            </dl>
            <div className="ops-incident-guidance"><strong>What to check</strong>
              <p>{followUp ?? 'Use the error code, request ID when available, and time to look up the failure in the service logs.'}</p>
            </div>
          </Panel>
        </div>
      </>;
    }}</PageBody>
  </>;
}

export function Settings({ staff }) {
  const [master, setMaster] = useState(null);
  const page = useAdminPage('/admin/settings');
  function request(item, action) {
    if (staff.singleMaster) { setMaster(item); return; }
    const titles = { request: item.enabled ? `Pause ${item.label.toLowerCase()}` : `Enable ${item.label.toLowerCase()}`, approve: 'Approve platform change', cancel: 'Cancel pending change' };
    page.setAction({ title: titles[action], path: `/admin/settings/${item.key}`, confirm: action === 'request' ? 'Request approval' : action === 'approve' ? 'Apply change' : 'Cancel request',
      description: action === 'request' ? 'A second administrator must approve platform-wide changes.' : item.label,
      body: { action, ...(action === 'request' && { enabled: !item.enabled }) } });
  }
  return <>
    <PageTitle title="Platform settings" description={staff.singleMaster ? 'Confirm your password to change operational settings.' : 'Request operational changes and review pending approvals.'} />
    <PageBody page={page}>{(settings) => <div className="ops-section-grid">{settings.map((item) =>
      <Panel title={item.label} subtitle={item.description} key={item.key} action={<State value={item.enabled ? 'enabled' : 'paused'} />}>
        {!staff.singleMaster && item.pending?.staff && <div className="ops-callout ops-pending"><ScrollText size={18} /><div><strong>{item.pending.enabled ? 'Enable requested' : 'Pause requested'}</strong><p>{item.pending.name} · {item.pending.reason}</p></div></div>}
        <div className="ops-panel-actions">{!staff.singleMaster && item.pending?.staff ? <><button className="button primary" type="button" onClick={() => request(item, 'approve')}><Check size={15} />Approve</button>
          <button className="button secondary" type="button" onClick={() => request(item, 'cancel')}>Cancel request</button></> :
          <button className="button secondary" type="button" onClick={() => request(item, 'request')}>{item.enabled ? 'Request pause' : 'Request enable'}</button>}</div>
      </Panel>)}</div>}</PageBody>
    {master && <VerifyAction staff={staff} title={master.enabled ? `Pause ${master.label.toLowerCase()}` : `Enable ${master.label.toLowerCase()}`}
      description={master.description} path={`/admin/settings/${master.key}/master`} body={{ enabled: !master.enabled }}
      close={() => setMaster(null)} done={() => { setMaster(null); page.completed('Feature flag updated.'); }} />}
  </>;
}

export function Audit() {
  const [index, setIndex] = useState(1);
  const page = useAdminPage(`/admin/audit?page=${index}`);
  return <><PageTitle title="Audit log" description="Review the admin actions that changed BurnRate." />
    <PageBody page={page}>{(data) => <Panel title="Admin actions" subtitle={`${number(data.total)} records`}>
      <Table headers={['Action', 'Account', 'Reason', 'When', 'Changes']}>{data.items.map((item) => <tr key={item._id}>
        <td><strong>{auditLabel(item.action)}</strong><small className="ops-id">{item.target}</small></td><td>{item.actor}</td><td>{item.reason ?? '—'}</td><td>{time(item.at)}</td>
        <td>{(item.before || item.after) && <details className="ops-audit-detail"><summary>View changes</summary><dl><dt>Previous</dt><dd><pre>{JSON.stringify(item.before ?? null, null, 2)}</pre></dd><dt>New</dt><dd><pre>{JSON.stringify(item.after ?? null, null, 2)}</pre></dd></dl></details>}</td>
      </tr>)}</Table><Pagination data={data} setPage={setIndex} />
    </Panel>}</PageBody>
  </>;
}
