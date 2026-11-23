import { ArrowUpRight, Bot, CalendarDays, Contact, FileSpreadsheet, FileText, HardDrive, KeyRound, ListChecks, Mail, Plug, Plus, Presentation, ShieldCheck, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, useData } from './api.js';
import { Empty, ErrorBox, Modal, PageTitle } from './ui.jsx';
import './integrations.css';

const googleApps = [
  { key: 'gmail', name: 'Gmail', description: 'View mailbox totals.', Icon: Mail, color: 'red' },
  { key: 'sheets', name: 'Google Sheets', description: 'Look up tabs in a spreadsheet.', Icon: FileSpreadsheet, color: 'green', file: 'Spreadsheet link or ID' },
  { key: 'calendar', name: 'Google Calendar', description: 'See your next five events.', Icon: CalendarDays, color: 'blue' },
  { key: 'drive', name: 'Google Drive', description: 'See recently modified files.', Icon: HardDrive, color: 'gold' },
  { key: 'docs', name: 'Google Docs', description: 'Look up a document and its tabs.', Icon: FileText, color: 'blue', file: 'Document link or ID' },
  { key: 'slides', name: 'Google Slides', description: 'Look up a deck and its slide count.', Icon: Presentation, color: 'gold', file: 'Presentation link or ID' },
  { key: 'forms', name: 'Google Forms', description: 'Look up a form and its question count.', Icon: ListChecks, color: 'violet', file: 'Form editing link or ID' },
  { key: 'contacts', name: 'Google Contacts', description: 'Preview names and email addresses.', Icon: Contact, color: 'blue' },
];

const aiProviders = [
  { key: 'openai', name: 'OpenAI', description: 'GPT models', Icon: Bot, color: 'green' },
  { key: 'anthropic', name: 'Anthropic', description: 'Claude models', Icon: Sparkles, color: 'gold' },
  { key: 'gemini', name: 'Google Gemini', description: 'Gemini models', Icon: Sparkles, color: 'blue' },
];

const oauthErrors = {
  'google-failed': 'Google could not connect. Try again from the app you want to use.',
  'google-cancelled': 'Google authorization was cancelled.',
  'google-permission': 'Google did not grant access to this app. Try again and select its permission.',
  'google-account': 'Choose your connected Google account, or disconnect it before switching accounts.',
};

function useIntegrationAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  async function run(action) {
    setBusy(true);
    setError('');
    setCode('');
    try {
      await action();
    } catch (failure) {
      setError(failure.message);
      setCode(failure.code || '');
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, code, run };
}

function ServiceCard({ item, status, children }) {
  return <article className="integration-card">
    <div className="integration-card-top">
      <span className={`integration-icon ${item.color}`}><item.Icon size={19} aria-hidden="true" /></span>
      <span className={`integration-status ${['Connected', 'Configured'].includes(status) ? 'is-connected' : ''}`}>{status}</span>
    </div>
    <h3>{item.name}</h3>
    <p>{item.description}</p>
    {children && <div className="integration-card-actions">{children}</div>}
  </article>;
}

function IntegrationSection({ id, title, description, action, children }) {
  return <section className="integration-section" aria-labelledby={id}>
    <div className="integration-section-heading">
      <div><h2 id={id}>{title}</h2><p>{description}</p></div>
      {action}
    </div>
    {children}
  </section>;
}

function GooglePreview({ item, close, authorize, refreshed }) {
  const [file, setFile] = useState('');
  const [data, setData] = useState(null);
  const { busy, error, code, run } = useIntegrationAction();
  const load = () => run(async () => {
    setData(null);
    try {
      setData(await api(`/integrations/google/${item.key}/preview`, { method: 'POST', body: item.file ? { file } : undefined }));
    } catch (failure) {
      if (failure.code === 'GOOGLE_RECONNECT') refreshed();
      throw failure;
    }
  });
  return <Modal title={item.name} description={item.description} close={() => !busy && close()}>
    <div className="form-stack">
      {code === 'GOOGLE_RECONNECT'
        ? <div><button type="button" className="button secondary" disabled={busy} onClick={() => run(() => authorize(item))}>Reconnect</button></div>
        : <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void load(); }}>
          {item.file && <label>{item.file}<input value={file} onChange={(event) => setFile(event.target.value)} required maxLength={2048} /></label>}
          <div><button className="button primary" disabled={busy}>{busy ? 'Loading…' : data ? 'Refresh preview' : 'Load preview'}</button></div>
        </form>}
      <ErrorBox>{error}</ErrorBox>
      {data && <div className="integration-result" role="status">
        <h3>{data.title || 'Preview'}</h3>
        {data.rows.length > 0
          ? <dl>{data.rows.map(({ label, detail }, index) => <div key={index}><dt>{label}</dt>{detail && <dd>{detail}</dd>}</div>)}</dl>
          : <p>No items to display.</p>}
      </div>}
    </div>
  </Modal>;
}

function ConnectionDialog({ kind, item, connected, initial, endpoints, storage, close, refreshed, notice, remove }) {
  const mcp = kind === 'mcp';
  const editing = Boolean(mcp ? initial : connected);
  const [secret, setSecret] = useState('');
  const [name, setName] = useState(initial?.name || '');
  const [endpoint, setEndpoint] = useState(initial?.endpoint || '');
  const [result, setResult] = useState(null);
  const { busy, error, run } = useIntegrationAction();
  const path = mcp ? '/integrations/mcp' : `/integrations/ai/${item.key}`;

  const check = () => run(async () => {
    setResult(null);
    setResult(await api(`${path}${mcp ? `/${initial.id}` : ''}/check`, { method: 'POST' }));
  });
  const save = (event) => {
    event.preventDefault();
    void run(async () => {
      setResult(null);
      const body = mcp ? { endpoint, name, token: secret } : { key: secret };
      setResult(await api(path, { method: 'PUT', body }));
      setSecret('');
      refreshed();
      notice(mcp ? 'MCP server connected.' : `${item.name} API key verified and saved.`);
    });
  };
  const values = result ? mcp ? result.tools : result.models : [];
  const more = result && (mcp ? result.moreTools : result.moreModels);
  const added = mcp && !initial && Boolean(result);
  return <Modal title={mcp ? initial?.name || 'Add MCP server' : item.name}
    description={mcp ? 'Connect over Streamable HTTP and discover available tools.' : 'Verify your API key by listing the models it can access.'}
    close={() => !busy && close()}>
    <div className="form-stack">
      {editing && <div className="integration-inline-actions">
        <button className="button secondary" disabled={busy || (mcp ? !initial.available : !storage)} onClick={check}>{mcp ? 'Discover tools' : 'List models'}</button>
        <button className="button text-danger" disabled={busy} onClick={remove}>Disconnect</button>
      </div>}
      {(storage || mcp) && !added && (!initial || initial.available) && <form className="form-stack" onSubmit={save}>
        {mcp && <>
          <label>Server URL<select value={endpoint} onChange={(event) => setEndpoint(event.target.value)} required disabled={Boolean(initial)}>
            <option value="">Choose a server</option>
            {endpoints.map((url) => <option key={url} value={url}>{url}</option>)}
          </select></label>
          <label>Display name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} required placeholder="OpenAI Docs" /></label>
        </>}
        {storage ? <label>{mcp ? 'Bearer token (optional)' : editing ? 'New API key' : 'API key'}
          <input type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} maxLength={4096} required={!mcp} />
        </label> : <p className="integration-help">Public access is available. Bearer tokens require encrypted storage on the server.</p>}
        {storage && initial && <p className="integration-help">Leave the token blank to save this server with public access.</p>}
        <div><button className="button primary" disabled={busy}>{busy ? 'Checking…' : editing ? 'Verify and update' : 'Verify and connect'}</button></div>
      </form>}
      {initial && !initial.available && <p className="integration-help">This server URL is no longer configured for this deployment.</p>}
      <ErrorBox>{error}</ErrorBox>
      {result && <div className="integration-result" role="status">
        <h3>{mcp ? 'Discovered tools' : 'Available models'}</h3>
        {mcp && <p>MCP protocol {result.protocolVersion}</p>}
        {values.length ? <ul>{values.map((value, index) => <li key={index}>{value}</li>)}</ul> : <p>{mcp ? 'This server did not advertise any tools.' : 'This key returned an empty model list.'}</p>}
        {more && <p>Showing the first {values.length} results.</p>}
      </div>}
      {added && <div><button className="button primary" onClick={close}>Done</button></div>}
    </div>
  </Modal>;
}

function DisconnectDialog({ item, close, refreshed, notice }) {
  const { busy, error, run } = useIntegrationAction();
  const confirm = () => run(async () => {
    const response = await api(item.path, { method: 'DELETE' });
    refreshed();
    notice(response?.revoked === false
      ? 'Disconnected from BurnRate. Review remaining access in your Google Account.'
      : `${item.name} disconnected.`);
    close();
  });
  return <Modal title={`Disconnect ${item.name}?`} description={item.description} close={() => !busy && close()}>
    <ErrorBox>{error}</ErrorBox>
    <div className="modal-actions">
      <button className="button secondary" disabled={busy} onClick={close}>Cancel</button>
      <button className="button danger" disabled={busy} onClick={confirm}>{busy ? 'Disconnecting…' : 'Disconnect'}</button>
    </div>
  </Modal>;
}

export function IntegrationPage({ session, options, result, notice }) {
  const [version, setVersion] = useState(0);
  const [dialog, setDialog] = useState(null);
  const [oauthError, setOauthError] = useState('');
  const { busy, error, run } = useIntegrationAction();
  const { data, loading, error: loadError } = useData('/integrations', version);
  const refreshed = () => setVersion((previous) => previous + 1);
  const close = () => setDialog(null);
  const demo = session.company.demo;
  const administrator = session.user.role === 'admin';
  const storage = data?.storageEnabled && !demo;
  const builtInServices = [
    { name: 'Google sign-in', description: 'Sign in and link BurnRate profiles.', Icon: ShieldCheck, color: 'blue', configured: options.googleEnabled },
    { name: 'Resend', description: 'Send account emails and runway alerts.', Icon: Mail, color: 'violet', configured: options.mail },
  ];

  useEffect(() => {
    if (!result) return;
    if (result === 'google-connected') {
      setOauthError('');
      notice('Google Workspace app connected.');
      setVersion((previous) => previous + 1);
    } else {
      setOauthError(Object.hasOwn(oauthErrors, result) ? oauthErrors[result] : '');
    }
    window.location.hash = 'integration';
  }, [result, notice]);

  async function authorize(item) {
    const { url } = await api(`/integrations/google/${item.key}/start`, { method: 'POST' });
    window.location.assign(url);
  }

  return <>
    <PageTitle title="Integration" description="Connect Google Workspace apps, AI model providers, and MCP servers." />
    <ErrorBox>{loadError || oauthError || error}</ErrorBox>
    {loadError && <button className="button secondary" onClick={refreshed}>Retry</button>}
    {loading && !data && <div className="panel"><Empty title="Loading integrations…" /></div>}
    {data && <div className="integration-sections">
      {demo ? <div className="integration-notice"><ShieldCheck size={19} /><span>Use your own workspace to connect accounts and API keys.</span><a href="#register" className="text-link">Create workspace <ArrowUpRight size={14} /></a></div>
        : !storage && <div className="integration-notice"><ShieldCheck size={19} /><span>Integration credential storage requires server setup.</span></div>}
      <IntegrationSection id="google-workspace" title="Google Workspace"
        description="Authorize each app you need. Read-only previews are visible to your BurnRate account."
        action={data.google.email && <button className="button secondary" onClick={() => setDialog({ kind: 'remove', item: {
          name: 'Google Workspace', path: '/integrations/google', description: 'This removes access to all Google apps connected to your BurnRate account.',
        } })}>Disconnect Google</button>}>
        {data.google.email && <p className="integration-account"><strong>Google account</strong> {data.google.email}</p>}
        {storage && !data.google.available && <p className="integration-help">Google Workspace authorization requires server setup.</p>}
        <div className="integration-grid google-grid">
          {googleApps.map((item) => {
            const connected = data.google.apps.includes(item.key);
            const expired = connected && data.google.expired;
            const enabled = storage && data.google.available;
            return <ServiceCard key={item.key} item={item} status={expired ? 'Reconnect' : connected ? 'Connected' : 'Disconnected'}>
              <button className="button secondary" aria-label={`${connected && !expired ? 'Preview' : expired ? 'Reconnect' : 'Connect'} ${item.name}`}
                disabled={!enabled || busy} onClick={() => {
                setOauthError('');
                if (connected && !expired) setDialog({ kind: 'google', item });
                else void run(() => authorize(item));
              }}>{connected && !expired ? 'Preview' : expired ? 'Reconnect' : 'Connect'}</button>
            </ServiceCard>;
          })}
        </div>
      </IntegrationSection>
      <IntegrationSection id="ai-providers" title="AI model providers" description="Workspace admins can manage API keys and verify which models they can access.">
        <div className="integration-grid">
          {aiProviders.map((item) => {
            const connected = data.ai.includes(item.key);
            return <ServiceCard key={item.key} item={item} status={connected ? 'Connected' : 'Disconnected'}>
              {administrator && <button className="button secondary" disabled={!storage && !connected}
                aria-label={`${connected ? 'Manage API key for' : 'Add API key for'} ${item.name}`} onClick={() => setDialog({ kind: 'ai', item })}>
                <KeyRound size={14} />{connected ? 'Manage key' : 'Add API key'}</button>}
            </ServiceCard>;
          })}
        </div>
      </IntegrationSection>
      <IntegrationSection id="mcp-servers" title="MCP servers" description="Connect a remote Model Context Protocol server and check which tools it offers."
        action={administrator && <button className="button primary" disabled={demo || data.mcpEndpoints.every((url) => data.mcp.some((server) => server.endpoint === url))}
          onClick={() => setDialog({ kind: 'mcp' })}><Plus size={16} /> Add server</button>}>
        <div className="integration-server-list">
          {data.mcp.length ? data.mcp.map((server) => <article className="integration-server" key={server.id}>
            <span className="integration-icon violet"><Plug size={19} aria-hidden="true" /></span>
            <div><h3>{server.name}</h3><p>{server.endpoint}</p></div>
            <span className={`integration-status ${server.available ? 'is-connected' : ''}`}>{server.available ? 'Connected' : 'Setup needed'}</span>
            {administrator && <button className="button secondary" aria-label={`Manage ${server.name}`} onClick={() => setDialog({ kind: 'mcp', server })}>Manage</button>}
          </article>) : <div className="integration-server"><span className="integration-icon violet"><Plug size={19} aria-hidden="true" /></span>
            <div><h3>No servers connected</h3><p>{administrator ? 'Choose a configured HTTPS endpoint to add a server.' : 'A workspace admin can add a server.'}</p></div></div>}
        </div>
      </IntegrationSection>
      <IntegrationSection id="built-in-services" title="Built-in services" description="These services use BurnRate’s server configuration.">
        <div className="integration-grid">
          {builtInServices.map((item) => <ServiceCard key={item.name} item={item} status={item.configured ? 'Configured' : 'Setup needed'} />)}
        </div>
      </IntegrationSection>
    </div>}
    {dialog?.kind === 'google' && <GooglePreview item={dialog.item} {...{ close, authorize, refreshed }} />}
    {data && (dialog?.kind === 'ai' || dialog?.kind === 'mcp') && <ConnectionDialog kind={dialog.kind} item={dialog.item} storage={storage}
      connected={data.ai.includes(dialog.item?.key)} initial={dialog.server}
      endpoints={dialog.server ? [dialog.server.endpoint] : data.mcpEndpoints.filter((url) => !data.mcp.some((server) => server.endpoint === url))}
      remove={() => setDialog({ kind: 'remove', item: dialog.server ? {
        name: dialog.server.name, path: `/integrations/mcp/${dialog.server.id}`, description: 'This removes the server and its saved token from your workspace.',
      } : {
        name: dialog.item.name, path: `/integrations/ai/${dialog.item.key}`, description: 'This removes the saved API key from your workspace.',
      } })} {...{ close, refreshed, notice }} />}
    {dialog?.kind === 'remove' && <DisconnectDialog item={dialog.item} {...{ close, refreshed, notice }} />}
  </>;
}
