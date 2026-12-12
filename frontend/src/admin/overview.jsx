import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { Grid } from '@astryxdesign/core/Grid';
import { MetricSummary } from '../MetricSummary.jsx';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { useState } from 'react';
import { ArrowUpRight, CircleAlert, CircleCheck, FileText, TicketPercent } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { Empty, PageTitle } from '../ui.jsx';
import { AdminLink, adminPath, auditLabel, cash, number, PageBody, Panel, State, time, useAdminPage } from './common.jsx';
import { describeIncident, incidentPriorityLabels, incidentStatusLabels, incidentTime } from './incidents.js';

function IncidentSummary({ alerts, total }) {
  const hasIssues = total > 0 || alerts.length > 0;
  const HealthIcon = hasIssues ? CircleAlert : CircleCheck;
  return <section className={`panel ops-incident-summary ops-dashboard-card ${hasIssues ? "ops-overview-coral" : "ops-overview-teal"}`} aria-labelledby="open-service-issues">
    <header className="ops-incident-header">
      <HealthIcon className="ops-health-indicator" data-issue={hasIssues} size={22} aria-hidden="true" />
      <h2 id="open-service-issues">Service health</h2>
      <CardLink route={hasIssues ? 'health?state=unresolved' : 'health'} label="View service health" />
    </header>
    {!total && !alerts.length && <Empty title="No unresolved service issues" />}
    {alerts.length > 0 && <ul className="ops-incident-list">
      {alerts.map((item) => {
        const { headline, description } = describeIncident(item);
        return <li key={item._id}>
          <AdminLink to={`health/${item._id}`} request={`/admin/incidents/${item._id}`} className="ops-incident-link">
            <Stack className="ops-incident-copy">
              <strong>{headline}</strong>
              {description && <p>{description}</p>}
              <small>{item.area} · {number(item.count)} {item.count === 1 ? 'occurrence' : 'occurrences'}
                {item.lastAt && <> · Last seen <time dateTime={item.lastAt}>{incidentTime(item.lastAt)}</time></>}</small>
            </Stack>
            <Stack as="section" direction="horizontal" wrap="wrap" className="ops-incident-review">
              <State value={item.severity} label={incidentPriorityLabels[item.severity]} />
              <State value={item.status} label={incidentStatusLabels[item.status]} />
              <strong className="ops-incident-cta">Review issue <ArrowUpRight size={15} aria-hidden="true" /></strong>
            </Stack>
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
  const counts = new Map(series.map(({ date, actions }) => [date, actions]));
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(+end - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10);
    return { date: day, actions: counts.get(day) ?? 0 };
  });
};

function CardLink({ route, label }) {
  return <a className="ops-dashboard-card-link" href={adminPath(route)}>
    {label}<ArrowUpRight size={14} aria-hidden="true" />
  </a>;
}

function DashboardCard({ title, subtitle, route, action, tone, children }) {
  return <Panel title={title} subtitle={subtitle} className={`ops-dashboard-card ops-overview-${tone}`}
    action={<CardLink route={route} label={action} />}>
    {children}
  </Panel>;
}

function Figures({ rows }) {
  return <ul className="ops-dashboard-rows">
    {rows.map(([label, value, route, key]) => <li key={key ?? label}>
      <Stack as="a" direction="horizontal" justify="between" align="center" gap={3} href={adminPath(route)}>
        <p>{label}</p><strong>{value}</strong>
      </Stack>
    </li>)}
  </ul>;
}

export default function Overview({ staff }) {
  const [days, setDays] = useState('30');
  const [plan, setPlan] = useState('');
  const page = useAdminPage(`/admin/overview?${new URLSearchParams({ days, plan })}`, { keepPreviousData: true });
  const can = (permission) => staff.permissions.includes(permission);
  const subscriptionFilter = plan ? `&plan=${plan}` : '';
  return <>
    <PageTitle title="Operations dashboard" description="Monitor customer activity, payments, and service issues.">
      {can('website') && <Button label="Manage website" href={adminPath('website')} icon={<FileText size={16} aria-hidden="true" />} />}
      {can('promotions') && <Button label="Create promotion" href={adminPath('promotions/new')} icon={<TicketPercent size={16} aria-hidden="true" />} />}
    </PageTitle>
    <Stack as="section" direction="horizontal" gap={3} wrap="wrap" align="end" aria-label="Dashboard filters">
      <section className="ops-report-period">
        <p aria-hidden="true">Reporting period</p>
        <SegmentedControl label="Reporting period" value={days} onChange={setDays} size="sm">
          <SegmentedControlItem value="7" label="7 days" /><SegmentedControlItem value="30" label="30 days" />
          <SegmentedControlItem value="90" label="90 days" /><SegmentedControlItem value="365" label="1 year" />
        </SegmentedControl>
      </section>
      {can('billing') && <label className="ops-select ops-report-plan">Billing plan<select value={plan} onChange={(event) => setPlan(event.target.value)}>
        <option value="">All plans</option><option value="starter">Starter</option><option value="growth">Growth</option><option value="team">Team</option>
      </select></label>}
      {(plan || days !== '30') && <Button label="Reset filters" size="sm" variant="ghost" onClick={() => { setDays('30'); setPlan(''); }} />}
    </Stack>
    {page.loading && page.data && <p role="status">Updating dashboard…</p>}
    {plan && !page.loading && !page.error && <p>Plan filters payments, active trials, and paid organizations.</p>}
    <PageBody page={page}>{(data) => {
      const site = data.siteMetrics;
      const max = Math.max(1, ...data.flow.map(({ value }) => value));
      const website = [
        can('website-analytics') && { label: 'Public page views', tone: 'blue', value: number(site.views), hint: `${number(site.visitors)} opted-in visitors`, href: adminPath(`analytics?days=${data.days}`) },
        can('leads') && { label: 'Contact enquiries', tone: 'coral', value: number(site.enquiries), hint: `${number(site.unread)} unread across all dates`, href: adminPath(`leads?days=${data.days}`) },
        can('directory') && { label: 'Verified users', tone: 'purple', value: number(data.users), hint: can('activity') ? `${number(data.active7)} active over 7 days` : 'Confirmed email accounts', href: adminPath('customers?view=users') },
        can('directory') && { label: 'Organizations', tone: 'purple', value: number(data.organizations), hint: `${number(data.workspaces)} workspaces`, href: adminPath('customers?view=organizations') },
      ].filter(Boolean);
      const payments = [
        can('directory') && { label: 'Active trials', tone: 'teal', value: number(data.trials), hint: data.conversion == null ? 'Current trial access' : `${data.conversion}% of period trials converted`, href: adminPath(can('billing') ? `subscriptions?access=trial${subscriptionFilter}` : 'customers') },
        can('directory') && { label: 'Paid organizations', tone: 'green', value: number(data.paid), hint: 'Within a paid period', href: adminPath(can('billing') ? `subscriptions?access=paid${subscriptionFilter}` : 'customers?view=organizations') },
        can('billing') && { label: 'Confirmed payments', tone: 'green', value: cash(data.payments?.amount), hint: `${number(data.payments?.count ?? 0)} ${data.payments?.count === 1 ? 'payment' : 'payments'} in period`, href: adminPath(`billing?state=paid&days=${data.days}${subscriptionFilter}`) },
      ].filter(Boolean);
      const followUp = [
        can('leads') && site.unread > 0 && [`${number(site.unread)} unread ${site.unread === 1 ? 'enquiry' : 'enquiries'}`, 'leads?state=new'],
        can('directory') && data.pendingVerification > 0 && [`${number(data.pendingVerification)} pending verification`, 'customers'],
        can('directory') && data.incomplete > 0 && [`${number(data.incomplete)} without a workspace`, 'customers'],
        can('website') && (site.scheduled || site.hasDraft) && [site.scheduled ? 'Scheduled website publication' : 'Unpublished website changes', 'website'],
      ].filter(Boolean);
      const metrics = [...website, ...payments];
      if (can('activity')) metrics.push({ label: 'Active users', tone: 'blue', value: number(data.active30), hint: 'Past 30 days', href: adminPath('activity') });
      const followUpRoute = followUp[0]?.[1] ?? (can('leads') ? 'leads' : can('directory') ? 'customers' : can('website') ? 'website' : null);
      return <section className="ops-dashboard-body" aria-label="Dashboard results" aria-busy={page.loading}>
        {metrics.length > 0 && <MetricSummary label="Key metrics" items={metrics} layout="cards" />}
        <Grid columns={{ minWidth: 340, max: 2 }} gap={4} align="stretch">
          {can('activity') && <DashboardCard title="Product activity" tone="blue" route="activity" action="View activity"
            subtitle={`${number(data.series.reduce((total, entry) => total + entry.actions, 0))} tracked actions in ${data.days} days`}>
            {data.series.length ? <figure className="ops-chart" role="img" aria-label="Area chart of tracked product actions per day">
              <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                <AreaChart data={seriesFor(data.series, data.days, data.today)} margin={{ top: 10, right: 9, bottom: 0, left: -13 }}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={shorten} minTickGap={26} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: 'var(--muted)' }} />
                  <Area type="monotone" dataKey="actions" stroke="var(--ops-overview-tone)" strokeWidth={2.5} fill="var(--ops-overview-wash)" fillOpacity={0.65} isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </figure> : <Empty title="No activity in this period">Activity appears as customers use BurnRate.</Empty>}
          </DashboardCard>}
          {can('activity') && <DashboardCard title="Onboarding funnel" tone="purple" subtitle={`Events in ${data.days} days`}
            route="activity" action="View events">
            <Stack as="ol" gap={3} className="ops-funnel ops-dashboard-funnel">
              {data.flow.map(({ label, value }) => <li key={label}>
                <Stack direction="horizontal" justify="between" gap={3}><p>{label}</p><strong>{number(value)}</strong></Stack>
                <Stack className="ops-bar" aria-hidden="true"><i style={{ width: `${value / max * 100}%` }} /></Stack>
              </li>)}
            </Stack>
          </DashboardCard>}
          {followUpRoute && <DashboardCard title="Needs attention" tone="coral" route={followUpRoute} action="Review follow-up">
            {followUp.length ? <ul className="ops-dashboard-rows">
              {followUp.map(([label, route]) => <li key={label}>
                <Stack as="a" direction="horizontal" justify="between" align="center" gap={3} href={adminPath(route)}>
                  {label}<ArrowUpRight size={15} aria-hidden="true" />
                </Stack>
              </li>)}
            </ul> : <Empty title="No outstanding follow-up" />}
          </DashboardCard>}
          {can('incidents') && <IncidentSummary alerts={data.alerts} total={data.openErrors} />}
          {can('billing') && <DashboardCard title="Recurring revenue" tone="green" subtitle="Active mandate-backed contracts, before GST"
            route="subscriptions" action="View subscriptions">
            <Figures rows={[
              ['Monthly recurring revenue', cash(site.mrr), 'subscriptions'],
              ['Annual recurring revenue', cash(site.arr), 'subscriptions'],
              ['Recurring subscriptions', number(site.recurring), 'subscriptions'],
              ['Cancellations in period', number(site.cancellations), 'subscriptions?status=cancelled'],
            ]} />
          </DashboardCard>}
          {can('promotions') && <DashboardCard title="Promotions" tone="purple" route="promotions" action="Open campaigns">
            <Figures rows={[
              ['Live promotions', number(site.livePromos), 'promotions'],
              ['Paid redemptions in period', number(site.redemptions), 'promotions'],
            ]} />
          </DashboardCard>}
          {can('website') && <DashboardCard title="Website publishing" tone="teal" subtitle={site.scheduled ? `Next publication scheduled for ${time(site.scheduled)}` : undefined}
            route="website" action="Open pages">
            <Figures rows={[
              ['Published pages', number(site.publishedPages), 'website'],
              ['Draft pages', number(site.draftPages), 'website'],
              ['Active announcements', number(site.announcements), 'announcements'],
            ]} />
          </DashboardCard>}
          {can('audit') && <DashboardCard title="Recent admin activity" tone="blue" route="audit" action="Open audit log">
            {site.audit.length ? <Figures rows={site.audit.map((item) => [`${auditLabel(item.action)} · ${item.actor}`, time(item.at), 'audit', item._id])} /> : <Empty title="No admin activity recorded" />}
          </DashboardCard>}
        </Grid>
      </section>;
    }}</PageBody>
  </>;
}
