import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { categoryOptions } from '../../shared/transaction-category.js';
import { api, dateLabel, money, useData } from './api.js';
import { Empty, ErrorBox, Modal } from './ui.jsx';
import { FinanceRequest, FinanceSection, SpendingChanges, entryLink, ledgerLink, postFinance, useFinanceAction } from './finance-ui.jsx';

export function TransactionInbox({ company, version, canEdit, retry }) {
  const request = useData('/finance/inbox', version, { keepPreviousData: true });
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState('');
  const { currency } = company;
  const complete = (message) => { setModal(null); setNotice(message); retry(); };
  return <>
    {notice && <p role="status">{notice}</p>}
    <FinanceRequest request={request} retry={retry} loadingTitle="Loading transaction inbox…">{(data) => <Stack gap={4}>
      <FinanceSection title="Merchant and category suggestions" description="Save a correction once and use it when similar bank descriptions appear in a future import.">
        {data.merchants.length ? <section className="table-scroll"><table aria-label="Recent merchant descriptions">
          <thead><tr><th>Bank description</th><th>Recorded category</th><th>Learned suggestion</th>{canEdit && <th>Action</th>}</tr></thead>
          <tbody>{data.merchants.map((item) => <tr key={item.id}><th scope="row"><a className="text-link" href={entryLink(item.id)}>{item.description}</a></th>
            <td>{item.category}</td><td>{item.hint ? `${item.hint.merchant} · ${item.hint.category}` : '—'}</td>
            {canEdit && <td><Button size="sm" label={item.hint ? 'Edit suggestion' : 'Teach BurnRate'} onClick={() => setModal({ kind: 'merchant', item })} /></td>}
          </tr>)}</tbody>
        </table></section> : <Empty title="No merchants to review yet" />}
      </FinanceSection>
      <FinanceSection title="Spending changes" description={`Operating expenses through day ${data.spending.day} of both months. Open a total to see its transactions.`}>
        <SpendingChanges spending={data.spending} asOf={data.asOf} currency={currency} />
      </FinanceSection>
      <FinanceSection title="Recurring charges" description="Charges with the same description and category in each of the last three completed months.">
        {data.recurring.length ? <section className="table-scroll"><table aria-label="Recurring charges">
          <thead><tr><th>Charge</th><th>Category</th><th>Latest charge</th><th className="numeric">Monthly average</th></tr></thead>
          <tbody>{data.recurring.map((item) => <tr key={`${item.description}/${item.category}`}><th scope="row">
            <a className="text-link" href={ledgerLink({ q: item.description, category: item.category, type: 'expense', from: item.first, to: item.last })}>{item.description}</a>
          </th><td>{item.category}</td><td>{dateLabel(item.last)}</td><td className="numeric">{money(Math.round(item.total / 3), currency)}</td></tr>)}</tbody>
        </table></section> : <Empty title="No three-month patterns yet" />}
      </FinanceSection>
      <FinanceSection title="UPI and gateway settlements" description="Match a bank deposit to recorded receipts from the same payment provider. Matches leave ledger totals unchanged.">
        {data.deposits.length || data.matches.length ? <section className="table-scroll"><table aria-label="Gateway and UPI settlements">
          <thead><tr><th>Deposit</th><th>Status</th><th className="numeric">Deposit amount</th><th>Action</th></tr></thead>
          <tbody>
            {data.deposits.map((item) => <tr key={item.id}><th scope="row"><a className="text-link" href={entryLink(item.id)}>{item.description}</a></th>
              <td>Unmatched</td><td className="numeric">{money(item.cents, currency)}</td>
              <td><Button size="sm" label="Review receipts" onClick={() => setModal({ kind: 'settlement', item })} /></td></tr>)}
            {data.matches.map((item) => <tr key={item.id}><th scope="row">{item.deposit ? <a className="text-link" href={entryLink(item.deposit.id)}>{item.deposit.description}</a> : 'Deposit removed'}</th>
              <td>{item.stale ? 'Ledger changed' : 'Matched'} · {item.credits.length} receipts</td>
              <td className="numeric">{item.deposit ? money(item.deposit.cents, currency) : '—'}</td>
              <td><Button size="sm" label="View match" onClick={() => setModal({ kind: 'matched', item })} /></td></tr>)}
          </tbody>
        </table></section> : <Empty title="No settlement deposits to review">
          Imported credits with a UPI or payment-gateway settlement description appear here.
        </Empty>}
      </FinanceSection>
    </Stack>}</FinanceRequest>
    {modal?.kind === 'merchant' && <MerchantModal company={company} item={modal.item} close={() => setModal(null)} complete={complete} />}
    {modal?.kind === 'settlement' && <SettlementModal item={modal.item} {...{ currency, canEdit, complete }} close={() => setModal(null)} />}
    {modal?.kind === 'matched' && <MatchedModal item={modal.item} {...{ currency, canEdit, complete }} close={() => setModal(null)} />}
  </>;
}

function MerchantModal({ company, item, close, complete }) {
  const [merchant, setMerchant] = useState(item.hint?.merchant ?? item.description.slice(0, 80));
  const options = categoryOptions(company, item.type);
  const suggested = item.hint?.category ?? item.category;
  const [category, setCategory] = useState(options.includes(suggested) ? suggested : options[0]);
  const { busy, error, run } = useFinanceAction();
  return <Modal title="Teach BurnRate a merchant" description={item.description} close={() => { if (!busy) close(); }}>
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      void run(async () => {
        await api(`/finance/merchants/${item.id}`, { method: 'PUT', body: { merchant, category } });
        complete('Saved for future bank imports.');
      });
    }}>
      <TextInput containerClassName="finance-text-input" label="Merchant name" value={merchant} onChange={(value) => setMerchant(value.slice(0, 80))} isDisabled={busy} />
      <label>Suggested category<select value={category} onChange={(event) => setCategory(event.target.value)} disabled={busy}>
        {options.map((option) => <option key={option}>{option}</option>)}
      </select></label>
      <ErrorBox>{error}</ErrorBox>
      <Button label="Save suggestion" type="submit" variant="primary" isDisabled={!merchant.trim()} isLoading={busy} />
    </form>
  </Modal>;
}

function SettlementModal({ item, currency, canEdit, complete, close }) {
  const [version, setVersion] = useState(0);
  const request = useData(`/finance/settlements/${item.id}`, version);
  const [selected, setSelected] = useState([]);
  const [fees, setFees] = useState('0');
  const { busy, error, run } = useFinanceAction();
  const total = request.data?.candidates.filter(({ id }) => selected.includes(id)).reduce((sum, entry) => sum + entry.cents, 0) ?? 0;
  const remainder = total - Math.round(Number(fees) * 100) - item.cents;
  return <Modal title="Review underlying receipts" description={`${item.description} · ${money(item.cents, currency)}`} close={() => { if (!busy) close(); }}>
    <FinanceRequest request={request} retry={() => setVersion(version + 1)} loadingTitle="Looking for nearby receipts…">{({ candidates }) =>
      candidates.length ? <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await postFinance(`/finance/settlements/${item.id}`, { entries: selected, fees });
          complete('Settlement match saved.');
        });
      }}>
        <fieldset className="form-stack"><legend>Receipts from the same provider</legend>
          {candidates.map((entry) => <label className="checkbox-label" key={entry.id}>
            {canEdit && <input type="checkbox" checked={selected.includes(entry.id)} disabled={busy}
              onChange={(event) => setSelected(event.target.checked ? [...selected, entry.id] : selected.filter((id) => id !== entry.id))} />}
            <a className="text-link" href={entryLink(entry.id)}>{entry.description}</a> · {dateLabel(entry.date)} · {money(entry.cents, currency)}
          </label>)}
        </fieldset>
        {canEdit && <>
          <label>Fees withheld ({currency})<input type="number" min="0" step="0.01" value={fees} required disabled={busy}
            onChange={(event) => setFees(event.target.value)} /></label>
          <p aria-live="polite">Selected {money(total, currency)} · {remainder === 0 ? 'Matches the deposit' : `${money(Math.abs(remainder), currency)} difference`}</p>
          <ErrorBox>{error}</ErrorBox>
          <Button label="Confirm settlement match" type="submit" variant="primary" isDisabled={!selected.length || remainder !== 0} isLoading={busy} />
        </>}
      </form> : <Empty title="No matching receipt candidates">
        Record the individual UPI or gateway receipts with their provider in the description, then review the deposit again.
      </Empty>}
    </FinanceRequest>
  </Modal>;
}

function MatchedModal({ item, currency, canEdit, complete, close }) {
  const { busy, error, run } = useFinanceAction();
  return <Modal title="Settlement match" description={item.deposit?.description ?? 'The deposit was removed'} close={() => { if (!busy) close(); }}>
    <Stack gap={2}>
      {item.stale && <p>The linked ledger data changed. Review the receipts or unlink this match.</p>}
      <ul>{item.credits.map((entry) => <li key={entry.id}><a className="text-link" href={entryLink(entry.id)}>{entry.description}</a> · {money(entry.cents, currency)}</li>)}</ul>
      <p>Fees withheld · {money(item.fees, currency)}</p>
      <ErrorBox>{error}</ErrorBox>
      {canEdit && <Button size="sm" variant="destructive" label="Unlink settlement" isLoading={busy} onClick={() => run(async () => {
        await api(`/finance/settlements/${item.id}`, { method: 'DELETE' });
        complete('Settlement match removed.');
      })} />}
    </Stack>
  </Modal>;
}
