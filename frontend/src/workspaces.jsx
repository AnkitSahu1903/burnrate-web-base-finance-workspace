import { ArrowRight, Building2, Check, Plus } from 'lucide-react';
import { planById } from '../../shared/billing.js';
import { workspaceCapacityHref } from './billing.jsx';
import { ErrorBox, PageTitle } from './ui.jsx';
import './workspaces.css';

export function workspaceHref(id, route = 'overview') {
  return `/?${new URLSearchParams({ workspace: id })}#${route}`;
}

export function WorkspaceList({ company, workspaces, billing, isOwner, allowed, addWorkspace, refresh }) {
  const { data, loading, error } = workspaces;
  const { items, pausedItems = [], limit, purchasedLimit, usedSlots, canCreate } = data ?? {};
  const plan = planById(billing?.subscription?.accessPlan);
  const activeItems = items?.length || pausedItems.length ? items : [{ ...company, primary: !company.billingSlot }];
  const canBuyCapacity = billing?.manageable && billing.subscription && !billing.processing;

  return <div className="workspace-directory">
    <PageTitle title="Workspaces" description="Switch between the separate companies or teams you manage.">
      {canCreate && <button type="button" className="button primary" onClick={addWorkspace}><Plus size={17} /> Create workspace</button>}
    </PageTitle>
    {error && <div className="panel directory-error"><ErrorBox>{error}</ErrorBox>
      <button type="button" className="button secondary" onClick={refresh}>Retry</button></div>}
    {loading && !data ? <p className="panel directory-error" role="status">Loading workspaces…</p> : <>
      {data && Boolean(items?.length || pausedItems.length) && <section className="panel directory-capacity" aria-labelledby="workspace-capacity-title">
        <span className="feature-icon green" aria-hidden="true"><Building2 size={21} /></span>
        <div>
          <h2 id="workspace-capacity-title">{plan ? `${plan.name} workspace capacity` : 'Workspace capacity'}</h2>
          <p>{limit ? `${usedSlots} of ${limit} workspace ${limit === 1 ? 'slot' : 'slots'} in use` : 'Workspace access is paused'}</p>
          <small>{!limit ? 'Review the subscription from Payments.' : canCreate ? 'An available slot is ready to use.' :
            purchasedLimit ? 'Manage your capacity from Payments.' : 'Additional workspaces become available after payment clears.'}</small>
        </div>
        {!canCreate && canBuyCapacity && <a className="button secondary" href={workspaceCapacityHref}>Add workspace capacity <ArrowRight size={15} /></a>}
      </section>}
      {!data && isOwner && billing && !billing.subscription && <p className="billing-callout">You can add workspace capacity when you choose a paid package. <a className="text-link" href="/pricing">View plans</a></p>}
      <ul className="directory-grid">
        {[...activeItems.map((item) => ({ ...item, paused: !allowed && item.id === company.id })), ...pausedItems.map((item) => ({ ...item, paused: true }))]
          .map((item) => {
            const current = item.id === company.id;
            const href = (route) => current ? `#${route}` : workspaceHref(item.id, route);
            return <li className="panel directory-card" key={item.id}>
              <div className="directory-card-heading">
                <span className="workspace-icon" aria-hidden="true"><Building2 size={19} /></span>
                <div><h2>{item.name}</h2><p>{item.currency} · {item.timeZone === 'Asia/Kolkata' ? 'India Standard Time' : item.timeZone}</p></div>
              </div>
              <div className="directory-labels">
                {item.primary && <span>Primary</span>}
                {current && <span className="directory-current"><Check size={13} aria-hidden="true" /> Current workspace</span>}
                {item.paused && <span>Access paused</span>}
              </div>
              {!item.paused && <div className="directory-actions">
                <a className="button secondary" href={href('overview')}>{current ? 'Open overview' : 'Switch workspace'} <ArrowRight size={15} /></a>
                <a className="text-link" href={href('settings')}>Settings</a>
                <a className="text-link" href={href('integration')}>Integrations</a>
              </div>}
            </li>;
          })}
      </ul>
    </>}
  </div>;
}
