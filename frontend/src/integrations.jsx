import { ArrowUpRight, Bot, CalendarDays, Contact, Copy, FileSpreadsheet, FileText, HardDrive, KeyRound, ListChecks, Mail, Plug, Presentation, ShieldCheck, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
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
  { key: 'openai', name: 'OpenAI', description: 'GPT models via Codex', Icon: Bot, color: 'green', client: 'Codex', tokenVariable: 'BURNRATE_CODEX_TOKEN',
    command: (url, variable) => `codex mcp add burnrate --url '${url}' --bearer-token-env-var ${variable}` },
  { key: 'anthropic', name: 'Anthropic', description: 'Claude models via Claude Code', Icon: Sparkles, color: 'gold', client: 'Claude Code', tokenVariable: 'BURNRATE_CLAUDE_TOKEN',
    command: (url, variable) => `claude mcp add --scope user --transport http burnrate '${url}' --header "Authorization: Bearer $${variable}"` },
  { key: 'gemini', name: 'Google Gemini', description: 'Gemini models via Gemini CLI', Icon: Sparkles, color: 'blue', client: 'Gemini CLI', tokenVariable: 'BURNRATE_GEMINI_TOKEN',
    command: (url, variable) => `gemini mcp add --scope user --transport http --header "Authorization: Bearer $${variable}" burnrate '${url}'` },
];

const oauthErrors = {
  'google-failed': 'Google could not connect. Try again.',
  'google-cancelled': 'Google authorization was cancelled.',
  'google-permission': 'Google did not grant the requested app access. Select the permissions for the apps you want to connect.',
  'google-account': 'Choose your connected Google account, or disconnect it before switching accounts.',
};
const oauthNotices = {
  'google-connected': 'Google Workspace app connected.',
  'google-all-connected': 'All eight Google Workspace apps connected.',
  'google-partial': 'Google Workspace connected with the permissions you selected.',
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
      <span className={`integration-status ${['Connected', 'MCP active'].includes(status) ? 'is-connected' : ''}`}>{status}</span>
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
        ? <div><button type="button" className="button secondary" disabled={busy} onClick={() => run(() => authorize(item.key))}>Reconnect</button></div>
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

function ApiKeyDialog({ item, connected, storage, close, refreshed, notice, remove }) {
  const [secret, setSecret] = useState('');
  const [result, setResult] = useState(null);
  const { busy, error, run } = useIntegrationAction();
  const path = `/integrations/ai/${item.key}`;

  const check = () => run(async () => {
    setResult(null);
    setResult(await api(`${path}/check`, { method: 'POST' }));
  });
  const save = (event) => {
    event.preventDefault();
    void run(async () => {
      setResult(null);
      setResult(await api(path, { method: 'PUT', body: { key: secret } }));
      setSecret('');
      refreshed();
      notice(`${item.name} API key verified and saved.`);
    });
  };
  return <Modal title={item.name} description="Verify your API key by listing the models it can access."
    close={() => !busy && close()}>
    <div className="form-stack">
      {connected && <div className="integration-inline-actions">
        <button className="button secondary" disabled={busy || !storage} onClick={check}>List models</button>
        <button className="button text-danger" disabled={busy} onClick={remove}>Disconnect</button>
      </div>}
      {storage && <form className="form-stack" onSubmit={save}>
        <label>{connected ? 'New API key' : 'API key'}
          <input type="password" autoComplete="off" value={secret} onChange={(event) => setSecret(event.target.value)} maxLength={4096} required />
        </label>
        <div><button className="button primary" disabled={busy}>{busy ? 'Checking…' : connected ? 'Verify and update' : 'Verify and connect'}</button></div>
      </form>}
      <ErrorBox>{error}</ErrorBox>
      {result && <div className="integration-result" role="status">
        <h3>Available models</h3>
        {result.models.length ? <ul>{result.models.map((value, index) => <li key={index}>{value}</li>)}</ul> : <p>This key returned an empty model list.</p>}
        {result.moreModels && <p>Showing the first {result.models.length} results.</p>}
      </div>}
    </div>
  </Modal>;
}

function CopyField({ title, value, multiline }) {
  const field = useRef(null);
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      field.current?.focus();
      field.current?.select();
    }
  }
  return <div className="integration-copy-field">
    <label>{title}{multiline
      ? <textarea ref={field} readOnly spellCheck={false} rows={3} value={value} />
      : <input ref={field} readOnly spellCheck={false} value={value} />}
    </label>
    <button type="button" className="button secondary" aria-label={`Copy ${title.toLowerCase()}`} onClick={copy}>
      <Copy size={14} aria-hidden="true" /> <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
    </button>
  </div>;
}

function McpAccessDialog({ item, activeUrl, close, refreshed, notice }) {
  const [issued, setIssued] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const { busy, error, run } = useIntegrationAction();
  const path = `/integrations/ai/${item.key}/mcp`;
  const url = issued?.url || activeUrl;

  const generate = () => run(async () => {
    try {
      setIssued(await api(path, { method: 'POST' }));
    } finally {
      refreshed();
    }
  });
  const revoke = () => run(async () => {
    await api(path, { method: 'DELETE' });
    refreshed();
    notice(`BurnRate MCP access for ${item.client} revoked.`);
    close();
  });

  return <Modal title={confirming ? `Revoke access for ${item.client}?` : `BurnRate MCP for ${item.client}`}
    description={confirming ? 'This immediately disables the current token.' : 'Give this client read-only access to this workspace’s cash, burn, and runway summary.'}
    close={() => !busy && close()}>
    <div className="form-stack">
      <ErrorBox>{error}</ErrorBox>
      {confirming ? <div className="modal-actions">
        <button className="button secondary" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
        <button className="button danger" disabled={busy} onClick={revoke}>{busy ? 'Revoking…' : 'Revoke access'}</button>
      </div> : url ? <>
        <CopyField title="MCP URL" value={url} />
        {issued && <>
          <CopyField title="Access token" value={issued.token} />
          <p>Copy the token before closing this window. BurnRate displays it once.</p>
        </>}
        <p>Export <code>{item.tokenVariable}</code> with your token in the terminal, then run this command.</p>
        <CopyField title="Setup command" value={item.command(url, item.tokenVariable)} multiline />
        <p>Start {item.client} from that terminal and try “What is my current runway in BurnRate?”</p>
        <div className="modal-actions">
          <button className="button text-danger" onClick={() => setConfirming(true)}>Revoke access</button>
          <button className="button primary" onClick={close}>Done</button>
        </div>
      </> : <div><button className="button primary" disabled={busy} onClick={generate}>{busy ? 'Generating…' : 'Generate token'}</button></div>}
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

export function IntegrationPage({ session, result, notice }) {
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
  const googleEnabled = storage && data?.google.available;
  const connectedGoogleApps = data?.google.apps.length ?? 0;
  const allGoogleAppsConnected = connectedGoogleApps === googleApps.length && !data?.google.expired;
  const googleAction = data?.google.expired ? 'Reconnect all apps' : connectedGoogleApps ? 'Connect remaining apps' : 'Connect all apps';

  useEffect(() => {
    if (!result) return;
    if (Object.hasOwn(oauthNotices, result)) {
      setOauthError('');
      notice(oauthNotices[result]);
      setVersion((previous) => previous + 1);
    } else {
      setOauthError(Object.hasOwn(oauthErrors, result) ? oauthErrors[result] : '');
    }
    window.location.hash = 'integration';
  }, [result, notice]);

  async function authorize(key) {
    const { url } = await api(`/integrations/google/${key}/start`, { method: 'POST' });
    window.location.assign(url);
  }

  function connectGoogle(key) {
    setOauthError('');
    void run(() => authorize(key));
  }

  return <>
    <PageTitle title="Integration" description="Connect AI assistants and Google Workspace apps to BurnRate." />
    <ErrorBox>{loadError || oauthError || error}</ErrorBox>
    {loadError && <button className="button secondary" onClick={refreshed}>Retry</button>}
    {loading && !data && <div className="panel"><Empty title="Loading integrations…" /></div>}
    {data && <div className="integration-sections">
      {demo ? <div className="integration-notice"><ShieldCheck size={19} /><span>Use your own workspace to connect integrations.</span><a href="#register" className="text-link">Create workspace <ArrowUpRight size={14} /></a></div>
        : !storage && <div className="integration-notice"><ShieldCheck size={19} /><span>API key storage and Google Workspace authorization require server setup.</span></div>}
      <IntegrationSection id="ai-providers" title="AI model providers"
        description={administrator ? 'Generate MCP access to share read-only financial summaries with your AI client.' : 'Workspace admins can configure MCP access for AI clients.'}>
        <div className="integration-grid">
          {aiProviders.map((item) => {
            const connected = data.ai.includes(item.key);
            const active = Boolean(data.mcpAccess[item.key]);
            return <ServiceCard key={item.key} item={item} status={administrator ? active ? 'MCP active' : 'MCP inactive' : connected ? 'Connected' : 'Disconnected'}>
              {administrator && <>
                <button className={`button ${active ? 'secondary' : 'primary'}`} disabled={demo}
                  aria-label={`${active ? 'Manage' : 'Generate'} MCP for ${item.client}`} onClick={() => setDialog({ kind: 'mcp', item })}>
                  <Plug size={14} aria-hidden="true" />{active ? 'Manage MCP' : 'Generate MCP'}</button>
                <button className="button secondary" disabled={!storage && !connected}
                  aria-label={`${connected ? 'Manage API key for' : 'Add API key for'} ${item.name}`} onClick={() => setDialog({ kind: 'ai', item })}>
                  <KeyRound size={14} aria-hidden="true" />{connected ? 'Manage key' : 'Add API key'}</button>
              </>}
            </ServiceCard>;
          })}
        </div>
      </IntegrationSection>
      <IntegrationSection id="google-workspace" title="Google Workspace"
        description="Connect all eight apps on one Google consent screen, or connect them individually. Previews are read-only."
        action={<div className="integration-inline-actions">
          {!allGoogleAppsConnected && <button className="button primary" disabled={!googleEnabled || busy}
            onClick={() => connectGoogle('all')}><Plug size={14} aria-hidden="true" />{googleAction}</button>}
          {data.google.email && <button className="button secondary" disabled={busy} onClick={() => setDialog({ kind: 'remove', item: {
            name: 'Google Workspace', path: '/integrations/google', description: 'This removes access to all Google apps connected to your BurnRate account.',
          } })}>Disconnect Google</button>}
        </div>}>
        {data.google.email && <p className="integration-account">
          <strong>Google account</strong> {data.google.email} · {data.google.expired ? 'Access expired' : `${connectedGoogleApps} of ${googleApps.length} apps connected`}
        </p>}
        {storage && !data.google.available && <p className="integration-help">Google Workspace authorization requires server setup.</p>}
        <div className="integration-grid google-grid">
          {googleApps.map((item) => {
            const connected = data.google.apps.includes(item.key);
            const expired = connected && data.google.expired;
            return <ServiceCard key={item.key} item={item} status={expired ? 'Reconnect' : connected ? 'Connected' : 'Disconnected'}>
              <button className="button secondary" aria-label={`${connected && !expired ? 'Preview' : expired ? 'Reconnect' : 'Connect'} ${item.name}`}
                disabled={!googleEnabled || busy} onClick={() => {
                  if (connected && !expired) {
                    setOauthError('');
                    setDialog({ kind: 'google', item });
                  } else connectGoogle(item.key);
                }}>{connected && !expired ? 'Preview' : expired ? 'Reconnect' : 'Connect'}</button>
            </ServiceCard>;
          })}
        </div>
      </IntegrationSection>
    </div>}
    {dialog?.kind === 'google' && <GooglePreview item={dialog.item} {...{ close, authorize, refreshed }} />}
    {data && dialog?.kind === 'mcp' && <McpAccessDialog item={dialog.item} activeUrl={data.mcpAccess[dialog.item.key]} {...{ close, refreshed, notice }} />}
    {data && dialog?.kind === 'ai' && <ApiKeyDialog item={dialog.item} storage={storage} connected={data.ai.includes(dialog.item.key)}
      remove={() => setDialog({ kind: 'remove', item: {
        name: dialog.item.name, path: `/integrations/ai/${dialog.item.key}`, description: 'This removes the saved API key from your workspace.',
      } })} {...{ close, refreshed, notice }} />}
    {dialog?.kind === 'remove' && <DisconnectDialog item={dialog.item} {...{ close, refreshed, notice }} />}
  </>;
}
