import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { decisionNames } from '../../shared/cash-decisions.js';
import { dateLabel, money, signedMoney } from './api.js';
import { MetricSummary } from './MetricSummary.jsx';
import { Empty, ErrorBox, Modal } from './ui.jsx';
import { Assumptions, FinanceSection, amountValue, dayLabel, postFinance, useFinanceAction } from './finance-ui.jsx';

const templates = Object.entries(decisionNames);

export function GuidedDecisions({ plan, currency, canEdit, changed, notice }) {
  const [template, setTemplate] = useState('');
  return <>
    <FinanceSection title="Test a cash decision" description="Compare a hire, purchase or change in payment timing against your current cash plan.">
      <Stack direction="horizontal" gap={2} wrap="wrap">
        {templates.map(([key, label]) => <Button key={key} label={label} onClick={() => setTemplate(key)} />)}
      </Stack>
    </FinanceSection>
    {template && <DecisionModal {...{ template, plan, currency, canEdit }} close={() => setTemplate('')}
      saved={(scenario) => {
        setTemplate('');
        changed();
        window.location.hash = `runway=scenarios/${scenario.id}`;
        notice('Decision saved under Saved scenarios.');
      }} />}
  </>;
}

function DecisionModal({ template, plan, currency, canEdit, close, saved }) {
  const [input, setInput] = useState({ name: decisionNames[template], date: plan.asOf, amount: '', delay: '30', target: '' });
  const [preview, setPreview] = useState(null);
  const { busy, error, run } = useFinanceAction();
  const scheduled = template === 'late' || template === 'cut';
  const options = scheduled ? plan.forecast.weeks.flatMap(({ items }) => items)
    .filter(({ type }) => type === (template === 'late' ? 'income' : 'expense')) : [];
  const [payment, occurrence] = input.target.split('/');
  const original = options.find(({ id, due }) => id === payment && due === occurrence);
  const update = (key, value) => {
    setInput((previous) => ({ ...previous, [key]: value }));
    setPreview(null);
  };
  const data = { ...input, template, payment, occurrence };
  const submit = (event) => {
    event.preventDefault();
    void run(async () => setPreview(await postFinance('/planning/decisions/preview', data)));
  };
  return <Modal title={decisionNames[template]} description="Preview the cash impact before saving this scenario."
    close={() => { if (!busy) close(); }}>
    <form onSubmit={submit} className="form-stack">
      <TextInput containerClassName="finance-text-input" label="Decision name" value={input.name} onChange={(value) => update('name', value.slice(0, 70))} isDisabled={busy} />
      {scheduled ? options.length ? <label>Scheduled {template === 'late' ? 'receipt' : 'expense'}
        <select required value={input.target} disabled={busy} onChange={(event) => update('target', event.target.value)}>
          <option value="">Choose a payment</option>
          {options.map((item) => <option key={`${item.id}/${item.due}`} value={`${item.id}/${item.due}`}>
            {item.description} · {dateLabel(item.due)} · {money(item.cents, currency)}
          </option>)}
        </select></label> : <Empty title="No matching scheduled payments"><a className="text-link" href="#runway=payments">Open scheduled payments</a></Empty>
        : <label>{template === 'hire' ? 'Start date' : 'Purchase date'}
          <input type="date" required value={input.date} min={plan.asOf} max={plan.through} disabled={busy} onChange={(event) => update('date', event.target.value)} />
        </label>}
      {template === 'late' ? <label>Days late<input type="number" required min="1" max="90" value={input.delay} disabled={busy}
        onChange={(event) => update('delay', event.target.value)} /></label> :
        <label>{template === 'hire' ? 'Monthly cost' : template === 'cut' ? 'New expense amount (0 to skip)' : 'Purchase amount'} ({currency})
          <input type="number" required step="0.01" min={template === 'cut' ? '0' : '0.01'} value={input.amount}
            max={template === 'cut' && original ? amountValue(original.cents - 1) : undefined} disabled={busy}
            onChange={(event) => update('amount', event.target.value)} />
        </label>}
      <ErrorBox>{error}</ErrorBox>
      {preview && <section aria-live="polite"><Stack gap={2}>
        <MetricSummary label="Decision impact" items={[
          { label: 'Lowest projected cash', value: money(preview.forecast.lowest, currency),
            hint: `${signedMoney(preview.forecast.lowest - preview.baseline.lowest, currency)} vs current plan` },
          { label: 'First below minimum', value: dayLabel(preview.forecast.firstBelow), hint: `${money(preview.minimum, currency)} minimum cash` },
        ]} />
        <Assumptions notes={preview.notes} />
      </Stack></section>}
      <Stack direction="horizontal" gap={2} wrap="wrap">
        <Button type="submit" label={preview ? 'Refresh preview' : 'Preview impact'} variant={preview ? 'secondary' : 'primary'}
          isDisabled={scheduled && !options.length} isLoading={busy} />
        {preview && canEdit && <Button label="Save decision" variant="primary" isDisabled={busy}
          onClick={() => run(async () => saved(await postFinance('/planning/decisions', data)))} />}
      </Stack>
    </form>
  </Modal>;
}

export function ShareDecision({ scenario, plan, currency, notice }) {
  const { error, busy, run } = useFinanceAction();
  const share = async () => {
    const cash = (value) => money(value, currency);
    const details = scenario.changes.map((change) => {
      if (change.action === 'add') return `${change.description}: ${cash(change.cents)} ${change.type === 'expense' ? 'out' : 'in'}, ${change.repeat}, from ${dateLabel(change.date)}`;
      const item = plan.payments.find(({ id }) => id === change.payment);
      return `${item?.description ?? 'Scheduled payment'}: ${dateLabel(change.occurrence)}${change.action === 'omit' ? ' skipped' : ` moved to ${dateLabel(change.date)}`}`;
    });
    const link = new URL(window.location.href);
    link.hash = `runway=scenarios/${scenario.id}`;
    const summary = [
      `BurnRate decision: ${scenario.name}`, `Forecast dated ${dateLabel(plan.asOf)}. Cash at start: ${cash(plan.cash.balance)}.`,
      `Lowest cash: ${cash(scenario.forecast.lowest)} (current plan: ${cash(plan.forecast.lowest)}).`,
      `Minimum: ${cash(plan.minimum)}. First below minimum: ${dayLabel(scenario.forecast.firstBelow)}.`,
      ...details, 'The forecast includes scheduled cash activity. Unscheduled items can change the result.',
      `Workspace link (sign-in required): ${link.href}`,
    ].join('\n');
    await navigator.clipboard.writeText(summary);
    notice('Decision summary and workspace link copied.');
  };
  return <Stack gap={1}>
    <Button size="sm" label="Copy decision summary" isLoading={busy} onClick={() => run(share)} />
    <ErrorBox>{error}</ErrorBox>
  </Stack>;
}
