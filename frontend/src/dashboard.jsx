import { ArrowRight, ChevronDown, Hourglass, Plus } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { ScrollableArea } from '@astryxdesign/core/ScrollableArea';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { HStack } from '@astryxdesign/core/Stack';
import { fiscalYearLabel } from '../../shared/finance.js';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dateLabel, money, projectedMonthlyCashLabel, runwayLabel, shortMoney, signedMoney } from './api.js';
import { OverviewSuggestions } from './recommendations.jsx';
import { MetricSummary } from './MetricSummary.jsx';
import { RunwayTrack } from './RunwayTrack.jsx';
import { Empty, ErrorBox, PageTitle } from './ui.jsx';
import { Ledger, TransactionBreakdown } from './transactions.jsx';
import { ViewTabs } from './ViewTabs.jsx';

const scenarioLabels = { 15: 'Operating costs +15%', 0: 'Current operating costs', '-15': 'Operating costs −15%' };
const motionPreference = window.matchMedia('(prefers-reduced-motion: no-preference)');

function subscribeToMotion(callback) {
  motionPreference.addEventListener('change', callback);
  return () => motionPreference.removeEventListener('change', callback);
}

function useChartMotion() {
  return useSyncExternalStore(subscribeToMotion, () => motionPreference.matches);
}

function ChartTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tooltip"><strong>{label}</strong>{payload.map((entry) => <div key={entry.dataKey}><i style={{ background: entry.color }} />{entry.name}<b>{money(entry.value, currency)}</b></div>)}</div>;
}

export function Trends({ trend, currency, range, onRangeChange, quarterly = false, fiscalMonths = 12, embedded = false }) {
  const animate = useChartMotion();
  const rows = quarterly ? trend : trend.map((row) => ({ ...row, label: dateLabel(row.month, { month: 'short' }) }));
  const axis = { fill: '#65647b', fontSize: 11 };
  const shorter = quarterly ? [[1, 'This quarter'], [2, '2 quarters']] : [[3, '3 months'], [6, '6 months']];
  const ranges = shorter.filter(([count]) => count < (quarterly ? Math.ceil(fiscalMonths / 3) : fiscalMonths));
  ranges.push([quarterly ? 4 : 12, 'Fiscal year']);
  return <section className={embedded ? 'overview-chart-body' : 'panel chart-panel'}>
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
            <linearGradient id="spend-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--chart-expense)" stopOpacity={0.23} /><stop offset="100%" stopColor="var(--chart-expense)" stopOpacity={0.02} /></linearGradient>
            <linearGradient id="income-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="var(--chart-income)" stopOpacity={0.16} /><stop offset="100%" stopColor="var(--chart-income)" stopOpacity={0.015} /></linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
          <XAxis dataKey="label" axisLine={false} tickLine={false} tick={axis} tickMargin={11} />
          <YAxis tickFormatter={(value) => shortMoney(value, currency)} axisLine={false} tickLine={false} tick={axis} width={currency === 'INR' ? 61 : 78} />
          <Tooltip content={<ChartTooltip currency={currency} />} />
          <Area type="monotone" dataKey="expense" name="Expenses" stroke="var(--chart-expense)" strokeWidth={3} fill="url(#spend-fill)" dot={rows.length === 1} isAnimationActive={animate} animationBegin={0} animationDuration={600} />
          <Area type="monotone" dataKey="income" name="Income" stroke="var(--chart-income)" strokeWidth={2.5} fill="url(#income-fill)" dot={rows.length === 1} isAnimationActive={animate} animationBegin={80} animationDuration={600} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  </section>;
}

export function Categories({ values, total, period = 'This month', currency, bar = false, controls, embedded = false }) {
  const animate = useChartMotion();
  return <section className={embedded ? 'overview-chart-body' : 'panel category-panel'}>
    {!embedded && <header className="panel-heading trend-heading"><section><h2>Spend by category</h2><p>{period}</p></section>
      {controls}</header>}
    {values.length === 0 ? <Empty title="No operating expenses in this period" /> : <>
      {bar ? <div className="trend-chart" role="img" aria-label={period + ' expenses by category'}><ResponsiveContainer width="100%" height="100%"><BarChart data={values} margin={{ top: 8, left: -10, right: 10, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
        <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#65647b', fontSize: 10 }} />
        <YAxis tickFormatter={(value) => shortMoney(value, currency)} axisLine={false} tickLine={false} tick={{ fill: '#65647b', fontSize: 11 }} width={currency === 'INR' ? 61 : 78} />
        <Tooltip content={<ChartTooltip currency={currency} />} />
        <Bar dataKey="cents" name="Expenses" radius={[5, 5, 0, 0]} isAnimationActive={animate} animationBegin={0} animationDuration={550}>{values.map((item) => <Cell key={item.name} fill={item.color} />)}</Bar>
      </BarChart></ResponsiveContainer></div> : <div className="donut" role="img" aria-label={`${period} expenses ${money(total, currency)}`}>
        <ResponsiveContainer width="100%" height="100%"><PieChart>
          <Pie data={values} dataKey="cents" nameKey="name" innerRadius={54} outerRadius={75} paddingAngle={3} cornerRadius={4} stroke="none" startAngle={90} endAngle={-270} isAnimationActive={animate} animationBegin={0} animationDuration={650}>{values.map((item) => <Cell key={item.name} fill={item.color} />)}</Pie>
          <Tooltip formatter={(value) => money(value, currency)} />
        </PieChart></ResponsiveContainer>
        <div className="donut-text"><span>Total spend</span><strong>{shortMoney(total, currency)}</strong></div>
      </div>}
      <ul className="category-legend">{values.map((item) => <li key={item.name}><i style={{ background: item.color }} /><span>{item.name}</span><strong>{shortMoney(item.cents, currency)}</strong><small>{Math.round(item.cents / total * 100)}%</small></li>)}</ul>
    </>}
  </section>;
}

function OverviewRunway({ forecast, currency, canPlan }) {
  const { months, net, depletion, target, provisional } = forecast;
  const thresholdStatus = target?.gap == null ? null : target.gap < 0 ? 'Below' : target.gap > 0 ? 'Above' : 'At';
  return <section className="runway-banner overview-runway" aria-labelledby="overview-runway-title">
    <header>
      <h3 id="overview-runway-title"><Hourglass size={15} aria-hidden="true" /> Runway forecast</h3>
      <strong className="overview-runway-value">{runwayLabel(forecast)}</strong>
    </header>
    <section className="overview-runway-detail" aria-label="Forecast details">
      <p>{net === null ? 'Record operating activity to estimate runway.' : projectedMonthlyCashLabel(-net, currency)}</p>
      {months !== null && <RunwayTrack months={months} threshold={target?.months} />}
      {(thresholdStatus || depletion || provisional) && <p className="overview-runway-meta">
        {[
          thresholdStatus && `${thresholdStatus} your ${target.months}-month threshold`,
          depletion && `Estimated depletion ${dateLabel(depletion)}`,
          provisional && 'Based on this month’s pace',
        ].filter(Boolean).join(' · ')}
      </p>}
    </section>
    {canPlan && <Button label="View forecast" className="runway-button" size="sm" href="#runway" icon={<ArrowRight size={15} aria-hidden="true" />} />}
  </section>;
}

function DashboardSnapshot({ stats, currency, canEdit, open, canPlan }) {
  const { cash, fiscalYear, fiscalTotals, forecast } = stats;
  const net = fiscalTotals.income - fiscalTotals.expense;
  const closingDate = cash.reconciledAsOf;
  const stale = closingDate && +new Date(stats.asOf) - +new Date(closingDate) > 14 * 86_400_000;
  const incomplete = cash.source === 'accounts' && (cash.accounts.some(({ asOf }) => !asOf) || cash.unassigned > 0);
  const cashHint = !closingDate ? 'Closing balance unconfirmed' : stale || incomplete ? 'Balance needs review' : `Closed ${dateLabel(closingDate)}`;

  return <section className="overview-snapshot" aria-labelledby="overview-snapshot-title">
    <header className="snapshot-heading">
      <h2 id="overview-snapshot-title">Financial snapshot</h2>
      <small>{dateLabel(fiscalYear.start)} to {dateLabel(stats.asOf)}</small>
    </header>
    <OverviewRunway {...{ forecast, currency, canPlan }} />
    <MetricSummary label={`Financial snapshot for ${fiscalYearLabel(fiscalYear.year)}`} layout="cards" items={[
      { label: 'Estimated cash on hand', value: money(cash.balance, currency), flow: Math.sign(cash.balance), hint: cashHint },
      { label: 'Net operating cash flow', value: signedMoney(net, currency), flow: Math.sign(net) },
      { label: 'Operating income', value: money(fiscalTotals.income, currency) },
      { label: 'Operating expenses', value: money(fiscalTotals.expense, currency) },
    ]} />
    <details className="dashboard-balance-details">
      <summary>Cash balance details<ChevronDown size={15} aria-hidden="true" /></summary>
      <section className="overview-balance-body">
        <p>{closingDate ? `${money(cash.reconciled, currency)} at close on ${dateLabel(closingDate)} · ${signedMoney(cash.netChange, currency)} since then.` :
          'Cash is estimated from recorded activity. Add a closing balance to reconcile the estimate.'}</p>
        {incomplete && <p>Cash on hand excludes unconfirmed accounts and unassigned transactions.</p>}
        {stats.bankPending > 0 && <p><a className="text-link" href="#transactions=bank">Review {stats.bankPending} pending bank {stats.bankPending === 1 ? 'transaction' : 'transactions'}</a></p>}
        <section className="dashboard-balance-actions" aria-label="Cash balance actions">
          <Button label="Balance source" size="sm" variant="ghost" href="#settings=cash" />
          {canEdit && <Button label="Import statement" size="sm" onClick={() => open({ kind: 'bank-import' })} />}
        </section>
      </section>
    </details>
  </section>;
}

export function Dashboard({ stats, company, canEdit, open, edit, features, refreshing, fiscalControl, error, retry }) {
  const { currency } = company;
  const [activity, setActivity] = useState('recent');
  const [chart, setChart] = useState('trend');
  const showTrend = features.growth && chart === 'trend';
  const chartControl = features.growth && <SegmentedControl label="Overview chart" size="sm" value={chart} onChange={setChart}>
    <SegmentedControlItem label="Trend" value="trend" />
    <SegmentedControlItem label="Spending" value="spending" />
  </SegmentedControl>;

  return <>
    <PageTitle title="Financial overview" description={company.name}>
      {fiscalControl}
      {canEdit && <Button label="Add transaction" variant="primary" icon={<Plus size={16} aria-hidden="true" />} onClick={() => open({ kind: 'entry' })} />}
    </PageTitle>
    {error ? <section className="panel panel-padding"><ErrorBox>{error}</ErrorBox><Button label="Retry overview" onClick={retry} /></section> :
      !stats ? <section className="panel panel-padding" role="status"><Empty title="Loading financial overview…" /></section> :
      <section className="overview-content" aria-label="Financial overview" aria-busy={refreshing}>
        <DashboardSnapshot {...{ stats, currency, canEdit, open }} canPlan={features.growth} />
        <section className="overview-main" aria-label="Activity and charts">
          <Card className="panel overview-activity" padding={0}>
            <header className="panel-heading">
              <h2>Activity and outlook</h2>
              {activity !== 'scenarios' ? <Button label="Open ledger" size="sm" variant="ghost" href="#transactions" /> :
                features.growth && <Button label="Saved scenarios" size="sm" variant="ghost" href="#settings=scenarios" />}
            </header>
            <ViewTabs label="Activity views" value={activity} onChange={setActivity} size="sm" views={[
              { key: 'recent', label: 'Recent', content: <ScrollableArea label="Recent transactions">
                <Ledger records={stats.recent} currency={currency} canEdit={canEdit} open={edit} compact />
              </ScrollableArea> },
              { key: 'movement', label: 'Cash movement', content: <ScrollableArea label="Cash movement by category">
                <TransactionBreakdown embedded rows={stats.transactionCategories} currency={currency}
                  title="Cash movement by category" description="Recorded inflows and outflows" />
              </ScrollableArea> },
              { key: 'scenarios', label: 'Scenarios', content: <section className="overview-scenario-panel" aria-label="Runway estimates">
                {features.growth && stats.forecast.net !== null ?
                  <dl className="overview-scenario-list">
                    {stats.scenarios.map((scenario) => <HStack key={scenario.change} justify="between" gap={2} className="overview-scenario-row">
                      <dt>{scenarioLabels[scenario.change]}</dt><dd>{runwayLabel(scenario)}</dd>
                    </HStack>)}
                  </dl> : <Empty title={features.growth ? 'Record operating activity to compare scenarios' : 'Available with Growth and Team'} />}
              </section> },
            ]} />
          </Card>
          <Card className="panel overview-chart" padding={0}>
            <header className="panel-heading">
              <h2>{showTrend ? 'Cash flow trend' : 'Spend by category'}</h2>
              {chartControl}
            </header>
            <ScrollableArea label={showTrend ? 'Operating cash flow trend' : 'Spending chart and category totals'}>
              {showTrend ? <Trends trend={stats.trend} currency={currency} embedded /> :
                <Categories values={stats.categories} total={stats.fiscalTotals.expense} period={fiscalYearLabel(stats.fiscalYear.year)}
                  currency={currency} embedded />}
            </ScrollableArea>
          </Card>
        </section>
        <details className="panel overview-insight-disclosure">
          <summary>Insights<ChevronDown size={16} aria-hidden="true" /></summary>
          <OverviewSuggestions stats={stats} currency={currency} refreshing={refreshing} canPlan={features.growth} />
        </details>
      </section>}
  </>;
}
