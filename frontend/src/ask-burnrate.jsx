import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { dateLabel, money, signedMoney } from './api.js';
import { MetricSummary } from './MetricSummary.jsx';
import { Empty, ErrorBox } from './ui.jsx';
import { Assumptions, FinanceSection, SpendingChanges, dayLabel, entryLink, ledgerLink, postFinance, useFinanceAction } from './finance-ui.jsx';

const prompts = ['Why did cash fall?', 'Where did spending change?', 'What can I defer to stay above my buffer?'];

export function AskBurnRate({ currency }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState(null);
  const { busy, error, run } = useFinanceAction();
  const ask = (value) => {
    setQuestion(value);
    setAnswer(null);
    return run(async () => setAnswer(await postFinance('/planning/ask', { question: value })));
  };
  return <FinanceSection title="Ask BurnRate" description="Ask about cash movement, spending changes or upcoming payments. Answers use this workspace’s ledger and cash plan.">
    <Stack direction="horizontal" gap={2} wrap="wrap">
      {prompts.map((prompt) => <Button label={prompt} key={prompt} size="sm" isDisabled={busy} onClick={() => ask(prompt)} />)}
    </Stack>
    <form onSubmit={(event) => { event.preventDefault(); void ask(question); }}>
      <Stack gap={2} hAlign="start">
        <TextInput containerClassName="finance-text-input" label="Your question" value={question} onChange={(value) => setQuestion(value.slice(0, 250))}
          isDisabled={busy} placeholder="Why is cash down this month?" width="100%" />
        <Button label="Ask" type="submit" variant="primary" isDisabled={!question.trim()} isLoading={busy} />
      </Stack>
    </form>
    <ErrorBox>{error}</ErrorBox>
    {answer && <section aria-live="polite"><Stack gap={3}>
      {answer.kind === 'unsupported' && <Empty title="Try a question about cash, spending or payment timing">
        Choose one of the questions above to see what BurnRate can explain.
      </Empty>}
      {answer.kind === 'cash' && <CashAnswer {...{ answer, currency }} />}
      {answer.kind === 'spending' && <SpendingChanges spending={answer} asOf={answer.asOf} currency={currency} />}
      {answer.kind === 'defer' && <DeferralAnswer {...{ answer, currency }} />}
      <Assumptions notes={answer.notes} />
    </Stack></section>}
  </FinanceSection>;
}

function CashAnswer({ answer, currency }) {
  const { income, expense, asOf, from, evidence, count } = answer;
  if (!count) return <Empty title="No recorded cash movement in the last 30 days" />;
  const net = income - expense;
  return <>
    <p>{`The ledger records ${net < 0 ? 'a net cash outflow' : net > 0 ? 'a net cash inflow' : 'no net cash movement'} from ${dateLabel(from)} to ${dateLabel(asOf)}.`}</p>
    <MetricSummary label="Recorded cash movement" items={[
      { label: 'Credits', value: money(income, currency), href: ledgerLink({ type: 'income', from, to: asOf }) },
      { label: 'Debits', value: money(expense, currency), href: ledgerLink({ type: 'expense', from, to: asOf }) },
      { label: 'Net movement', value: signedMoney(net, currency), flow: Math.sign(net) },
    ]} />
    <section className="table-scroll"><table aria-label="Largest recorded movements">
      <thead><tr><th>Largest recorded transactions</th><th>Date</th><th className="numeric">Amount</th></tr></thead>
      <tbody>{evidence.map((item) => <tr key={item.id}><th scope="row"><a className="text-link" href={entryLink(item.id)}>{item.description}</a></th>
        <td>{dateLabel(item.date)}</td><td className="numeric">{signedMoney(item.type === 'income' ? item.cents : -item.cents, currency)}</td>
      </tr>)}</tbody>
    </table></section>
  </>;
}

function DeferralAnswer({ answer, currency }) {
  return <>
    <p>{`The current plan’s lowest balance is ${money(answer.lowest, currency)} against your ${money(answer.minimum, currency)} minimum.`}</p>
    {answer.options.length ? <section className="table-scroll"><table aria-label="Payment deferral options">
      <thead><tr><th>Payment</th><th>Test date</th><th className="numeric">Lowest balance</th><th>First below minimum</th></tr></thead>
      <tbody>{answer.options.map((item) => <tr key={`${item.id}/${item.due}`}><th scope="row">
        <a className="text-link" href="#runway=payments">{item.description}</a><small className="table-note">{money(item.cents, currency)} · due {dateLabel(item.due)}</small>
      </th><td>{dateLabel(item.date)}</td><td className="numeric">{money(item.lowest, currency)}
        <small className="table-note">{signedMoney(item.improvement, currency)} vs current</small></td>
        <td>{dayLabel(item.firstBelow)}</td></tr>)}</tbody>
    </table></section> : <Empty title={answer.candidatesChecked ? 'No single 14-day deferral improved the lowest balance' : 'No outgoing payments scheduled in the next 30 days'} />}
    <Button label="Open scheduled payments" href="#runway=payments" />
  </>;
}
