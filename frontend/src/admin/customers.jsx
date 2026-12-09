import { useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Building2, LockKeyhole, Search, StickyNote } from 'lucide-react';
import { api } from '../api.js';
import { ErrorBox, PageTitle } from '../ui.jsx';
import { adminPath, date, DirectoryLink, number, PageBody, Pagination, Panel, State, Table, time, titleCase, useAdminPage } from './common.jsx';

function resend(page, id, type) {
  page.setAction({ path: `/admin/email/${type}/${id}/resend`, title: 'Resend email',
    description: 'Send a new verification or invitation email to this recipient.', confirm: 'Resend email' });
}

export function Directory({ staff, view }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(1);
  const users = view === 'users';
  const organizations = view === 'organizations';
  const page = useAdminPage(`/admin/directory?${new URLSearchParams({ q: query, page: index, ...((users || organizations) && { view }) })}`);
  const canSupport = staff.permissions.includes('support');
  const memberAction = (id, status, label, description) => page.setAction({
    path: `/admin/users/${id}/access`, title: label, description, body: { status }, confirm: label, danger: status === 'suspend',
  });
  return <>
    <PageTitle title="Users & workspaces" description="Find a customer, check their plan, or resolve an access issue." />
    <TabList aria-label="Directory view" value={users || organizations ? view : 'workspaces'} onChange={() => {}} hasDivider>
      <Tab value="workspaces" label="All workspaces" href={adminPath('customers')} />
      <Tab value="organizations" label="Organizations" href={adminPath('customers?view=organizations')} />
      <Tab value="users" label="Verified users" href={adminPath('customers?view=users')} />
    </TabList>
    <PageBody page={page}>{(data) => <>
      <Panel title={users ? 'Verified users' : organizations ? 'Organizations' : 'Workspace directory'} subtitle={`${number(data.total)} matching ${users ? 'users' : organizations ? 'organizations' : 'workspaces'}`} action={
        <form className="ops-search" onSubmit={(event) => { event.preventDefault(); setQuery(search.trim()); setIndex(1); }}>
          <TextInput type="search" isLabelHidden label={users ? 'Search verified users' : 'Search workspaces'}
            value={search} onChange={setSearch} placeholder="Name, email, or ID" startIcon={<Search size={16} aria-hidden="true" />} />
          <Button type="submit" label="Search" />
        </form>
      }>
        {users ? <Table headers={['Account', 'Workspace', 'Role', 'Access', ...(canSupport ? ['Action'] : [])]}>{data.items.map((item) =>
          <tr key={item._id}><td><strong>{item.name}</strong><small>{item.email}</small></td>
            <td>{item.workspace ? <DirectoryLink id={item.company}>{item.workspace}</DirectoryLink> : '—'}</td><td>{titleCase(item.role)}</td>
            <td><State value={item.adminSuspendedAt ? 'restricted' : 'enabled'} /></td>{canSupport && <td>
              <button className="button secondary" type="button" onClick={() => memberAction(item._id, item.adminSuspendedAt ? 'restore' : 'suspend', item.adminSuspendedAt ? 'Restore' : 'Suspend', 'Change whether this account can sign in.')}>{item.adminSuspendedAt ? 'Restore' : 'Suspend'}</button>
            </td>}</tr>,
        )}</Table> : <Table headers={['Workspace', 'Owner', 'Plan', 'Access', 'Members', 'Last activity']}>{data.items.map((item) =>
          <tr key={item._id}><td><DirectoryLink id={item._id}>{item.name}</DirectoryLink><small>{item.billingRoot ? 'Additional workspace' : 'Primary workspace'}</small></td>
            <td>{item.owner?.name ?? '—'}<small>{item.owner?.email}</small></td>
            <td>{titleCase(item.subscription?.terms?.plan ?? 'legacy')}</td><td><State value={item.access} /></td><td>{number(item.members)}</td><td>{time(item.lastActive)}</td></tr>,
        )}</Table>}
        <Pagination data={data} setPage={setIndex} />
      </Panel>
      {!users && <div className="ops-section-grid">
        <Panel title="Pending verification" subtitle="Recent signups with an active verification request">
          <Table headers={['Account', 'Requested', ...(canSupport ? ['Action'] : [])]} empty="No pending verification requests.">{data.pending.map((item) =>
            <tr key={item._id}><td>{item.name}<small>{item.email}</small></td><td>{date(item.createdAt)}</td>
              {canSupport && <td><button className="button secondary" type="button" onClick={() => resend(page, item._id, 'signup')}>Resend</button></td>}</tr>)}</Table>
        </Panel>
        <Panel title="Incomplete workspace setup" subtitle="Verified accounts that have yet to create a workspace">
          <Table headers={['Account', 'Created', ...(canSupport ? ['Access'] : [])]} empty="No verified accounts waiting for setup.">{data.incomplete.map((item) =>
            <tr key={item._id}><td>{item.name}<small>{item.email}</small></td><td>{date(item.createdAt)}</td>
              {canSupport && <td><button className="button secondary" type="button" onClick={() => memberAction(item._id, item.adminSuspendedAt ? 'restore' : 'suspend', item.adminSuspendedAt ? 'Restore' : 'Suspend', 'Change whether this account can sign in.')}>{item.adminSuspendedAt ? 'Restore' : 'Suspend'}</button></td>}</tr>)}</Table>
        </Panel>
      </div>}
    </>}</PageBody>
  </>;
}

function NoteForm({ company, page }) {
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function add(event) {
    event.preventDefault();
    setLoading(true);
    setError('');
    try {
      await api(`/admin/workspaces/${company}/notes`, { method: 'POST', body: { text } });
      setText('');
      page.completed('Support note added.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setLoading(false);
    }
  }
  return <form className="ops-form ops-note-form" onSubmit={add}>
    <label>Internal note<textarea rows={2} value={text} maxLength={600} onChange={(event) => setText(event.target.value)} required /></label>
    {error && <ErrorBox>{error}</ErrorBox>}
    <button type="submit" className="button primary" disabled={loading}><StickyNote size={15} />{loading ? 'Adding…' : 'Add note'}</button>
  </form>;
}

export function WorkspaceDetails({ id, staff }) {
  const page = useAdminPage(`/admin/workspaces/${id}`);
  const can = (permission) => staff.permissions.includes(permission);
  const changeMember = (item, status) => {
    const labels = { 'revoke-sessions': 'Revoke sessions', suspend: 'Suspend account', restore: 'Restore account' };
    page.setAction({ path: `/admin/users/${item._id}/access`, title: labels[status], description: item.email,
      body: { status }, confirm: labels[status], danger: status === 'suspend' });
  };
  return <>
    <a className="ops-back" href={adminPath('customers')}>Users & workspaces</a>
    <PageBody page={page}>{({ company, root, subscription, members, access, workspaces, activity, notes, email }) => <>
      <PageTitle title={company.name} description={root?._id !== company._id ? `Additional workspace under ${root?.name}` : 'Primary workspace and customer account'}>
        {can('support') && <button className="button secondary" type="button" onClick={() => page.setAction({
          path: `/admin/workspaces/${id}/access`, title: company.adminRestrictedAt ? 'Restore workspace' : 'Restrict workspace',
          description: 'This changes access to workspace data. An organization-level restriction applies to its additional workspaces.',
          body: { status: company.adminRestrictedAt ? 'restore' : 'restrict' }, danger: !company.adminRestrictedAt,
        })}><LockKeyhole size={15} />{company.adminRestrictedAt ? 'Restore workspace' : 'Restrict workspace'}</button>}
      </PageTitle>
      <div className="ops-section-grid">
        <Panel title="Access & plan" action={<State value={access.allowed ? 'enabled' : 'restricted'} label={access.allowed ? 'Enabled' : 'Limited'} />}>
          <dl className="ops-details"><dt>Plan</dt><dd>{titleCase(subscription?.terms?.plan ?? 'legacy')}</dd>
            <dt>Billing period</dt><dd>{titleCase(subscription?.terms?.cycle)}</dd><dt>Seat usage</dt><dd>{members.length} / {access.seats ?? subscription?.terms?.seats ?? '—'}</dd>
            <dt>Trial end</dt><dd>{date(subscription?.trialEnd)}</dd><dt>Paid through</dt><dd>{date(subscription?.paidThrough)}</dd>
            {access.reason && <><dt>Access reason</dt><dd>{access.reason}</dd></>}</dl>
          {can('billing') && <div className="ops-panel-actions"><a className="button secondary" href={adminPath(`billing?company=${root?._id}`)}>View payments</a>
            {subscription?.status === 'trialing' && !subscription.paidThrough && !subscription.mandate && !subscription.pendingMandate &&
              <button className="button secondary" type="button" onClick={() => page.setAction({
                path: `/admin/workspaces/${id}/trial`, title: 'Extend trial', description: 'Choose a later date within the next 14 days.',
                input: { label: 'New trial end', type: 'datetime-local' }, fields: (value) => ({ endsAt: new Date(value).toISOString() }),
              })}>Extend trial</button>}</div>}
        </Panel>
        <Panel title="Organization workspaces" subtitle={root?.name}>
          <div className="ops-list">{[root, ...workspaces].filter(Boolean).map((workspace) => <div key={workspace._id}><span className="ops-workspace-name"><Building2 size={16} /><DirectoryLink id={workspace._id}>{workspace.name}</DirectoryLink></span>{workspace._id === id && <small>Current</small>}</div>)}</div>
        </Panel>
      </div>
      <Panel title="Team members"><Table headers={['Member', 'Role', 'Status', ...(can('support') ? ['Actions'] : [])]}>{members.map((item) => <tr key={item._id}>
        <td>{item.name || item.email}<small>{item.name && item.email}</small></td><td>{item._id === root?.owner ? 'Owner' : titleCase(item.role)}</td>
        <td><State value={item.adminSuspendedAt ? 'restricted' : item.verified ? 'verified' : 'pending'} /></td>
        {can('support') && <td><div className="ops-row-actions">{item.verified ?
          <><button className="button secondary" type="button" onClick={() => changeMember(item, 'revoke-sessions')}>Revoke sessions</button>
            <button className="button secondary" type="button" onClick={() => changeMember(item, item.adminSuspendedAt ? 'restore' : 'suspend')}>{item.adminSuspendedAt ? 'Restore' : 'Suspend'}</button></> :
          <button className="button secondary" type="button" onClick={() => resend(page, item._id, 'user')}>Resend invite</button>}</div></td>}
      </tr>)}</Table></Panel>
      {can('activity') && <Panel title="Recent product activity"><Table headers={['Event', 'Outcome', 'When']} empty="No tracked activity for this workspace.">{activity.map((item) =>
        <tr key={item._id}><td>{item.type}</td><td><State value={item.outcome} /></td><td>{time(item.at)}</td></tr>)}</Table></Panel>}
      {can('support') && <div className="ops-section-grid">
        <Panel title="Email delivery"><Table headers={['Message', 'Status', 'When']} empty="No email delivery records.">{email.map((item) =>
          <tr key={item._id}><td>{titleCase(item.kind)}<small>{item.recipient}</small></td><td><State value={item.status} /></td><td>{time(item.createdAt)}</td></tr>)}</Table></Panel>
        <Panel title="Support notes"><NoteForm company={id} page={page} />
          <div className="ops-list">{notes.map((note) => <div key={note._id}><span><strong>{note.text}</strong><small>{note.author} · {time(note.at)}</small></span></div>)}</div>
        </Panel>
      </div>}
    </>}</PageBody>
  </>;
}
