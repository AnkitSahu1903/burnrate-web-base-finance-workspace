import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CirclePlus, Laptop, MousePointer2, PanelRight, Play, Smartphone, Tablet, Trash2 } from 'lucide-react';
import { brandingFonts, designAlign, designElements, designFonts, designMotion, designSlots, featureStatus, homeSections, productIcons, publicPagePath } from '../../../shared/cms.js';
import { websiteSections } from '../../../shared/website.js';
import { plans } from '../../../shared/billing.js';
import { CmsModule } from './cms-editors.jsx';
import './website-board.css';

const channel = 'burnrate-website-editor';
const devices = [['desktop', 1200, Laptop], ['tablet', 768, Tablet], ['phone', 390, Smartphone]];
const typeLabel = { section: 'Section', heading: 'Heading', text: 'Text', button: 'Button', image: 'Image', divider: 'Divider', spacer: 'Spacer' };
const styleNames = {
  inherit: 'Use website default', start: 'Left', center: 'Centre', end: 'Right', none: 'None', fade: 'Fade in',
  rise: 'Rise in', reveal: 'Wipe in', heading: 'Website heading font', body: 'Website body font',
};
const arrayUpdate = (items, index, value) => items.map((item, i) => i === index ? value : item);
const id = () => crypto.randomUUID().replaceAll('-', '').slice(0, 16);
const option = (value) => [value, styleNames[value] ?? value];
const defaultTarget = { branding: 'site.brand', navigation: 'site.header', home: 'section.hero' };

function Text({ label, value, onChange, maxLength, multiline, type = 'text', min, max }) {
  const Element = multiline ? 'textarea' : 'input';
  return <label>{label}<Element type={multiline ? undefined : type} value={value ?? ''} rows={multiline ? 3 : undefined}
    maxLength={maxLength} min={min} max={max} onChange={(event) => onChange(type === 'number' ?
      (event.target.value === '' ? null : Number(event.target.value)) : event.target.value)} /></label>;
}

function Choose({ label, value, onChange, options }) {
  return <label>{label}<select value={value} onChange={(event) => onChange(event.target.value)}>
    {options.map(([key, title]) => <option value={key} key={key}>{title}</option>)}
  </select></label>;
}

function Check({ label, value, onChange }) {
  return <label className="ops-cms-check"><input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
}

function Asset({ label, value, onChange, assets, type = 'image/' }) {
  const matching = assets.filter(({ mime }) => mime.startsWith(type));
  const missing = value && !matching.some(({ _id }) => _id === value);
  return <Choose label={label} value={value || ''} onChange={onChange}
    options={[['', 'No asset'], ...(missing ? [[value, 'Current asset']] : []), ...matching.map(({ _id, filename }) => [_id, filename])]} />;
}

function Colour({ label, value, onChange, optional = false }) {
  return <div className="site-editor-colour"><label>{label}
    <span><input type="color" value={value || '#ffffff'} onChange={(event) => onChange(event.target.value)} /><code>{value || 'Default'}</code></span>
  </label>{optional && value && <button className="site-editor-text-action" type="button" onClick={() => onChange('')}>Reset</button>}</div>;
}

function MoveControls({ index, total, move }) {
  return <div className="site-editor-move">
    <button type="button" className="icon-button" aria-label="Move up" title="Move up" disabled={index <= 0} onClick={() => move(index - 1)}><ArrowUp size={16} /></button>
    <button type="button" className="icon-button" aria-label="Move down" title="Move down" disabled={index >= total - 1} onClick={() => move(index + 1)}><ArrowDown size={16} /></button>
  </div>;
}

function moveItem(items, index, next) {
  const reordered = [...items];
  const [item] = reordered.splice(index, 1);
  reordered.splice(next, 0, item);
  return reordered;
}

function DesignControls({ value, update, spacer = false }) {
  const change = (key, next) => update({ ...value, [key]: next });
  return <div className="site-editor-fields">
    {!spacer && <>
      <Choose label="Alignment" value={value.align ?? 'inherit'} onChange={(next) => change('align', next)} options={designAlign.map(option)} />
      <Choose label="Font" value={value.font ?? 'inherit'} onChange={(next) => change('font', next)} options={designFonts.map(option)} />
      <Text label="Font size (px)" type="number" min={12} max={96} value={value.size} onChange={(next) => change('size', next)} />
      <Colour label="Text colour" value={value.color} onChange={(next) => change('color', next)} optional />
      <Colour label="Background colour" value={value.background} onChange={(next) => change('background', next)} optional />
      <Choose label="Animation" value={value.motion ?? 'inherit'} onChange={(next) => change('motion', next)} options={designMotion.map(option)} />
    </>}
    <Text label={spacer ? 'Height (px)' : 'Vertical padding (px)'} type="number" min={0} max={120} value={value.spacing} onChange={(next) => change('spacing', next)} />
  </div>;
}

function BrandInspector({ branding, update, assets }) {
  const change = (key, value) => update({ ...branding, [key]: value });
  return <div className="site-editor-fields">
    <Text label="Brand name" maxLength={50} value={branding.name} onChange={(value) => change('name', value)} />
    <Asset label="Logo" value={branding.logo} onChange={(value) => change('logo', value)} assets={assets} />
    <div className="site-editor-swatches">
      {[['primary', 'Primary'], ['accent', 'Accent'], ['background', 'Background'], ['ink', 'Text'], ['dark', 'Dark sections'], ['border', 'Border']].map(([key, label]) =>
        <Colour key={key} label={label} value={branding[key]} onChange={(value) => change(key, value)} />)}
    </div>
    <Choose label="Heading font" value={branding.font} onChange={(value) => change('font', value)} options={brandingFonts.map(option)} />
    {branding.font === 'Custom' && <Asset label="Heading WOFF2" type="font/woff2" value={branding.headingFontAsset} assets={assets} onChange={(value) => change('headingFontAsset', value)} />}
    <Choose label="Body font" value={branding.bodyFont} onChange={(value) => change('bodyFont', value)} options={brandingFonts.map(option)} />
    {branding.bodyFont === 'Custom' && <Asset label="Body WOFF2" type="font/woff2" value={branding.bodyFontAsset} assets={assets} onChange={(value) => change('bodyFontAsset', value)} />}
    <Choose label="Colour scheme" value={branding.theme} onChange={(value) => change('theme', value)} options={['system', 'light', 'dark'].map(option)} />
    <Text label="Corner radius (px)" type="number" min={0} max={32} value={branding.radius} onChange={(value) => change('radius', value)} />
    <Text label="Spacing (px)" type="number" min={8} max={48} value={branding.spacing} onChange={(value) => change('spacing', value)} />
    <Text label="Content width (px)" type="number" min={900} max={1500} value={branding.width} onChange={(value) => change('width', value)} />
    <Check label="Enable website animations" value={branding.motion} onChange={(value) => change('motion', value)} />
  </div>;
}

function BlockInspector({ value, page, assets, blocks, change, select }) {
  const related = blocks.filter((block) => block.page === value.page && block.slot === value.slot);
  const index = related.findIndex(({ id: key }) => key === value.id);
  const update = (edits) => change(blocks.map((block) => block.id === value.id ? { ...block, ...edits } : block));
  const slots = designSlots.filter(({ id }) => page === 'home' || id === 'start' || id === 'end');
  return <div className="site-editor-fields">
    {['section', 'heading', 'text', 'button'].includes(value.type) && <Text label={value.type === 'button' ? 'Button label' : 'Text'}
      multiline={value.type === 'text'} maxLength={1800} value={value.text} onChange={(text) => update({ text })} />}
    {value.type === 'section' && <Text label="Description" multiline maxLength={1800} value={value.description} onChange={(description) => update({ description })} />}
    {value.type === 'button' && <>
      <Text label="Destination" value={value.href} onChange={(href) => update({ href })} />
      <Choose label="Button style" value={value.variant || 'primary'} onChange={(variant) => update({ variant })} options={['primary', 'secondary', 'link'].map(option)} />
    </>}
    {['image', 'section'].includes(value.type) && <>
      <Asset label="Image" value={value.image} onChange={(image) => update({ image })} assets={assets} />
      <Text label="Alternative text" maxLength={220} value={value.alt} onChange={(alt) => update({ alt })} />
    </>}
    <Choose label="Position" value={value.slot} onChange={(slot) => update({ slot })} options={slots.map(({ id, label }) => [id, label])} />
    <MoveControls index={index} total={related.length} move={(next) => {
      const other = related[next];
      change(blocks.map((block) => block.id === other.id ? value : block.id === value.id ? other : block));
    }} />
    <details className="site-editor-details" open={value.type === 'spacer' || undefined}><summary>Appearance</summary>
      <DesignControls value={value.style ?? {}} spacer={value.type === 'spacer'} update={(style) => update({ style })} />
    </details>
    <button type="button" className="button text-danger" onClick={() => { change(blocks.filter((block) => block.id !== value.id)); select('page'); }}>
      <Trash2 size={16} />Remove element
    </button>
  </div>;
}

function MenuInspector({ target, navigation, change, select }) {
  const [, area, parent, child] = target.split('.');
  const items = navigation[area];
  const row = items[Number(parent)];
  const children = row?.children ?? [];
  const value = child === undefined ? row : children[Number(child)];
  const update = (next) => change({ ...navigation, [area]: next });
  const add = () => {
    update([...items, { label: 'New link', href: '/contact', enabled: true, children: [] }]);
    select(`nav.${area}.${items.length}`, true);
  };
  if (!value) return <div className="site-editor-fields">
    <Check label="Keep header visible while scrolling" value={navigation.sticky} onChange={(sticky) => change({ ...navigation, sticky })} />
    {['header', 'footer'].map((item) => <button key={item} className="button secondary" type="button" onClick={() => select(`nav.${item}`)}>{item === 'header' ? 'Header links' : 'Footer links'}</button>)}
    {items && <>
      {items.map((item, index) => <button key={index} className="site-editor-layer" type="button" onClick={() => select(`nav.${area}.${index}`, true)}>{item.label || 'Untitled link'}</button>)}
      <button className="button secondary" type="button" disabled={items.length >= 20} onClick={add}><CirclePlus size={16} />Add link</button>
    </>}
  </div>;
  const index = Number(child ?? parent);
  const list = child === undefined ? items : children;
  const updateList = (next) => update(child === undefined ? next : arrayUpdate(items, Number(parent), { ...row, children: next }));
  const field = (key, content) => updateList(arrayUpdate(list, index, { ...value, [key]: content }));
  return <div className="site-editor-fields">
    <button className="site-editor-text-action" type="button" onClick={() => select(`nav.${area}`)}>All {area} links</button>
    <Text label="Link label" value={value.label} maxLength={65} onChange={(content) => field('label', content)} />
    <Text label="Destination" value={value.href} onChange={(content) => field('href', content)} />
    <Check label="Show this link" value={value.enabled} onChange={(content) => field('enabled', content)} />
    <MoveControls index={index} total={list.length} move={(next) => {
      updateList(moveItem(list, index, next));
      select(child === undefined ? `nav.${area}.${next}` : `nav.${area}.${parent}.${next}`);
    }} />
    {child === undefined && <>
      {children.map((item, offset) => <button type="button" className="site-editor-layer" key={offset} onClick={() => select(`nav.${area}.${parent}.${offset}`)}>{item.label}</button>)}
      <button className="button secondary" type="button" disabled={children.length >= 20} onClick={() => {
        field('children', [...children, { label: 'New menu item', href: '/contact', enabled: true, children: [] }]);
        select(`nav.${area}.${parent}.${children.length}`);
      }}>Add dropdown link</button>
    </>}
    <button className="button text-danger" type="button" onClick={() => { updateList(list.filter((_, i) => i !== index)); select(`nav.${area}`); }}>Remove link</button>
  </div>;
}

function Canvas({ path, device, zoom, draft, selected, focus, interact, receive }) {
  const viewport = useRef(null);
  const iframe = useRef(null);
  const [dimensions, setDimensions] = useState({ width: 800, height: 640 });
  const [ready, setReady] = useState(false);
  const currentMessage = useRef(null);
  currentMessage.current = { channel, type: 'snapshot', draft, selected, focus, interact };
  useEffect(() => {
    const view = viewport.current;
    const measure = () => setDimensions({ width: view.clientWidth, height: view.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    function message(event) {
      if (event.origin !== window.location.origin || event.source !== iframe.current?.contentWindow || event.data?.channel !== channel) return;
      if (event.data.type === 'ready') {
        setReady(true);
        iframe.current.contentWindow.postMessage(currentMessage.current, window.location.origin);
      } else receive(event.data);
    }
    window.addEventListener('message', message);
    return () => window.removeEventListener('message', message);
  }, [receive]);
  useEffect(() => {
    if (ready) iframe.current?.contentWindow.postMessage(currentMessage.current, window.location.origin);
  }, [draft, selected, focus, interact, ready]);

  const width = devices.find(([name]) => name === device)[1];
  const scale = zoom ? 1 : Math.max(.18, Math.min(1, (dimensions.width - 24) / width));
  const height = Math.max(300, dimensions.height - 24);
  return <div className="site-editor-stage" data-full-size={zoom || undefined} ref={viewport}>
    <div className="site-editor-frame" style={{ width: Math.round(width * scale), height }}>
      {!ready && <div className="site-editor-frame-loading" role="status">Loading page preview…</div>}
      <iframe ref={iframe} title="Editable website preview" src={`${path}?cmsPreview=1&cmsEditor=1`}
        style={{ width, height: Math.round(height / scale), transform: `scale(${scale})` }} onLoad={() => {
          iframe.current?.contentWindow.postMessage({ channel, type: 'connect' }, window.location.origin);
        }} />
    </div>
  </div>;
}

function OverviewOutline({ draft, page, mode, select }) {
  const { cms } = draft;
  const data = websiteSections.find(({ id }) => id === page);
  return <div className="site-editor-fields">
    {mode === 'products' && cms.products.items.map((item) => <button type="button" key={item.id} className="site-editor-layer"
      onClick={() => select(`product.${item.id}`, true)}>{item.title}</button>)}
    {page === 'pricing' && plans.map(({ id, name }) => <button type="button" key={id} className="site-editor-layer"
      onClick={() => select(`plan.${id}`, true)}>{name} plan</button>)}
    {page === 'home' && cms.home.sections.map((item) => <button type="button" key={item.id} className="site-editor-layer"
      onClick={() => select(`section.${item.id}`, true)}>{homeSections.find(({ id }) => id === item.id)?.label}{item.enabled ? '' : ' (hidden)'}</button>)}
    {data && <details className="site-editor-details"><summary>Page text</summary>
      {data.fields.map(({ id, label }) => <button type="button" key={id} className="site-editor-layer"
        onClick={() => select(`copy.${page}.${id}`, true)}>{label}</button>)}
    </details>}
    <button type="button" className="site-editor-layer" onClick={() => select('site.header', true)}>Header</button>
    <button type="button" className="site-editor-layer" onClick={() => select('site.footer', true)}>Footer</button>
    {cms.design.blocks.filter((block) => block.page === page).map((block) => <button type="button" key={block.id}
      className="site-editor-layer" onClick={() => select(`block.${block.id}`, true)}>{block.text || typeLabel[block.type]}</button>)}
  </div>;
}

export default function WebsiteBoard({ draft, setDraft, mode, initialPath, assets }) {
  const [path, setPath] = useState(initialPath);
  const [device, setDevice] = useState('desktop');
  const [zoom, setZoom] = useState(false);
  const [selected, setSelected] = useState(defaultTarget[mode] ?? 'page');
  const [selectionText, setSelectionText] = useState('');
  const [focus, setFocus] = useState(null);
  const [interact, setInteract] = useState(false);
  const [adding, setAdding] = useState(false);
  const [inspector, setInspector] = useState(true);
  const { cms } = draft;
  const choices = [
    ...cms.pages.map((item) => ({ id: item.id, title: item.title, path: publicPagePath(item) })),
    ...cms.legal.map(({ id, title }) => ({ id: `legal:${id}`, title, path: `/legal/${id}` })),
  ];
  const activePage = choices.find((item) => item.path === path) ?? choices[0];
  const page = activePage.id;
  const change = (key, value) => setDraft((current) => ({ ...current, cms: { ...current.cms, [key]: value } }));
  const updateDesign = (key, value) => setDraft((current) => ({
    ...current, cms: { ...current.cms, design: { ...current.cms.design, [key]: value } },
  }));
  function select(target, scroll = false) {
    setSelected(target);
    setInspector(true);
    if (scroll) setFocus((current) => ({ target, request: (current?.request ?? 0) + 1 }));
  }
  function saveStyle(target, pageId, value) {
    setDraft((current) => {
      const design = current.cms.design;
      const existing = design.styles.find((entry) => entry.target === target && entry.page === pageId);
      const next = { ...existing, ...value, page: pageId, target };
      return { ...current, cms: { ...current.cms, design: {
        ...design, styles: existing ? design.styles.map((entry) => entry === existing ? next : entry) : [...design.styles, next],
      } } };
    });
  }
  function add(type) {
    const [, section] = selected.split('.');
    const existing = cms.design.blocks.find((block) => selected === `block.${block.id}`);
    const slot = existing?.slot ?? (page === 'home' && selected.startsWith('section.') ? `after-${section}` : 'end');
    const block = { id: id(), page, type, slot, text: { section: 'New section', heading: 'New heading', text: 'Write your text here', button: 'Learn more' }[type] ?? '',
      ...(type === 'button' && { href: '/contact', variant: 'primary' }), style: type === 'spacer' ? { spacing: 32 } : {} };
    const position = existing ? cms.design.blocks.indexOf(existing) + 1 : cms.design.blocks.length;
    updateDesign('blocks', cms.design.blocks.toSpliced(position, 0, block));
    setAdding(false);
    setInteract(false);
    select(`block.${block.id}`, true);
  }
  function findText(target) {
    const [group, key, field] = target.split('.');
    if (group === 'text') {
      const text = cms.design.styles.find((entry) => entry.page === page && entry.target === target)?.text ?? selectionText;
      return { label: 'Website text', max: 1800, value: text, change: (value) => saveStyle(target, page, { text: value }) };
    }
    if (group === 'copy') {
      const spec = websiteSections.find(({ id }) => id === key)?.fields.find(({ id }) => id === field);
      if (!spec) return null;
      return { label: spec.label, max: spec.max, value: draft.content[key][field],
        change: (value) => setDraft((current) => ({ ...current, content: { ...current.content, [key]: { ...current.content[key], [field]: value } } })) };
    }
    if (group === 'block') {
      const block = cms.design.blocks.find(({ id }) => id === key);
      if (!block || !['heading', 'text', 'button'].includes(block.type)) return null;
      return { max: 1800, value: block.text, change: (text) => updateDesign('blocks', cms.design.blocks.map((item) => item === block ? { ...block, text } : item)) };
    }
    if (group === 'nav' && ['header', 'footer'].includes(key) && /^\d+$/.test(field)) {
      const child = target.split('.')[3];
      const items = cms.navigation[key];
      const row = items[Number(field)];
      const value = child === undefined ? row : row?.children[Number(child)];
      if (value) return { label: 'Link label', max: 65, value: value.label, change: (label) => {
        const next = child === undefined ? { ...row, label } : { ...row, children: arrayUpdate(row.children, Number(child), { ...value, label }) };
        change('navigation', { ...cms.navigation, [key]: arrayUpdate(items, Number(field), next) });
      } };
    }
    if (group === 'product' || group === 'highlight') {
      if (!['title', 'description', 'benefit'].includes(field)) return null;
      const source = group === 'product' ? 'products' : 'home';
      const collection = group === 'product' ? 'items' : 'blocks';
      const values = cms[source][collection];
      const item = values.find(({ id }) => id === key);
      if (!item) return null;
      return { label: { title: 'Title', description: 'Description', benefit: 'Feature benefit' }[field], max: { title: 100, description: 440, benefit: 360 }[field],
        value: item[field], change: (value) => change(source, { ...cms[source], [collection]: values.map((entry) => entry === item ? { ...item, [field]: value } : entry) }) };
    }
    const config = {
      'home.badge': ['Badge text', 85], 'home.secondaryLabel': ['Second button label', 65], 'branding.tagline': ['Brand description', 220],
      'navigation.login': ['Sign-in label', 40], 'navigation.signup': ['Sign-up label', 40], 'navigation.footerTitle': ['Footer heading', 85],
      'navigation.copyright': ['Copyright name', 80], 'document.title': ['Title', 140], 'document.description': ['Introduction', 320],
      'document.body': ['Page text', page.startsWith('legal:') ? 30000 : 12000], 'document.cta': ['Button label', 65],
    }[target];
    if (!config) return null;
    const [label, max] = config;
    if (group === 'document') {
      const legal = page.startsWith('legal:');
      const collection = legal ? 'legal' : 'pages';
      const item = cms[collection].find(({ id }) => id === (legal ? page.slice(6) : page));
      if (!item) return null;
      return { label, max, value: item[key], change: (value) => change(collection, cms[collection].map((entry) => entry === item ? { ...item, [key]: value } : entry)) };
    }
    return { label, max, value: cms[group][key], change: (value) => change(group, { ...cms[group], [key]: value }) };
  }
  function receive(message) {
    if (typeof message.target !== 'string') return;
    if (message.type === 'select') {
      setSelectionText(message.text ?? '');
      select(message.target);
    }
    if (message.type === 'edit' && typeof message.text === 'string') {
      const field = findText(message.target);
      if (field) field.change(message.text.slice(0, field.max));
    }
  }

  const [kind, key] = selected.split('.');
  const block = kind === 'block' ? cms.design.blocks.find(({ id }) => id === key) : null;
  const field = findText(selected);
  const sectionIndex = cms.home.sections.findIndex(({ id }) => id === key);
  const homeSection = kind === 'section' ? cms.home.sections[sectionIndex] : null;
  const global = kind === 'site';
  const stylePage = global ? 'site' : page;
  const styles = cms.design.styles;
  const style = styles.find((item) => item.page === stylePage && item.target === selected) ?? {};
  const styleChange = (next) => saveStyle(selected, stylePage, next);
  const footerOrHeader = selected === 'site.footer' || selected === 'site.header';
  const plan = kind === 'plan' ? draft.plans[key] : null;
  const product = kind === 'product' && cms.products.items.find(({ id }) => id === key);
  const modeTitle = block ? typeLabel[block.type] : homeSection ? homeSections.find(({ id }) => id === key)?.label :
    field?.label ?? (kind === 'nav' || footerOrHeader ? 'Navigation' : global ? 'Appearance & branding' : plan ? 'Plan card' :
      product ? product.title : 'Page elements');
  function addProduct() {
    const category = cms.products.categories.find(Boolean);
    if (!category) return;
    const item = { id: id(), title: 'New feature', description: 'Describe what this feature does.', category, icon: 'chart', status: 'Available', plans: [] };
    change('products', { ...cms.products, items: [...cms.products.items, item] });
    select(`product.${item.id}`, true);
  }
  function updateProduct(key, value) {
    change('products', { ...cms.products, items: cms.products.items.map((item) => item === product ? { ...item, [key]: value } : item) });
  }
  function updatePlan(field, value) {
    setDraft((current) => ({ ...current, plans: { ...current.plans, [key]: { ...current.plans[key], [field]: value } } }));
  }
  return <section className="site-editor panel" aria-label="Website design board">
    <div className="site-editor-toolbar">
      <Choose label="Page" value={activePage.path} onChange={(value) => { setPath(value); select('page'); setFocus(null); }}
        options={choices.map(({ path: value, title }) => [value, title])} />
      <div className="site-editor-devices" role="group" aria-label="Preview size">
        {devices.map(([name, width, Icon]) => <button key={name} type="button" className="icon-button" aria-pressed={name === device}
          onClick={() => setDevice(name)} title={`${name} · ${width}px`} aria-label={`${name} preview`}><Icon size={17} /></button>)}
      </div>
      <div className="site-editor-tools">
        <button type="button" className="button secondary" aria-pressed={interact} onClick={() => setInteract(!interact)}>{interact ? <MousePointer2 size={15} /> : <Play size={15} />}
          {interact ? 'Edit' : 'Interact'}</button>
        <button type="button" className="icon-button" aria-label="Toggle properties panel" aria-pressed={inspector} onClick={() => setInspector(!inspector)}><PanelRight size={18} /></button>
        <div className="site-editor-add">
          <button type="button" className="button secondary" aria-expanded={adding} disabled={cms.design.blocks.length >= 140}
            onClick={() => setAdding(!adding)}><CirclePlus size={16} />Add element</button>
          {adding && <div className="site-editor-add-menu">{designElements.map((type) => <button type="button" key={type} onClick={() => add(type)}>{typeLabel[type]}</button>)}</div>}
        </div>
      </div>
    </div>
    <div className={`site-editor-layout ${inspector ? '' : 'site-editor-expanded'}`}>
      <Canvas key={activePage.path} path={activePage.path} device={device} zoom={zoom} draft={draft} selected={selected} focus={focus} interact={interact} receive={receive} />
      {inspector && <aside className="site-editor-inspector" aria-label="Canvas properties">
        <div className="site-editor-inspector-heading">
          {selected !== 'page' && <button type="button" className="site-editor-text-action" onClick={() => select('page')}>Page elements</button>}
          <h2>{modeTitle}</h2>
        </div>
        {block ? <BlockInspector value={block} page={page} assets={assets} blocks={cms.design.blocks} change={(next) => updateDesign('blocks', next)} select={select} /> :
          field && kind !== 'nav' ? <div className="site-editor-fields"><Text label={field.label} value={field.value} multiline={field.max > 160}
            maxLength={field.max} onChange={field.change} /></div> :
          footerOrHeader || kind === 'nav' ? <MenuInspector target={footerOrHeader ? `nav.${key}` : selected}
            navigation={cms.navigation} change={(next) => change('navigation', next)} select={select} /> :
          global ? <BrandInspector branding={cms.branding} update={(next) => change('branding', next)} assets={assets} /> :
          product ? <div className="site-editor-fields">
            <Text label="Feature name" value={product.title} maxLength={100} onChange={(value) => updateProduct('title', value)} />
            <Text multiline label="Description" value={product.description} maxLength={480} onChange={(value) => updateProduct('description', value)} />
            <Text multiline label="Benefit" value={product.benefit} maxLength={360} onChange={(value) => updateProduct('benefit', value)} />
            <Choose label="Category" options={cms.products.categories.filter(Boolean).map(option)} value={product.category} onChange={(value) => updateProduct('category', value)} />
            <Choose label="Availability" options={featureStatus.map(option)} value={product.status} onChange={(value) => updateProduct('status', value)} />
            <Choose label="Icon" options={productIcons.map(option)} value={product.icon} onChange={(value) => updateProduct('icon', value)} />
            <Asset label="Feature image" value={product.image} onChange={(value) => updateProduct('image', value)} assets={assets} />
          </div> : plan ? <div className="site-editor-fields">
            <Text label="Tagline" maxLength={100} value={plan.title} onChange={(value) => updatePlan('title', value)} />
            <Text label="Description" multiline maxLength={260} value={plan.description} onChange={(value) => updatePlan('description', value)} />
            <Text label="Monthly price (₹ per user)" type="number" min={1} max={1000000} value={plan.monthly} onChange={(value) => updatePlan('monthly', value)} />
            <Text label="Yearly monthly equivalent (₹ per user)" type="number" min={1} max={1000000} value={plan.yearly} onChange={(value) => updatePlan('yearly', value)} />
            <Check label="Available to new customers" value={plan.available !== false} onChange={(value) => updatePlan('available', value)} />
            <Check label="Recommended plan" value={plan.recommended ?? key === 'growth'} onChange={(value) => updatePlan('recommended', value)} />
          </div> : homeSection ? <div className="site-editor-fields">
            <Check label="Show this section" value={homeSection.enabled} onChange={(enabled) => change('home', { ...cms.home, sections: arrayUpdate(cms.home.sections, sectionIndex, { ...homeSection, enabled }) })} />
            <MoveControls index={sectionIndex} total={cms.home.sections.length} move={(next) => change('home', { ...cms.home, sections: moveItem(cms.home.sections, sectionIndex, next) })} />
            {key === 'hero' && <>
              <Choose label="Hero background" value={cms.home.variant} options={['dark', 'light'].map(option)} onChange={(variant) => change('home', { ...cms.home, variant })} />
              <Text label="Primary button destination" value={cms.home.cta} onChange={(cta) => change('home', { ...cms.home, cta })} />
              <Text label="Secondary button label" value={cms.home.secondaryLabel} onChange={(secondaryLabel) => change('home', { ...cms.home, secondaryLabel })} />
              <Text label="Secondary button destination" value={cms.home.secondaryHref} onChange={(secondaryHref) => change('home', { ...cms.home, secondaryHref })} />
              <Text label="Badge text" value={cms.home.badge} onChange={(badge) => change('home', { ...cms.home, badge })} />
              <Asset label="Hero media" type={cms.home.heroVideo ? 'video/' : 'image/'} value={cms.home.heroMedia} onChange={(heroMedia) => change('home', { ...cms.home, heroMedia })} assets={assets} />
              <Check label="Use video for hero media" value={cms.home.heroVideo} onChange={(heroVideo) => change('home', { ...cms.home, heroVideo, heroMedia: '' })} />
            </>}
          </div> : <OverviewOutline draft={draft} page={page} mode={mode} select={select} />}
        {mode === 'products' && selected === 'page' && <button type="button" className="button secondary site-editor-add-feature"
          disabled={cms.products.items.length >= 70 || !cms.products.categories.some(Boolean)} onClick={addProduct}><CirclePlus size={16} />Add feature</button>}
        {!block && selected !== 'site.brand' && !['nav', 'navigation', 'branding', 'document'].includes(kind) &&
          <details className="site-editor-details"><summary>Appearance and animation</summary><DesignControls value={style} update={styleChange} /></details>}
        {mode !== 'pricing' && <details className="site-editor-details site-editor-advanced"><summary>More {mode === 'pages' ? 'page settings' : 'settings'}</summary>
          <CmsModule mode={mode} cms={cms} change={change} assets={assets} />
        </details>}
      </aside>}
    </div>
    <div className="site-editor-footer"><span aria-live="polite">{interact ? 'Interaction preview' : 'Select an element to edit it. Double-click text to type on the canvas.'}</span>
      <button type="button" className="site-editor-text-action" onClick={() => setZoom(!zoom)} aria-label={zoom ? 'Fit canvas to window' : 'Show actual canvas size'}>
        {zoom ? '100%' : 'Fit'} · {devices.find(([name]) => name === device)[1]} px
      </button>
    </div>
  </section>;
}
