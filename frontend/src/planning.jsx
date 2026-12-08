import { CalendarDays, ChevronDown, Clock3, Edit3, GitCompareArrows, Link2, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { currencyLabel, project } from '../../shared/finance.js';
import { api, dateLabel, money, runwayLabel, shortMoney, signedMoney, useData } from './api.js';
import { Empty, ErrorBox, Modal } from './ui.jsx';

const dateShort = (value) => dateLabel(value, { month: 'short', day: 'numeric' });
const amountValue = (cents) => (cents / 100).toFixed(2);
const repeatLabels = { once: 'One time', weekly: 'Weekly', monthly: 'Monthly' };
const weekLabel = (value) => value ? dateShort(value) : 'Within minimum';
const blankPayment = (date) => ({ description: '', amount: '', type: 'expense', date, repeat: 'once' });
const occurrenceKey = ({ id, due }) => `${id}/${due}`;
const reachLabel = (date) => date ? dateLabel(date) : 'No shortfall in this forecast';

export const runwayScreens = [
  { id: 'estimate', name: 'Runway estimate' },
  { id: 'weekly', name: '13-week forecast' },
  { id: 'scenarios', name: 'Saved scenarios' },
  { id: 'history', name: 'Weekly history' },
];

export function RunwayNavigation({ selected }) {
  return <nav aria-label="Runway views" className="plan-tabs">
    {runwayScreens.map(({ id, name }) => <a key={id} href={id === 'estimate' ? '#runway' : `#runway=${id}`}
      aria-current={id === selected ? 'page' : undefined}>{name}</a>)}
  </nav>;
}

function ForecastMetrics({ plan, forecast, currency, runway }) {
  return <dl className="plan-metrics weekly-metrics">
    <div><dt>Estimated cash today</dt><dd>{money(plan.cash.balance, currency)}</dd></div>
    <div><dt>Lowest projected cash</dt><dd className={forecast.lowest < plan.minimum ? 'plan-warning' : ''}>{money(forecast.lowest, currency)}</dd></div>
    <div><dt>First day below minimum</dt><dd className={forecast.firstBelow ? 'plan-warning' : ''}>{weekLabel(forecast.firstBelow)}</dd></div>
    {runway && <div><dt>Monthly runway estimate</dt><dd>{runwayLabel(runway)}</dd></div>}
  </dl>;
}

function WeeklyCalendar({ forecast, plan, currency, canClear, onClear, overlay }) {
  const weeks = forecast.weeks.map((week, index) => ({
    ...week, label: dateShort(week.start), ...(overlay && { baseline: overlay.weeks[index].closing }),
  }));
  const [expanded, setExpanded] = useState(null);
  const moneyLabel = (value) => money(value, currency);
  return <>
    <div className="weekly-chart" role="img" aria-label="Projected closing cash each week">
      <ResponsiveContainer width="100%" height={255}>
        <LineChart data={weeks} margin={{ left: 3, right: 17, top: 16, bottom: 4 }}>
          <CartesianGrid vertical={false} stroke="#ebe8f3" />
          <XAxis dataKey="label" tick={{ fontSize: 11 }} tickLine={false} minTickGap={22} />
          <YAxis tickFormatter={(value) => shortMoney(value, currency)} tick={{ fontSize: 11 }} tickLine={false} width={currency === 'INR' ? 65 : 78} />
          <ReferenceLine y={plan.minimum} stroke="#ac643d" strokeDasharray="4 4" ifOverflow="extendDomain" />
          <Tooltip formatter={moneyLabel} />
          {overlay && <Line type="linear" dataKey="baseline" name="Current plan" stroke="#8c85a6" strokeDasharray="5 4" dot={false} isAnimationActive={false} />}
          <Line type="linear" dataKey="closing" name={overlay ? 'Selected scenario' : 'Projected closing cash'} stroke="#6550c9" strokeWidth={3}
            dot={{ r: 3, fill: '#6550c9', strokeWidth: 0 }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
    <div className="table-scroll weekly-table" tabIndex={0} role="region" aria-label="Weekly cash balances and scheduled payments">
      <table><thead><tr><th>Week of</th><th className="numeric">Opening cash</th><th className="numeric">Cash in</th><th className="numeric">Cash out</th><th className="numeric">Closing cash</th></tr></thead>
        <tbody>{weeks.map((week) => <WeekRows key={week.start} {...{ week, currency, canClear, onClear }}
          minimum={plan.minimum} expanded={expanded === week.start} toggle={() => setExpanded(expanded === week.start ? null : week.start)} />)}</tbody>
      </table>
    </div>
  </>;
}

function WeekRows({ week, currency, minimum, expanded, toggle, canClear, onClear }) {
  return <>
    <tr>
      <th scope="row">{week.items.length ? <button type="button" className="text-link" aria-expanded={expanded} onClick={toggle}>
        {dateShort(week.start)} <ChevronDown size={13} />
      </button> : dateShort(week.start)}</th>
      <td className="numeric">{money(week.opening, currency)}</td><td className="numeric">{money(week.income, currency)}</td>
      <td className="numeric">{money(week.expense, currency)}</td>
      <td className={`numeric ${week.closing < minimum ? 'plan-warning' : ''}`}><strong>{money(week.closing, currency)}</strong></td>
    </tr>
    {expanded && <tr><td colSpan="5" className="weekly-detail"><ul>{week.items.map((item) => <li key={occurrenceKey(item)}>
      <div><strong>{item.description}</strong><span>{dateShort(item.date)}{item.due !== item.date && ` · Originally ${dateShort(item.due)}`}</span></div>
      <span className={item.type === 'expense' ? 'plan-warning' : 'plan-positive'}>{signedMoney(item.type === 'income' ? item.cents : -item.cents, currency)}</span>
      {canClear && <button type="button" className="button secondary" onClick={() => onClear(item)}><Link2 size={15} /> Link payment</button>}
    </li>)}</ul></td></tr>}
  </>;
}

function PaymentFields({ value, change, currency }) {
  const field = (key) => ({ value: value[key], onChange: (event) => change({ ...value, [key]: event.target.value }) });
  return <>
    <label>Description<input required maxLength={100} placeholder="e.g. Monthly payroll" {...field('description')} /></label>
    <div className="form-row">
      <label>Direction<select {...field('type')}><option value="expense">Cash out</option><option value="income">Cash in</option></select></label>
      <label>Amount ({currencyLabel(currency)})<input type="number" min="0.01" max="999999999999.99" step="0.01" required {...field('amount')} /></label>
    </div>
    <div className="form-row">
      <label>Expected date<input type="date" min="1900-01-01" max="9999-12-31" required {...field('date')} /></label>
      <label>Repeats<select {...field('repeat')}>
        {Object.entries(repeatLabels).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
    </div>
  </>;
}

function EditorModal({ title, description, saveLabel = 'Save', close, complete, onSave, children }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const message = await onSave();
      complete(message);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  return <Modal title={title} description={description} close={() => { if (!busy) close(); }}>
    <form className="form-stack plan-form" onSubmit={submit}>
      {children}<ErrorBox>{error}</ErrorBox>
      <div className="modal-actions"><button type="button" className="button secondary" disabled={busy} onClick={close}>Cancel</button>
        <button className="button primary" disabled={busy}>{busy ? 'Saving…' : saveLabel}</button></div>
    </form>
  </Modal>;
}

function PaymentModal({ item, plan, currency, close, complete }) {
  const [value, setValue] = useState(item ? { ...item, amount: amountValue(item.cents) } : blankPayment(plan.asOf));
  return <EditorModal title={item ? 'Edit scheduled payment' : 'Schedule a payment'}
    description="Add an expected receipt or expense to the 13-week forecast." {...{ close, complete }}
    onSave={async () => {
      await api(`/planning/payments${item ? `/${item.id}` : ''}`, { method: item ? 'PATCH' : 'POST', body: value });
      return item ? 'Scheduled payment updated.' : 'Payment added to the forecast.';
    }}>
    <PaymentFields value={value} change={setValue} currency={currency} />
  </EditorModal>;
}

function ClearPaymentModal({ item, currency, close, complete }) {
  const [transaction, setTransaction] = useState('');
  const { data, error, loading } = useData(`/planning/payments/${item.id}/matches?occurrence=${item.due}`);
  return <EditorModal title="Link a recorded transaction" saveLabel="Link transaction"
    description={`${item.description} · ${money(item.cents, currency)} · ${dateLabel(item.due)}`} {...{ close, complete }}
    onSave={async () => {
      if (!transaction) throw new Error('Select a matching recorded transaction.');
      await api(`/planning/payments/${item.id}/clear`, { method: 'POST', body: { transaction, occurrence: item.due } });
      return 'Transaction linked. The cleared payment is no longer projected.';
    }}>
    <p>The recorded payment stays in your ledger. Its scheduled copy is removed from the forecast.</p>
    <ErrorBox>{error}</ErrorBox>
    <label>Ledger transaction<select required value={transaction} onChange={(event) => setTransaction(event.target.value)}>
      <option value="">{loading ? 'Looking for matching transactions…' : 'Choose a transaction'}</option>
      {data?.matches.map(({ id, description, date }) => <option key={id} value={id}>{dateShort(date)} · {description}</option>)}
    </select></label>
    {!loading && !error && !data?.matches.length && <p>No recorded transaction with the same amount and direction was found within 45 days of this payment.</p>}
  </EditorModal>;
}

function MinimumModal({ plan, currency, close, complete }) {
  const [amount, setAmount] = useState(amountValue(plan.minimum));
  return <EditorModal title="Set minimum cash" description="BurnRate flags the first day projected cash falls below this amount."
    {...{ close, complete }} onSave={async () => {
      await api('/planning/minimum', { method: 'PATCH', body: { amount } });
      return 'Minimum cash updated.';
    }}>
    <label>Minimum cash ({currencyLabel(currency)})<input type="number" required step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
  </EditorModal>;
}

function PaymentsList({ plan, currency, canEdit, open }) {
  return <section className="panel panel-padding plan-panel">
    <div className="panel-heading"><div><h2>Scheduled payments</h2><p>Receipts, bills, and recurring commitments included in the plan.</p></div>
      {canEdit && <button className="button primary" onClick={() => open({ kind: 'payment' })}><Plus size={17} /> Schedule payment</button>}
    </div>
    {!plan.payments.length ? <Empty title="Add your first expected payment">Start with payroll, rent, or an invoice due soon.</Empty> :
      <div className="table-scroll"><table><thead><tr><th>Payment</th><th>Starts</th><th>Repeats</th><th className="numeric">Amount</th>{canEdit && <th><span className="sr-only">Actions</span></th>}</tr></thead>
        <tbody>{plan.payments.map((payment) => <tr key={payment.id}>
          <td><strong>{payment.description}</strong>
            {payment.cleared.length > 0 && <details className="cleared-payments"><summary>{payment.cleared.length} cleared</summary>
              <ul>{payment.cleared.map(({ date, stale }) => <li key={date}>{dateLabel(date)}{stale && ' · Ledger transaction changed'} {canEdit && <button className="text-link" type="button"
                onClick={() => open({ kind: 'unlink', item: payment, date })}>Unlink</button>}</li>)}</ul>
            </details>}</td>
          <td className="nowrap">{dateShort(payment.date)}</td><td>{repeatLabels[payment.repeat]}</td>
          <td className="numeric">{signedMoney(payment.type === 'expense' ? -payment.cents : payment.cents, currency)}</td>
          {canEdit && <td className="plan-row-actions">
            <button aria-label={`Edit ${payment.description}`} className="icon-button" onClick={() => open({ kind: 'payment', item: payment })}><Edit3 size={15} /></button>
            <button aria-label={`Remove ${payment.description}`} className="icon-button" onClick={() => open({ kind: 'delete-payment', item: payment })}><Trash2 size={15} /></button>
          </td>}
        </tr>)}</tbody>
      </table></div>}
  </section>;
}

function WeeklyPlan({ plan, currency, canEdit, open }) {
  return <>
    <section className="panel panel-padding plan-panel">
      <div className="panel-heading"><div><h2>Projected cash over 13 weeks</h2>
        <p>Scheduled cash in and out from {dateLabel(plan.asOf)} through {dateLabel(plan.through)}.</p></div>
        {canEdit && <button className="button secondary" onClick={() => open({ kind: 'minimum' })}>Set minimum cash</button>}
      </div>
      <ForecastMetrics {...{ plan, currency }} forecast={plan.forecast} />
      {plan.forecast.firstBelow ? <p className="plan-callout plan-callout-warning">Projected cash first falls below {money(plan.minimum, currency)} on <strong>{dateLabel(plan.forecast.firstBelow)}</strong>. Open that week to see the payments behind the change.</p> :
        <p className="plan-callout">Minimum cash is {money(plan.minimum, currency)}. No shortfall is projected from the payments on this schedule.</p>}
      {plan.forecast.firstDepleted && <p className="plan-callout plan-callout-warning">Projected cash reaches zero or below on {dateLabel(plan.forecast.firstDepleted)}.</p>}
      {!plan.cash.reconciledAsOf && <p className="plan-callout plan-callout-warning">Confirm a closing balance to improve the forecast’s starting cash.</p>}
      <WeeklyCalendar {...{ plan, currency }} forecast={plan.forecast} canClear={canEdit} onClear={(item) => open({ kind: 'clear', item })} />
    </section>
    <PaymentsList {...{ plan, currency, canEdit, open }} />
  </>;
}

function editChange(item) {
  if (item.action === 'add') return { ...item, amount: amountValue(item.cents) };
  return { ...item, target: `${item.payment}/${item.occurrence}` };
}

function ScenarioModal({ item, plan, currency, close, complete }) {
  const [name, setName] = useState(item?.name ?? '');
  const newChange = () => ({ ...blankPayment(plan.asOf), key: crypto.randomUUID(), action: 'add', target: '' });
  const [changes, setChanges] = useState(() => item?.changes.length ? item.changes.map((change) => ({ ...editChange(change), key: crypto.randomUUID() })) : [newChange()]);
  const occurrences = plan.forecast.weeks.flatMap(({ items }) => items);
  const changeAt = (index, value) => setChanges(changes.map((change, position) => position === index ? value : change));
  return <EditorModal title={item ? 'Edit scenario' : 'Save a scenario'} description="Test dated decisions against the same cash starting point."
    {...{ close, complete }} onSave={async () => {
      const body = { name, changes: changes.map(({ action, target, key: _key, ...fields }) => {
        if (action === 'add') return { action, ...fields };
        const [payment, occurrence] = target.split('/');
        return { action, payment, occurrence, date: fields.date };
      }) };
      await api(`/planning/scenarios${item ? `/${item.id}` : ''}`, { method: item ? 'PATCH' : 'POST', body });
      return item ? 'Scenario updated.' : 'Scenario saved.';
    }}>
    <label>Scenario name<input required maxLength={70} value={name} placeholder="e.g. Customer pays 30 days late" onChange={(event) => setName(event.target.value)} /></label>
    {changes.map((change, index) => <fieldset className="plan-change" key={change.key}>
      <legend>Change {index + 1}</legend>
      <label>Type of change<select value={change.action} onChange={(event) => changeAt(index, { ...change, action: event.target.value })}>
        <option value="add">Add a payment</option><option value="move">Reschedule a payment</option><option value="omit">Skip a payment</option>
      </select></label>
      {change.action === 'add' ? <PaymentFields value={change} change={(value) => changeAt(index, value)} currency={currency} /> :
        <>
          <label>Scheduled payment<select required value={change.target} onChange={(event) => changeAt(index, { ...change, target: event.target.value })}>
            <option value="">Choose an occurrence</option>
            {change.target && !occurrences.some((entry) => occurrenceKey(entry) === change.target) &&
              <option value={change.target}>Previously scheduled · {dateShort(change.target.split('/')[1])}</option>}
            {occurrences.map((entry) => <option key={occurrenceKey(entry)} value={occurrenceKey(entry)}>{dateShort(entry.due)} · {entry.description}</option>)}
          </select></label>
          {change.action === 'move' && <label>New expected date<input type="date" required value={change.date ?? plan.asOf}
            onChange={(event) => changeAt(index, { ...change, date: event.target.value })} /></label>}
        </>}
      {changes.length > 1 && <button className="text-link" type="button" onClick={() => setChanges(changes.filter((_, position) => position !== index))}>Remove change</button>}
    </fieldset>)}
    <button type="button" className="button secondary bank-sample-button" disabled={changes.length >= 25} onClick={() => setChanges([...changes, newChange()])}>
      <Plus size={16} /> Add another change
    </button>
  </EditorModal>;
}

function Scenarios({ plan, currency, canEdit, open }) {
  const [selection, setSelection] = useState('');
  const selected = plan.variants.find(({ id }) => id === selection) ?? plan.variants[0];
  return <>
    <section className="panel panel-padding plan-panel">
      <div className="panel-heading"><div><h2>Compare with the current plan</h2><p>Save a dated change to see when cash would get tight.</p></div>
        {canEdit && <button className="button primary" onClick={() => open({ kind: 'scenario' })}><Plus size={16} /> New scenario</button>}
      </div>
      <div className="table-scroll"><table><thead><tr><th>Scenario</th><th className="numeric">Lowest cash</th><th>First below minimum</th><th>Monthly runway</th>{canEdit && <th><span className="sr-only">Actions</span></th>}</tr></thead>
        <tbody><tr><td><strong>Current plan</strong></td><td className="numeric">{money(plan.forecast.lowest, currency)}</td>
          <td>{weekLabel(plan.forecast.firstBelow)}</td><td>{runwayLabel(plan.baseline)}</td>{canEdit && <td />}</tr>
          {plan.variants.map((item) => <tr key={item.id} data-selected={item.id === selected?.id}>
            <td><button type="button" aria-pressed={item.id === selected?.id} className="text-link" onClick={() => setSelection(item.id)}>{item.name}</button></td>
            <td className="numeric">{money(item.forecast.lowest, currency)}</td><td>{weekLabel(item.forecast.firstBelow)}</td>
            <td>{runwayLabel(item.runway)}{item.runway.months !== null && plan.baseline.months !== null && item.runway.months !== plan.baseline.months &&
              <small className="table-note">{(item.runway.months - plan.baseline.months).toFixed(1)} months vs current</small>}</td>
            {canEdit && <td className="plan-row-actions">
              <button className="icon-button" aria-label={`Edit ${item.name}`} onClick={() => open({ kind: 'scenario', item })}><Edit3 size={15} /></button>
              <button className="icon-button" aria-label={`Remove ${item.name}`} onClick={() => open({ kind: 'delete-scenario', item })}><Trash2 size={15} /></button>
            </td>}
          </tr>)}
        </tbody>
      </table></div>
      {!selected && <Empty title="No saved scenarios yet">Start with a new hire, a late invoice, or a payment you might defer.</Empty>}
    </section>
    {selected && <section className="panel panel-padding plan-panel">
      <div className="panel-heading"><div><h2>{selected.name}</h2><p>Solid line shows the scenario. Dashed line shows the current plan.</p></div><GitCompareArrows size={20} /></div>
      <p className="plan-callout">Dated changes affect the weekly balance. Recurring additions also change the monthly runway estimate.</p>
      <WeeklyCalendar {...{ plan, currency }} forecast={selected.forecast} overlay={plan.forecast} />
    </section>}
  </>;
}

function History({ plan, currency }) {
  const previous = plan.history.find(({ week }) => week < plan.forecast.weeks[0].start);
  const current = plan.baseline;
  const runwayChange = previous?.months !== null && previous?.months !== undefined && current.months !== null ?
    current.months - previous.months : null;
  const sameModel = previous?.modelVersion === 1 && !current.provisional && !previous.provisional;
  const comparisonDay = new Date(plan.asOf);
  const cashOnly = sameModel && previous.expense > previous.income ?
    project(plan.cash.balance, { expense: previous.expense, income: previous.income }, comparisonDay).months : null;
  const incomeThen = sameModel && current.income !== null && previous.expense > current.income ?
    project(plan.cash.balance, { expense: previous.expense, income: current.income }, comparisonDay).months : null;
  const attributable = runwayChange !== null && Number.isFinite(cashOnly) && Number.isFinite(incomeThen);
  const changes = previous ? [
    ['Estimated cash', plan.cash.balance, previous.cash, '#transactions', attributable ? cashOnly - previous.months : null],
    ['Projected monthly income', current.income, previous.income, '#analytics', attributable ? incomeThen - cashOnly : null],
    ['Projected monthly expenses', current.expense, previous.expense, '#analytics', attributable ? current.months - incomeThen : null],
    ['Lowest cash in the 13-week plan', plan.forecast.lowest, previous.low, '#runway=weekly', null],
  ] : [];
  return <section className="panel panel-padding plan-panel">
    <div className="panel-heading"><div><h2>What changed this week?</h2><p>One baseline forecast is saved each week for comparison.</p></div><Clock3 size={20} /></div>
    {previous ? <>
      <div className="plan-callout">
        <strong>{runwayLabel(current)}</strong> today, compared with <strong>{runwayLabel(previous)}</strong> on {dateLabel(previous.asOf)}.
        {runwayChange !== null && runwayChange !== 0 && ` Runway ${runwayChange > 0 ? 'increased' : 'decreased'} by ${Math.abs(runwayChange).toFixed(1)} months.`}
      </div>
      <div className="table-scroll"><table><thead><tr><th>Forecast input</th><th className="numeric">Previous</th><th className="numeric">Now</th><th className="numeric">Change</th><th className="numeric">Runway impact</th></tr></thead>
        <tbody>{changes.map(([label, now, before, href, impact]) => <tr key={label}><td><a className="text-link" href={href}>{label}</a></td>
          <td className="numeric">{before == null ? '—' : money(before, currency)}</td><td className="numeric">{now == null ? '—' : money(now, currency)}</td>
          <td className="numeric">{before == null || now == null ? '—' : signedMoney(now - before, currency)}</td>
          <td className="numeric">{impact === null ? '—' : `${impact >= 0 ? '+' : ''}${(Math.abs(impact) < 0.05 ? 0 : impact).toFixed(1)} months`}</td></tr>)}
        </tbody>
      </table></div>
      {attributable && <p className="plan-note">Runway impact applies each change in table order, starting with the previous forecast.</p>}
      <p className="plan-note">Cash anchor {previous.anchorDate ? dateLabel(previous.anchorDate) : 'unconfirmed'} → {plan.cash.reconciledAsOf ? dateLabel(plan.cash.reconciledAsOf) : 'unconfirmed'}.
        {' '}History used {previous.historyMonths ?? '—'} → {current.historyMonths} completed months.
        {' '}Minimum cash {money(previous.minimum ?? 0, currency)} → {money(plan.minimum, currency)}.</p>
    </> : <Empty title="Weekly comparison will appear here">The next week’s forecast will be compared with your first saved snapshot.</Empty>}
    {!!plan.history.length && <div className="table-scroll plan-history-table"><table>
      <thead><tr><th>Saved on</th><th>Cash anchor</th><th className="numeric">Cash on hand</th><th>Estimated runway</th><th>First below minimum</th></tr></thead>
      <tbody>{plan.history.map((snapshot) => <tr key={snapshot.week}>
        <td>{dateLabel(snapshot.asOf)}</td><td>{snapshot.anchorDate ? dateShort(snapshot.anchorDate) : 'Unconfirmed'}</td>
        <td className="numeric">{money(snapshot.cash, currency)}</td><td>{runwayLabel(snapshot)}{snapshot.provisional && <small className="table-note">Provisional</small>}</td>
        <td>{reachLabel(snapshot.firstBelow)}</td>
      </tr>)}</tbody>
    </table></div>}
  </section>;
}

function ConfirmPlanningChange({ modal, close, complete }) {
  const scenario = modal.kind === 'delete-scenario';
  const unlink = modal.kind === 'unlink';
  const name = modal.item.name ?? modal.item.description;
  const path = scenario ? `/planning/scenarios/${modal.item.id}` :
    `/planning/payments/${modal.item.id}${unlink ? `/clear/${modal.date}` : ''}`;
  return <EditorModal title={unlink ? 'Unlink this transaction?' : `Remove ${name}?`}
    description={unlink ? 'This occurrence will be eligible for the weekly forecast again.' : 'This removes the item from future planning.'}
    saveLabel={unlink ? 'Unlink transaction' : 'Remove'} {...{ close, complete }} onSave={async () => {
      await api(path, { method: 'DELETE' });
      return unlink ? 'Transaction unlinked.' : `${name} removed.`;
    }} />;
}

export function Planning({ section, company, version, canEdit, changed, notice }) {
  const request = useData('/planning', version);
  const plan = request.data;
  const { currency } = company;
  const [modal, setModal] = useState(null);
  useEffect(() => setModal(null), [section]);
  const close = () => setModal(null);
  const complete = (message) => { close(); changed(); notice(message); };
  const modalProps = { plan, item: modal?.item, currency, close, complete };
  if (request.error) return <div className="panel panel-padding"><ErrorBox>{request.error}</ErrorBox><button className="button secondary" onClick={changed}>Retry</button></div>;
  if (!plan) return <section className="panel plan-panel"><Empty title="Loading cash plan…"><CalendarDays size={18} /></Empty></section>;
  return <div className="planning-content" aria-busy={request.loading}>
    {section === 'weekly' && <WeeklyPlan {...{ plan, currency, canEdit }} open={setModal} />}
    {section === 'scenarios' && <Scenarios {...{ plan, currency, canEdit }} open={setModal} />}
    {section === 'history' && <History {...{ plan, currency }} />}
    {modal?.kind === 'payment' && <PaymentModal {...modalProps} />}
    {modal?.kind === 'scenario' && <ScenarioModal {...modalProps} />}
    {modal?.kind === 'minimum' && <MinimumModal {...modalProps} />}
    {modal?.kind === 'clear' && <ClearPaymentModal {...modalProps} />}
    {modal && ['delete-scenario', 'delete-payment', 'unlink'].includes(modal.kind) && <ConfirmPlanningChange {...modalProps} modal={modal} />}
  </div>;
}
