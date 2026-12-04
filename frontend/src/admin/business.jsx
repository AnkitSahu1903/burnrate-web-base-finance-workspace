import { useState } from 'react';
import { Download } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { leadStates } from '../../../shared/cms.js';
import { api } from '../api.js';
import { ErrorBox, Empty, PageTitle } from '../ui.jsx';
import { adminPath, cash, date, DirectoryLink, number, PageBody, Pagination, Panel, Select, State, Table, time, titleCase, useAdminPage } from './common.jsx';
import { VerifyAction } from './security.jsx';

function SearchForm({ label, query, commit }) {
  const [text, setText] = useState(query);
  return <form className="ops-search" onSubmit={(event) => { event.preventDefault(); commit(text.trim()); }}>
    <label><span className="sr-only">{label}</span><input value={text} placeholder={label} onChange={(event) => setText(event.target.value)} /></label>
    <button className="button secondary" type="submit">Search</button>
  </form>;
}

export function Leads({ id }) {
  return id ? <LeadDetail id={id} /> : <LeadInbox />;
}

function LeadInbox() {
  const [query, setQuery] = useState('');
  const [state, setState] = useState('');
  const [sort, setSort] = useState('');
  const [index, setIndex] = useState(1);
  const params = new URLSearchParams({ q: query, state, sort, page: index });
  const page = useAdminPage(`/admin/leads?${params}`);
  return <>
    <PageTitle title="Enquiry inbox" description="Read and follow up on submissions from the public contact form.">
      <a className="button secondary" href={adminPath('contact')}>Form settings</a>
      <a className="button secondary" href={`/api/admin/leads/export?${params}`}><Download size={16} />Export CSV</a>
    </PageTitle>
    <PageBody page={page}>{(data) => <Panel title="Contact enquiries" subtitle={`${number(data.total)} matching enquiries`}>
      <div className="ops-directory-toolbar"><SearchForm label="Name, email, or company" query={query} commit={(value) => { setQuery(value); setIndex(1); }} />
        <Select label="Enquiry status" value={state} onChange={(value) => { setState(value); setIndex(1); }}><option value="">All statuses</option>{leadStates.map((key) => <option value={key} key={key}>{titleCase(key)}</option>)}</Select>
        <Select label="Sort enquiries" value={sort} onChange={(value) => { setSort(value); setIndex(1); }}><option value="">Newest first</option><option value="oldest">Oldest first</option></Select></div>
      <Table headers={['Contact', 'Category', 'Status', 'Submitted']} empty="No enquiries match these filters.">{data.items.map((item) => <tr key={item._id}>
        <td><a className="ops-table-link" href={adminPath(`leads/${item._id}`)}>{item.name}</a><small>{item.email}{item.company && ` · ${item.company}`}</small></td>
        <td>{item.category}</td><td><State value={item.status} /></td><td>{time(item.createdAt)}</td>
      </tr>)}</Table><Pagination data={data} setPage={setIndex} />
    </Panel>}</PageBody>
  </>;
}

function LeadDetail({ id }) {
  const page = useAdminPage(`/admin/leads/${id}`);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(event, item) {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = event.currentTarget;
    const { status, note } = Object.fromEntries(new FormData(form));
    try {
      await api(`/admin/leads/${id}`, { method: 'POST', body: { ...(status !== item.status && { status }), ...(note.trim() && { note }) } });
      page.completed('Enquiry updated.');
      form.reset();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <>
    <a className="ops-back" href={adminPath('leads')}>Back to enquiries</a>
    <PageBody page={page}>{(item) => <>
      <PageTitle title={item.subject || `Enquiry from ${item.name}`} description={`${item.category} · ${time(item.createdAt)}`} />
      <div className="ops-detail-grid">
        <Panel title="Message" action={<State value={item.status} />}>
          <div className="ops-panel-form"><p className="ops-lead-message">{item.message}</p></div>
          <dl className="ops-details"><dt>Contact</dt><dd>{item.name}</dd><dt>Email</dt><dd><a href={`mailto:${item.email}`}>{item.email}</a></dd>
            {item.company && <><dt>Company</dt><dd>{item.company}</dd></>}
            {item.phone && <><dt>Phone</dt><dd>{item.phone}</dd></>}<dt>Origin</dt><dd>{item.source}</dd><dt>Consent</dt><dd>{item.consent}</dd></dl>
        </Panel>
        <Panel title="Update enquiry"><form className="ops-form ops-panel-form" onSubmit={(event) => save(event, item)} key={item.updatedAt}>
          <label>Status<select name="status" defaultValue={item.status}>{leadStates.map((state) => <option key={state} value={state}>{titleCase(state)}</option>)}</select></label>
          <label>Internal note<textarea name="note" rows={4} maxLength={1000} /></label>{error && <ErrorBox>{error}</ErrorBox>}
          <button className="button primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save update'}</button>
        </form></Panel>
      </div>
      <Panel title="Enquiry history"><Table headers={['Action', 'Note', 'By', 'Time']}>{item.history.toReversed().map((entry, index) => <tr key={index}>
        <td>{titleCase(entry.action)}</td><td>{entry.note || '—'}</td><td>{entry.actor || 'Website'}</td><td>{time(entry.at)}</td></tr>)}</Table></Panel>
    </>}</PageBody>
  </>;
}

const PeriodSelect = ({ value, change }) => <Select label="Chart grouping" value={value} onChange={change}>
  <option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option><option value="year">Yearly</option></Select>;

function Metric({ label, value, context }) {
  return <div className="panel ops-metric"><span>{label}</span><strong>{value}</strong><small>{context}</small></div>;
}

export function WebsiteAnalytics() {
  const [range, setRange] = useState({ days: '30', period: 'day' });
  const params = new URLSearchParams(range);
  const page = useAdminPage(`/admin/website/analytics?${params}`);
  const title = (value) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(new Date(value));
  return <>
    <PageTitle title="Website analytics" description="Traffic and engagement from visitors who allowed analytics.">
      <a className="button secondary" href={`/api/admin/website/analytics?${params}&export=csv`}><Download size={16} />Export traffic CSV</a>
    </PageTitle>
    <Panel title="Reporting period"><div className="ops-directory-toolbar">
      <Select label="Date range" value={range.days} onChange={(days) => setRange({ days, period: range.period })}>
        {['7', '30', '90', '365'].map((days) => <option value={days} key={days}>Last {days} days</option>)}</Select>
      <PeriodSelect value={range.period} change={(period) => setRange({ ...range, period })} />
      <form className="ops-search" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget);
        setRange({ ...range, from: form.get('from'), to: form.get('to') }); }}>
        <label><span className="sr-only">From</span><input name="from" type="date" required /></label>
        <label><span className="sr-only">To</span><input name="to" type="date" required /></label>
        <button type="submit" className="button secondary">Apply dates</button>
      </form>
    </div></Panel>
    <PageBody page={page}>{(report) => {
      const views = report.counts.find(({ _id }) => _id === 'view')?.count ?? 0;
      const complete = report.counts.find(({ _id }) => _id === 'contact')?.count ?? 0;
      const visits = report.visits[0]?.total[0];
      return <>
        <div className="ops-metrics">
          <Metric label="Page views" value={number(views)} context={`${number(report.previousViews)} in the previous period`} />
          <Metric label="Unique visitors" value={number(report.visitors[0]?.count ?? 0)} context="Opted-in browser identifiers" />
          <Metric label="Single-page visits" value={visits?.count ? `${Math.round(100 * visits.single / visits.count)}%` : '—'} context="Visits with one recorded view" />
          <Metric label="Average engagement" value={report.engagement.length ? `${Math.round(report.engagement[0].seconds)} s` : '—'} context="Completed page timers" />
          <Metric label="Tracked enquiries" value={number(complete)} context="From opted-in visits" />
        </div>
        <Panel title="Website traffic" subtitle={`${date(report.start)} through ${date(report.end)}`}>
          {report.series.length > 0 ? <div className="ops-chart ops-traffic-chart" role="img" aria-label="Website page views over time"><ResponsiveContainer width="100%" height="100%">
            <LineChart data={report.series} margin={{ top: 12, right: 20, bottom: 12, left: 4 }}>
              <CartesianGrid vertical={false} stroke="#e4e1eb" /><XAxis dataKey="_id" tickFormatter={title} minTickGap={24} fontSize={11} />
              <YAxis allowDecimals={false} fontSize={11} /><Tooltip formatter={(value) => [number(value), 'Views']} labelFormatter={title} />
              <Line type="monotone" dataKey="count" stroke="#5b44c4" strokeWidth={2} dot={report.series.length === 1} name="Page views" isAnimationActive={false} />
            </LineChart></ResponsiveContainer></div> : <Empty title="No recorded traffic in this period">Optional website analytics starts collecting after a visitor opts in.</Empty>}
        </Panel>
        <div className="ops-section-grid">
          {[['Popular pages', report.popular], ['Traffic channels', report.channels], ['Device categories', report.devices],
            ['Browsers', report.browsers], ['Operating systems', report.systems], ['Entry pages', report.visits[0]?.entry ?? []],
            ['Exit pages', report.visits[0]?.exit ?? []], ['Engagement events', report.counts]].map(([heading, rows]) =>
            <Panel title={heading} key={heading}><Table headers={['Dimension', 'Count']}>{rows.map((row) =>
              <tr key={row._id}><td>{row._id}</td><td>{number(row.count)}</td></tr>)}</Table></Panel>)}
        </div>
        <Panel title="Announcement interactions"><Table headers={['Campaign ID', 'Event', 'Count']}>{report.announcements.map((row) =>
          <tr key={`${row._id.id}:${row._id.type}`}><td>{row._id.id}</td><td>{titleCase(row._id.type)}</td><td>{number(row.count)}</td></tr>)}</Table></Panel>
      </>;
    }}</PageBody>
  </>;
}

export function Subscriptions({ id, staff }) {
  return id ? <SubscriptionDetail id={id} staff={staff} /> : <SubscriptionList />;
}

function SubscriptionList() {
  const [q, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [index, setIndex] = useState(1);
  const page = useAdminPage(`/admin/subscriptions?${new URLSearchParams({ q, status, plan, page: index })}`);
  return <>
    <PageTitle title="Subscriptions" description="Review trial access, term dates, and subscription status.">
      <a className="button secondary" href={adminPath('billing')}>Payment records</a><a className="button secondary" href={adminPath('pricing')}>Plan pricing</a>
    </PageTitle>
    <PageBody page={page}>{(data) => <Panel title="Subscription records" subtitle={`${number(data.total)} matching organizations`}>
      <div className="ops-directory-toolbar"><SearchForm label="Workspace name" query={q} commit={(value) => { setQuery(value); setIndex(1); }} />
        <Select label="Status" value={status} onChange={(value) => { setStatus(value); setIndex(1); }}><option value="">All statuses</option>
          {['trialing', 'active', 'past_due', 'cancelled'].map((item) => <option value={item} key={item}>{titleCase(item)}</option>)}</Select>
        <Select label="Plan" value={plan} onChange={(value) => { setPlan(value); setIndex(1); }}><option value="">All plans</option>
          {['starter', 'growth', 'team'].map((item) => <option value={item} key={item}>{titleCase(item)}</option>)}</Select></div>
      <Table headers={['Organization', 'Plan', 'Status', 'Next access date', 'Billing']}>{data.rows.map((item) =>
        <tr key={item._id}><td><a className="ops-table-link" href={adminPath(`subscriptions/${item._id}`)}>{item.name || 'Workspace'}</a></td>
          <td>{titleCase(item.terms.plan)}<small>{titleCase(item.terms.cycle)}</small></td><td><State value={item.status} /></td>
          <td>{date(item.nextBillAt || item.paidThrough || item.trialEnd)}</td><td>{item.mandate ? 'Recurring' : 'Package purchase'}</td></tr>)}</Table>
      <Pagination data={data} setPage={setIndex} />
    </Panel>}</PageBody>
  </>;
}

function SubscriptionDetail({ id, staff }) {
  const page = useAdminPage(`/admin/subscriptions/${id}`);
  const [cancel, setCancel] = useState(false);
  return <>
    <a href={adminPath('subscriptions')} className="ops-back">Back to subscriptions</a>
    <PageBody page={page}>{({ item, company, owner, orders, payments }) => <>
      <PageTitle title={company?.name ?? 'Subscription'} description={owner?.name}>
        {item.status !== 'cancelled' && <button type="button" className="button secondary" onClick={() => setCancel(true)}>Cancel subscription</button>}
      </PageTitle>
      <div className="ops-section-grid">
        <Panel title="Subscription terms" action={<State value={item.status} />}><dl className="ops-details">
          <dt>Plan</dt><dd>{titleCase(item.terms.plan)}</dd><dt>Billing period</dt><dd>{titleCase(item.terms.cycle)}</dd>
          <dt>Contract amount</dt><dd>{cash(item.terms.amountCents)}</dd><dt>Paid through</dt><dd>{date(item.paidThrough)}</dd>
          <dt>Trial end</dt><dd>{date(item.trialEnd)}</dd><dt>Next renewal</dt><dd>{date(item.nextBillAt)}</dd>
          {item.company && <><dt>Workspace</dt><dd><DirectoryLink id={item.company}>View workspace</DirectoryLink></dd></>}
        </dl></Panel>
        <Panel title="Payment history"><Table headers={['Amount', 'Status', 'Date']}>{[...payments, ...orders].map((entry) =>
          <tr key={entry._id}><td>{cash(entry.terms.amountCents)}</td><td><State value={entry.status} /></td>
            <td>{date(entry.settledAt || entry.createdAt)}</td></tr>)}</Table></Panel>
      </div>
    </>}</PageBody>
    {cancel && <VerifyAction staff={staff} title="Cancel subscription" description="Confirm the cancellation. Existing paid access follows the subscription terms."
      label="Verify cancellation" path={`/admin/subscriptions/${id}/cancel`} close={() => setCancel(false)}
      done={() => { setCancel(false); page.completed('Subscription cancellation processed.'); }} />}
  </>;
}
