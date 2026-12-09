import { Button } from "@astryxdesign/core/Button";
import { TextInput } from "@astryxdesign/core/TextInput";
import { MetricSummary } from "../MetricSummary.jsx";
import { useState } from 'react';
import { ArrowLeft, ChevronRight, Download, Mail, CreditCard, Search } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { leadStates } from '../../../shared/cms.js';
import { api } from '../api.js';
import { ErrorBox, Empty, PageTitle } from '../ui.jsx';
import { AdminLink, adminPath, cash, date, DirectoryLink, number, PageBody, Pagination, Panel, Select, State, Table, time, titleCase, useAdminPage } from './common.jsx';
import { VerifyAction } from './security.jsx';

function SearchForm({ label, query, commit }) {
  const [text, setText] = useState(query);
  return <form className="ops-search" onSubmit={(event) => { event.preventDefault(); commit(text.trim()); }}>
    <label><span className="sr-only">{label}</span><input value={text} placeholder={label} onChange={(event) => setText(event.target.value)} /></label>
    <button className="button secondary" type="submit">Search</button>
  </form>;
}

const reportingDays = ['7', '30', '90', '365'];
const receivedAt = (value) => value ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—';
const leadTitle = (item) => item.subject || (item.name ? `Enquiry from ${item.name}` : 'Contact enquiry');

export function Leads({ id, query, staff }) {
  const params = new URLSearchParams();
  for (const key of ['q', 'state', 'sort', 'days', 'page']) {
    if (query.get(key)) params.set(key, query.get(key));
  }
  const suffix = params.size ? `?${params}` : '';
  return id ? <LeadDetail id={id} inbox={`leads${suffix}`} /> : <LeadInbox staff={staff} params={params} suffix={suffix} />;
}

function LeadInbox({ staff, params, suffix }) {
  const page = useAdminPage(`/admin/leads${suffix}`);
  const state = params.get('state') ?? '';
  const sort = params.get('sort') ?? '';
  const days = params.get('days') ?? '';
  function filter(key, value) {
    const next = new URLSearchParams(params);
    if (key !== 'page') next.delete('page');
    if (value) next.set(key, value);
    else next.delete(key);
    window.location.hash = next.size ? `leads?${next}` : 'leads';
  }
  return <>
    <PageTitle title="Enquiry inbox" description="Read and follow up on submissions from the public contact form.">
      {staff.permissions.includes('website') && <a className="button secondary" href={adminPath('contact')}>Form settings</a>}
      <a className="button secondary" href={`/api/admin/leads/export${suffix}`}><Download size={16} />Export CSV</a>
    </PageTitle>
    <Panel title="Contact enquiries" subtitle={page.data ? `${number(page.data.total)} matching enquiries` : undefined}>
      <div className="ops-directory-toolbar">
        <SearchForm label="Name, email, company, or subject" query={params.get('q') ?? ''} commit={(value) => filter('q', value)} />
        <Select label="Enquiry status" value={state} onChange={(value) => filter('state', value)}><option value="">All statuses</option>{leadStates.map((key) => <option value={key} key={key}>{titleCase(key)}</option>)}</Select>
        <Select label="Enquiry period" value={days} onChange={(value) => filter('days', value)}><option value="">All dates</option>{reportingDays.map((key) => <option value={key} key={key}>Last {key} days</option>)}</Select>
        <Select label="Sort enquiries" value={sort} onChange={(value) => filter('sort', value)}><option value="">Newest first</option><option value="oldest">Oldest first</option></Select>
      </div>
      <PageBody page={page}>{(data) => <>
        {data.items.length ? <ul className="ops-enquiry-list">{data.items.map((item) => <li key={item._id}>
          <AdminLink className="ops-enquiry-link" to={`leads/${item._id}${suffix}`} request={`/admin/leads/${item._id}`}>
            <div className="ops-enquiry-summary">
              <strong>{leadTitle(item)}</strong>
              <span>{[item.name, item.email, item.company].filter(Boolean).join(' · ')}</span>
              {item.preview && <p>{item.preview}</p>}
            </div>
            <div className="ops-enquiry-meta"><State value={item.status} /><span>{item.category}</span><time dateTime={item.createdAt}>{receivedAt(item.createdAt)}</time></div>
            <ChevronRight size={17} aria-hidden="true" />
          </AdminLink>
        </li>)}</ul> : <Empty title="No enquiries match these filters" />}
        <Pagination data={data} setPage={(next) => filter('page', next === 1 ? '' : String(next))} />
      </>}</PageBody>
    </Panel>
  </>;
}

function LeadDetail({ id, inbox }) {
  const page = useAdminPage(`/admin/leads/${id}`);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(update) {
    setError('');
    setBusy(true);
    try {
      await api(`/admin/leads/${id}`, { method: 'POST', body: update });
      page.completed('Enquiry updated.');
      return true;
    } catch (failure) {
      setError(failure.message);
      if (failure.status === 409) page.refresh();
      return false;
    }
    finally { setBusy(false); }
  }
  return <>
    <a className="ops-back" href={adminPath(inbox)}><ArrowLeft size={16} aria-hidden="true" /> Back to enquiries</a>
    <PageBody page={page}>{(item) => <>
      <PageTitle title={leadTitle(item)} description={`Received ${receivedAt(item.createdAt)}`}>
        {item.email && <a className="button secondary" href={`mailto:${encodeURIComponent(item.email).replace('%40', '@')}?subject=${encodeURIComponent(`Re: ${leadTitle(item)}`)}`}><Mail size={16} />Reply by email</a>}
        {item.status === 'new' && <button type="button" className="button secondary" disabled={busy || page.loading} onClick={() => save({ status: 'read', expectedStatus: 'new' })}>Mark as read</button>}
      </PageTitle>
      <div className="ops-detail-grid">
        <div className="ops-enquiry-column">
          <Panel title="Submitted message" subtitle={item.category} action={<State value={item.status} />}>
            <div className="ops-panel-form"><p className="ops-lead-message">{item.message || 'No message was submitted.'}</p></div>
          </Panel>
          <Panel title="Enquiry history">
            {item.history?.length ? <ol className="ops-enquiry-history">{item.history.toReversed().map((entry, index) => <li key={index}>
              <div><strong>{titleCase(entry.action)}</strong><span>{entry.actor || 'Website'} · {receivedAt(entry.at)}</span></div>
              {entry.note && <p>{entry.note}</p>}
            </li>)}</ol> : <Empty title="No updates recorded" />}
          </Panel>
        </div>
        <div className="ops-enquiry-column">
          <Panel title="Contact details">
            <dl className="ops-details">
              {item.name && <><dt>Name</dt><dd>{item.name}</dd></>}
              {item.email && <><dt>Email</dt><dd>{item.email}</dd></>}
              {item.company && <><dt>Company</dt><dd>{item.company}</dd></>}
              {item.phone && <><dt>Phone</dt><dd><a href={`tel:${item.phone.replace(/[^\d+]/g, '')}`}>{item.phone}</a></dd></>}
              <dt>Source</dt><dd>{item.source || '—'}</dd><dt>Consent recorded</dt><dd>{receivedAt(item.consentAt)}</dd>
            </dl>
            {item.consent && <details className="ops-enquiry-consent"><summary>View consent text</summary><p>{item.consent}</p></details>}
          </Panel>
          <Panel title="Follow-up">
            <EnquiryUpdate status={item.status} save={save} busy={busy} refreshing={page.loading} error={error} />
          </Panel>
        </div>
      </div>
    </>}</PageBody>
  </>;
}

function EnquiryUpdate({ status, save, busy, refreshing, error }) {
  const [selected, setStatus] = useState(null);
  const [note, setNote] = useState('');
  const nextStatus = selected ?? status;
  const statusChanged = nextStatus !== status;
  const memo = note.trim();
  const disabled = busy || refreshing || (!statusChanged && !memo);
  return <form className="ops-form ops-panel-form" onSubmit={async (event) => {
    event.preventDefault();
    if (!disabled && await save({ ...(statusChanged && { status: nextStatus, expectedStatus: status }), ...(memo && { note: memo }) })) {
      setStatus(null);
      setNote('');
    }
  }}>
    <label>Status<select value={nextStatus} onChange={(event) => setStatus(event.target.value)}>{leadStates.map((state) => <option key={state} value={state}>{titleCase(state)}</option>)}</select></label>
    <label>Internal note<textarea value={note} onChange={(event) => setNote(event.target.value)} rows={4} maxLength={1000} /></label>
    {error && <ErrorBox>{error}</ErrorBox>}
    <button className="button primary" type="submit" disabled={disabled}>{busy ? 'Saving…' : 'Save update'}</button>
  </form>;
}

const PeriodSelect = ({ value, change }) => <Select label="Chart grouping" value={value} onChange={change}>
  <option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option><option value="year">Yearly</option></Select>;

function Metric({ label, value, context }) {
  return <div className="panel ops-metric"><span>{label}</span><strong>{value}</strong><small>{context}</small></div>;
}

export function WebsiteAnalytics({ days }) {
  const [range, setRange] = useState({ days: reportingDays.includes(days) ? days : '30', period: 'day' });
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
              <CartesianGrid vertical={false} stroke="var(--line)" />
              <XAxis dataKey="_id" tickFormatter={title} minTickGap={24} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted)' }} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted)' }} />
              <Tooltip formatter={(value) => [number(value), 'Views']} labelFormatter={title} />
              <Line type="monotone" dataKey="count" stroke="var(--accent)" strokeWidth={2} dot={report.series.length === 1} name="Page views" isAnimationActive={false} />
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

const subscriptionStatuses = [
  ['active', 'Active'], ['trialing', 'Trialing'], ['past_due', 'Past due'], ['cancelled', 'Cancelled'],
];

export function Subscriptions({ id, staff, query }) {
  return id ? <SubscriptionDetail id={id} staff={staff} /> : <SubscriptionList staff={staff} query={query} />;
}

function subscriptionDate(item) {
  if (item.nextBillAt) return [item.nextBillAt, 'Next renewal'];
  if (item.paidThrough) return [item.paidThrough, 'Paid through'];
  return [item.trialEnd, item.trialEnd ? 'Trial end' : 'No date available'];
}

function SubscriptionList({ staff, query }) {
  const [search, setSearch] = useState('');
  const [q, setQuery] = useState('');
  const initialStatus = query.get('status');
  const [access, setAccess] = useState(query.get('access') ?? '');
  const [status, setStatus] = useState(subscriptionStatuses.some(([key]) => key === initialStatus) ? initialStatus : '');
  const [plan, setPlan] = useState(query.get('plan') ?? '');
  const [index, setIndex] = useState(1);
  const page = useAdminPage(`/admin/subscriptions?${new URLSearchParams({ q, status, plan, page: index, access })}`, { keepPreviousData: true });
  const filtered = Boolean(q || plan || status || access);
  function clearFilters() {
    setSearch('');
    setQuery('');
    setStatus('');
    setAccess('');
    setPlan('');
    setIndex(1);
  }
  return <>
    <PageTitle title="Subscriptions" description="Find organizations by plan or status and see when access renews or ends.">
      <Button label="Payment records" href={adminPath('billing')} icon={<CreditCard size={16} aria-hidden="true" />} />
      {staff.permissions.includes('website') && <Button label="Plan pricing" variant="ghost" href={adminPath('pricing')} />}
    </PageTitle>
    <form className="panel ops-subscription-filters" aria-label="Subscription filters" onSubmit={(event) => {
      event.preventDefault();
      setQuery(search.trim());
      setIndex(1);
    }}>
      <TextInput type="search" label="Organization name" isLabelHidden value={search} onChange={(value) => setSearch(value.slice(0, 100))}
        placeholder="Search organizations" startIcon={<Search size={16} aria-hidden="true" />} containerClassName="ops-subscription-search" />
      <Button label="Search" type="submit" />
      {access && <Button label={access === "trial" ? "Clear trial access filter" : "Clear paid access filter"} size="sm" onClick={() => { setAccess(""); setIndex(1); }} />}
      <Select label="Subscription status" value={status} onChange={(value) => { setStatus(value); setAccess(''); setIndex(1); }}>
        <option value="">All statuses</option>{subscriptionStatuses.map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </Select>
      <Select label="Subscription plan" value={plan} onChange={(value) => { setPlan(value); setIndex(1); }}>
        <option value="">All plans</option>{['starter', 'growth', 'team'].map((key) => <option value={key} key={key}>{titleCase(key)}</option>)}
      </Select>
      {(filtered || search) && <Button label="Clear filters" variant="ghost" size="sm" onClick={clearFilters} />}
    </form>
    <PageBody page={page}>{(data) => <>
      <MetricSummary label="Subscription results" items={[{
        label: 'Matching organizations', value: number(data.total),
        hint: access === 'trial' ? 'Current trial access' : access === 'paid' ? 'Within a paid period' : undefined,
      }]} />
      <Panel title="Subscription records" subtitle={page.loading ? 'Updating results…' : `${number(data.total)} matching ${data.total === 1 ? 'organization' : 'organizations'}`}>
        {page.loading ? <p className="ops-inline-status" role="status">Loading subscriptions…</p> :
          <><Table label="Subscription records" className="ops-subscription-table"
            headers={['Organization', { name: 'Plan', className: 'ops-subscription-wide' }, 'Status', 'Access date', { name: 'Billing', className: 'ops-subscription-wide' }]}
            empty={filtered ? 'No subscriptions match these filters.' : 'No subscriptions yet.'}>{data.rows.map((item) => {
              const [accessDate, dateType] = subscriptionDate(item);
              const terms = `${titleCase(item.terms.plan)} · ${titleCase(item.terms.cycle)}`;
              const billing = item.mandate ? 'Recurring' : 'Package purchase';
              return <tr key={item._id}>
                <td><a className="ops-table-link" href={adminPath(`subscriptions/${item._id}`)}>{item.name || 'Workspace'}</a>
                  <small className="ops-subscription-compact">{terms} · {billing}</small></td>
                <td className="ops-subscription-wide">{titleCase(item.terms.plan)}<small>{titleCase(item.terms.cycle)}</small></td>
                <td><State value={item.status} /></td>
                <td>{date(accessDate)}<small>{dateType}</small></td><td className="ops-subscription-wide">{billing}</td>
              </tr>;
            })}</Table>
            <Pagination data={data} setPage={setIndex} /></>}
      </Panel>
    </>}</PageBody>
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
