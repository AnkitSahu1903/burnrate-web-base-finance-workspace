import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { TextInput } from '@astryxdesign/core/TextInput';
import { shiftDay } from '../../shared/planning.js';
import { api, dateLabel, signedMoney, useData } from './api.js';
import { Empty, ErrorBox, Modal } from './ui.jsx';
import { FinanceRequest, FinanceSection, amountValue, postFinance, useFinanceAction } from './finance-ui.jsx';

export function ReminderField({ value, onChange, disabled }) {
  return <label>Email reminder to workspace owner
    <select value={value ?? ''} disabled={disabled} onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}>
      <option value="">No email reminder</option><option value="0">On the due date</option>
      <option value="1">1 day before</option><option value="3">3 days before</option><option value="7">7 days before</option>
    </select>
  </label>;
}

export function PaymentReview({ company, version, canEdit, changed, notice, returnStatus }) {
  const request = useData('/planning/payment-review', version, { keepPreviousData: true });
  const [selected, setSelected] = useState(null);
  const [importing, setImporting] = useState(returnStatus?.startsWith('sheets-') ? 'sheets' : '');
  const [removing, setRemoving] = useState(null);
  const { busy, error, run } = useFinanceAction();
  const { currency } = company;
  const refresh = (message) => { changed(); notice(message); };
  return <>
    <FinanceSection title="Upcoming and overdue" description="Outstanding items in the cash plan over the next 14 days.">
      <FinanceRequest request={request} retry={changed} loadingTitle="Loading scheduled payments…">{({ upcoming, asOf }) =>
        upcoming.length ? <section className="table-scroll"><table aria-label="Upcoming and overdue payments">
          <thead><tr><th>Payment</th><th>Expected</th><th>Status</th><th className="numeric">Amount</th></tr></thead>
          <tbody>{upcoming.map((item) => <tr key={`${item.id}/${item.due}`}><th scope="row">{item.description}</th>
            <td>{dateLabel(item.due)}</td><td>{item.due < asOf ? 'Overdue' : item.due === asOf ? 'Due today' : 'Upcoming'}</td>
            <td className="numeric">{signedMoney(item.type === 'income' ? item.cents : -item.cents, currency)}</td>
          </tr>)}</tbody>
        </table></section> : <Empty title="No upcoming payments" />}
      </FinanceRequest>
    </FinanceSection>
    <FinanceSection title="Payment suggestions" description="Review open invoices, bills and recurring ledger activity before adding them to the cash plan."
      action={canEdit && <Stack direction="horizontal" gap={2} wrap="wrap">
        <Button label="Import CSV" onClick={() => setImporting('csv')} />
        {request.data?.sheets && <Button label="Import from Google Sheets" onClick={() => setImporting('sheets')} />}
      </Stack>}>
      <FinanceRequest request={request} retry={changed} loadingTitle="Loading payment suggestions…">{({ suggestions }) =>
        suggestions.length ? <section className="table-scroll"><table aria-label="Payment suggestions">
          <thead><tr><th>Payment</th><th>Source</th><th>Expected</th><th className="numeric">Amount</th>{canEdit && <th>Actions</th>}</tr></thead>
          <tbody>{suggestions.map((item) => <tr key={item.sourceKey}><th scope="row">{item.description}</th>
            <td>{item.source === 'invoice' ? item.reference : 'Three months of ledger activity'}</td><td>{dateLabel(item.date)}</td>
            <td className="numeric">{signedMoney(item.type === 'income' ? item.cents : -item.cents, currency)}</td>
            {canEdit && <td><Stack direction="horizontal" gap={1} wrap="wrap">
              <Button size="sm" label={`Review ${item.description}`} onClick={() => setSelected(item)} />
              {item.source === 'invoice' && <Button size="sm" label="Remove draft" variant="ghost" onClick={() => setRemoving(item)} />}
            </Stack></td>}
          </tr>)}</tbody>
        </table></section> : <Empty title="No suggestions to review" />}
      </FinanceRequest>
    </FinanceSection>
    {importing === 'csv' && <InvoiceImport {...{ company }} asOf={request.data?.asOf}
      close={() => setImporting('')} complete={(message) => { setImporting(''); refresh(message); }} />}
    {importing === 'sheets' && request.data?.sheets && <SheetsImport sheets={request.data.sheets} {...{ returnStatus }}
      close={() => setImporting('')} onDisconnect={changed}
      complete={(message) => { setImporting(''); refresh(message); }} />}
    {selected && <AcceptPayment item={selected} {...{ currency }} emailAvailable={request.data?.emailAvailable}
      close={() => setSelected(null)} complete={() => { setSelected(null); refresh('Payment added to the cash plan.'); }} />}
    {removing && <Modal title="Remove imported draft" description={removing.description} close={() => { if (!busy) setRemoving(null); }}>
      <Stack gap={2}><ErrorBox>{error}</ErrorBox><Button variant="destructive" label="Remove draft" isLoading={busy} onClick={() => run(async () => {
        await postFinance('/planning/payment-review/remove', { sourceKey: removing.sourceKey });
        setRemoving(null);
        refresh('Imported draft removed.');
      })} /></Stack>
    </Modal>}
  </>;
}

function SheetsImport({ sheets, returnStatus, close, complete, onDisconnect }) {
  const [file, setFile] = useState('');
  const [tab, setTab] = useState('Sheet1');
  const [reconnect, setReconnect] = useState(false);
  const { busy, error, run } = useFinanceAction();
  const connected = sheets.connected && !reconnect;
  const connect = () => run(async () => {
    const { url } = await postFinance('/integrations/google/sheets/start', { fromPayments: true });
    window.location.assign(url);
  });
  const disconnect = () => run(async () => {
    await api('/integrations/google', { method: 'DELETE' });
    setReconnect(true);
    onDisconnect();
  });
  return <Modal title="Import from Google Sheets" description="Read one worksheet and stage its open invoices and bills for review. BurnRate does not write to the sheet."
    close={() => { if (!busy) close(); }}>
    <Stack gap={2}>
      {!connected && returnStatus?.startsWith('sheets-google-') && returnStatus !== 'sheets-google-connected' &&
        <p>Google didn’t grant Sheets access. Start again to connect or use a CSV export.</p>}
      {connected ? <form className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          try {
            const { added, existing } = await postFinance('/planning/payment-review/sheets', { file, tab });
            complete(`${added} added to review. ${existing} already imported.`);
          } catch (failure) {
            if (failure.code === 'GOOGLE_RECONNECT') setReconnect(true);
            throw failure;
          }
        });
      }}>
        <p>Use the CSV template’s columns in A–F. Put the headings in the first row and include up to 200 open items.</p>
        <TextInput containerClassName="finance-text-input" label="Google Sheets link or file ID" value={file} onChange={setFile} isDisabled={busy} />
        <TextInput containerClassName="finance-text-input" label="Worksheet tab name" value={tab} onChange={setTab} isDisabled={busy} />
        <Stack direction="horizontal" gap={2} wrap="wrap">
          <Button label="Import for review" variant="primary" type="submit" isDisabled={!file.trim() || !tab.trim()} isLoading={busy} />
          <Button label="Disconnect Google Workspace" variant="ghost" isDisabled={busy} onClick={disconnect} />
        </Stack>
      </form> : <Button label="Connect Google Sheets" variant="primary" isLoading={busy} onClick={connect} />}
      <ErrorBox>{error}</ErrorBox>
    </Stack>
  </Modal>;
}

function InvoiceImport({ company, asOf, close, complete }) {
  const [file, setFile] = useState(null);
  const { busy, error, run } = useFinanceAction();
  const today = asOf ?? new Date().toISOString().slice(0, 10);
  const sample = ['reference,description,due_date,amount,type,currency',
    `INV-1048,Website project instalment,${shiftDay(today, 10)},24500,income,${company.currency}`,
    `BILL-207,Equipment supplier,${shiftDay(today, 18)},6500,expense,${company.currency}`].join('\n');
  const importCsv = async (csv) => {
    const { added, existing } = await postFinance('/planning/payment-review/import', { csv });
    complete(`${added} added to review. ${existing} already imported.`);
  };
  return <Modal title="Import invoices and bills" description="Export your open items from a spreadsheet or accounting app using the template columns. Each valid row goes to Payment suggestions."
    close={() => { if (!busy) close(); }}>
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      void run(async () => {
        if (!file || file.size > 150_000) throw new Error('Choose a CSV file up to 150 KB.');
        await importCsv(await file.text());
      });
    }}>
      <a className="text-link" download="burnrate-open-payments.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(sample)}`}>Download CSV template</a>
      <label>Open payments CSV<input type="file" required accept=".csv,text/csv" disabled={busy} onChange={(event) => setFile(event.target.files[0])} /></label>
      <p>Use a unique reference, an ISO date (YYYY-MM-DD), a positive amount and a type of income or expense.</p>
      <ErrorBox>{error}</ErrorBox>
      <Stack direction="horizontal" gap={2} wrap="wrap">
        <Button label="Import for review" variant="primary" type="submit" isLoading={busy} />
        {company.demo && <Button label="Load sample invoices" isDisabled={busy} onClick={() => run(() => importCsv(sample))} />}
      </Stack>
    </form>
  </Modal>;
}

function AcceptPayment({ item, currency, emailAvailable, close, complete }) {
  const [date, setDate] = useState(item.date);
  const [amount, setAmount] = useState(amountValue(item.cents));
  const [reminderDays, setReminderDays] = useState(null);
  const { busy, error, run } = useFinanceAction();
  return <Modal title="Review scheduled payment" description={item.description} close={() => { if (!busy) close(); }}>
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      void run(async () => {
        await postFinance('/planning/payment-review/accept', { sourceKey: item.sourceKey, amount, date, reminderDays });
        complete();
      });
    }}>
      <p>{item.type === 'expense' ? 'Cash out' : 'Cash in'} · {item.repeat === 'monthly' ? 'Repeats monthly' : 'One time'}</p>
      <label>Expected date<input type="date" value={date} required disabled={busy} onChange={(event) => setDate(event.target.value)} /></label>
      <label>Amount ({currency})<input type="number" value={amount} min="0.01" step="0.01" required disabled={busy} onChange={(event) => setAmount(event.target.value)} /></label>
      <ReminderField value={reminderDays} onChange={setReminderDays} disabled={busy || !emailAvailable} />
      {!emailAvailable && <p>Email reminders require configured email delivery. Due items still appear in the cash plan.</p>}
      <ErrorBox>{error}</ErrorBox>
      <Button label="Add to cash plan" type="submit" variant="primary" isLoading={busy} />
    </form>
  </Modal>;
}
