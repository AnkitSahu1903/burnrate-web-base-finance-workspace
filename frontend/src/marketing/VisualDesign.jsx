import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { Stack } from '@astryxdesign/core/Stack';
import { Tab, TabList } from '@astryxdesign/core/TabList';
import { Table } from '@astryxdesign/core/Table';
import { assetUrl } from '../../../shared/cms.js';

const faces = {
  Manrope: "'Manrope Variable', Manrope, sans-serif",
  Inter: "'Inter Variable', Inter, sans-serif",
  System: 'system-ui, sans-serif',
  Georgia: 'Georgia, serif',
  Monospace: 'ui-monospace, monospace',
  heading: 'var(--heading)',
  body: 'var(--cms-body-font)',
};

export function brandTypography(branding, preview) {
  const font = (choice, id, family) => {
    if (choice !== 'Custom' || !/^[a-f0-9]{24}$/.test(id)) return [faces[choice], ''];
    return [`"${family}", sans-serif`, `@font-face{font-family:"${family}";src:url("${assetUrl(id, preview)}") format("woff2");font-weight:100 900;font-display:swap}`];
  };
  const [head, headRule] = font(branding.font, branding.headingFontAsset, 'BurnRate custom heading');
  const [body, bodyRule] = font(branding.bodyFont, branding.bodyFontAsset, 'BurnRate custom body');
  return { head, body, rules: headRule + bodyRule };
}

export function visualStyle(style) {
  if (!style) return {};
  const props = {};
  if (style.align && style.align !== 'inherit') props['--design-align'] = style.align;
  if (faces[style.font]) props['--design-font'] = faces[style.font];
  if (style.size != null) props['--design-size'] = `${style.size}px`;
  if (style.spacing != null) props['--design-spacing'] = `${style.spacing}px`;
  if (style.opacity != null) props['--design-opacity'] = style.opacity / 100;
  if (style.color) props['--design-color'] = style.color;
  if (style.background) props['--design-background'] = style.background;
  return {
    ...(Object.keys(props).length && { style: props, 'data-design-style': Object.keys(props).map((key) => key.slice(9)).join(' ') }),
    ...(style.motion && style.motion !== 'inherit' && { 'data-design-motion': style.motion, 'data-motion': '' }),
  };
}

export const DesignContext = createContext(null);

export function useDesign() {
  const context = useContext(DesignContext);
  function mark(target, { inline = false, global = false, style, label } = {}) {
    if (!context) return {};
    const page = global ? 'site' : context.page;
    const chosen = style ?? context.design.styles.find((entry) => entry.page === page && entry.target === target);
    return {
      ...visualStyle(chosen),
      ...(context.editing && {
        'data-canvas-target': target,
        'data-canvas-label': label,
        'data-canvas-inline': inline ? 'true' : undefined,
        'data-canvas-active': context.selected === target ? 'true' : undefined,
      }),
    };
  }
  return { ...context, mark };
}

export function useDesignCopy(target, fallback, { global = target.startsWith('text.site.'), label } = {}) {
  const { page, design, mark } = useDesign();
  const override = target.startsWith('text.') && design?.styles.find((item) => item.page === (global ? 'site' : page) && item.target === target)?.text;
  return [typeof override === 'string' ? override : fallback, mark(target, { inline: true, global, label })];
}

export function DesignText({ target, children, as: Element = 'span', className, global, label }) {
  const [text, editable] = useDesignCopy(target, children, { global, label });
  return <Element className={className} {...editable}>{text}</Element>;
}

function ContentTabs({ tabs, target }) {
  const prefix = useId();
  const [selected, setSelected] = useState(tabs[0]?.id);
  const active = tabs.find(({ id }) => id === selected) ?? tabs[0];
  if (!active) return null;
  return <Stack gap={3}>
    <TabList value={active.id} onChange={setSelected} role="tablist">
      {tabs.map(({ id, label }) => <Tab key={id} value={id} label={label} panelId={`${prefix}-${id}`} />)}
    </TabList>
    {tabs.map(({ id, label, body }) => <section key={id} id={`${prefix}-${id}`} role="tabpanel"
      aria-label={label} hidden={id !== active.id} tabIndex={0} className="cms-prose"><DesignText target={`${target}.tab.${id}.body`}>{body}</DesignText></section>)}
  </Stack>;
}

export function DesignSlot({ slot }) {
  const { page, design, preview, mark } = useDesign();
  const blocks = design?.blocks.filter((block) => block.page === page && block.slot === slot) ?? [];
  return blocks.map((block) => {
    const target = `block.${block.id}`;
    const editable = mark(target, { style: block.style, inline: ['heading', 'text'].includes(block.type) });
    const image = block.image && <img src={assetUrl(block.image, preview)} alt={block.alt || ''} loading="lazy" />;
    const button = <a className={`cms-design-link ${block.variant}`} href={block.href || undefined}>
      <DesignText target={`${target}.text`}>{block.text}</DesignText></a>;
    switch (block.type) {
      case 'tabs': return <section className="landing-wrap cms-design-block" key={block.id} {...editable}>
        <ContentTabs tabs={block.tabs} target={target} />
      </section>;
      case 'table': return <section className="landing-wrap cms-design-block" key={block.id} {...editable}>
        <Table idKey="id" data={block.rows} columns={block.columns.map((header, index) => ({
          header: <DesignText target={`${target}.column.${index}`}>{header}</DesignText>,
          key: String(index), renderCell: (row) => <DesignText target={`${target}.row.${row.id}.${index}`}>{row.cells[index]}</DesignText>,
        }))} />
      </section>;
      case 'heading': return <div className="landing-wrap cms-design-block" key={block.id}><h2 {...editable}>{block.text}</h2></div>;
      case 'text': return <div className="landing-wrap cms-design-block" key={block.id}><p {...editable}>{block.text}</p></div>;
      case 'button': return <div className="landing-wrap cms-design-block" key={block.id}><div {...mark(target, { style: block.style })}>{button}</div></div>;
      case 'image': return <figure className="landing-wrap cms-design-block cms-design-image" key={block.id} {...editable}>
        {image || (preview && <span>Choose an image</span>)}</figure>;
      case 'divider': return <div className="landing-wrap cms-design-block" key={block.id}><hr {...editable} /></div>;
      case 'spacer': return <div className="landing-wrap cms-design-block cms-design-spacer" key={block.id} {...editable} />;
      default: return <section className="landing-wrap cms-design-block cms-design-section" key={block.id} {...editable}>
        <DesignText as="h2" target={`${target}.text`}>{block.text}</DesignText>
        {block.description && <DesignText as="p" target={`${target}.description`}>{block.description}</DesignText>}{image}
      </section>;
    }
  });
}

const channel = 'burnrate-website-editor';

function canvasParents(node) {
  const parents = [];
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (parent.dataset.canvasTarget && parent.dataset.canvasTarget !== node.dataset.canvasTarget) {
      parents.push(parent.dataset.canvasTarget);
    }
  }
  return parents;
}

export function useCanvasBridge(root, enabled, authorized) {
  const [frame, setFrame] = useState(null);
  const outlineSignature = useRef('');
  useEffect(() => {
    if (!enabled || !authorized || window.parent === window) return;
    const origin = window.location.origin;
    const send = (type, payload = {}) => window.parent.postMessage({ channel, type, ...payload }, origin);
    const message = (event) => {
      if (event.source !== window.parent || event.origin !== origin || event.data?.channel !== channel) return;
      const input = event.data;
      if (input.type === 'snapshot' && input.draft?.cms?.design && input.draft.content && input.draft.plans) {
        setFrame({ draft: input.draft, selected: input.selected, interact: input.interact, focus: input.focus });
      }
      if (input.type === 'connect') send('ready');
    };
    function canvasClick(event) {
      const element = event.target.closest('[data-canvas-target]');
      if (event.target.closest('a')) event.preventDefault();
      if (root.current?.dataset.canvasInteract === 'true') return;
      if (!element) return;
      if (!element.isContentEditable) {
        event.preventDefault();
        event.stopPropagation();
      }
      if (!element.isContentEditable) {
        const target = element.dataset.canvasTarget;
        send('select', { target, text: element.hasAttribute('data-canvas-inline') ? element.textContent : undefined });
      }
    }
    function editText(event) {
      if (root.current?.dataset.canvasInteract === 'true') return;
      const element = event.target.closest('[data-canvas-inline="true"]');
      if (!element || element.isContentEditable || element.childElementCount) return;
      event.preventDefault();
      const before = element.textContent;
      let cancelled = false;
      element.contentEditable = 'plaintext-only';
      element.focus();
      const caret = window.getSelection();
      caret?.selectAllChildren(element);
      const finish = () => {
        const text = element.textContent.trim();
        element.textContent = before;
        element.removeAttribute('contenteditable');
        element.removeEventListener('keydown', keys);
        if (!cancelled && text !== before) send('edit', { target: element.dataset.canvasTarget, text });
      };
      const keys = (key) => {
        if (key.key !== 'Escape' && key.key !== 'Enter') return;
        key.preventDefault();
        cancelled = key.key === 'Escape';
        element.blur();
      };
      element.addEventListener('keydown', keys);
      element.addEventListener('blur', finish, { once: true });
    }
    const stopSubmit = (event) => { event.preventDefault(); event.stopPropagation(); };
    const site = root.current;
    window.addEventListener('message', message);
    site?.addEventListener('click', canvasClick, true);
    site?.addEventListener('dblclick', editText, true);
    site?.addEventListener('submit', stopSubmit, true);
    send('ready');
    return () => {
      window.removeEventListener('message', message);
      site?.removeEventListener('click', canvasClick, true);
      site?.removeEventListener('dblclick', editText, true);
      site?.removeEventListener('submit', stopSubmit, true);
    };
  }, [root, enabled, authorized]);

  useEffect(() => {
    const site = root.current;
    if (!enabled || !authorized || !frame || !site) return;
    const items = new Map();
    const nodes = site.querySelectorAll('[data-canvas-target]');
    for (const node of nodes) {
      const target = node.dataset.canvasTarget;
      const parents = canvasParents(node);
      const previous = items.get(target);
      if (previous) {
        previous.locations.push(parents);
        continue;
      }
      const inline = node.hasAttribute('data-canvas-inline');
      const element = inline ? node.closest('h1,h2,h3,h4,h5,h6,p,dt,dd,a,button,th,summary,label')?.tagName : undefined;
      const label = node.dataset.canvasLabel || (!inline && node.querySelector('h1,h2,h3,legend')?.textContent) ||
        ({ H1: 'Heading', H2: 'Heading', H3: 'Heading', H4: 'Heading', H5: 'Heading', H6: 'Heading', P: 'Paragraph',
          A: 'Link label', BUTTON: 'Button label', TH: 'Column heading', SUMMARY: 'Question', LABEL: 'Field label' })[element] || undefined;
      const text = inline ? node.textContent.trim() : '';
      items.set(target, {
        target, inline, label, text, multiline: element === 'P' || element === 'DD',
        locations: [parents],
      });
    }
    const outline = [...items.values()];
    const signature = JSON.stringify(outline);
    if (signature === outlineSignature.current) return;
    outlineSignature.current = signature;
    window.parent.postMessage({ channel, type: 'outline', items: outline }, window.location.origin);
  }, [root, enabled, authorized, frame]);

  useEffect(() => {
    if (!frame?.focus) return;
    const target = root.current?.querySelector(`[data-canvas-target="${CSS.escape(frame.focus.target)}"]`);
    if (!target) return;
    for (let parent = target.parentElement; parent; parent = parent.parentElement) {
      if (parent.tagName === 'DETAILS' && !parent.querySelector('summary')?.contains(target)) parent.open = true;
    }
    target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }, [root, frame?.focus?.request]);

  return enabled && authorized ? frame : null;
}
