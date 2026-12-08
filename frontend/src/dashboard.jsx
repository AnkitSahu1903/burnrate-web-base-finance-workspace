import { ArrowDownToLine, ArrowRight, CalendarDays, Flame, Hourglass, IndianRupee, Plus, TrendingDown, Wallet } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { cashFlowLabel, dateLabel, money, projectedMonthlyCashLabel, runwayLabel, shortMoney, signedMoney } from './api.js';
import { OverviewSuggestions } from './recommendations.jsx';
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
  const message = cashFlow === null ? 'Record operating transactions for a forecast.' :
    `${projectedMonthlyCashLabel(cashFlow, company.currency)}.`;
  return <section className="runway-banner">
    <div className="runway-content">
      <div className="runway-label"><span className="runway-icon"><Hourglass size={15} /></span><h2>Estimated cash runway</h2>
        {gap !== null && <span className={`health ${gap < 0 ? 'risk' : gap === 0 ? 'at-target' : ''}`}><i aria-hidden="true" />{thresholdLabel}</span>}
      </div>
      <div className="runway-value">{forecast.months === null ? runwayLabel(forecast) : <>{forecast.months.toFixed(1)} <span>months</span></>}</div>
      <p>{message}{forecast.provisional && ' Based on this month’s pace.'}{gap !== null && ` Alert threshold ${target} months.`}</p>
      <a className="button runway-button" href="#runway">View forecast <ArrowRight size={16} /></a>
    </div>
    {growth && forecast.net !== null && <ScenarioPreview scenarios={stats.scenarios} target={target} />}
  </section>;
}

function Metric({ icon: Icon, color, title, value, children }) {
  return <div className="metric panel">
    <div className="metric-top"><span>{title}</span><span className={`metric-icon ${color}`}><Icon size={18} /></span></div>
    <strong>{value}</strong>
    <div className="metric-foot">{children}</div>
  </div>;
}

function ChartTooltip({ active, payload, label, currency }) {
  if (!active || !payload?.length) return null;
  return <div className="chart-tooltip"><strong>{label}</strong>{payload.map((entry) => <div key={entry.dataKey}><i style={{ background: entry.color }} />{entry.name}<b>{money(entry.value, currency)}</b></div>)}</div>;
}

export function Trends({ stats, currency, months, setMonths, quarterly = false }) {
  const animate = useChartMotion();
  let rows = stats.trend.map((row) => ({ ...row, label: dateLabel(row.month, { month: 'short' }) }));
  if (quarterly) {
    const quarters = new Map();
    for (const row of stats.trend) {
      const [year, month] = row.month.split('-');
      const label = `Q${Math.ceil(Number(month) / 3)} ${year}`;
      const sum = quarters.get(label) || { label, expense: 0, income: 0 };
      sum.expense += row.expense;
      sum.income += row.income;
      quarters.set(label, sum);
    }
    rows = [...quarters.values()];
  }
  const axis = { fill: '#65647b', fontSize: 11 };
  return <section className="panel chart-panel">
    <div className="panel-heading">
      <div><h2>Spending trend</h2><p>{quarterly ? 'Quarterly totals within the selected period' : 'Monthly cash outflow and inflow'}</p></div>
      <label className="range-select"><CalendarDays size={14} /><select aria-label="Trend period" value={months} onChange={(e) => setMonths(Number(e.target.value))}><option value={3}>Last 3 months</option><option value={6}>Last 6 months</option><option value={12}>Last 12 months</option></select></label>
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
          <Area type="monotone" dataKey="expense" name="Expenses" stroke="var(--chart-expense)" strokeWidth={3} fill="url(#spend-fill)" isAnimationActive={animate} animationBegin={0} animationDuration={600} />
          <Area type="monotone" dataKey="income" name="Income" stroke="var(--chart-income)" strokeWidth={2.5} fill="url(#income-fill)" isAnimationActive={animate} animationBegin={80} animationDuration={600} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  </section>;
}

export function Categories({ stats, currency, bar = false, growth = true }) {
  const animate = useChartMotion();
  const values = stats.categories;
  const total = stats.current.expense;
  return <section className="panel category-panel">
    <div className="panel-heading"><div><h2>Spend by category</h2><p>This month’s expense breakdown</p></div>{growth && !bar && <Forward href="#analytics">Details</Forward>}</div>
    {values.length === 0 ? <Empty title="No expenses this month">Add an expense to see the breakdown.</Empty> : <>
      {bar ? <div className="trend-chart" role="img" aria-label="Bar chart of this month's spending by category"><ResponsiveContainer width="100%" height="100%"><BarChart data={values} margin={{ top: 8, left: -10, right: 10, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 5" />
        <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fill: '#65647b', fontSize: 10 }} />
        <YAxis tickFormatter={(value) => shortMoney(value, currency)} axisLine={false} tickLine={false} tick={{ fill: '#65647b', fontSize: 11 }} width={currency === 'INR' ? 61 : 78} />
        <Tooltip content={<ChartTooltip currency={currency} />} />
        <Bar dataKey="cents" name="Expenses" radius={[5, 5, 0, 0]} isAnimationActive={animate} animationBegin={0} animationDuration={550}>{values.map((item) => <Cell key={item.name} fill={item.color} />)}</Bar>
      </BarChart></ResponsiveContainer></div> : <div className="donut" role="img" aria-label={`Total expenses ${money(total, currency)}`}>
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
  const { currency } = company;
  const { cash } = stats;
  const currentFlow = -stats.current.net;
  const latestBalance = cash.reconciledAsOf;
  const age = latestBalance ? Math.max(0, Math.round((+new Date(stats.asOf) - +new Date(latestBalance)) / 86_400_000)) : null;
  const missingAccounts = cash.accounts?.filter(({ asOf }) => !asOf).length ?? 0;
  const cashIncomplete = cash.source === 'accounts' && (missingAccounts > 0 || cash.unassigned > 0);
  return <>
    <PageTitle title="Financial overview" description="Track spending, monitor cash, and plan your runway.">
      <a className="button secondary" href="#reports"><ArrowDownToLine size={16} /> Reports</a>
      {canEdit && <button className="button primary" onClick={() => open({ kind: 'entry' })}><Plus size={18} /> Add transaction</button>}
    </PageTitle>
    <ForecastBanner stats={stats} company={company} growth={features.growth} />
    <section className="panel cash-review">
      <div><h2>{!latestBalance ? 'Confirm your cash balance' : age > 14 ? 'Refresh your closing balance' : 'Cash used for the runway estimate'}</h2>
        <p>{!latestBalance ? 'Add a closing balance with your first statement. Until then, cash is estimated from recorded activity.' :
          `${money(cash.reconciled, currency)} confirmed at close · ${signedMoney(cash.netChange, currency)} in recorded movement since then.`}</p>
        {cashIncomplete && <p>Cash on hand uses confirmed accounts. Unconfirmed accounts and unassigned transactions are excluded from that balance.</p>}
        {stats.bankPending > 0 && <p><a className="text-link" href="#transactions">{stats.bankPending} {stats.bankPending === 1 ? 'bank transaction needs' : 'bank transactions need'} review</a>.
          {' '}Pending rows stay out of the ledger until reviewed.</p>}
      </div>
      <div className="cash-review-links">
        {canEdit && <button className="button secondary" onClick={() => open({ kind: 'bank-import' })}>Import bank statement</button>}
        {features.growth && <a href="#runway=weekly" className="button secondary">Open 13-week forecast</a>}
      </div>
    </section>
    <section className="snapshot">
      <div className="snapshot-heading"><h2>Monthly snapshot</h2><span><CalendarDays size={14} />{dateLabel(stats.current.month, { month: 'long', year: 'numeric' })}</span></div>
      <div className="metrics-grid">
        <Metric icon={Wallet} color="purple" title="Estimated cash on hand" value={<span data-flow={Math.sign(cash.balance)}>{money(cash.balance, currency)}</span>}>
          <div className="metric-cash-detail">
            <span>{latestBalance ? `Closing balance dated ${dateLabel(latestBalance)}` : 'Closing balance unconfirmed'}</span>
            <a className="metric-link" href="#settings=cash">View cash balance source</a>
          </div>
        </Metric>
        <Metric icon={Flame} color="orange" title="Operating expenses" value={money(stats.current.expense, currency)}>{features.growth && <Delta current={stats.current.expense} previous={stats.previous.expense} />}</Metric>
        <Metric icon={TrendingDown} color="blue" title={currentFlow < 0 ? 'Net cash burn' : 'Net cash flow'} value={<span data-flow={Math.sign(currentFlow)}>{signedMoney(currentFlow, currency)}</span>}>
          <span className="metric-detail">{currentFlow < 0 ? 'Month to date' : stats.current.count ? cashFlowLabel(currentFlow) : 'No activity this month'}</span>
        </Metric>
        <Metric icon={currency === 'INR' ? IndianRupee : Wallet} color="green" title="Operating income" value={money(stats.current.income, currency)}>{features.growth && <Delta current={stats.current.income} previous={stats.previous.income} goodWhenUp />}</Metric>
      </div>
    </section>
    <OverviewSuggestions stats={stats} currency={currency} refreshing={refreshing} canPlan={features.growth} />
    <div className="dashboard-charts">
      {features.growth && <Trends stats={stats} currency={currency} months={months} setMonths={setMonths} />}
      <Categories stats={stats} currency={currency} growth={features.growth} />
    </div>
    <TransactionBreakdown rows={stats.transactionCategories} currency={currency} title="Cash movement by category" description="All recorded transactions" />
    <section className="panel recent-panel">
      <div className="panel-heading"><div><h2>Recent transactions</h2><p>The latest activity in your workspace</p></div><Forward href="#transactions">View all</Forward></div>
      <Ledger records={stats.recent} currency={currency} canEdit={canEdit} open={edit} />
    </section>
  </>;
}
