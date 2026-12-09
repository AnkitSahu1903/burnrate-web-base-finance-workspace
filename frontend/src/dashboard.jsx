import { ArrowDownToLine, ArrowRight, CalendarDays, ChevronDown, Hourglass, Plus, Wallet } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { cashFlowLabel, dateLabel, money, projectedMonthlyCashLabel, runwayLabel, shortMoney, signedMoney } from './api.js';
import { OverviewSuggestions } from './recommendations.jsx';
import { MetricSummary } from './MetricSummary.jsx';
import { ViewTabs } from './ViewTabs.jsx';
import { Delta, Empty, Forward, PageTitle } from './ui.jsx';
import { Ledger, TransactionBreakdown } from './transactions.jsx';

const scenarioLabels = { 15: 'Higher costs', 0: 'Current plan', '-15': 'Reduced costs' };
const scenarioTones = { 'cash-positive': 'positive', balanced: 'balanced', depleted: 'alert', insufficient: 'unknown' };
const motionPreference = window.matchMedia('(prefers-reduced-motion: no-preference)');

function subscribeToMotion(callback) {
  motionPreference.addEventListener('change', callback);
  return () => motionPreference.removeEventListener('change', callback);
}

function useChartMotion() {
  return useSyncExternalStore(subscribeToMotion, () => motionPreference.matches);
}

function ScenarioPreview({ scenarios, target }) {
  const scale = Math.max(1, ...scenarios.map(({ months }) => months ?? 0));
  return <div className="scenario-preview">
    <h3>Runway estimates by scenario</h3>
    <ul>
      {scenarios.map((scenario) => {
        const { change, months, net, status } = scenario;
        const belowTarget = months !== null && months < target;
        const tone = scenarioTones[status] ?? (belowTarget ? 'alert' : 'burn');
        const width = months === null ? (net === null ? 0 : 100) : months / scale * 100;
        return <li key={change} data-change={change} data-tone={tone} data-status={status}>
          <span>{scenarioLabels[change]}</span>
          <span className="scenario-track" aria-hidden="true"><i style={{ width: `${width}%` }} /></span>
          <strong>{months === null ? runwayLabel(scenario) : <>{months.toFixed(1)} mo<span className="sr-only"> of runway with cash burn{belowTarget ? ', below the alert threshold' : ''}</span></>}</strong>
        </li>;
      })}
    </ul>
  </div>;
}

function ForecastBanner({ stats, company, growth }) {
  const { forecast } = stats;
  const { gap = null, months: target } = forecast.target ?? {};
  const cashFlow = forecast.net === null ? null : -forecast.net;
  const thresholdLabel = gap < 0 ? 'Below threshold' : gap === 0 ? 'At threshold' : 'Above threshold';
  const message = cashFlow === null ? 'Record operating transactions for a forecast.' : projectedMonthlyCashLabel(cashFlow, company.currency);
  return <Card className="runway-banner" padding={0}>
    <section className="runway-content" aria-labelledby="dashboard-runway">
      <div className="runway-label"><span className="runway-icon"><Hourglass size={15} aria-hidden="true" /></span><h2 id="dashboard-runway">Estimated cash runway</h2>
        {gap !== null && <span className={`health ${gap < 0 ? 'risk' : gap === 0 ? 'at-target' : ''}`}><i aria-hidden="true" />{thresholdLabel}</span>}
      </div>
      <div className="runway-value">{forecast.months === null ? runwayLabel(forecast) : <>{forecast.months.toFixed(1)} <span>months</span></>}</div>
      <p>{message}{forecast.provisional && ' · Based on this month’s pace'}{gap !== null && ` · ${target}-month threshold`}</p>
      {growth && <Button className="runway-button" label="View forecast" href="#runway" size="sm" icon={<ArrowRight size={15} aria-hidden="true" />} />}
    </section>
  </Card>;
}

function ChartTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tooltip"><strong>{label}</strong>{payload.map((entry) => <div key={entry.dataKey}><i style={{ background: entry.color }} />{entry.name}<b>{money(entry.value, currency)}</b></div>)}</div>;
}

export function Trends({ trend, currency, range, onRangeChange, quarterly = false }) {
  const animate = useChartMotion();
  const rows = quarterly ? trend : trend.map((row) => ({ ...row, label: dateLabel(row.month, { month: 'short' }) }));
  const axis = { fill: '#65647b', fontSize: 11 };
  return <section className="panel chart-panel">
    <div className="panel-heading trend-heading">
      <div><h2>Spending trend</h2><p>{quarterly ? 'Operating cash flow by calendar quarter' : 'Monthly cash outflow and inflow'}</p></div>
      <SegmentedControl label="Trend period" value={String(range)} onChange={(value) => onRangeChange(Number(value))} size="sm">
        {(quarterly ? [['1', 'This quarter'], ['2', '2 quarters'], ['4', '4 quarters']] : [['3', '3 months'], ['6', '6 months'], ['12', '12 months']])
          .map(([value, label]) => <SegmentedControlItem key={value} value={value} label={label} />)}
      </SegmentedControl>
    </div>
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

export function Categories({ values, total, period = 'This month', currency, bar = false, showDetails = false, controls }) {
  const animate = useChartMotion();
  return <section className="panel category-panel">
    <div className="panel-heading trend-heading"><div><h2>Spend by category</h2><p>{period}</p></div>{controls || (showDetails && <Forward href="#analytics">Details</Forward>)}</div>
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

export function Dashboard({ stats, company, months, setMonths, canEdit, open, edit, features, refreshing }) {
  const [detailView, setDetailView] = useState('recent');
  const { currency } = company;
  const { cash } = stats;
  const currentFlow = -stats.current.net;
  const latestBalance = cash.reconciledAsOf;
  const age = latestBalance ? Math.max(0, Math.round((+new Date(stats.asOf) - +new Date(latestBalance)) / 86_400_000)) : null;
  const missingAccounts = cash.accounts?.filter(({ asOf }) => !asOf).length ?? 0;
  const cashIncomplete = cash.source === 'accounts' && (missingAccounts > 0 || cash.unassigned > 0);
  const monthLabel = dateLabel(stats.current.month, { month: 'long', year: 'numeric' });
  const showBalanceNotice = !latestBalance || age > 14 || Boolean(stats.bankPending);
  const balanceTitle = !latestBalance ? 'Confirm your cash balance' : age > 14 ? 'Refresh your closing balance' : 'Cash balance details';
  const canCompare = features.growth && stats.forecast.net !== null;
  const activeDetail = (detailView === 'scenarios' && !canCompare) || (detailView === 'movement' && !stats.transactionCategories?.length) ? 'recent' : detailView;
  const recent = <section className="panel recent-panel">
    <div className="panel-heading"><h2>Recent transactions</h2><Button label="Open ledger" size="sm" variant="ghost" href="#transactions" /></div>
    <Ledger records={stats.recent} currency={currency} canEdit={canEdit} open={edit} />
  </section>;
  return <>
    <PageTitle title="Financial overview" description={`Cash and operating activity for ${company.name}.`}>
      {features.growth && <Button label="Reports" icon={<ArrowDownToLine size={16} aria-hidden="true" />} href="#reports" />}
      {canEdit && <Button label="Add transaction" variant="primary" icon={<Plus size={17} aria-hidden="true" />} onClick={() => open({ kind: 'entry' })} />}
    </PageTitle>
    <section className="dashboard-top" aria-label="Cash position and runway">
      <ForecastBanner stats={stats} company={company} growth={features.growth} />
      <Card className="dashboard-cash panel" padding={0}>
        <section aria-labelledby="dashboard-cash-heading">
          <header><Wallet size={17} aria-hidden="true" /><h2 id="dashboard-cash-heading">Estimated cash on hand</h2></header>
          <strong data-flow={Math.sign(cash.balance)}>{money(cash.balance, currency)}</strong>
          <p>{latestBalance ? `Closing balance dated ${dateLabel(latestBalance)}` : 'Closing balance unconfirmed'}</p>
          <details className="dashboard-balance-details" open={showBalanceNotice || undefined}>
            <summary>{balanceTitle}<ChevronDown size={15} aria-hidden="true" /></summary>
            <p>{latestBalance ? `${money(cash.reconciled, currency)} at close · ${signedMoney(cash.netChange, currency)} since then.` :
              'Cash is estimated from recorded activity. Add a closing balance with your first bank statement.'}</p>
            {cashIncomplete && <p>Cash on hand excludes unconfirmed accounts and unassigned transactions.</p>}
            {stats.bankPending > 0 && <p><a className="text-link" href="#transactions=bank">Review {stats.bankPending} pending bank {stats.bankPending === 1 ? 'transaction' : 'transactions'}</a></p>}
            <section className="dashboard-balance-actions" aria-label="Cash balance actions">
              <Button label="Balance source" size="sm" variant="ghost" href="#settings=cash" />
              {canEdit && <Button label="Import statement" size="sm" onClick={() => open({ kind: 'bank-import' })} />}
            </section>
          </details>
        </section>
      </Card>
    </section>
    <section className="snapshot">
      <header className="snapshot-heading"><h2>Monthly cash flow</h2><span><CalendarDays size={14} aria-hidden="true" />{monthLabel}</span></header>
      <MetricSummary label={`Operating cash flow for ${monthLabel}`} items={[
        { label: currentFlow < 0 ? 'Net cash burn' : 'Net cash flow', value: signedMoney(currentFlow, currency), flow: Math.sign(currentFlow),
          hint: currentFlow < 0 ? 'Month to date' : stats.current.count ? cashFlowLabel(currentFlow) : 'No activity this month' },
        { label: 'Operating income', value: money(stats.current.income, currency), hint: features.growth &&
          <Delta current={stats.current.income} previous={stats.previous.income} goodWhenUp /> },
        { label: 'Operating expenses', value: money(stats.current.expense, currency), hint: features.growth &&
          <Delta current={stats.current.expense} previous={stats.previous.expense} /> },
      ]} />
    </section>
    <section className="dashboard-charts" aria-label="Cash flow charts" data-single={!features.growth || undefined}>
      {features.growth && <Trends trend={stats.trend} currency={currency} range={months} onRangeChange={setMonths} />}
      <Categories values={stats.categories} total={stats.current.expense} currency={currency} showDetails={features.growth} />
    </section>
    <section className="dashboard-detail" aria-label="Workspace activity">
      <ViewTabs label="Workspace activity views" value={activeDetail} onChange={setDetailView} views={[
        { key: 'recent', label: 'Recent transactions', content: recent },
        ...(stats.transactionCategories?.length ? [{ key: 'movement', label: 'Cash movement',
          content: <TransactionBreakdown rows={stats.transactionCategories} currency={currency} title="Cash movement by category" description="All recorded transactions" /> }] : []),
        ...(canCompare ? [{ key: 'scenarios', label: 'Runway scenarios', content: <section className="panel dashboard-scenarios">
          <ScenarioPreview scenarios={stats.scenarios} target={stats.forecast.target?.months} />
          <Button label="Compare saved scenarios" href="#runway=scenarios" />
        </section> }] : []),
      ]} />
    </section>
    <OverviewSuggestions stats={stats} currency={currency} refreshing={refreshing} canPlan={features.growth} />
  </>;
}
