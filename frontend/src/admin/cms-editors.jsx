import { useEffect, useState } from 'react';
import { Archive, ArrowDown, ArrowUp, Copy, ImagePlus, Plus, RotateCcw, Search } from 'lucide-react';
import { brandingFonts, defaultCms, featureStatus, homeSections, legalKinds, productIcons, publicPages, publicPagePath } from '../../../shared/cms.js';
import { ErrorBox, Empty } from '../ui.jsx';
import { Panel, State } from './common.jsx';

const fields = (...items) => items;
const opts = (labels) => labels.map((label) => [label, label]);
const idOf = () => crypto.randomUUID().slice(0, 12);
const standardPages = new Set(publicPages.map(({ id }) => id));
const slug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
const toLocalInput = (value) => value ? new Date(Date.parse(value) - new Date(value).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '';
const without = (items, index) => items.filter((_, position) => position !== index);

function Field({ spec, value, set, assets }) {
  const [key, label, type = 'text', options] = spec;
  if (type === 'check') return <label className="ops-cms-check"><input type="checkbox" checked={Boolean(value)} onChange={(event) => set(key, event.target.checked)} /><span>{label}</span></label>;
  return <label>{label}
    {type === 'textarea' ? <textarea rows={key === 'body' ? 8 : 3} value={value ?? ''} onChange={(event) => set(key, event.target.value)} /> :
      type === 'select' || type === 'asset' ? <select value={value ?? ''} onChange={(event) => set(key, event.target.value)}>
        {type === 'asset' ? <><option value="">Use default or none</option>{assets
          .filter((item) => !options || item.mime.startsWith(options))
          .map((item) => <option key={item._id} value={item._id}>{item.filename}</option>)}</> : options.map(([id, option]) => <option key={id} value={id}>{option}</option>)}
      </select> : type === 'date' ? <input type="datetime-local" value={toLocalInput(value)} onChange={(event) => set(key, event.target.value ? new Date(event.target.value).toISOString() : '')} /> :
        <input type={type} value={value ?? (type === 'color' ? '#aaaaaa' : '')} onChange={(event) => set(key, type === 'number' && event.target.value !== '' ? Number(event.target.value) : event.target.value)} />}
  </label>;
}

function Controls({ items, value, onChange, assets }) {
  const set = (key, next) => onChange({ ...value, [key]: next });
  return <div className="ops-form-grid ops-cms-controls">{items.map((spec) => <Field key={spec[0]} spec={spec} value={value[spec[0]]} set={set} assets={assets} />)}</div>;
}

function move(items, from, to) {
  const copy = [...items];
  const [item] = copy.splice(from, 1);
  copy.splice(to, 0, item);
  return copy;
}

function Entries({ title, description, items, onChange, assets, layout, create, labelOf = (item) => item.title || item.label || item.from,
  archive = false, duplicate, identify = (item) => item.id, children }) {
  const [selected, setSelected] = useState('');
  const [q, setQuery] = useState('');
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(0);
  const originalIndex = items.findIndex((item) => identify(item) != null && identify(item) === selected);
  const index = originalIndex >= 0 ? originalIndex : Math.min(active, Math.max(0, items.length - 1));
  const current = items[index];
  const itemList = items.map((item, position) => ({ item, position })).filter(({ item }) =>
    (labelOf(item) ?? '').toLowerCase().includes(q.trim().toLowerCase()) && (!filter || item.state === filter));
  const select = (position, item) => { setSelected(identify(item) ?? ''); setActive(position); };
  const set = (next) => onChange(items.map((item, position) => position === index ? next : item));
  const add = () => {
    const item = create();
    select(items.length, item);
    onChange([...items, item]);
    setQuery('');
    setFilter('');
  };
  return <Panel title={title} subtitle={description} action={create && <button type="button" className="button secondary" onClick={add}><Plus size={16} />Add item</button>}>
    <div className="ops-cms-list">
      <div className="ops-cms-list-select">
        <label className="ops-search"><Search size={16} /><span className="sr-only">Search {title.toLowerCase()}</span>
          <input value={q} placeholder="Search" onChange={(event) => setQuery(event.target.value)} /></label>
        {archive && <label className="ops-select"><span className="sr-only">Filter by publication state</span><select value={filter} onChange={(event) => setFilter(event.target.value)}>
          <option value="">All states</option><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></select></label>}
        {itemList.length ? itemList.map(({ item, position }) => <button type="button" key={identify(item) ?? position} aria-pressed={position === index}
          onClick={() => select(position, item)}><span>{labelOf(item) || 'Untitled'}</span>{item.state && <small>{item.state}</small>}</button>) :
          <p className="muted">No matching items</p>}
      </div>
      <div className="ops-cms-item">
        {current ? <>
          <div className="ops-cms-item-head"><strong>{labelOf(current) || 'Untitled'}</strong>
            <div className="ops-row-actions">
              <button className="icon-button" aria-label="Move item up" type="button" disabled={index === 0} onClick={() => {
                onChange(move(items, index, index - 1)); select(index - 1, current);
              }}><ArrowUp size={15} /></button>
              <button className="icon-button" aria-label="Move item down" type="button" disabled={index >= items.length - 1} onClick={() => {
                onChange(move(items, index, index + 1)); select(index + 1, current);
              }}><ArrowDown size={15} /></button>
              {duplicate && <button className="icon-button" aria-label="Duplicate item" type="button" onClick={() => {
                const next = duplicate(current);
                onChange([...items, next]); select(items.length, next);
              }}><Copy size={15} /></button>}
              {archive && current.id !== 'home' && <button className="icon-button" aria-label={current.state === 'archived' ? 'Restore item' : 'Archive item'} type="button"
                onClick={() => set({ ...current, state: current.state === 'archived' ? 'draft' : 'archived' })}>{current.state === 'archived' ? <RotateCcw size={15} /> : <Archive size={15} />}</button>}
              {!archive && create && <button className="button secondary" type="button" onClick={() => onChange(without(items, index))}>Remove</button>}
            </div>
          </div>
          <Controls items={layout(current)} value={current} onChange={set} assets={assets} />
          {children?.(current, set)}
        </> : <Empty title="Add an item to get started" />}
      </div>
    </div>
  </Panel>;
}

export function AssetLibrary({ refresh, items }) {
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function choose(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const query = new URLSearchParams({ mime: /\.woff2$/i.test(file.name) ? 'font/woff2' : file.type, name: file.name });
      const response = await fetch(`/api/admin/website/assets?${query}`, { method: 'POST',
        credentials: 'same-origin', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'The upload failed.');
      setMessage(`${data.filename} is ready to select in the editor.`);
      refresh();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <Panel title="Media library" subtitle="Select uploaded assets in page, branding, product, and announcement fields."
    action={<label className="button secondary ops-upload"><ImagePlus size={16} />{busy ? 'Uploading…' : 'Upload media'}
      <input className="sr-only" type="file" aria-label="Upload media" accept="image/png,image/jpeg,image/webp,video/mp4,application/pdf,.woff2" disabled={busy} onChange={choose} /></label>}>
    <div className="ops-panel-form"><p className="muted">PNG, JPG, WebP, MP4, PDF, or WOFF2 up to 6 MB. Assets become public when referenced by published content.</p>
      {error && <ErrorBox>{error}</ErrorBox>}{message && <p role="status">{message}</p>}
      {!!items.length && <ul className="ops-cms-assets">{items.slice(0, 12).map((asset) => <li key={asset._id}>
        <a className="ops-inline-link" href={`/api/admin/website/assets/${asset._id}`} target="_blank" rel="noreferrer">{asset.filename}</a><small>{asset.mime}</small></li>)}</ul>}
    </div>
  </Panel>;
}

const timing = [['startsAt', 'Starts or takes effect', 'date'], ['endsAt', 'Ends or unpublishes', 'date']];
const metadata = [['metaTitle', 'Meta title'], ['metaDescription', 'Meta description', 'textarea'], ['canonical', 'Canonical URL'],
  ['ogTitle', 'Social sharing title'], ['ogDescription', 'Social sharing description', 'textarea'], ['socialImage', 'Social sharing image', 'asset', 'image/'],
  ['indexed', 'Allow indexing', 'check'], ['sitemap', 'Include in sitemap', 'check']];
const status = ['state', 'Page state', 'select', opts(['draft', 'published', 'archived'])];
const href = ['href', 'Button destination'];
const cta = ['cta', 'Button label'];
const title = ['title', 'Title'];
const description = ['description', 'Description', 'textarea'];
const image = ['image', 'Image', 'asset', 'image/'];
const label = ['label', 'Label'];

export function CmsModule({ mode, cms, change, assets }) {
  if (mode === 'pages') return <Entries title="Site pages" description="Established URLs stay fixed. New pages use the /p/ namespace."
    items={cms.pages} onChange={(items) => change('pages', items)} assets={assets} archive
    create={() => { const id = idOf(); return { id, slug: `page-${id}`, title: 'New page', state: 'draft', template: 'article', indexed: true, sitemap: true }; }}
    duplicate={(item) => { const id = idOf(); return { ...item, id, slug: `${slug(item.title)}-${id}`, title: `${item.title} copy`, state: 'draft' }; }}
    layout={(item) => fields(title, ...(item.id === 'home' ? [] : [status]),
      ...(standardPages.has(item.id) ? [] : [['slug', 'Page slug'], ['template', 'Layout', 'select', opts(['article', 'campaign'])],
        description, ['body', 'Page content', 'textarea'], image, ['video', 'Product video', 'asset', 'video/'], cta, href]),
      ...metadata, ...(item.id === 'home' ? [] : timing))}>
    {(item) => <p className="ops-cms-path">{publicPagePath(item)}</p>}
  </Entries>;

  if (mode === 'home') return <>
    <Panel title="Homepage hero"><div className="ops-form ops-panel-form">
      <Controls items={fields(['cta', 'Primary button destination'], ['secondaryLabel', 'Secondary button label'],
        ['secondaryHref', 'Secondary button destination'], ['badge', 'Badge text'], ['heroMedia', 'Hero image or video', 'asset'],
        ['heroVideo', 'Render uploaded media as video', 'check'], ['variant', 'Hero background', 'select', opts(['dark', 'light'])])}
        value={cms.home} onChange={(next) => change('home', next)} assets={assets} /></div></Panel>
    <Panel title="Section order"><div className="ops-list">{cms.home.sections.map(({ id, enabled }, index) => <div key={id}>
      <label className="ops-cms-check"><input type="checkbox" checked={enabled} onChange={(event) => change('home', {
        ...cms.home, sections: cms.home.sections.map((item) => item.id === id ? { ...item, enabled: event.target.checked } : item),
      })} />{homeSections.find((item) => item.id === id)?.label}</label>
      <div className="ops-row-actions"><button className="icon-button" aria-label={`Move ${id} up`} type="button" disabled={index === 0} onClick={() => change('home', { ...cms.home, sections: move(cms.home.sections, index, index - 1) })}><ArrowUp size={16} /></button>
        <button className="icon-button" aria-label={`Move ${id} down`} type="button" disabled={index === cms.home.sections.length - 1}
          onClick={() => change('home', { ...cms.home, sections: move(cms.home.sections, index, index + 1) })}><ArrowDown size={16} /></button></div>
    </div>)}</div></Panel>
    <Entries title="Highlights and testimonials" items={cms.home.blocks} assets={assets}
      onChange={(blocks) => change('home', { ...cms.home, blocks })}
      create={() => ({ id: idOf(), type: 'benefit', title: 'New highlight', description: '', enabled: true })}
      duplicate={(item) => ({ ...item, id: idOf(), title: `${item.title} copy` })}
      layout={() => fields(title, ['type', 'Component', 'select', opts(['benefit', 'testimonial', 'partner', 'statistic', 'integration', 'security'])], description, image, ['enabled', 'Show on homepage', 'check'])} />
  </>;

  if (mode === 'branding') return <Panel title="Brand tokens" description="These settings apply to the public website.">
    <div className="ops-form ops-panel-form"><Controls items={fields(
      ['name', 'Brand name'], ['tagline', 'Brand description', 'textarea'], ['logo', 'Primary logo', 'asset', 'image/'], ['darkLogo', 'Dark-surface logo', 'asset', 'image/'],
      ['favicon', 'Favicon', 'asset', 'image/'], ['socialImage', 'Default sharing image', 'asset', 'image/'],
      ...Object.keys(defaultCms.branding).filter((key) => /^#/.test(defaultCms.branding[key])).map((key) => [key, key[0].toUpperCase() + key.slice(1), 'color']),
      ['theme', 'Default theme', 'select', opts(['system', 'light', 'dark'])], ['font', 'Heading font', 'select', opts(brandingFonts)],
      ['bodyFont', 'Body font', 'select', opts(brandingFonts)], ['headingFontAsset', 'Custom heading font (WOFF2)', 'asset', 'font/woff2'],
      ['bodyFontAsset', 'Custom body font (WOFF2)', 'asset', 'font/woff2'], ['radius', 'Button and card radius (px)', 'number'],
      ['spacing', 'Section spacing (px)', 'number'], ['width', 'Maximum content width (px)', 'number'], ['motion', 'Enable supported website motion', 'check'],
    )} value={cms.branding} assets={assets} onChange={(next) => change('branding', next)} />
    <div className="ops-form-actions"><button type="button" className="button secondary" onClick={() => change('branding', { ...defaultCms.branding })}>Reset brand draft</button></div></div>
  </Panel>;

  if (mode === 'navigation') return <>
    <Panel title="Header and footer settings"><div className="ops-form ops-panel-form"><Controls items={fields(
      ['login', 'Sign-in button text'], ['signup', 'Signup button text'], ['sticky', 'Sticky header', 'check'],
      ['footerTitle', 'Footer heading'], ['copyright', 'Copyright name'],
    )} value={cms.navigation} onChange={(value) => change('navigation', value)} /></div></Panel>
    {['header', 'footer'].map((key) => <Entries title={key === 'header' ? 'Header and mobile links' : 'Footer links'} key={key}
      items={cms.navigation[key]} onChange={(items) => change('navigation', { ...cms.navigation, [key]: items })}
      create={() => ({ label: 'New link', href: '/contact', enabled: true, children: [] })}
      layout={() => fields(label, ['href', 'Destination'], ['enabled', 'Visible', 'check'])}>
      {(item, set) => <div className="ops-cms-children"><strong>Dropdown links</strong>
        {(item.children ?? []).map((child, index) => <div className="ops-cms-child" key={index}>
          <Controls items={fields(label, ['href', 'Destination'], ['enabled', 'Visible', 'check'])} value={child}
            onChange={(next) => set({ ...item, children: item.children.map((entry, i) => i === index ? next : entry) })} />
          <button className="button secondary" type="button" onClick={() => set({ ...item, children: without(item.children, index) })}>Remove</button></div>)}
        <button className="button secondary" type="button" onClick={() => set({
          ...item, children: [...(item.children ?? []), { label: 'New dropdown link', href: '/contact', enabled: true }],
        })}><Plus size={15} />Add dropdown link</button>
      </div>}
    </Entries>)}
  </>;

  if (mode === 'products') return <><Panel title="Feature categories"><div className="ops-form ops-panel-form">
    <label>Feature categories, one per line<textarea rows={4} value={cms.products.categories.join('\n')}
      onChange={(event) => change('products', { ...cms.products, categories: event.target.value.split('\n') })} /></label>
  </div></Panel>
    <Entries title="Feature catalogue" description="Feature listings describe the product on the public website." assets={assets} items={cms.products.items}
      onChange={(items) => change('products', { ...cms.products, items })}
      create={() => ({ id: idOf(), title: 'New feature', description: '', category: cms.products.categories[0] ?? '', icon: 'chart', status: 'Hidden', plans: [] })}
      duplicate={(item) => ({ ...item, id: idOf(), title: `${item.title} copy`, status: 'Hidden' })}
      layout={() => fields(title, ['status', 'Availability', 'select', opts(featureStatus)], description, ['benefit', 'Feature benefit', 'textarea'],
        ['category', 'Category', 'select', opts(cms.products.categories.filter(Boolean))], ['icon', 'Product icon', 'select', opts(productIcons)], image, ['highlight', 'Highlight feature', 'check'])}>
      {(item, set) => <fieldset><legend>Displayed plan associations</legend><div className="ops-checkboxes">{['starter', 'growth', 'team'].map((plan) => <label key={plan}>
        <input type="checkbox" checked={item.plans.includes(plan)} onChange={(event) =>
          set({ ...item, plans: event.target.checked ? [...item.plans, plan] : item.plans.filter((id) => id !== plan) })} />{plan}</label>)}</div></fieldset>}
    </Entries></>;

  if (mode === 'announcements') return <Entries title="Announcements and popups" description="Draft changes go live through the website publishing workflow."
    assets={assets} items={cms.announcements} onChange={(items) => change('announcements', items)}
    create={() => ({ id: idOf(), type: 'bar', title: 'New announcement', message: '', target: 'all', audience: 'all', dismissible: true, enabled: false, priority: 0, delay: 0 })}
    duplicate={(item) => ({ ...item, id: idOf(), title: `${item.title} copy`, enabled: false })}
    layout={() => fields(title, ['type', 'Placement', 'select', opts(['bar', 'banner', 'popup'])], ['message', 'Message', 'textarea'], cta, href, image,
      ['target', 'Page', 'select', opts(['all', ...publicPages.map(({ id }) => id)])], ['audience', 'Audience', 'select', opts(['all', 'new', 'returning', 'signed-in'])],
      ['promo', 'Linked promo code'], ['priority', 'Priority (0–100)', 'number'], ['delay', 'Popup delay (seconds)', 'number'],
      ...timing, ['enabled', 'Active', 'check'], ['dismissible', 'Allow dismissal', 'check'])} />;

  if (mode === 'legal') return <Entries title="Legal documents" description="Publish approved policy text or attach a policy PDF. Earlier versions remain in publishing history."
    assets={assets} items={cms.legal} onChange={(items) => change('legal', items)} archive
    create={() => ({ id: idOf(), kind: legalKinds[0], title: 'New policy', body: '', state: 'draft', acceptance: false })}
    duplicate={(item) => ({ ...item, id: idOf(), title: `${item.title} copy`, state: 'draft' })}
    layout={() => fields(title, ['id', 'Document slug'], ['kind', 'Document type', 'select', opts(legalKinds)], status, ['body', 'Document text', 'textarea'],
      ['attachment', 'Downloadable PDF', 'asset', 'application/pdf'], ...timing, ['acceptance', 'Offer signed-in version acceptance', 'check'])} />;

  if (mode === 'contact') return <>
    <Panel title="Enquiry form settings"><div className="ops-form ops-panel-form"><Controls items={fields(['enabled', 'Enable contact form', 'check'],
      ['instructions', 'Form instructions', 'textarea'], ['consent', 'Consent statement', 'textarea'], ['success', 'Confirmation message', 'textarea'],
      ['supportEmail', 'Public support email', 'email'], ['businessPhone', 'Public business number'], ['address', 'Office address'], ['hours', 'Business hours'],
      ['notifyEmail', 'Internal notification mailbox', 'email'], ['acknowledge', 'Send acknowledgement email', 'check'])}
      assets={assets} value={cms.contact} onChange={(value) => change('contact', value)} />
      <label>Enquiry categories, one per line<textarea rows={4} value={cms.contact.categories.join('\n')}
        onChange={(event) => change('contact', { ...cms.contact, categories: event.target.value.split('\n') })} /></label>
    </div></Panel>
    <Panel title="Form fields"><div className="ops-form ops-panel-form">{cms.contact.fields.map((item) => <fieldset key={item.key}>
      <legend>{item.key}</legend><Controls items={fields(...(['name', 'email', 'message'].includes(item.key) ? [] : [['enabled', 'Show field', 'check'], ['required', 'Required', 'check']]), label, ['placeholder', 'Placeholder'])}
        value={item} onChange={(value) => change('contact', { ...cms.contact, fields: cms.contact.fields.map((field) => field.key === item.key ? value : field) })} />
    </fieldset>)}</div></Panel>
  </>;

  if (mode === 'technical') return <>
    <Panel title="Website availability"><div className="ops-form ops-panel-form"><Controls items={fields(
      ['maintenance', 'Enable maintenance mode', 'check'], ['message', 'Maintenance message', 'textarea'], ...timing,
      ['registration', 'Allow new registrations', 'check'], ['registrationMessage', 'Registration pause message', 'textarea'],
      ['analytics', 'Offer optional website analytics', 'check'], ['consentMessage', 'Analytics preference prompt', 'textarea'],
      ['missing', 'Unavailable page message', 'textarea'], ['timezone', 'Analytics time zone', 'select', opts(['Asia/Kolkata', 'UTC', 'Europe/London', 'America/New_York', 'Asia/Singapore'])],
    )} value={cms.technical} onChange={(value) => change('technical', value)} /></div></Panel>
    <Entries title="Internal redirects" items={cms.technical.redirects} onChange={(redirects) => change('technical', { ...cms.technical, redirects })}
      create={() => ({ from: '/old-contact', to: '/contact', permanent: false })}
      layout={() => fields(['from', 'Old path'], ['to', 'Public destination'], ['permanent', 'Permanent redirect', 'check'])} />
    <Panel title="Content backup" subtitle="Download the published settings and structured content. Use version history to restore a release.">
      <div className="ops-panel-actions"><a className="button secondary" href="/api/admin/website/backup">Download published JSON</a></div>
    </Panel>
  </>;
  return null;
}
