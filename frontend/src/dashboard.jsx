import { ArrowDownUp, ArrowRight, ChartNoAxesCombined, ChartPie, Hourglass, Plus, ReceiptText, SlidersHorizontal } from 'lucide-react';
import { useId, useMemo } from 'react';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Stack } from '@astryxdesign/core/Stack';
import { fiscalYearLabel } from '../../shared/finance.js';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dateLabel, money, projectedMonthlyCashLabel, runwayLabel, shortMoney, signedMoney } from './api.js';
import { OverviewSuggestions } from './recommendations.jsx';
import { MetricSummary } from './MetricSummary.jsx';
import { RunwayTrack } from './RunwayTrack.jsx';
import { Empty, ErrorBox, PageTitle } from './ui.jsx';
import { Ledger, TransactionBreakdown } from './transactions.jsx';

const scenarioLabels = { 15: 'Operating costs +15%', 0: 'Current operating costs', '-15': 'Operating costs −15%' };
const ledgerLink = (type) => `#transactions=type%3D${type}`;
function ChartTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tooltip"><strong>{label}</strong>{payload.map((entry) => <div key={entry.dataKey}><i style={{ background: entry.color }} />{entry.name}<b>{money(entry.value, currency)}</b></div>)}</div>;
}

export function Trends({ trend, currency, range, onRangeChange, quarterly = false, fiscalMonths = 12, embedded = false, sectionRef }) {
  const chartId = useId();
  const rows = useMemo(() => quarterly ? trend : trend.map((row) => ({
    ...row, label: dateLabel(row.month, { month: 'short' }),
  })), [quarterly, trend]);
  const axis = { fill: 'var(--muted)', fontSize: 11 };
  const shorter = quarterly ? [[1, 'This quarter'], [2, '2 quarters']] : [[3, '3 months'], [6, '6 months']];
  const ranges = shorter.filter(([count]) => count < (quarterly ? Math.ceil(fiscalMonths / 3) : fiscalMonths));
  ranges.push([quarterly ? 4 : 12, 'Fiscal year']);
  return <section ref={sectionRef} className={embedded ? 'overview-chart-body' : 'panel chart-panel'}>
    {!embedded && <header className="panel-heading trend-heading">
      <section><h2>Operating cash flow trend</h2><p>{quarterly ? 'Income and expenses by fiscal quarter' : 'Income and expenses by month'}</p></section>
      {onRangeChange && ranges.length > 1 && <SegmentedControl label="Trend period" value={String(ranges.some(([count]) => count === range) ? range : ranges.at(-1)[0])}
        onChange={(value) => onRangeChange(Number(value))} size="sm">
        {ranges.map(([value, label]) => <SegmentedControlItem key={value} value={String(value)} label={label} />)}
      </SegmentedControl>}
    </header>}
    <div className="trend-legend"><span><i />Expenses</span><span><i />Income</span></div>
    <div className="trend-chart" role="img" aria-label="Chart of expenses and income over time">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={rows} margin={{ top: 8, left: -10, right: 12, bottom: 0 }}>
          <defs>
            <linearGradient id={`${chartId}-spend`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--chart-expense)" stopOpacity={0.23} /><stop offset="100%" stopColor="var(--chart-expense)" stopOpacity={0.02} /></linearGradient>
            <linearGradient id={`${chartId}-income`} x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--chart-income)" stopOpacity={0.16} /><stop offset="100%" stopColor="var(--chart-income)" stopOpacity={0.015} /></linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
          <XAxis dataKey="label" axisLine={false} tickLine={false} tick={axis} tickMargin={11} />
          <YAxis tickFormatter={(value) => shortMoney(value, currency)} axisLine={false} tickLine={false} tick={axis} width={currency === 'INR' ? 61 : 78} />
          <Tooltip content={<ChartTooltip currency={currency} />} />
          <Area type="monotone" dataKey="expense" name="Expenses" stroke="var(--chart-expense)" strokeWidth={3} fill={`url(#${chartId}-spend)`} dot={rows.length === 1} isAnimationActive={false} />
          <Area type="monotone" dataKey="income" name="Income" stroke="var(--chart-income)" strokeWidth={2.5} fill={`url(#${chartId}-income)`} dot={rows.length === 1} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  </section>;
}

export function Categories({ values, total, period = 'This month', currency, bar = false, controls, embedded = false, sectionRef }) {
  return <section ref={sectionRef} className={embedded ? 'overview-chart-body' : 'panel category-panel'}>
    {!embedded && <header className="panel-heading trend-heading"><section><h2>Spend by category</h2><p>{period}</p></section>
      {controls}</header>}
    {values.length === 0 ? <Empty title="No operating expenses in this period" /> : <>
      {bar ? <div className="trend-chart" role="img" aria-label={period + ' expenses by category'}><ResponsiveContainer width="100%" height="100%"><BarChart data={values} margin={{ top: 8, left: -10, right: 10, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
        <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 10 }} />
        <YAxis tickFormatter={(value) => shortMoney(value, currency)} axisLine={false} tickLine={false} tick={{ fill: 'var(--muted)', fontSize: 11 }} width={currency === 'INR' ? 61 : 78} />
        <Tooltip content={<ChartTooltip currency={currency} />} />
        <Bar dataKey="cents" name="Expenses" radius={[5, 5, 0, 0]} isAnimationActive={false}>{values.map((item) => <Cell key={item.name} fill={item.color} />)}</Bar>
      </BarChart></ResponsiveContainer></div> : <div className="donut" role="img" aria-label={`${period} expenses ${money(total, currency)}`}>
        <ResponsiveContainer width="100%" height="100%"><PieChart>
          <Pie data={values} dataKey="cents" nameKey="name" innerRadius={embedded ? '67%' : 54} outerRadius={embedded ? '95%' : 75} paddingAngle={3} cornerRadius={4} stroke="none" startAngle={90} endAngle={-270} isAnimationActive={false}>{values.map((item) => <Cell key={item.name} fill={item.color} />)}</Pie>
          <Tooltip formatter={(value) => money(value, currency)} />
        </PieChart></ResponsiveContainer>
        <div className="donut-text"><span>Total spend</span><strong>{shortMoney(total, currency)}</strong></div>
      </div>}
      <ul className="category-legend">{values.map((item) => <li key={item.name}><i style={{ background: item.color }} /><span>{item.name}</span><strong>{shortMoney(item.cents, currency)}</strong><small>{Math.round(item.cents / total * 100)}%</small></li>)}</ul>
    </>}
  </section>;
}

function followCard(event, href) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
      event.target.closest('a, button, input, select, textarea, [role="button"]') || window.getSelection()?.type === 'Range') return;
  window.location.hash = href;
}

function OverviewPanel({ title, description, href, action, tone, icon: Icon, children }) {
  return <section className="overview-panel overview-card-link" data-overview-tone={tone} aria-label={title}
    onClick={(event) => followCard(event, href)}>
    <Card className="panel overview-panel-frame" padding={0}>
      <header className="overview-panel-heading">
        <Icon className="overview-panel-icon" size={20} aria-hidden="true" />
        <section><h2>{title}</h2><p>{description}</p></section>
        <a className="overview-panel-action" href={href}>{action}<ArrowRight size={16} aria-hidden="true" /></a>
      </header>
      {children}
    </Card>
  </section>;
}

function OverviewRunway({ forecast, currency, fiscalLabel }) {
  const { months, net, depletion, target, provisional } = forecast;
  const thresholdStatus = target?.gap == null ? null : target.gap < 0 ? 'Below' : target.gap > 0 ? 'Above' : 'At';
  return <section className="runway-banner overview-runway overview-card-link" aria-labelledby="overview-runway-title"
    onClick={(event) => followCard(event, '#runway')}>
    <header>
      <h3 id="overview-runway-title"><Hourglass size={15} aria-hidden="true" /> Runway forecast <small className="fiscal-year-label">{fiscalLabel}</small></h3>
      <strong className="overview-runway-value">{runwayLabel(forecast)}</strong>
    </header>
    <section className="overview-runway-detail" aria-label="Forecast details">
      <p>{net === null ? 'Record operating activity to estimate runway.' : projectedMonthlyCashLabel(-net, currency)}</p>
      {months !== null && <RunwayTrack months={months} threshold={target?.months} />}
      {(thresholdStatus || depletion || provisional) && <p className="overview-runway-meta">
        {[
          thresholdStatus && `${thresholdStatus} your ${target.months}-month threshold`,
          depletion && `Estimated depletion ${dateLabel(depletion)}`,
          provisional && 'Based on the latest month in this fiscal year',
        ].filter(Boolean).join(' · ')}
      </p>}
    </section>
    <Button label="View forecast" className="runway-button" size="sm" href="#runway" icon={<ArrowRight size={15} aria-hidden="true" />} />
  </section>;
}

function OverviewLoading({ canAnalyze }) {
  return <section className="overview-content" role="status" aria-busy="true" aria-label="Loading financial overview">
    <section className="overview-snapshot" aria-hidden="true">
      <header className="snapshot-heading"><h2>Financial snapshot</h2></header>
      <Stack className="panel overview-loading-runway" padding={5} gap={2}>
        <Skeleton width="9rem" height="var(--spacing-4)" />
        <Skeleton width="12rem" height="var(--spacing-8)" />
      </Stack>
      <section className="metric-summary-grid" data-layout="cards">
        {['cash', 'cash-flow', 'income', 'expenses'].map((metric) =>
          <Stack key={metric} className="metric-summary-item" gap={2}>
            <Skeleton width="75%" height="var(--spacing-3)" />
            <Skeleton width="55%" height="var(--spacing-6)" />
          </Stack>)}
      </section>
    </section>
    <section className="overview-performance" aria-hidden="true">
      {canAnalyze && <Stack className="panel overview-loading-chart" padding={5}><Skeleton height="100%" /></Stack>}
      <Stack className="panel overview-loading-chart" padding={5}><Skeleton height="100%" /></Stack>
    </section>
  </section>;
}

function DashboardSnapshot({ stats, currency, canPlan }) {
  const { cash, fiscalYear, fiscalTotals, forecast } = stats;
  const fiscalLabel = fiscalYearLabel(fiscalYear.year);
  const net = fiscalTotals.income - fiscalTotals.expense;
  const closingDate = cash.reconciledAsOf;
  const stale = closingDate && +new Date(stats.asOf) - +new Date(closingDate) > 14 * 86_400_000;
  const incomplete = cash.source === 'accounts' && (cash.accounts.some(({ asOf }) => !asOf) || cash.unassigned > 0);
  const cashHint = !closingDate ? 'Closing balance unconfirmed' : stale || incomplete ? 'Balance needs review' : `Closed ${dateLabel(closingDate)}`;

  return <section className="overview-snapshot" aria-labelledby="overview-snapshot-title">
    <header className="snapshot-heading">
      <h2 id="overview-snapshot-title">Financial snapshot</h2>
      <small className="fiscal-year-label">{fiscalLabel}</small>
    </header>
    <OverviewRunway {...{ forecast, currency, fiscalLabel }} />
    <MetricSummary label={`Financial snapshot for ${fiscalLabel}`} layout="cards" items={[
      { label: 'Estimated cash on hand', value: money(cash.balance, currency), flow: Math.sign(cash.balance), hint: cashHint, href: '#settings=cash', tone: 'blue' },
      { label: 'Net operating cash flow', value: signedMoney(net, currency), flow: Math.sign(net), href: canPlan ? '#analytics=cash-flow' : '#transactions', tone: 'purple' },
      { label: 'Operating income', value: money(fiscalTotals.income, currency), href: ledgerLink('income'), tone: 'green' },
      { label: 'Operating expenses', value: money(fiscalTotals.expense, currency), href: ledgerLink('expense'), tone: 'orange' },
    ]} />
    {stats.bankPending > 0 && <a className="text-link overview-bank-link" href="#transactions=bank">
      Review {stats.bankPending} pending bank {stats.bankPending === 1 ? 'transaction' : 'transactions'} <ArrowRight size={14} aria-hidden="true" />
    </a>}
  </section>;
}

export function Dashboard({ stats, company, canEdit, open, edit, features, refreshing, error, retry }) {
  const { currency } = company;
  const fiscalLabel = stats && fiscalYearLabel(stats.fiscalYear.year);
  const canAnalyze = features.growth;

  return <>
    <PageTitle title="Financial overview" description={company.name}>
      {canEdit && <Button label="Add transaction" variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={() => open({ kind: 'entry' })} />}
    </PageTitle>
    {error ? <section className="panel panel-padding"><ErrorBox>{error}</ErrorBox><Button label="Retry overview" onClick={retry} /></section> :
      !stats ? <OverviewLoading canAnalyze={canAnalyze} /> :
      <section className="overview-content" aria-label="Financial overview" aria-busy={refreshing}>
        <DashboardSnapshot {...{ stats, currency }} canPlan={canAnalyze} />
        <section className="overview-performance" aria-label="Fiscal year charts">
          {canAnalyze && <OverviewPanel title="Cash flow trend" description={`Monthly operating income and expenses · ${fiscalLabel}`}
            href="#analytics=trend" action="View trend" tone="purple" icon={ChartNoAxesCombined}>
            <Trends trend={stats.trend} currency={currency} embedded />
          </OverviewPanel>}
          <OverviewPanel title="Spend by category" description={`Operating expenses · ${fiscalLabel}`}
            href={canAnalyze ? '#analytics=spending' : ledgerLink('expense')} action="View spending" tone="orange" icon={ChartPie}>
            <Categories values={stats.categories} total={stats.fiscalTotals.expense} period={fiscalLabel} currency={currency} embedded />
          </OverviewPanel>
        </section>
        <OverviewPanel title="Cash movement" description={`${fiscalLabel} · ${dateLabel(stats.fiscalYear.start)} to ${dateLabel(stats.asOf)}`}
          href={canAnalyze ? '#analytics=movement' : '#transactions'} action="View cash movement" tone="green" icon={ArrowDownUp}>
          <TransactionBreakdown embedded rows={stats.transactionCategories} currency={currency} links={{ income: ledgerLink('income'), expense: ledgerLink('expense') }} />
        </OverviewPanel>
        <OverviewPanel title="Recent transactions" description={`Latest entries in ${fiscalLabel}`} href="#transactions"
          action="Open ledger" tone="blue" icon={ReceiptText}>
          <Ledger records={stats.recent} currency={currency} canEdit={canEdit} open={edit} />
        </OverviewPanel>
        <OverviewPanel title="Runway scenarios" description={`Estimated runway at three levels of operating costs · ${fiscalLabel}`}
          href="#runway=scenarios" action="Open scenarios" tone="pink" icon={SlidersHorizontal}>
          {canAnalyze && stats.forecast.net !== null ? <dl className="overview-scenario-list">
            {stats.scenarios.map((scenario) => <Stack className="overview-scenario-row" data-cost-change={Math.sign(scenario.change)} key={scenario.change}>
              <dt>{scenarioLabels[scenario.change]}</dt><dd>{runwayLabel(scenario)}</dd>
            </Stack>)}
          </dl> : <Empty title={canAnalyze ? 'Record operating activity to compare scenarios' : 'Available with Growth and Team'} />}
        </OverviewPanel>
        <OverviewSuggestions stats={stats} currency={currency} refreshing={refreshing} canPlan={canAnalyze} />
      </section>}
  </>;
}
