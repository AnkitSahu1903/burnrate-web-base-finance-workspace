import { AlertTriangle, ArrowRight, Bell, CheckCircle2, ChevronDown, Hourglass, SlidersHorizontal, Trash2, UserPlus, UserRound, Users, Wallet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Table } from '@astryxdesign/core/Table';
import { roles } from '../../shared/constants.js';
import { currencyLabel, fiscalYearLabel, project } from '../../shared/finance.js';
import { api, cashFlowLabel, dateLabel, money, projectedMonthlyCashLabel, runwayLabel, signedMoney, today, useData } from './api.js';
import { Categories, Trends } from './dashboard.jsx';
import { MetricSummary } from './MetricSummary.jsx';
import { RunwayTrack } from './RunwayTrack.jsx';
import { ViewTabs } from './ViewTabs.jsx';
import { Planning, RunwayNavigation, runwayScreens } from './planning.jsx';
import { Recommendations } from './recommendations.jsx';
import { TransactionBreakdown } from './transactions.jsx';
import { Empty, ErrorBox, Modal, PageTitle } from './ui.jsx';
import { WorkspaceCategories } from './workspace-categories.jsx';

const quarterLabel = (date) => `Q${Math.floor((Number(date.slice(5, 7)) + 8) % 12 / 3) + 1}`;

function CashFlowTable({ rows, quarterly, current, currency }) {
  const heading = quarterly ? 'Quarterly cash flow' : 'Monthly cash flow';
  return <section className="panel recent-panel">
    <header className="panel-heading"><h2>{heading}</h2></header>
    <Table className="analytics-cash-table" aria-label={heading} density="compact" hasHover>
      <thead><tr><th scope="col">{quarterly ? 'Quarter' : 'Month'}</th><th scope="col" className="numeric analytics-wide-cell">Income</th>
        <th scope="col" className="numeric analytics-wide-cell">Expenses</th><th scope="col" className="numeric">Net cash flow</th></tr></thead>
      <tbody>{rows.toReversed().map((row) => {
        const net = row.income - row.expense;
        const income = money(row.income, currency, 2);
        const expense = money(row.expense, currency, 2);
        return <tr key={row.start ?? row.month}>
          <th scope="row">
            {quarterly ? <>{row.label}<small className="table-note">{dateLabel(row.start)} to {dateLabel(row.end)}{row.partial && ' · Quarter to date'}</small></> :
              <>{dateLabel(row.month, { month: 'long', year: 'numeric' })}{row.month === current && <small className="table-note">Month to date</small>}</>}
            <small className="table-note analytics-compact-cell">Income {income} · Expenses {expense}</small>
          </th>
          <td className="numeric amount analytics-wide-cell">{income}</td>
          <td className="numeric amount analytics-wide-cell">{expense}</td>
          <td className="numeric amount" data-flow={Math.sign(net)}>{money(net, currency, 2)}</td>
        </tr>;
      })}</tbody>
    </Table>
  </section>;
}

function analyticsDetail(section) {
  return section === 'movement' || section === 'insights' ? section : 'cash-flow';
}

export function Analytics({ stats, company, months, setMonths, version, refreshing, section }) {
  const [period, setPeriod] = useState('month');
  const [chart, setChart] = useState('donut');
  const [view, setView] = useState(() => analyticsDetail(section));
  const trendPanel = useRef(null);
  const spendingPanel = useRef(null);
  const detailsPanel = useRef(null);
  const [quarterCount, setQuarterCount] = useState(4);
  const [selectedQuarter, setSelectedQuarter] = useState('');
  const [retry, setRetry] = useState(0);
  const quarterly = period === 'quarter';
  const fiscal = stats.fiscalYear;
  const fiscalLabel = fiscalYearLabel(fiscal.year);
  const quarterRequest = useData(quarterly ? `/analytics/quarters?count=${quarterCount}&fiscalYear=${fiscal.year}` : null, `${version}:${retry}:${company.timeZone}`);
  const quarters = quarterRequest.data?.quarters ?? [];
  const quarter = quarters.find(({ start }) => start === selectedQuarter) ?? quarters.at(-1);
  const quarterPeriod = quarter && `${quarterLabel(quarter.start)}${quarter.partial ? ' · Quarter to date' : ''}`;
  const rows = quarterly ? quarters.map((row) => ({ ...row, label: quarterLabel(row.start) })) : stats.trend;
  const { currency } = company;
  const totals = quarterly ? quarter : stats.fiscalTotals;
  const net = totals ? totals.income - totals.expense : 0;
  const movements = quarterly ? quarter?.transactionCategories : stats.transactionCategories;
  const summaryLabel = quarterly ? `${fiscalLabel} · ${quarterPeriod ?? 'Quarterly'}` : fiscalLabel;

  useEffect(() => {
    if (!section) return;
    setPeriod('month');
    setView(analyticsDetail(section));
    const destination = { trend: trendPanel, spending: spendingPanel, movement: detailsPanel, 'cash-flow': detailsPanel }[section];
    if (!destination) return;
    const frame = requestAnimationFrame(() => destination.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [section]);

  return <>
    <PageTitle title="Analytics" description="Compare operating income, expenses, and cash movement.">
      <SegmentedControl label="Analytics period" value={period} onChange={setPeriod}>
        <SegmentedControlItem value="month" label="Monthly" /><SegmentedControlItem value="quarter" label="Quarterly" />
      </SegmentedControl>
    </PageTitle>
    {totals && <section className="snapshot" aria-label="Period summary">
      <header className="snapshot-heading"><h2>Operating cash flow</h2>
        {quarter ? <label className="period-field"><span className="sr-only">Expense breakdown quarter</span>
          <select aria-label="Expense breakdown quarter" value={quarter.start} onChange={(event) => setSelectedQuarter(event.target.value)}>
            {quarters.toReversed().map(({ start, partial }) => <option key={start} value={start}>{quarterLabel(start)}{partial ? ' · To date' : ''}</option>)}
          </select>
        </label> : <span>{summaryLabel}</span>}
      </header>
      <MetricSummary label={summaryLabel} items={[
        { label: 'Net cash flow', value: signedMoney(net, currency), flow: Math.sign(net) },
        { label: 'Operating income', value: money(totals.income, currency) },
        { label: 'Operating expenses', value: money(totals.expense, currency) },
      ]} />
    </section>}
    <section className="analytics-grid" aria-label="Cash flow charts" aria-busy={quarterRequest.loading || refreshing}>
      <Trends trend={rows} currency={currency} range={quarterly ? quarterCount : months} onRangeChange={quarterly ? setQuarterCount : setMonths}
        fiscalMonths={fiscal.months} quarterly={quarterly} sectionRef={trendPanel} />
      {quarterly && !quarter ? <section className="panel panel-padding">
        {quarterRequest.error ? <><ErrorBox>{quarterRequest.error}</ErrorBox><Button label="Retry quarterly analytics" onClick={() => setRetry((value) => value + 1)} /></> :
          <p role="status">Loading quarterly analytics…</p>}
      </section> : <Categories values={quarter?.categories ?? stats.categories} total={totals.expense} period={quarterPeriod ?? fiscalLabel} currency={currency} bar={chart === 'bar'} sectionRef={spendingPanel}
        controls={<SegmentedControl label="Category chart style" value={chart} onChange={setChart} size="sm">
          <SegmentedControlItem value="donut" label="Donut" /><SegmentedControlItem value="bar" label="Bar" />
        </SegmentedControl>} />}
    </section>
    {rows.length > 0 && <section ref={detailsPanel} className="analytics-details" aria-label="Analytics details">
      <ViewTabs label="Analytics details" value={quarterly && view === 'insights' ? 'cash-flow' : view} onChange={setView} views={[
        { key: 'cash-flow', label: 'Cash flow table', content: <CashFlowTable {...{ rows, quarterly, currency }} current={stats.current.month} /> },
        { key: 'movement', label: 'Cash movement', content: <TransactionBreakdown rows={movements}
          currency={currency} title="Cash movement by category" description={quarter ? `${quarterPeriod} · ${dateLabel(quarter.start)} to ${dateLabel(quarter.end)}` :
            `${fiscalLabel} · ${dateLabel(fiscal.start)} to ${dateLabel(stats.asOf)}`} /> },
        ...(!quarterly ? [{ key: 'insights', label: 'Insights', content: <Recommendations stats={stats} currency={currency} refreshing={refreshing} showOnOpen={section === 'insights'} /> }] : []),
      ]} />
    </section>}
  </>;
}

function ProjectedMonthlyCash({ net, currency }) {
  if (net === null) return <p>Monthly cash flow unavailable</p>;
  return <p className="forecast-flow" data-flow={Math.sign(-net)}>{projectedMonthlyCashLabel(-net, currency)}</p>;
}

function depletionLabel({ depletion, net }) {
  if (depletion) return dateLabel(depletion);
  if (net === null) return 'Unavailable';
  return net <= 0 ? 'None projected' : 'More than 100 years';
}

export function Runway({ stats, statsError, company, section, version, canEdit, changed, notice, year, currentYear }) {
  const [view, scenarioId] = (section ?? '').split('/');
  const selected = runwayScreens.some(({ id }) => id === view) ? view : 'estimate';
  const suggestedCost = section?.startsWith('cost/') && /^-?[0-9]+(?:\.[0-9]{1,2})?$/.test(section.slice(5)) ? section.slice(5) : '';
  const fiscalLabel = fiscalYearLabel(year);
  let content;
  if (selected !== 'estimate') content = <>
    {selected === 'scenarios' && (stats?.forecast.net != null ? <CostComparison stats={stats} currency={company.currency} /> :
      <section className="panel panel-padding">
        {statsError ? <><ErrorBox>{statsError}</ErrorBox><Button label="Retry comparison" onClick={changed} /></> :
          <Empty title={stats ? `No cost comparison for ${fiscalLabel}` : `Loading cost comparison for ${fiscalLabel}…`}>
            {stats && 'Comparisons are available once operating activity is recorded for the year.'}
          </Empty>}
      </section>)}
    <section className="runway-live-plan" aria-label="Live cash plan">
      {(selected === 'scenarios' || year !== currentYear) && <header className="snapshot-heading">
        <h2>Live cash plan</h2><small className="fiscal-year-label">{fiscalYearLabel(currentYear)}</small>
      </header>}
      <Planning key={selected} {...{ company, version, canEdit, changed, notice, selected, scenarioId }} />
    </section>
  </>;
  else if (statsError) content = <div className="panel panel-padding">
    <ErrorBox>{statsError}</ErrorBox><Button label="Retry estimate" onClick={changed} />
  </div>;
  else if (stats) content = <RunwayEstimate {...{ stats, company, suggestedCost }} />;
  else content = <div className="panel"><Empty title="Loading runway estimate…" /></div>;
  return <>
    <PageTitle title="Runway forecast" description={selected === 'estimate' || selected === 'scenarios'
      ? `Forecasts based on cash and operating activity in ${fiscalLabel}.`
      : `Manage the live cash plan for ${fiscalYearLabel(currentYear)}.`}>
      <Button label="Cash settings" href="#settings=cash" icon={<SlidersHorizontal size={16} aria-hidden="true" />} />
    </PageTitle>
    <RunwayNavigation selected={selected} />
    <section className="runway-view-content" aria-label={runwayScreens.find(({ id }) => id === selected).name}>{content}</section>
  </>;
}

function RunwayEstimate({ stats, company, suggestedCost }) {
  const { cash, forecast, current, categories } = stats;
  const { currency } = company;
  const fiscalLabel = fiscalYearLabel(stats.fiscalYear.year);
  const forecastMonth = dateLabel(current.month, { month: 'long', year: 'numeric' });
  const { months: target, gap } = forecast.target;
  const projected = forecast.net === null ? null : -forecast.net;
  const thresholdText = gap === null
    ? projected === null ? 'No runway estimate to compare with this threshold.' : 'The runway alert threshold applies when projected expenses exceed income.'
    : gap === 0 ? 'Projected runway is at the alert threshold.' : `${Math.abs(gap).toFixed(1)} months ${gap < 0 ? 'below' : 'above'} the alert threshold.`;
  return <>
    <section className="dashboard-top runway-estimate-top" aria-label="Cash runway and alert threshold">
      <Card className="runway-banner" padding={0}>
        <section className="runway-content" aria-labelledby="runway-estimate-value">
          <header className="runway-label"><span className="runway-icon"><Hourglass size={15} aria-hidden="true" /></span><h2 id="runway-estimate-value">Estimated cash runway</h2><small className="fiscal-year-label">{fiscalLabel}</small></header>
          <strong className="runway-value">{forecast.months === null ? runwayLabel(forecast) : <>{forecast.months.toFixed(1)} <span>months</span></>}</strong>
          {projected === null ? <p>Record operating activity in {fiscalLabel} to start forecasting.</p> :
            <p>{forecast.months !== null ? `Estimated depletion: ${depletionLabel(forecast)}` : projectedMonthlyCashLabel(projected, currency)}
              {forecast.provisional && ` · Based on ${forecastMonth} activity`}</p>}
          {stats.bankPending > 0 && <Button className="runway-button" label="Review pending bank transactions" size="sm" href="#transactions=bank" />}
        </section>
      </Card>
      <Card className="panel explanatory runway-threshold" padding={0}>
        <h2>{target}-month alert threshold</h2>
        <p>{thresholdText}</p>
        {gap !== null && <div className="threshold-graphic" data-risk={gap < 0} aria-hidden="true">
          <RunwayTrack months={forecast.months} threshold={target} />
          <div className="threshold-legend"><span><i />Projected runway</span><span><i />Alert threshold</span></div>
        </div>}
        <Button label="Threshold settings" size="sm" variant="ghost" href="#settings" />
      </Card>
    </section>
    <section className="snapshot" aria-label="Forecast inputs">
      <header className="snapshot-heading"><h2>Forecast inputs</h2><small className="fiscal-year-label">{fiscalLabel}</small></header>
      <MetricSummary label="Cash balance and projected monthly activity" items={[
        { label: 'Estimated cash on hand', value: money(cash.balance, currency), flow: Math.sign(cash.balance),
          hint: cash.reconciledAsOf ? `Closing balance dated ${dateLabel(cash.reconciledAsOf)}` : 'Closing balance unconfirmed' },
        { label: 'Projected monthly income', value: projected === null ? '—' : money(forecast.income, currency) },
        { label: 'Projected monthly expenses', value: projected === null ? '—' : money(forecast.expense, currency) },
        { label: 'Projected net cash flow', value: projected === null ? '—' : signedMoney(projected, currency),
          flow: projected === null ? undefined : Math.sign(projected), hint: projected === null ? undefined : cashFlowLabel(projected) },
      ]} />
    </section>
    {forecast.net !== null && <section className="runway-scenarios-grid" aria-label="Scenario planning">
      <CostComparison {...{ stats, currency }} showLink />
      <CustomScenario key={suggestedCost} stats={stats} currency={currency} initialCost={suggestedCost} />
    </section>}
    {current.net > 0 && <details className="panel explanatory runway-burn-details">
      <summary>What drove cash burn in {forecastMonth}</summary>
      <p>{money(current.expense, currency)} in expenses and {money(current.income, currency)} in income resulted in <b data-flow="-1">{signedMoney(-current.net, currency)}</b> in net cash flow.</p>
      <dl>{categories.map(({ name, cents }) => <div key={name}><dt>{name}</dt><dd>{money(cents, currency)}</dd></div>)}</dl>
    </details>}
  </>;
}

function CostComparison({ stats, currency, showLink = false }) {
  const fiscalLabel = fiscalYearLabel(stats.fiscalYear.year);
  return <Card className="panel runway-comparison" padding={0}>
    <header className="panel-heading"><section><h2>Compare costs</h2><p>See how a 15% change in expenses affects runway.</p></section>
      <small className="fiscal-year-label">{fiscalLabel}</small>
    </header>
    <Table aria-label={`Cost scenario comparison for ${fiscalLabel}`} density="compact">
      <thead><tr><th scope="col">Scenario</th><th scope="col" className="numeric">Runway</th></tr></thead>
      <tbody>{stats.scenarios.map((scenario) => <tr key={scenario.change} data-baseline={scenario.change === 0 || undefined}>
        <th scope="row">{scenario.change === 0 ? 'Baseline' : scenario.change > 0 ? 'Higher costs' : 'Reduced costs'}
          <small className="table-note">{scenario.change > 0 ? '+15% expenses' : scenario.change < 0 ? '−15% expenses' : 'Recorded operating pace'}</small>
          <small className="table-note">Depletion: {depletionLabel(scenario)}</small>
        </th>
        <td className="numeric"><strong>{runwayLabel(scenario)}</strong><small className="table-note">
          {scenario.net === null ? 'Cash flow unavailable' : projectedMonthlyCashLabel(-scenario.net, currency)}
        </small></td>
      </tr>)}</tbody>
    </Table>
    {showLink && <footer><Button label="Open saved scenarios" size="sm" variant="ghost" href="#runway=scenarios" /></footer>}
  </Card>;
}

function CustomScenario({ stats, currency, initialCost }) {
  const [cost, setCost] = useState(initialCost);
  const [price, setPrice] = useState('');
  const scenarioSection = useRef(null);
  useEffect(() => {
    if (!initialCost) return;
    const frame = requestAnimationFrame(() => scenarioSection.current?.scrollIntoView({ block: 'center' }));
    return () => cancelAnimationFrame(frame);
  }, [initialCost]);
  const expenseChange = Number(cost);
  const revenueChange = Number(price);
  const valid = Number.isFinite(expenseChange) && Math.abs(expenseChange) <= 999999999999.99 && Number.isFinite(revenueChange) && revenueChange >= -100 && revenueChange <= 1000;
  const scenario = valid ? project(stats.cash.balance, {
    expense: Math.max(0, stats.forecast.expense + Math.round(expenseChange * 100)),
    income: Math.round(stats.forecast.income * ((100 + revenueChange) / 100)),
  }, new Date(stats.asOf)) : null;
  return <section ref={scenarioSection} className="panel explanatory runway-custom">
    <h2>Custom scenario</h2>
    <p>Model a monthly cost such as a new hire, a change in revenue, or both.</p>
    <div className="form-stack scenario-inputs"><div className="form-row">
      <label>Monthly expense change ({currencyLabel(currency)})<input type="number" step="0.01" placeholder="0.00" value={cost} onChange={(event) => setCost(event.target.value)} /></label>
      <label>Monthly income change (%)<input type="number" min="-100" max="1000" step="0.1" placeholder="0" value={price} onChange={(event) => setPrice(event.target.value)} /></label>
    </div></div>
    {scenario ? <>
      <div className="custom-scenario-result" aria-live="polite">
        <span>Projected runway</span>
        <strong className="scenario-status">{runwayLabel(scenario)}</strong>
        <ProjectedMonthlyCash net={scenario.net} currency={currency} />
      </div>
      <dl><div><dt>Projected depletion</dt><dd>{depletionLabel(scenario)}</dd></div></dl>
    </> : <ErrorBox>Enter a valid expense change and an income change from −100% to 1,000%.</ErrorBox>}
  </section>;
}

export function Alerts({ stats, company, historical }) {
  const waiting = stats.forecast.status === 'insufficient';
  const fiscalLabel = fiscalYearLabel(stats.fiscalYear.year);
  return <>
    <PageTitle title="Alerts" description={historical ? `Runway and spending alerts at the close of ${fiscalLabel}.` : `Review changes that may affect your cash runway in ${fiscalLabel}.`}>
      <Button label="Alert settings" href="#settings" icon={<SlidersHorizontal size={16} aria-hidden="true" />} />
    </PageTitle>
    <div className="alert-inbox">
      <MetricSummary label="Alert summary" items={[
        { label: historical ? 'Alerts at year end' : 'Active alerts', value: stats.alerts.length },
        { label: 'Runway threshold', value: `${company.threshold} ${company.threshold === 1 ? 'month' : 'months'}` },
      ]} />
      <Card className="panel alert-panel" padding={0}>
        {stats.alerts.length ? <ul className="alert-list">{stats.alerts.map((alert) => <li className="alert-row" key={alert.id}>
          <span className={`feature-icon ${alert.level === 'critical' ? 'orange' : 'purple'}`} aria-hidden="true"><AlertTriangle size={18} /></span>
          <div><small>{alert.level === 'critical' ? 'Critical' : 'Warning'}</small><h2>{alert.title}</h2><p>{alert.message}</p></div>
          <Button size="sm" variant="secondary" href={alert.id === 'runway' ? '#runway' : '#analytics'}
            label={alert.id === 'runway' ? 'View runway' : 'View spending'} />
        </li>)}</ul> : <Empty title={waiting ? 'Waiting for forecast data' : `No alerts for ${fiscalLabel}`}>
          {waiting ? `Runway alerts require operating activity in ${fiscalLabel}.` : 'Runway and spending are within the alert limits.'}
        </Empty>}
      </Card>
    </div>
  </>;
}

const settingsSections = [
  { id: 'workspace', label: 'Workspace', Icon: SlidersHorizontal },
  { id: 'cash', label: 'Cash balance', Icon: Wallet },
  { id: 'team', label: 'Team', Icon: Users },
  { id: 'profile', label: 'Profile', Icon: UserRound },
];

export function Settings({ section, session, cash, cashError, replace, refreshed, notice, version: ledgerVersion, features = { growth: true, team: true }, showUpgrade, profile }) {
  const { user, company } = session;
  const isAdmin = user.role === 'admin';
  const [version, setVersion] = useState(0);
  const sections = isAdmin ? settingsSections : settingsSections.filter(({ id }) => id !== 'team');
  const active = sections.find(({ id }) => id === section)?.id ?? 'workspace';
  const [scenariosOpen, setScenariosOpen] = useState(section === 'scenarios');
  const scenarioSummary = useRef(null);
  const team = useData(active === 'team' && features.growth ? '/team' : null, version);
  const ownerId = team.data?.ownerId ?? company.ownerId;
  const isOwner = ownerId === user.id;
  const [error, setError] = useState('');
  const [teamError, setTeamError] = useState('');
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(null);
  const [transfer, setTransfer] = useState(null);
  const [invite, setInvite] = useState(null);
  const [link, setLink] = useState('');
  const sync = () => setVersion((value) => value + 1);

  useEffect(() => {
    if (section !== 'scenarios') return;
    setScenariosOpen(true);
    const frame = requestAnimationFrame(() => {
      scenarioSummary.current?.scrollIntoView({ block: 'start' });
      scenarioSummary.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [section]);

  async function save(e, success) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = Object.fromEntries(new FormData(e.currentTarget));
      const emailSwitch = e.currentTarget.elements.namedItem('runwayEmail');
      if (emailSwitch && !emailSwitch.disabled) data.runwayEmail = emailSwitch.checked;
      replace(await api('/company', { method: 'PATCH', body: data }));
      refreshed();
      notice(success);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function transferOwnership() {
    setBusy(true);
    setTeamError('');
    try {
      replace(await api(`/team/${transfer.id}/ownership`, { method: 'POST' }));
      setTransfer(null);
      sync();
      notice('Workspace ownership transferred.');
    } catch (failure) {
      setTeamError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function updateMember(member, method, body) {
    setBusy(true);
    setTeamError('');
    try {
      await api(`/team/${member.id}`, { method, body });
      setRemove(null);
      sync();
      notice(method === 'DELETE' ? 'Team access removed.' : 'Team role updated.');
    } catch (failure) {
      setTeamError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function inviteMember(e) {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setTeamError('');
    try {
      const result = await api('/team/invite', { method: 'POST', body: { ...body, sendEmail: body.sendEmail === 'on' } });
      sync();
      if (result.link) setLink(result.link);
      else { setInvite(null); notice('Invitation sent.'); }
    } catch (failure) {
      setTeamError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <div className="settings-page">
      <PageTitle title="Settings" />
      <nav className="account-tabs settings-tabs" aria-label="Settings sections">
        {sections.map(({ id, label, Icon }) => <a key={id} href={id === 'workspace' ? '#settings' : `#settings=${id}`}
          aria-current={active === id ? 'page' : undefined}><span className="settings-tab-icon" aria-hidden="true"><Icon size={16} /></span>{label}</a>)}
      </nav>
      <div className="settings-section" key={active}>
        {['workspace', 'cash'].includes(active) && <ErrorBox>{error}</ErrorBox>}
        {active === 'profile' && profile}
        {active === 'workspace' && <>
          <section className="panel settings-card">
            <div className="settings-heading"><span className="feature-icon purple"><SlidersHorizontal size={20} /></span><h2>Workspace details</h2></div>
            <form className="form-stack" onSubmit={(event) => save(event, 'Workspace settings saved.')}>
              <div className="form-row">
                <label>Company name<input name="name" defaultValue={company.name} maxLength={80} required disabled={!isAdmin} /></label>
                <label>Time zone<select name="timeZone" defaultValue={company.timeZone || 'UTC'} disabled={!isAdmin}>
                  <option value="UTC">UTC</option><option value="Asia/Kolkata">India Standard Time</option>
                </select></label>
              </div>
              <dl className="settings-facts">
                <div><dt>Base currency</dt><dd>{currencyLabel(company.currency)}</dd></div>
                <div><dt>Financial year</dt><dd>1 April – 31 March</dd></div>
              </dl>
              {isAdmin && <div><button className="button primary" disabled={busy}>Save workspace details</button></div>}
            </form>
          </section>
          <WorkspaceCategories company={company} canEdit={isAdmin} showOnOpen={section === 'categories'} {...{ replace, refreshed, notice }} />
          <details className="panel settings-card settings-disclosure" open={scenariosOpen} onToggle={(event) => setScenariosOpen(event.currentTarget.open)}>
            <summary ref={scenarioSummary}><strong>Runway scenarios</strong><ChevronDown size={16} aria-hidden="true" /></summary>
            {scenariosOpen && (features.growth ?
              <Planning company={company} version={ledgerVersion} canEdit={user.role !== 'viewer'} changed={refreshed} notice={notice} selected="scenarios" compact /> :
              <section className="settings-locked">
                <p>Save and compare runway scenarios with Growth or Team.</p>
                <Button label="Unlock runway scenarios" onClick={() => showUpgrade('Runway scenarios')} />
              </section>)}
          </details>
          <section className="panel settings-card">
            <div className="settings-heading"><span className="feature-icon green"><Bell size={20} /></span><h2>Runway alerts</h2></div>
            {features.growth ? <form className="form-stack" onSubmit={(event) => save(event, 'Runway alert settings saved.')}>
              <div className="settings-alert-fields">
                <label>Runway threshold (months)<input name="threshold" type="number" min="1" max="36" step="0.1" defaultValue={company.threshold} required disabled={!isAdmin} /></label>
                <label className="checkbox-label"><input type="checkbox" name="runwayEmail" defaultChecked={company.runwayEmail} disabled={!isAdmin || company.demo} /> Email the owner when projected runway falls below the threshold</label>
              </div>
              {isAdmin && <div><button className="button secondary" disabled={busy}>Save alert settings</button></div>}
            </form> : <div className="settings-locked">
              <p>Set a runway threshold and get low-runway alerts with Growth or Team.</p>
              <button type="button" className="button secondary" onClick={() => showUpgrade('Runway alerts')}>Unlock runway alerts</button>
            </div>}
          </section>
        </>}
        {active === 'cash' && <section className="panel settings-card">
          <div className="settings-heading"><span className="feature-icon orange"><Wallet size={20} /></span><h2>Cash balance</h2></div>
          {cash ? <>
            {!!cash.accounts?.length && <p className="plan-note">Bank account balances can be confirmed while importing a statement. <a href="#transactions=bank" className="text-link">View bank accounts</a></p>}
            {isAdmin && company.cashAsOf && cash.accounts?.some(({ asOf }) => asOf) && <form className="form-stack" onSubmit={async (event) => {
              event.preventDefault();
              try {
                replace(await api('/company', { method: 'PATCH', body: { preferBankAccounts: cash.source === 'workspace' } }));
                refreshed();
                notice('Cash balance source updated.');
              } catch (failure) {
                notice(failure.message);
              }
            }}><div><button className="button secondary">{cash.source === 'workspace' ? 'Use confirmed account balances' : 'Use workspace closing balance'}</button></div></form>}
            <div className="cash-balance-detail">
              <span>{cash.source === 'accounts' ? 'Confirmed account balances' : 'Last reconciled balance'}</span>
              <strong data-flow={cash.reconciledAsOf ? Math.sign(cash.reconciled) : undefined}>{cash.reconciledAsOf ? signedMoney(cash.reconciled, company.currency) : 'Not recorded'}</strong>
              {cash.reconciledAsOf && <span>Recorded on {dateLabel(cash.reconciledAsOf)}</span>}
            </div>
            <dl className="settings-facts settings-cash-facts">
              <div><dt>Fiscal year net cash movement</dt><dd data-flow={Math.sign(cash.ledger.balance)}>{signedMoney(cash.ledger.balance, company.currency)}</dd></div>
              <div><dt>Fiscal year cash in</dt><dd>{money(cash.ledger.income, company.currency)}</dd></div>
              <div><dt>Fiscal year cash out</dt><dd>{money(cash.ledger.expense, company.currency)}</dd></div>
              {cash.reconciledAsOf && <div><dt>Statement-adjusted estimate</dt><dd data-flow={Math.sign(cash.balance)}>{signedMoney(cash.balance, company.currency)}</dd></div>}
            </dl>
          </> : cashError ? <div className="form-stack"><ErrorBox>{cashError}</ErrorBox><div><button type="button" className="button secondary" onClick={refreshed}>Retry cash balance</button></div></div> :
            <p className="settings-note" role="status">Loading cash balance…</p>}
          {isAdmin && <form className="form-stack settings-cash-form" onSubmit={(event) => save(event, 'Closing cash balance saved.')}>
            <div className="form-row">
              <label>Closing balance ({currencyLabel(company.currency)})<input type="number" name="cash" defaultValue={company.cashAsOf ? (company.cashCents / 100).toFixed(2) : undefined} min="-999999999999.99" max="999999999999.99" step="0.01" placeholder="0.00" required /></label>
              <label>Closing date<input type="date" name="cashAsOf" defaultValue={company.cashAsOf?.slice(0, 10) ?? today(company)} min="1900-01-01" max={today(company)} required /></label>
            </div>
            <p>Use the balance at the end of that date. Later transactions update the estimate automatically.</p>
            <div><button className="button primary" disabled={busy}>Save closing balance</button></div>
          </form>}
        </section>}
        {active === 'team' && <section className="panel settings-team">
          <div className="settings-team-header">
            <div className="settings-heading"><span className="feature-icon purple"><Users size={20} /></span><h2>Team members</h2></div>
            <div className="billing-actions">
              {isOwner && !features.team && <button type="button" className="button secondary" onClick={() => showUpgrade('Team roles and ownership transfer', 'team')}>Team permissions</button>}
              <button type="button" className="button primary" onClick={() => { if (!features.growth) return showUpgrade('Invite team members'); setLink(''); setTeamError(''); setInvite(true); }}><UserPlus size={16} /> Invite member</button>
            </div>
          </div>
          {(team.error || (teamError && !invite && !remove && !transfer)) && <div className="settings-team-note"><ErrorBox>{team.error || teamError}</ErrorBox></div>}
          {!features.growth && <p className="settings-team-note settings-note">Invite teammates to this workspace with Growth or Team.</p>}
          {features.growth && team.loading && !team.data && <p className="settings-team-note settings-note" role="status">Loading team members…</p>}
          {features.growth && team.data && <div className="table-scroll"><table>
            <thead><tr><th>Member</th><th>Status</th><th>Role</th><th><span className="sr-only">Team actions</span></th></tr></thead>
            <tbody>{team.data.members.map((member) => <tr key={member.id}>
              <td><strong>{member.name || member.email}</strong>{member.name && <small className="table-note">{company.demo && member.id === user.id ? 'Demo account' : member.email}</small>}</td>
              <td>{member.verified ? <span className="member-active"><CheckCircle2 size={14} /> Active</span> : 'Invited'}</td>
              <td>{member.id === ownerId ? 'Owner' : member.role === 'admin' && !isOwner ? roles.admin : <select aria-label={`Role for ${member.name || member.email}`} value={member.role} disabled={busy} onChange={(e) => updateMember(member, 'PATCH', { role: e.target.value })}>{features.team && isOwner && <option value="admin">{roles.admin}</option>}<option value="finance">{roles.finance}</option>{features.team && <option value="viewer">{roles.viewer}</option>}</select>}</td>
              <td>{features.team && isOwner && !company.billingSlot && member.id !== ownerId && member.role === 'admin' && member.verified && <button className="button secondary" onClick={() => { setTeamError(''); setTransfer(member); }}>Transfer ownership</button>}
                {member.id !== ownerId && (member.role !== 'admin' || isOwner) && <button className="icon-button" aria-label={`Remove ${member.name || member.email}`} onClick={() => { setTeamError(''); setRemove(member); }}><Trash2 size={16} /></button>}</td>
            </tr>)}</tbody>
          </table></div>}
        </section>}
      </div>
    </div>
    {active === 'team' && invite && <Modal title={link ? 'Share invitation link' : 'Invite a team member'} description={link ? 'The recipient can join using this link within 24 hours.' : 'Finance can edit transactions. Viewers can read dashboards and download reports.'} close={() => setInvite(null)}>
      {link ? <div className="form-stack"><label>Invitation link<input value={link} readOnly onFocus={(e) => e.target.select()} /></label><div className="modal-actions"><button className="button secondary" onClick={() => setInvite(null)}>Done</button><button className="button primary" onClick={async () => { try { await navigator.clipboard.writeText(link); notice('Invitation link copied.'); } catch { setTeamError('Select and copy the invitation link above.'); } }}>Copy link</button></div><ErrorBox>{teamError}</ErrorBox></div> :
        <form className="form-stack" onSubmit={inviteMember}><label>Email<input type="email" name="email" required maxLength={254} /></label><label>Role<select name="role"><option value="finance">Finance team</option>{features.team && <option value="viewer">Viewer</option>}{features.team && isOwner && <option value="admin">Admin</option>}</select></label>
          {!company.demo && <label className="checkbox-label"><input type="checkbox" name="sendEmail" /> Send by email if email delivery is configured</label>}
          <ErrorBox>{teamError}</ErrorBox><div className="modal-actions"><button className="button secondary" type="button" onClick={() => setInvite(null)}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Creating…' : 'Create invitation'} <ArrowRight size={16} /></button></div></form>}
    </Modal>}
    {active === 'team' && remove && <Modal title="Remove team access" description={`Remove ${remove.name || remove.email} from this workspace?`} close={() => setRemove(null)}>
      <ErrorBox>{teamError}</ErrorBox><div className="modal-actions"><button className="button secondary" onClick={() => setRemove(null)}>Cancel</button><button className="button danger" disabled={busy} onClick={() => updateMember(remove, 'DELETE')}>Remove access</button></div>
    </Modal>}
    {active === 'team' && transfer && <Modal title="Transfer workspace ownership" description={`${transfer.name || transfer.email} will become the owner. You will retain administrator access.`} close={() => setTransfer(null)}>
      <ErrorBox>{teamError}</ErrorBox><div className="modal-actions"><button className="button secondary" onClick={() => setTransfer(null)}>Cancel</button><button className="button primary" disabled={busy} onClick={transferOwnership}>Confirm transfer</button></div>
    </Modal>}
  </>;
}
