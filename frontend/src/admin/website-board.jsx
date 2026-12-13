import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Button } from '@astryxdesign/core/Button';
import { Stack } from '@astryxdesign/core/Stack';
import { Table } from '@astryxdesign/core/Table';
import { useEffect, useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CirclePlus, Laptop, MousePointer2, PanelRight, Play, Smartphone, Tablet, Trash2 } from 'lucide-react';
import { brandingFonts, designAlign, designElements, designFonts, designMotion, slotsForPage, pageRegions, featureStatus, homeSections, pageTemplates, productIcons, publicPagePath, publicPages } from '../../../shared/cms.js';
import { websiteSections } from '../../../shared/website.js';
import { plans } from '../../../shared/billing.js';
import { CmsModule } from './cms-editors.jsx';
import './website-board.css';

const channel = 'burnrate-website-editor';
const devices = [['desktop', 1200, Laptop], ['tablet', 768, Tablet], ['phone', 390, Smartphone]];
const typeLabel = { section: 'Section', heading: 'Heading', text: 'Text', button: 'Button', image: 'Image', divider: 'Divider', spacer: 'Spacer', tabs: 'Tabs', table: 'Table' };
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
      <Text label="Opacity (%)" type="number" min={0} max={100} value={value.opacity} onChange={(next) => change('opacity', next)} />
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

function StructuredFields({ value, update }) {
  if (value.type === 'tabs') {
    const { tabs } = value;
    return <Stack gap={3}>
      {tabs.map((tab, index) => <details className="site-editor-details" key={tab.id}>
        <summary>{tab.label || `Tab ${index + 1}`}</summary>
        <Stack gap={2}>
          <Text label="Tab label" maxLength={65} value={tab.label} onChange={(label) => update({ tabs: arrayUpdate(tabs, index, { ...tab, label }) })} />
          <Text label="Tab content" multiline maxLength={1800} value={tab.body} onChange={(body) => update({ tabs: arrayUpdate(tabs, index, { ...tab, body }) })} />
          <MoveControls index={index} total={tabs.length} move={(next) => update({ tabs: moveItem(tabs, index, next) })} />
          <Button label="Remove tab" variant="ghost" isDisabled={tabs.length <= 1} onClick={() => update({ tabs: tabs.filter((item) => item !== tab) })} />
        </Stack>
      </details>)}
      <Button label="Add tab" isDisabled={tabs.length >= 12}
        onClick={() => update({ tabs: [...tabs, { id: id(), label: 'New tab', body: 'Add tab content.' }] })} />
    </Stack>;
  }
  if (value.type !== 'table') return null;
  const { columns, rows } = value;
  return <Stack gap={3}>
    {columns.map((heading, index) => <Stack gap={1} key={index}>
      <Text label={`Column ${index + 1} heading`} maxLength={65} value={heading}
        onChange={(next) => update({ columns: arrayUpdate(columns, index, next) })} />
      <Button label={`Remove column ${index + 1}`} variant="ghost" isDisabled={columns.length <= 1}
        onClick={() => update({ columns: columns.toSpliced(index, 1), rows: rows.map((row) => ({ ...row, cells: row.cells.toSpliced(index, 1) })) })} />
    </Stack>)}
    <Button label="Add column" isDisabled={columns.length >= 8} onClick={() => update({
      columns: [...columns, `Column ${columns.length + 1}`], rows: rows.map((row) => ({ ...row, cells: [...row.cells, ''] })),
    })} />
    {rows.map((row, index) => <details className="site-editor-details" key={row.id}>
      <summary>Row {index + 1}</summary>
      <Stack gap={2}>
        {row.cells.map((cell, column) => <Text key={column} label={columns[column]} maxLength={240} value={cell}
          onChange={(next) => update({ rows: arrayUpdate(rows, index, { ...row, cells: arrayUpdate(row.cells, column, next) }) })} />)}
        <MoveControls index={index} total={rows.length} move={(next) => update({ rows: moveItem(rows, index, next) })} />
        <Button label="Remove row" variant="ghost" onClick={() => update({ rows: rows.filter((item) => item !== row) })} />
      </Stack>
    </details>)}
    <Button label="Add row" isDisabled={rows.length >= 30}
      onClick={() => update({ rows: [...rows, { id: id(), cells: columns.map(() => '') }] })} />
  </Stack>;
}

function BlockInspector({ value, page, assets, blocks, change, select, hideText }) {
  const related = blocks.filter((block) => block.page === value.page && block.slot === value.slot);
  const index = related.findIndex(({ id: key }) => key === value.id);
  const update = (edits) => change(blocks.map((block) => block.id === value.id ? { ...block, ...edits } : block));
  const slots = slotsForPage(page);
  return <div className="site-editor-fields">
    {!hideText && ['section', 'heading', 'text', 'button'].includes(value.type) && <Text label={value.type === 'button' ? 'Button label' : 'Text'}
      multiline={value.type === 'text'} maxLength={1800} value={value.text} onChange={(text) => update({ text })} />}
    {!hideText && value.type === 'section' && <Text label="Description" multiline maxLength={1800} value={value.description} onChange={(description) => update({ description })} />}
    {value.type === 'button' && <>
      <Text label="Destination" value={value.href} onChange={(href) => update({ href })} />
      <Choose label="Button style" value={value.variant || 'primary'} onChange={(variant) => update({ variant })} options={['primary', 'secondary', 'link'].map(option)} />
    </>}
    {['image', 'section'].includes(value.type) && <>
      <Asset label="Image" value={value.image} onChange={(image) => update({ image })} assets={assets} />
      <Text label="Alternative text" maxLength={220} value={value.alt} onChange={(alt) => update({ alt })} />
    </>}
    <StructuredFields value={value} update={update} />
    <Choose label="Position" value={value.slot} onChange={(slot) => update({ slot })} options={slots.map(({ id, label }) => [id, label])} />
    <MoveControls index={index} total={related.length} move={(next) => {
      const other = related[next];
      change(blocks.map((block) => block.id === other.id ? value : block.id === value.id ? other : block));
    }} />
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
      <iframe ref={iframe} title={`Editable preview of ${path}`} src={`${path}?cmsPreview=1&cmsEditor=1`}
        style={{ width, height: Math.round(height / scale), transform: `scale(${scale})` }} onLoad={() => {
          iframe.current?.contentWindow.postMessage({ channel, type: 'connect' }, window.location.origin);
        }} />
    </div>
  </div>;
}

function outlineLabel({ target, text, label }, page) {
  const [kind, key, field] = target.split('.');
  const copy = kind === 'copy' && websiteSections.find(({ id }) => id === key)?.fields.find(({ id }) => id === field);
  if (copy) return copy.label;
  if (kind === 'region') return pageRegions[page]?.find(([id]) => id === key)?.[1] ?? label ?? key;
  if (kind === 'section' && page === 'home') return homeSections.find(({ id }) => id === key)?.label;
  return text ? text.slice(0, 84) : label?.slice(0, 84) || ({
    'site.header': 'Header', 'site.footer': 'Footer', 'site.brand': 'Brand',
    'site.footer-chart': 'Footer chart', 'document.body': 'Page body', 'document.media': 'Page media',
  })[target] || (field ?? key ?? target).replaceAll('-', ' ');
}

function TextFields({ fields }) {
  return <Stack className="site-editor-fields" gap={2}>
    {fields.map(({ target, label, max, value, change, multiline }) => <Text key={target} label={label}
      multiline={multiline ?? max > 160} maxLength={max} value={value} onChange={change} />)}
  </Stack>;
}

function SelectionTabs({ tabs }) {
  const prefix = useId();
  const [active, setActive] = useState(tabs[0].id);
  const selected = tabs.find((tab) => tab.id === active) ?? tabs[0];
  if (tabs.length === 1) return selected.content;
  return <Stack gap={3}>
    <TabList size="sm" value={selected.id} onChange={setActive} role="tablist">
      {tabs.map(({ id, label }) => <Tab key={id} value={id} label={label} panelId={`${prefix}-${id}`} />)}
    </TabList>
    {tabs.map(({ id, label, content }) => <section key={id} id={`${prefix}-${id}`} role="tabpanel"
      aria-label={label} hidden={id !== selected.id}>{id === selected.id && content}</section>)}
  </Stack>;
}

function OverviewOutline({ draft, page, outline, select }) {
  const { cms } = draft;
  const [query, setQuery] = useState('');
  const saved = websiteSections.find(({ id }) => id === page)?.fields.map(({ id }) => ({ target: `copy.${page}.${id}`, inline: true })) ?? [];
  const panels = [
    ...cms.design.blocks.filter((block) => block.page === page).map((block) => ({
      target: `block.${block.id}`, label: block.text || typeLabel[block.type],
    })),
    ...(page === 'pricing' ? plans.map(({ id, name }) => ({ target: `plan.${id}`, label: `${name} plan` })) : []),
    ...(page === 'features' ? cms.products.items.map(({ id, title }) => ({ target: `product.${id}`, label: title })) : []),
    ...(page === 'home' ? [
      ...cms.home.sections.map(({ id, enabled }) => ({ target: `section.${id}`, hidden: !enabled })),
      ...cms.home.blocks.map(({ id, title, enabled }) => ({ target: `highlight.${id}`, label: title, hidden: !enabled })),
    ] : []),
    ...['site.header', 'site.footer', 'site.brand'].map((target) => ({ target })),
  ];
  panels.push(...(pageRegions[page] ?? []).map(([id, label]) => ({ target: `region.${id}`, label })));
  const items = new Map([...outline, ...saved, ...panels].map((item) => [item.target, item]));
  for (const item of outline) items.set(item.target, { ...item, ...items.get(item.target) });
  const match = query.trim().toLowerCase();
  const matches = [...items.values()].map((item) => ({ ...item, name: outlineLabel(item, page) })).filter(({ name, text }) =>
    !match || name.toLowerCase().includes(match) || text?.toLowerCase().includes(match));
  const groups = [
    ['Sections and components', matches.filter(({ inline }) => !inline)],
    ['Text and labels', matches.filter(({ inline }) => inline)],
  ];
  return <Stack className="site-editor-fields" gap={3}>
    <Text label="Find an element" value={query} onChange={setQuery} type="search" />
    {match && <p className="muted" role="status">{matches.length} matching elements</p>}
    {groups.map(([label, entries]) => entries.length > 0 && <details key={label} className="site-editor-details" open>
      <summary>{label}</summary>
      <Stack gap={1}>
        {entries.map((item) => <button type="button" className="site-editor-layer" key={item.target}
          onClick={() => select(item.target, true, true)}>{item.name}{item.hidden ? ' (hidden)' : ''}</button>)}
      </Stack>
    </details>)}
  </Stack>;
}

export default function WebsiteBoard({ draft, setDraft, mode, initialPath, assets }) {
  const [path, setPath] = useState(initialPath);
  const [device, setDevice] = useState('desktop');
  const [zoom, setZoom] = useState(false);
  const [selected, setSelected] = useState(defaultTarget[mode] ?? 'page');
  const [selectionText, setSelectionText] = useState({});
  const [outline, setOutline] = useState([]);
  const inspectorHeading = useRef(null);
  const addButton = useRef(null);
  const focusInspector = useRef(false);
  const [focus, setFocus] = useState(null);
  const [interact, setInteract] = useState(false);
  const [template, setTemplate] = useState(pageTemplates[0].id);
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
  useEffect(() => {
    if (!inspector || !focusInspector.current) return;
    focusInspector.current = false;
    inspectorHeading.current?.focus();
  }, [selected, inspector]);

  function select(target, scroll = false, moveFocus = false) {
    if (moveFocus) {
      if (target === selected && inspector) inspectorHeading.current?.focus();
      else focusInspector.current = true;
    }
    setSelected(target);
    setInspector(true);
    if (scroll) setFocus((current) => ({ target, request: (current?.request ?? 0) + 1 }));
  }
  function openPage(value, target = 'page') {
    setPath(value);
    setFocus(null);
    setOutline([]);
    setSelectionText({});
    setInteract(false);
    select(target);
  }
  function createPage() {
    const { id: layout, label, ...defaults } = pageTemplates.find(({ id }) => id === template);
    const pageId = id();
    const item = { ...defaults, id: pageId, slug: `page-${pageId}`, title: `New ${label.toLowerCase()}`,
      state: 'draft', template: layout, indexed: true, sitemap: true };
    change('pages', [...cms.pages, item]);
    openPage(publicPagePath(item), 'page.settings');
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
    const nearby = /^(section|region)\./.test(selected) && slotsForPage(page).some(({ id }) => id === `after-${section}`);
    const slot = existing?.slot ?? (nearby ? `after-${section}` : 'end');
    const block = { id: id(), page, type, slot, text: { section: 'New section', heading: 'New heading', text: 'Write your text here', button: 'Learn more' }[type] ?? '',
      ...(type === 'tabs' && { tabs: ['Overview', 'Details'].map((label) => ({ id: id(), label, body: 'Add tab content.' })) }),
      ...(type === 'table' && { columns: ['Name', 'Details'], rows: [{ id: id(), cells: ['Example', 'Add details'] }] }),
      ...(type === 'button' && { href: '/contact', variant: 'primary' }), style: type === 'spacer' ? { spacing: 32 } : {} };
    const position = existing ? cms.design.blocks.indexOf(existing) + 1 : cms.design.blocks.length;
    updateDesign('blocks', cms.design.blocks.toSpliced(position, 0, block));
    setAdding(false);
    setInteract(false);
    select(`block.${block.id}`, true, true);
  }
  function findText(target) {
    const [group, key, field] = target.split('.');
    if (group === 'text') {
      const scope = target.startsWith('text.site.') ? 'site' : page;
      const item = outline.find((entry) => entry.target === target);
      const text = cms.design.styles.find((entry) => entry.page === scope && entry.target === target)?.text ?? selectionText[target] ?? item?.text ?? '';
      return { label: item?.label || 'Text', multiline: item?.multiline ?? false, max: 1800, value: text, change: (value) => saveStyle(target, scope, { text: value }) };
    }
    if (group === 'copy') {
      const spec = websiteSections.find(({ id }) => id === key)?.fields.find(({ id }) => id === field);
      if (!spec) return null;
      return { label: spec.label, max: spec.max, value: draft.content[key][field],
        change: (value) => setDraft((current) => ({ ...current, content: { ...current.content, [key]: { ...current.content[key], [field]: value } } })) };
    }
    if (group === 'block') {
      const block = cms.design.blocks.find(({ id }) => id === key);
      if (!block) return null;
      const update = (edits) => updateDesign('blocks', cms.design.blocks.map((item) => item === block ? { ...block, ...edits } : item));
      const [, , , itemId, index] = target.split('.');
      if (block.type === 'tabs' && field === 'tab') {
        const tab = block.tabs.find(({ id }) => id === itemId);
        return tab && { label: `${tab.label} content`, max: 1800, multiline: true, value: tab.body,
          change: (body) => update({ tabs: block.tabs.map((item) => item === tab ? { ...tab, body } : item) }) };
      }
      if (block.type === 'table' && field === 'column' && block.columns[itemId] != null) {
        return { label: 'Column heading', max: 65, value: block.columns[itemId],
          change: (value) => update({ columns: arrayUpdate(block.columns, Number(itemId), value) }) };
      }
      if (block.type === 'table' && field === 'row') {
        const row = block.rows.find(({ id }) => id === itemId);
        return row && row.cells[index] != null ? { label: block.columns[index], max: 240, multiline: false, value: row.cells[index],
          change: (value) => update({ rows: block.rows.map((item) => item === row
            ? { ...row, cells: arrayUpdate(row.cells, Number(index), value) } : item) }) } : null;
      }
      const property = block.type === 'section' && ['text', 'description'].includes(field) ? field :
        ['heading', 'text', 'button'].includes(block.type) ? 'text' : null;
      if (!property) return null;
      return { label: property === 'description' ? 'Description' : 'Text', max: 1800, value: block[property],
        change: (text) => update({ [property]: text }) };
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
    if (group === 'legal-section' && page.startsWith('legal:')) {
      const document = cms.legal.find(({ id }) => id === page.slice(6));
      const sections = document?.body.startsWith('## ') ? document.body.slice(3).split(/\n## /) : [];
      const index = Number(key);
      if (!sections[index] || !['heading', 'body'].includes(field)) return null;
      const [heading, ...lines] = sections[index].split('\n');
      const body = lines.join('\n');
      return { label: field === 'heading' ? 'Heading' : 'Section text', max: field === 'heading' ? 220 : 30000,
        multiline: field === 'body', value: field === 'heading' ? heading : body,
        change: (value) => {
          const section = field === 'heading' ? [value.replace(/[\r\n]/g, ' '), body] : [heading, value];
          const next = `## ${arrayUpdate(sections, index, section.join('\n')).join('\n## ')}`;
          change('legal', cms.legal.map((item) => item === document ? { ...item, body: next } : item));
        } };
    }
    if (group === 'plan' && ['title', 'description'].includes(field) && draft.plans[key]) {
      return { label: field === 'title' ? 'Tagline' : 'Description', max: field === 'title' ? 100 : 260,
        value: draft.plans[key][field], change: (value) => setDraft((current) => ({
          ...current, plans: { ...current.plans, [key]: { ...current.plans[key], [field]: value } },
        })) };
    }
    if (group === 'contact-field') {
      const item = cms.contact.fields.find((entry) => entry.key === key);
      if (!item) return null;
      return { label: 'Form field label', max: 55, value: item.label,
        change: (label) => change('contact', { ...cms.contact,
          fields: cms.contact.fields.map((entry) => entry.key === key ? { ...entry, label } : entry),
        }) };
    }
    if (group === 'announcement' && ['title', 'message', 'cta'].includes(field)) {
      const item = cms.announcements.find(({ id }) => id === key);
      return item && { label: { title: 'Title', message: 'Message', cta: 'Button label' }[field],
        max: { title: 100, message: 360, cta: 65 }[field], value: item[field],
        change: (value) => change('announcements', cms.announcements.map((entry) => entry === item ? { ...item, [field]: value } : entry)),
      };
    }
    if (group === 'product' || group === 'highlight') {
      if (!['title', 'description', 'benefit'].includes(field)) return null;
      const source = group === 'product' ? 'products' : 'home';
      const collection = group === 'product' ? 'items' : 'blocks';
      const values = cms[source][collection];
      const item = values.find(({ id }) => id === key);
      if (!item) return null;
      return { label: { title: 'Title', description: 'Description', benefit: 'Feature benefit' }[field], max: { title: group === 'highlight' ? 120 : 100, description: group === 'highlight' ? 440 : 480, benefit: 360 }[field],
        value: item[field], change: (value) => change(source, { ...cms[source], [collection]: values.map((entry) => entry === item ? { ...item, [field]: value } : entry) }) };
    }
    const config = {
      'branding.name': ['Brand name', 50],
      'contact.instructions': ['Form instructions', 350], 'contact.consent': ['Consent statement', 320],
      'contact.supportEmail': ['Support email', 254], 'contact.businessPhone': ['Business phone', 42],
      'contact.address': ['Address', 240], 'contact.hours': ['Hours', 110],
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
    if (message.type === 'outline' && Array.isArray(message.items)) {
      setOutline(message.items);
      return;
    }
    if (typeof message.target !== 'string') return;
    if (message.type === 'select') {
      setSelectionText({ [message.target]: message.text ?? '' });
      select(message.target);
    }
    if (message.type === 'edit' && typeof message.text === 'string') {
      const field = findText(message.target);
      if (field) field.change(message.text.slice(0, field.max));
    }
  }

  const [kind, key] = selected.split('.');
  const pageSettings = ['page.settings', 'document.media'].includes(selected) && cms.pages.find(({ id }) => id === page);
  const isCustom = pageSettings && !publicPages.some(({ id }) => id === page);
  const block = kind === 'block' && selected === `block.${key}` ? cms.design.blocks.find(({ id }) => id === key) : null;
  const field = findText(selected);
  const sectionIndex = cms.home.sections.findIndex(({ id }) => id === key);
  const homeSection = kind === 'section' ? cms.home.sections[sectionIndex] : null;
  const global = kind === 'site';
  const footerText = ['branding.tagline', 'navigation.footerTitle', 'navigation.copyright'].includes(selected);
  const stylePage = global || footerText || selected.startsWith('text.site.') ? 'site' : page;
  const styles = cms.design.styles;
  const style = styles.find((item) => item.page === stylePage && item.target === selected) ?? {};
  const styleChange = (next) => saveStyle(selected, stylePage, next);
  const footerOrHeader = selected === 'site.footer' || selected === 'site.header';
  const plan = kind === 'plan' ? draft.plans[key] : null;
  const product = kind === 'product' && cms.products.items.find(({ id }) => id === key);
  const highlight = kind === 'highlight' && cms.home.blocks.find(({ id }) => id === key);
  const updateHighlight = (field, value) => change('home', { ...cms.home,
    blocks: cms.home.blocks.map((item) => item === highlight ? { ...item, [field]: value } : item),
  });
  const updatePage = (field, value) => {
    const next = { ...pageSettings, [field]: value };
    change('pages', cms.pages.map((item) => item === pageSettings ? next : item));
  };
  const modeTitle = pageSettings ? 'Page settings' : kind === 'region' ? outlineLabel(outline.find((item) => item.target === selected) ?? { target: selected }, page) : selected === 'site.footer' ? 'Footer' : block ? typeLabel[block.type] : homeSection ? homeSections.find(({ id }) => id === key)?.label :
    field?.label ?? (kind === 'nav' || footerOrHeader ? 'Navigation' : global ? 'Appearance & branding' : plan ? 'Plan card' :
      kind === 'card' ? outline.find((item) => item.target === selected)?.label || 'Card' : product ? product.title : highlight ? highlight.title : 'Page elements');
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
  const groupFields = new Map();
  for (const entry of outline) {
    if (selected === 'page' || block || !entry.inline) continue;
    const location = entry.locations?.find((parents) => parents.includes(selected));
    if (!location) continue;
    const descriptor = findText(entry.target);
    if (!descriptor) continue;
    const parent = location[location.indexOf(selected) - 1] ?? selected;
    const fields = groupFields.get(parent) ?? [];
    fields.push({ ...descriptor, target: entry.target, label: descriptor.label === 'Text'
      ? entry.label || entry.text?.slice(0, 64) || 'Text' : descriptor.label });
    groupFields.set(parent, fields);
  }
  const tabs = [...groupFields].map(([target, fields]) => ({
    id: target,
    label: target === selected ? 'Text' : outlineLabel(outline.find((item) => item.target === target) ?? { target }, page).slice(0, 38),
    content: <TextFields fields={fields} />,
  }));
  if (block?.type === 'section') {
    const fields = ['text', 'description'].map((part) => {
      const target = `block.${block.id}.${part}`;
      return { ...findText(target), target };
    });
    tabs.unshift({ id: 'section-text', label: 'Text', content: <TextFields fields={fields} /> });
  }
  const selectedControls = pageSettings ? <Stack className="site-editor-fields" gap={2}>
          <Text label="Page title" maxLength={140} value={pageSettings.title} onChange={(value) => updatePage('title', value)} />
          {page !== 'home' && <Choose label="Visibility after website publish" value={pageSettings.state}
            options={['draft', 'published', 'archived'].map(option)} onChange={(value) => updatePage('state', value)} />}
          {isCustom && <>
            <label>Page slug<input key={pageSettings.slug} defaultValue={pageSettings.slug} maxLength={80} pattern="[a-z0-9][a-z0-9-]*"
              onBlur={(event) => {
                const value = event.target.value;
                if (!event.target.validity.valid || !value || cms.pages.some((item) => item.id !== page && item.slug === value)) {
                  event.target.value = pageSettings.slug;
                  return;
                }
                if (value === pageSettings.slug) return;
                updatePage('slug', value);
                setOutline([]);
                setPath(publicPagePath({ ...pageSettings, slug: value }));
              }} /></label>
            <Choose label="Template" value={pageSettings.template ?? 'article'} options={pageTemplates.map(({ id, label }) => [id, label])}
              onChange={(value) => updatePage('template', value)} />
            <Text label="Introduction" multiline maxLength={320} value={pageSettings.description} onChange={(value) => updatePage('description', value)} />
            <Text label="Page content" multiline maxLength={12000} value={pageSettings.body} onChange={(value) => updatePage('body', value)} />
            <Asset label="Header image" assets={assets} value={pageSettings.image} onChange={(value) => updatePage('image', value)} />
            {pageSettings.image && <Text label="Header image alternative text" maxLength={220} value={pageSettings.imageAlt ?? pageSettings.title}
              onChange={(value) => updatePage('imageAlt', value)} />}
            <Asset label="Header video" assets={assets} type="video/" value={pageSettings.video} onChange={(value) => updatePage('video', value)} />
            {pageSettings.video && <Text label="Header video label" maxLength={140} value={pageSettings.videoLabel}
              onChange={(value) => updatePage('videoLabel', value)} />}
            <Text label="Button label" maxLength={65} value={pageSettings.cta} onChange={(value) => updatePage('cta', value)} />
            <Text label="Button destination" value={pageSettings.href} onChange={(value) => updatePage('href', value)} />
          </>}
          <details className="site-editor-details"><summary>Search and sharing</summary>
            <Stack gap={2} className="site-editor-fields">
              <Text label="Browser and search title" maxLength={100} value={pageSettings.metaTitle} onChange={(value) => updatePage('metaTitle', value)} />
              <Text label="Search description" multiline maxLength={250} value={pageSettings.metaDescription} onChange={(value) => updatePage('metaDescription', value)} />
              <Check label="Allow search indexing" value={pageSettings.indexed !== false} onChange={(value) => updatePage('indexed', value)} />
              <Check label="Include in sitemap" value={pageSettings.sitemap !== false} onChange={(value) => updatePage('sitemap', value)} />
            </Stack>
          </details>
        </Stack> : block ? <BlockInspector value={block} page={page} assets={assets} blocks={cms.design.blocks} change={(next) => updateDesign('blocks', next)} select={select} hideText={Boolean(field) || block.type === 'section'} /> :
          footerOrHeader || kind === 'nav' ? <>
            {selected === 'site.footer' && <Stack className="site-editor-fields" gap={2}>
              <Choose label="Footer layout" value={cms.navigation.footerLayout} options={[['columns', 'Columns'], ['stacked', 'Stacked']]}
                onChange={(footerLayout) => change('navigation', { ...cms.navigation, footerLayout })} />
              <Check label="Show sample runway chart" value={cms.navigation.footerChart}
                onChange={(footerChart) => change('navigation', { ...cms.navigation, footerChart })} />
            </Stack>}
            <MenuInspector target={footerOrHeader ? `nav.${key}` : selected}
              navigation={cms.navigation} change={(next) => change('navigation', next)} select={select} />
          </> :
          selected === 'site.brand' ? <BrandInspector branding={cms.branding} update={(next) => change('branding', next)} assets={assets} /> :
          highlight ? <Stack className="site-editor-fields" gap={2}>
            {!tabs.length && <TextFields fields={['title', 'description'].map((name) => ({
              ...findText(`highlight.${key}.${name}`), target: name,
            }))} />}
            <Asset label="Image" value={highlight.image} assets={assets} onChange={(value) => updateHighlight('image', value)} />
            <Check label="Show card" value={highlight.enabled} onChange={(value) => updateHighlight('enabled', value)} />
          </Stack> : product ? <div className="site-editor-fields">
            <TextFields fields={['title', 'description', 'benefit'].filter((name) =>
              !outline.some((item) => item.target === `product.${key}.${name}`)).map((name) => ({
              ...findText(`product.${key}.${name}`), target: name,
            }))} />
            <Choose label="Category" options={cms.products.categories.filter(Boolean).map(option)} value={product.category} onChange={(value) => updateProduct('category', value)} />
            <Choose label="Availability" options={featureStatus.map(option)} value={product.status} onChange={(value) => updateProduct('status', value)} />
            <Choose label="Icon" options={productIcons.map(option)} value={product.icon} onChange={(value) => updateProduct('icon', value)} />
            {plans.map(({ id, name }) => <Check key={id} label={`Show ${name} as an associated plan`} value={product.plans.includes(id)}
              onChange={(checked) => updateProduct('plans', checked ? [...product.plans, id] : product.plans.filter((item) => item !== id))} />)}
            <Asset label="Feature image" value={product.image} onChange={(value) => updateProduct('image', value)} assets={assets} />
          </div> : plan ? <div className="site-editor-fields">
            {!tabs.length && <TextFields fields={['title', 'description'].map((name) => ({
              ...findText(`plan.${key}.${name}`), target: name,
            }))} />}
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
              <Choose label="Media placement" value={cms.home.heroPlacement} options={[['side', 'Beside the heading'], ['background', 'Behind the heading']]}
                onChange={(heroPlacement) => change('home', { ...cms.home, heroPlacement })} />
              <Asset label="Hero media" type={cms.home.heroVideo ? 'video/' : 'image/'} value={cms.home.heroMedia} onChange={(heroMedia) => change('home', { ...cms.home, heroMedia })} assets={assets} />
              {cms.home.heroMedia && cms.home.heroPlacement !== 'background' && (cms.home.heroVideo
                ? <Text label="Hero video label" maxLength={140} value={cms.home.heroVideoLabel} onChange={(heroVideoLabel) => change('home', { ...cms.home, heroVideoLabel })} />
                : <Text label="Hero image alternative text" maxLength={220} value={cms.home.heroAlt ?? 'BurnRate product preview'}
                  onChange={(heroAlt) => change('home', { ...cms.home, heroAlt })} />)}
              <Check label="Use video for hero media" value={cms.home.heroVideo} onChange={(heroVideo) => change('home', { ...cms.home, heroVideo, heroMedia: '' })} />
            </>}
          </div> : kind === 'region' ? <Stack gap={2}>
            <Button label="Add element after this section" isDisabled={cms.design.blocks.length >= 140}
              onClick={() => { setAdding(true); addButton.current?.focus(); }} />
            {['region.contact-panel', 'region.enquiry-form'].includes(selected) && <details className="site-editor-details site-editor-advanced">
              <summary>Contact form settings</summary>
              <CmsModule mode="contact" cms={cms} change={change} assets={assets} />
            </details>}
          </Stack> : selected === 'page' ? <>
            <OverviewOutline key={page} draft={draft} page={page} outline={outline} select={select} />
          </> : null;
  const appearance = block ? <DesignControls value={block.style ?? {}} spacer={block.type === 'spacer'}
    update={(style) => updateDesign('blocks', cms.design.blocks.map((item) => item === block ? { ...item, style } : item))} /> :
    !pageSettings && !['page', 'site.brand'].includes(selected) ? <DesignControls value={style} update={styleChange} /> : null;
  const inspectorTabs = field
    ? [{ id: 'content', label: 'Text', content: <TextFields fields={[{ ...field, target: selected }]} /> }]
    : [...tabs];
  if (selectedControls && (!field || block || kind === 'nav')) {
    inspectorTabs.push({ id: 'settings', label: inspectorTabs.length ? 'Settings' : 'Content', content: selectedControls });
  }
  if (appearance) inspectorTabs.push({ id: 'design', label: 'Design', content: appearance });
  if (!inspectorTabs.length) inspectorTabs.push({ id: 'content', label: 'Content', content: 'Select a text element to edit its content.' });
  return <section className="site-editor panel" aria-label="Website design board">
    <div className="site-editor-toolbar">
      <Choose label="Page" value={activePage.path} onChange={(value) => openPage(value)}
        options={choices.map(({ path: value, title }) => [value, title])} />
      <div className="site-editor-devices" role="group" aria-label="Preview size">
        {devices.map(([name, width, Icon]) => <button key={name} type="button" className="icon-button" aria-pressed={name === device}
          onClick={() => setDevice(name)} title={`${name} · ${width}px`} aria-label={`${name} preview`}><Icon size={17} /></button>)}
      </div>
      <div className="site-editor-tools">
        <button type="button" className="button secondary" aria-pressed={interact} onClick={() => setInteract(!interact)}>{interact ? <MousePointer2 size={15} /> : <Play size={15} />}
          {interact ? 'Edit' : 'Interact'}</button>
        <button type="button" className="icon-button" aria-label="Toggle properties panel" aria-pressed={inspector} onClick={() => setInspector(!inspector)}><PanelRight size={18} /></button>
        <div className="site-editor-add" onKeyDown={(event) => {
          if (event.key !== 'Escape' || !adding) return;
          event.stopPropagation();
          setAdding(false);
          addButton.current?.focus();
        }}>
          <button type="button" className="button secondary" ref={addButton} aria-expanded={adding} disabled={cms.design.blocks.length >= 140}
            onClick={() => setAdding(!adding)}><CirclePlus size={16} />Add element</button>
          {adding && <div className="site-editor-add-menu">{designElements.map((type) => <button type="button" key={type} onClick={() => add(type)}>{typeLabel[type]}</button>)}</div>}
        </div>
      </div>
    </div>
    <div className={`site-editor-layout ${inspector ? '' : 'site-editor-expanded'}`}>
      <Canvas key={activePage.path} path={activePage.path} device={device} zoom={zoom} draft={draft} selected={selected} focus={focus} interact={interact} receive={receive} />
      {inspector && <aside className="site-editor-inspector" aria-label="Canvas properties">
        <Stack className="site-editor-inspector-heading" gap={2}>
          <Stack direction="horizontal" wrap="wrap" gap={1}>
            <Button size="sm" variant="ghost" label="Elements" onClick={() => select('page', false, true)} />
            {cms.pages.some(({ id }) => id === page) && <Button size="sm" variant="ghost" label="Page settings"
              onClick={() => select('page.settings', false, true)} />}
          </Stack>
          <p className="muted">{activePage.title}</p>
          <h2 tabIndex={-1} ref={inspectorHeading}>{modeTitle}</h2>
        </Stack>
        <SelectionTabs key={`${page}/${selected}`} tabs={inspectorTabs} />
        {mode === 'products' && selected === 'page' && <button type="button" className="button secondary site-editor-add-feature"
          disabled={cms.products.items.length >= 70 || !cms.products.categories.some(Boolean)} onClick={addProduct}><CirclePlus size={16} />Add feature</button>}
        {mode === 'pages' && selected === 'page' && <details className="site-editor-details">
          <summary>Manage pages</summary>
          <Stack gap={3}>
            <Choose label="New page template" value={template} onChange={setTemplate} options={pageTemplates.map(({ id, label }) => [id, label])} />
            <Button label="Create page" isDisabled={cms.pages.length >= 65} onClick={createPage} />
            <Table idKey="id" data={cms.pages} density="compact" columns={[
              { key: 'title', header: 'Page', renderCell: (item) => <Button variant="ghost" label={item.title || 'Untitled page'} onClick={() => openPage(publicPagePath(item), 'page.settings')} /> },
              { key: 'state', header: 'Visibility', renderCell: (item) => item.state === 'published' ? 'Public on publish' : item.state },
            ]} />
          </Stack>
        </details>}
        {mode !== 'pricing' && ['page', 'page.settings'].includes(selected) && <details className="site-editor-details site-editor-advanced"><summary>More {mode === 'pages' ? 'page settings' : 'settings'}</summary>
          <CmsModule mode={mode} cms={cms} change={change} assets={assets} />
        </details>}
      </aside>}
    </div>
    <div className="site-editor-footer"><span aria-live="polite">{interact ? 'Interaction preview' : 'Choose an element in the list or on the preview. Double-click preview text to edit it in place.'}</span>
      <button type="button" className="site-editor-text-action" onClick={() => setZoom(!zoom)} aria-label={zoom ? 'Fit canvas to window' : 'Show actual canvas size'}>
        {zoom ? '100%' : 'Fit'} · {devices.find(([name]) => name === device)[1]} px
      </button>
    </div>
  </section>;
}
