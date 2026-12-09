import { useState } from 'react';
import { ArrowUpRight, CircleAlert, CircleCheck, CreditCard, FileText, Mail, TicketPercent, Users } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Empty, PageTitle } from '../ui.jsx';
import { AdminLink, adminPath, auditLabel, cash, date, number, PageBody, Panel, Select, State, time, useAdminPage } from './common.jsx';
import { describeIncident, incidentPriorityLabels, incidentStatusLabels, incidentTime } from './incidents.js';

function Metric({ label, value, hint, to, request }) {
  return <AdminLink className="panel ops-metric ops-metric-link" to={to} request={request}>
    <span className="ops-metric-top">{label}<ArrowUpRight size={16} aria-hidden="true" /></span>
    <strong>{value}</strong><small>{hint}</small></AdminLink>;
}

function IncidentSummary({ alerts, total }) {
  const hasIssues = alerts.length > 0 || total > 0;
  const HealthIcon = hasIssues ? CircleAlert : CircleCheck;
  return <section className="panel ops-incident-summary" aria-labelledby="open-service-issues">
    <div className="ops-incident-header">
      <HealthIcon className="ops-health-indicator" data-issue={hasIssues} size={22} aria-hidden="true" />
      <h2 id="open-service-issues">{hasIssues ? 'Service issues to review' : 'No unresolved service issues'}</h2>
      <a className="ops-inline-link" href={adminPath(hasIssues ? 'health?state=unresolved' : 'health')}>View service health</a>
    </div>
    {alerts.length > 0 && <ul className="ops-incident-list">
      {alerts.map((item) => {
        const { headline, description } = describeIncident(item);
        return <li key={item._id}>
          <AdminLink to={`health/${item._id}`} request={`/admin/incidents/${item._id}`} className="ops-incident-link">
            <div className="ops-incident-copy">
              <strong>{headline}</strong>
              {description && <p>{description}</p>}
              <small>{item.area} · {number(item.count)} {item.count === 1 ? 'occurrence' : 'occurrences'}
                {item.lastAt && <> · Last seen <time dateTime={item.lastAt}>{incidentTime(item.lastAt)}</time></>}</small>
            </div>
            <span className="ops-incident-review">
              <State value={item.severity} label={incidentPriorityLabels[item.severity]} />
              <State value={item.status} label={incidentStatusLabels[item.status]} />
              <span className="ops-incident-cta">Review issue <ArrowUpRight size={15} aria-hidden="true" /></span>
            </span>
          </AdminLink>
        </li>;
      })}
    </ul>}
    {total > alerts.length && <p className="ops-incident-more">
      {alerts.length ? `Showing the ${number(alerts.length)} most recent of ${number(total)} unresolved issues.` : 'Open Service health to load the issue records.'}
    </p>}
  </section>;
}

const shorten = (value) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(value));
const seriesFor = (series, days, today) => {
  const end = Date.parse(today);
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(+end - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10);
    return { date: day, actions: series.find((item) => item.date === day)?.actions ?? 0 };
  });
};

export default function Overview({ staff }) {
  const [days, setDays] = useState('30');
  const [plan, setPlan] = useState('');
  const page = useAdminPage(`/admin/overview?${new URLSearchParams({ days, plan })}`);
  const can = (permission) => staff.permissions.includes(permission);
  const subscriptionFilter = plan ? `&plan=${plan}` : '';
  return <>
    <PageTitle title="Operations dashboard" description="Website performance, customer activity, and service health in one place.">
      {can('billing') && <Select label="Billing plan" value={plan} onChange={setPlan}><option value="">All plans</option><option value="starter">Starter</option><option value="growth">Growth</option><option value="team">Team</option></Select>}
      <Select label="Reporting period" value={days} onChange={setDays}><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 365 days</option></Select>
    </PageTitle>
    <PageBody page={page}>{(data) => {
      const site = data.siteMetrics;
      const max = Math.max(1, ...data.flow.map(({ value }) => value));
      return <>
        {can('incidents') && <IncidentSummary alerts={data.alerts} total={data.openErrors} />}
        <div className="ops-metrics">
          {can('website-analytics') && <Metric label="Public page views" value={number(site.views)} hint={`${number(site.visitors)} opted-in visitors`}
            to={`analytics?days=${days}`} request={`/admin/website/analytics?days=${days}&period=day`} />}
          {can('leads') && <Metric label="Contact enquiries" value={number(site.enquiries)} hint={`${number(site.unread)} unread across all dates`}
            to={`leads?days=${days}`} request={`/admin/leads?days=${days}`} />}
          {can('directory') && <Metric label="Verified users" value={number(data.users)} hint={can('activity') ? `${number(data.active7)} active over 7 days` : 'Confirmed email accounts'}
            to="customers?view=users" request="/admin/directory?q=&page=1&view=users" />}
          {can('directory') && <Metric label="Organizations" value={number(data.organizations)} hint={`${number(data.workspaces)} workspaces`}
            to="customers?view=organizations" request="/admin/directory?q=&page=1&view=organizations" />}
          {can('directory') && <Metric label="Active trials" value={number(data.trials)} hint={data.conversion == null ? 'Current trial access' : `${data.conversion}% of period trials converted`}
            to={can('billing') ? `subscriptions?access=trial${subscriptionFilter}` : 'customers'} />}
          {can('directory') && <Metric label="Paid organizations" value={number(data.paid)} hint="Within a paid period"
            to={can('billing') ? `subscriptions?access=paid${subscriptionFilter}` : 'customers?view=organizations'} />}
          {can('billing') && <Metric label="Confirmed payments" value={cash(data.payments?.amount)} hint={`${number(data.payments?.count)} payments in period`}
            to={`billing?state=paid&days=${days}${subscriptionFilter}`} />}
          {!can('directory') && can('activity') && <Metric label="Active users" value={number(data.active30)} hint={`${number(data.active7)} active over 7 days`} to="activity" />}
        </div>
        <div className="ops-quick-links" role="group" aria-label="Operations shortcuts">
          {can('directory') && <a href={adminPath('customers')}><Users size={16} strokeWidth={1.7} aria-hidden="true" />Users & workspaces<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
          {can('billing') && <a href={adminPath('subscriptions')}><CreditCard size={16} strokeWidth={1.7} aria-hidden="true" />Subscriptions<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
          {can('leads') && <a href={adminPath('leads')}><Mail size={16} strokeWidth={1.7} aria-hidden="true" />Enquiry inbox<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
          {can('website') && <a href={adminPath('website')}><FileText size={16} aria-hidden="true" />Manage website<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
          {can('promotions') && <a href={adminPath('promotions/new')}><TicketPercent size={16} aria-hidden="true" />Create promotion<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
        </div>
        <div className="ops-overview-grid">
          {can('activity') && <Panel title="Product activity" subtitle={data.first ? `${number(data.active30)} active users over 30 days · Tracking since ${date(data.first)}` : 'Meaningful customer actions by day'} action={<a className="ops-inline-link" href={adminPath('activity')}>View activity</a>}>
            {data.series.length ? <div className="ops-chart" role="img" aria-label="Area chart of tracked product actions per day">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={seriesFor(data.series, data.days, data.today)} margin={{ top: 10, right: 9, bottom: 0, left: -13 }}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shorten} minTickGap={26} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                  <Tooltip labelFormatter={shorten} formatter={(value) => [number(value), 'Actions']} />
                  <Area type="monotone" dataKey="actions" stroke="var(--accent)" strokeWidth={2.5} fill="var(--ops-accent-soft)" fillOpacity={0.65} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div> : <Empty title="No activity in this period">Activity appears as customers use BurnRate.</Empty>}
          </Panel>}
          {can('activity') && <Panel title="Onboarding funnel" subtitle={plan ? 'Product activity covers all plans. Payments follow the plan filter.' : 'Events in the selected period'}>
            <div className="ops-funnel">{data.flow.map(({ label, value }) => <div key={label}><div><span>{label}</span><strong>{number(value)}</strong></div><div className="ops-bar" aria-hidden="true"><i style={{ width: `${value / max * 100}%` }} /></div></div>)}</div>
          </Panel>}
          {can('website') && <Panel title="Website publishing" subtitle={site.scheduled ? `Next publication scheduled for ${time(site.scheduled)}` : site.hasDraft ? 'Unpublished changes are ready to review.' : undefined}
            action={<a className="ops-inline-link" href={adminPath('website')}>Open pages</a>}>
            <div className="ops-list"><AdminLink to="website" request="/admin/website"><span>Published pages</span><strong>{number(site.publishedPages)}</strong></AdminLink>
              <AdminLink to="website" request="/admin/website"><span>Draft pages</span><strong>{number(site.draftPages)}</strong></AdminLink>
              <AdminLink to="announcements" request="/admin/website"><span>Active announcements</span><strong>{number(site.announcements)}</strong></AdminLink></div>
          </Panel>}
          {can('billing') && <Panel title="Recurring revenue" subtitle="Active mandate-backed contracts, before GST">
            <div className="ops-list"><div><span>Monthly recurring revenue</span><strong>{cash(site.mrr)}</strong></div>
              <div><span>Annual recurring revenue</span><strong>{cash(site.arr)}</strong></div>
              <div><span>Recurring subscriptions</span><strong>{number(site.recurring)}</strong></div>
              <div><span>Cancellations in period</span><strong>{number(site.cancellations)}</strong></div></div>
          </Panel>}
          {can('promotions') && <Panel title="Promotions" action={<a className="ops-inline-link" href={adminPath('promotions')}>Open campaigns</a>}>
            <div className="ops-list"><div><span>Live promotions</span><strong>{number(site.livePromos)}</strong></div><div><span>Paid redemptions in period</span><strong>{number(site.redemptions)}</strong></div></div>
          </Panel>}
          {can('audit') && <Panel title="Recent admin activity" action={<a className="ops-inline-link" href={adminPath('audit')}>Open audit log</a>}>
            {site.audit.length ? <div className="ops-list">{site.audit.map((item) => <div key={item._id}><span><strong>{auditLabel(item.action)}</strong><small>{item.actor}</small></span><small>{time(item.at)}</small></div>)}</div> :
              <Empty title="No admin activity recorded" />}
          </Panel>}
          {can('directory') && <Panel title="Onboarding follow-up" action={<a className="ops-inline-link" href={adminPath('customers')}>Open directory</a>}>
            <div className="ops-list"><div><span><strong>Pending verification</strong><small>Signups with an active verification request</small></span><strong>{number(data.pendingVerification)}</strong></div>
              <div><span><strong>Incomplete setup</strong><small>Verified accounts without a workspace</small></span><strong>{number(data.incomplete)}</strong></div></div>
          </Panel>}
          {can('billing') && !can('activity') && <Panel title="Billing operations" action={<a className="ops-inline-link" href={adminPath('billing')}>View payments</a>}>
            <div className="ops-list"><div><span><strong>Confirmed payments</strong><small>Settled in the selected period</small></span><strong>{number(data.payments?.count)}</strong></div></div>
          </Panel>}
        </div>
      </>;
    }}</PageBody>
  </>;
}
