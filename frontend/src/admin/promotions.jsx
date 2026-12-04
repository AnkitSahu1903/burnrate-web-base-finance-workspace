import { useState } from 'react';
import { Tag, TicketPercent } from 'lucide-react';
import { api } from '../api.js';
import { ErrorBox, PageTitle } from '../ui.jsx';
import { adminPath, cash, date, number, PageBody, Panel, State, Table, titleCase, useAdminPage } from './common.jsx';

const planIds = ['starter', 'growth', 'team'];
const cycleIds = ['monthly', 'yearly'];
const integer = (form, key) => form.get(key) ? Number(form.get(key)) : null;
const paise = (form, key) => form.get(key) ? Math.round(Number(form.get(key)) * 100) : null;
const iso = (form, key) => form.get(key) ? new Date(form.get(key)).toISOString() : null;

export function Promotions() {
  const page = useAdminPage('/admin/promotions');
  const [filter, setFilter] = useState('');
  return <>
    <PageTitle title="Promotions" description="Manage checkout discount codes and track what customers redeem.">
      <a className="button primary" href={adminPath('promotions/new')}><Tag size={16} />Create promotion</a>
    </PageTitle>
    <PageBody page={page}>{(data) => {
      const items = data.items.filter(({ code, name }) => `${code} ${name ?? ''}`.includes(filter.trim().toUpperCase()) || name?.toUpperCase().includes(filter.trim().toUpperCase()));
      return <Panel title="Promo codes" subtitle={data.mode === 'disabled' ? 'Local checkout rules' : `${titleCase(data.mode)} billing`} action={
        <label className="ops-search"><span className="sr-only">Filter by code</span><input value={filter} placeholder="Filter by code" onChange={(event) => setFilter(event.target.value)} /></label>}>
        <Table headers={['Code', 'Discount', 'Status', 'Available dates', 'Redemptions', 'Total discount', 'Paid revenue', 'Action']} empty="No promo codes match.">{items.map((item) =>
          <tr key={item._id}><td><strong className="ops-code">{item.code}</strong>{item.name && <small>{item.name}</small>}<small>{item.plans.length ? item.plans.map(titleCase).join(', ') : 'All plans'}{item.cycles.length ? ` · ${item.cycles.map(titleCase).join(', ')}` : ''}</small></td>
            <td>{item.percent ? `${item.percent}%` : cash(item.amountPaise)}</td><td><State value={item.state} /></td>
            <td>{item.startsAt ? date(item.startsAt) : 'Any start'}<small>{item.endsAt ? `Until ${date(item.endsAt)}` : 'No expiry'}</small></td>
            <td>{number(item.usage?.redeemed ?? 0)}{item.totalLimit ? ` / ${item.totalLimit}` : ''}<small>{number(item.usage?.pending ?? 0)} pending</small></td><td>{cash(item.usage?.discountPaise)}</td><td>{cash(item.usage?.revenuePaise)}</td>
            <td><div className="ops-row-actions">{!['archived', 'expired'].includes(item.state) && <button type="button" className="button secondary" onClick={() => page.setAction({
              title: item.status === 'active' ? 'Pause promotion' : 'Activate promotion',
              description: item.status === 'active' ? `${item.code} stops applying to new orders. Existing orders keep their quoted terms.` : `${item.code} can be used once the campaign start date is reached.`,
              path: `/admin/promotions/${item._id}/state`, body: { status: item.status === 'active' ? 'paused' : 'active' },
            })}>{item.status === 'active' ? 'Pause' : 'Activate'}</button>}
              {['draft', 'paused'].includes(item.status) && <a className="button secondary" href={adminPath(`promotions/${item._id}`)}>Edit</a>}
              {item.state !== 'archived' && <button className="button secondary" type="button" onClick={() => page.setAction({ title: 'Archive promotion',
                description: item.code, path: `/admin/promotions/${item._id}/state`, body: { status: 'archived' } })}>Archive</button>}
            </div></td></tr>)}</Table>
      </Panel>;
    }}</PageBody>
  </>;
}

export function NewPromotion({ id }) {
  const page = useAdminPage(id ? `/admin/promotions/${id}` : null);
  return id ? <PageBody page={page}>{(item) => <PromoForm item={item} />}</PageBody> : <PromoForm />;
}
function PromoForm({ item }) {
  const [kind, setKind] = useState(item?.amountPaise ? 'fixed' : 'percent');
  const [discount, setDiscount] = useState(item?.amountPaise ? item.amountPaise / 100 : item?.percent ?? '');
  const [maximum, setMaximum] = useState(item?.maximumPaise ? item.maximumPaise / 100 : '');
  const [plan, setPlan] = useState('starter');
  const [cycle, setCycle] = useState('monthly');
  const [quote, setQuote] = useState(null);
  const [pricing, setPricing] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [quoteError, setQuoteError] = useState('');
  const rule = () => kind === 'percent' ? { percent: Number(discount) } : { amountPaise: Math.round(Number(discount) * 100) };
  async function preview() {
    setPricing(true);
    setQuoteError('');
    try {
      const result = await api('/admin/promotions/quote', { method: 'POST', body: { ...rule(), maximumPaise: maximum ? Math.round(Number(maximum) * 100) : null, selection: { plan, cycle } } });
      setQuote(result);
    } catch (failure) {
      setQuote(null);
      setQuoteError(failure.message);
    } finally {
      setPricing(false);
    }
  }
  async function save(event) {
    event.preventDefault();
    setWorking(true);
    setError('');
    try {
      const form = new FormData(event.currentTarget);
      await api(item ? `/admin/promotions/${item._id}/edit` : '/admin/promotions', { method: 'POST', body: {
        code: form.get('code'), name: form.get('name'), description: form.get('description'), eligibility: form.get('eligibility'),
        organization: form.get('customer'), maximumPaise: paise(form, 'maximum'), ...rule(), startsAt: iso(form, 'startsAt'), endsAt: iso(form, 'endsAt'),
        plans: form.getAll('plan'), cycles: form.getAll('cycle'), minimumPaise: paise(form, 'minimum'),
        totalLimit: integer(form, 'total'), organizationLimit: integer(form, 'organization'), reason: form.get('reason'),
      } });
      window.location.hash = 'promotions';
    } catch (failure) {
      setError(failure.message);
    } finally {
      setWorking(false);
    }
  }
  const resetQuote = () => { setQuote(null); setQuoteError(''); };
  const asLocal = (value) => value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '';
  return <>
    <a className="ops-back" href={adminPath('promotions')}>Promotions</a>
    <PageTitle title={item ? `Edit ${item.code}` : 'Create promotion'} description="Set the discount, campaign dates, and customer eligibility." />
    <div className="ops-detail-grid">
      <Panel title="Campaign details"><form id="promo-form" className="ops-form ops-panel-form" onSubmit={save}>
        <label>Promo code<input name="code" placeholder="Leave blank to generate a code" maxLength={32} defaultValue={item?.code} readOnly={Boolean(item)} /></label>
        <label>Campaign name<input name="name" maxLength={100} defaultValue={item?.name} /></label>
        <label>Description<textarea name="description" rows={2} maxLength={400} defaultValue={item?.description} /></label>
        <div className="ops-form-grid"><label>Discount type<select value={kind} onChange={(event) => { setKind(event.target.value); setDiscount(''); resetQuote(); }}><option value="percent">Percentage</option><option value="fixed">Fixed amount</option></select></label>
          <label>{kind === 'percent' ? 'Discount (%)' : 'Discount amount (₹)'}<input type="number" value={discount} onChange={(event) => { setDiscount(event.target.value); resetQuote(); }} step=".01" min=".01" max={kind === 'percent' ? '99.99' : undefined} required /></label></div>
        <div className="ops-form-grid"><label>Starts at<input type="datetime-local" name="startsAt" defaultValue={asLocal(item?.startsAt)} /></label><label>Ends at<input type="datetime-local" name="endsAt" defaultValue={asLocal(item?.endsAt)} /></label></div>
        <fieldset><legend>Eligible plans <small>All if none selected</small></legend><div className="ops-checkboxes">{planIds.map((id) => <label key={id}><input name="plan" type="checkbox" value={id} defaultChecked={item?.plans.includes(id)} />{titleCase(id)}</label>)}</div></fieldset>
        <fieldset><legend>Eligible billing periods <small>All if none selected</small></legend><div className="ops-checkboxes">{cycleIds.map((id) => <label key={id}><input name="cycle" type="checkbox" value={id} defaultChecked={item?.cycles.includes(id)} />{titleCase(id)}</label>)}</div></fieldset>
        <div className="ops-form-grid three"><label>Minimum subtotal (₹)<input name="minimum" defaultValue={item?.minimumPaise ? item.minimumPaise / 100 : undefined} type="number" min=".01" step=".01" /></label><label>Total limit<input name="total" defaultValue={item?.totalLimit} type="number" min="1" step="1" /></label>
          <label>Per-organization limit<input name="organization" defaultValue={item?.organizationLimit} type="number" min="1" step="1" /></label></div>
        <div className="ops-form-grid"><label>Customer eligibility<select name="eligibility" defaultValue={item?.eligibility ?? 'all'}>
          <option value="all">All customers</option><option value="new">Customers without a paid term</option><option value="existing">Customers with a paid term</option></select></label>
          <label>Billing organization ID<input name="customer" defaultValue={item?.organization} maxLength={24} placeholder="Optional" /></label></div>
        <label>Maximum discount (₹)<input name="maximum" type="number" min=".01" step=".01" value={maximum}
          onChange={(event) => { setMaximum(event.target.value); resetQuote(); }} /></label>
        <label>Reason<textarea name="reason" placeholder="Add context for the audit log" rows={2} minLength={4} maxLength={480} required /></label>
        {error && <ErrorBox>{error}</ErrorBox>}
        <div className="ops-form-actions"><a className="button secondary" href={adminPath('promotions')}>Cancel</a><button className="button primary" disabled={working} type="submit">{working ? 'Saving…' : item ? 'Save changes' : 'Save draft'}</button></div>
      </form></Panel>
      <Panel title="Checkout preview" subtitle="Estimate one seat in one workspace." className="ops-quote-panel">
        <div className="ops-form ops-panel-form">
          <div className="ops-form-grid"><label>Plan<select value={plan} onChange={(event) => { setPlan(event.target.value); resetQuote(); }}>{planIds.map((id) => <option value={id} key={id}>{titleCase(id)}</option>)}</select></label>
            <label>Period<select value={cycle} onChange={(event) => { setCycle(event.target.value); resetQuote(); }}>{cycleIds.map((id) => <option value={id} key={id}>{titleCase(id)}</option>)}</select></label></div>
          <button type="button" className="button secondary" disabled={!discount || pricing} onClick={preview}><TicketPercent size={16} />{pricing ? 'Calculating…' : 'Preview quote'}</button>
          {quoteError && <ErrorBox>{quoteError}</ErrorBox>}
          {quote && <dl className="ops-details quote"><dt>Subtotal</dt><dd>{cash(quote.subtotal)}</dd><dt>Discount</dt><dd>−{cash(quote.discount)}</dd><dt>GST</dt><dd>{cash(quote.tax)}</dd><dt>Total payable</dt><dd><strong>{cash(quote.total)}</strong></dd></dl>}
        </div>
      </Panel>
    </div>
  </>;
}
