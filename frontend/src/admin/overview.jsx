import { useState } from 'react';
import { ArrowUpRight, CircleAlert, CircleCheck, CreditCard, Mail, TicketPercent, Users } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Empty, PageTitle } from '../ui.jsx';
import { AdminLink, adminPath, auditLabel, cash, date, number, PageBody, Panel, Select, State, time, useAdminPage } from './common.jsx';

function Metric({ label, value, hint, to, request }) {
  return <AdminLink className="panel ops-metric ops-metric-link" to={to} request={request}>
    <span className="ops-metric-top">{label}<ArrowUpRight size={16} aria-hidden="true" /></span>
    <strong>{value}</strong><small>{hint}</small></AdminLink>;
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
      const HealthIcon = data.openErrors > 0 ? CircleAlert : CircleCheck;
      return <>
        <section className="ops-overview-hero" aria-label="Operations summary">
          <HealthIcon className="ops-health-indicator" data-issue={data.openErrors > 0} size={22} strokeWidth={1.7} aria-hidden="true" />
          <div className="ops-summary-copy"><h2>{data.openErrors == null ? 'Customer operations' : data.openErrors === 0 ? 'No open incidents' : `${number(data.openErrors)} open incident${data.openErrors === 1 ? '' : 's'}`}</h2>
            <p>{site.scheduled ? `Website publication scheduled for ${time(site.scheduled)}` : site.hasDraft ? 'The website has an unpublished draft.' : 'Review website, customer, and billing activity.'}</p>
          </div>
          <div className="ops-row-actions">{can('website') && <a className="button primary" href={adminPath('website')}>Manage website</a>}
          {can('promotions') && <a className="button secondary" href={adminPath('promotions/new')}><TicketPercent size={17} /> Create promotion</a>}</div>
        </section>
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
          {!can('directory') && can('incidents') && <Metric label="Open incidents" value={number(data.openErrors)} hint="Across monitored services" to="health" />}
        </div>
        <div className="ops-quick-links" role="group" aria-label="Operations shortcuts">
          {can('directory') && <a href={adminPath('customers')}><Users size={16} strokeWidth={1.7} aria-hidden="true" />Users & workspaces<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
          {can('billing') && <a href={adminPath('subscriptions')}><CreditCard size={16} strokeWidth={1.7} aria-hidden="true" />Subscriptions<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
          {can('leads') && <a href={adminPath('leads')}><Mail size={16} strokeWidth={1.7} aria-hidden="true" />Enquiry inbox<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
          {can('incidents') && <a href={adminPath('health')}><CircleAlert size={16} strokeWidth={1.7} aria-hidden="true" />Service health<ArrowUpRight className="ops-shortcut-arrow" size={14} aria-hidden="true" /></a>}
        </div>
        <div className="ops-overview-grid">
          {can('activity') && <Panel title="Product activity" subtitle={data.first ? `${number(data.active30)} active users over 30 days · Tracking since ${date(data.first)}` : 'Meaningful customer actions by day'} action={<a className="ops-inline-link" href={adminPath('activity')}>View activity</a>}>
            {data.series.length ? <div className="ops-chart" role="img" aria-label="Area chart of tracked product actions per day">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={seriesFor(data.series, data.days, data.today)} margin={{ top: 10, right: 9, bottom: 0, left: -13 }}>
                  <defs><linearGradient id="ops-chart-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#7962da" stopOpacity=".24" /><stop offset="100%" stopColor="#7962da" stopOpacity=".02" /></linearGradient></defs>
                  <CartesianGrid stroke="#edeaf3" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shorten} minTickGap={26} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#625b75' }} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#625b75' }} />
                  <Tooltip labelFormatter={shorten} formatter={(value) => [number(value), 'Actions']} />
                  <Area type="monotone" dataKey="actions" stroke="#6b50d0" strokeWidth={2.5} fill="url(#ops-chart-fill)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div> : <Empty title="No activity in this period">Activity appears as customers use BurnRate.</Empty>}
          </Panel>}
          {can('activity') && <Panel title="Onboarding funnel" subtitle={plan ? 'Product activity covers all plans. Payments follow the plan filter.' : 'Events in the selected period'}>
            <div className="ops-funnel">{data.flow.map(({ label, value }) => <div key={label}><div><span>{label}</span><strong>{number(value)}</strong></div><div className="ops-bar" aria-hidden="true"><i style={{ width: `${value / max * 100}%` }} /></div></div>)}</div>
          </Panel>}
          {can('incidents') && <Panel title="Incidents needing attention" action={<a className="ops-inline-link" href={adminPath('health')}>View service health</a>}>
            {data.alerts.length ? <div className="ops-list">{data.alerts.map((item) => <a href={adminPath(`health/${item._id}`)} key={item._id}><span><strong>{item.title}</strong><small>{item.area} · {number(item.count)} occurrences</small></span><State value={item.status} /></a>)}</div> : <Empty title="No unresolved incidents" />}
          </Panel>}
          {can('website') && <Panel title="Website publishing" action={<a className="ops-inline-link" href={adminPath('website')}>Open pages</a>}>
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
