import { createContext, useContext, useEffect, useState } from 'react';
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
  function mark(target, { inline = false, global = false, style } = {}) {
    if (!context) return {};
    const page = global ? 'site' : context.page;
    const chosen = style ?? context.design.styles.find((entry) => entry.page === page && entry.target === target);
    return {
      ...visualStyle(chosen),
      ...(context.editing && {
        'data-canvas-target': target,
        'data-canvas-inline': inline ? 'true' : undefined,
        'data-canvas-active': context.selected === target ? 'true' : undefined,
      }),
    };
  }
  return { ...context, mark };
}

export function DesignText({ target, children, as: Element = 'span', className }) {
  const { page, design, mark } = useDesign();
  const override = target.startsWith('text.') && design?.styles.find((item) => item.page === page && item.target === target)?.text;
  return <Element className={className} {...mark(target, { inline: true })}>{typeof override === 'string' ? override : children}</Element>;
}

export function DesignSlot({ slot }) {
  const { page, design, preview, mark } = useDesign();
  const blocks = design?.blocks.filter((block) => block.page === page && block.slot === slot) ?? [];
  return blocks.map((block) => {
    const target = `block.${block.id}`;
    const editable = mark(target, { style: block.style, inline: ['heading', 'text', 'button'].includes(block.type) });
    const image = block.image && <img src={assetUrl(block.image, preview)} alt={block.alt || ''} loading="lazy" />;
    const button = <a className={`cms-design-link ${block.variant}`} href={block.href || undefined}>
      <span {...mark(target, { inline: true, style: {} })}>{block.text}</span></a>;
    switch (block.type) {
      case 'heading': return <div className="landing-wrap cms-design-block" key={block.id}><h2 {...editable}>{block.text}</h2></div>;
      case 'text': return <div className="landing-wrap cms-design-block" key={block.id}><p {...editable}>{block.text}</p></div>;
      case 'button': return <div className="landing-wrap cms-design-block" key={block.id}><div {...mark(target, { style: block.style })}>{button}</div></div>;
      case 'image': return <figure className="landing-wrap cms-design-block cms-design-image" key={block.id} {...editable}>
        {image || (preview && <span>Choose an image</span>)}</figure>;
      case 'divider': return <div className="landing-wrap cms-design-block" key={block.id}><hr {...editable} /></div>;
      case 'spacer': return <div className="landing-wrap cms-design-block cms-design-spacer" key={block.id} {...editable} />;
      default: return <section className="landing-wrap cms-design-block cms-design-section" key={block.id} {...editable}>
        <h2>{block.text}</h2>{block.description && <p>{block.description}</p>}{image}
      </section>;
    }
  });
}

const channel = 'burnrate-website-editor';

export function useCanvasBridge(root, enabled, authorized) {
  const [frame, setFrame] = useState(null);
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
      if (!element.isContentEditable) send('select', { target: element.dataset.canvasTarget,
        text: element.hasAttribute('data-canvas-inline') ? element.textContent : undefined });
    }
    function editText(event) {
      if (root.current?.dataset.canvasInteract === 'true') return;
      const element = event.target.closest('[data-canvas-inline="true"]');
      if (!element || element.isContentEditable) return;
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
    if (!frame?.focus) return;
    const target = root.current?.querySelector(`[data-canvas-target="${CSS.escape(frame.focus.target)}"]`);
    target?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  }, [root, frame?.focus?.request]);

  return enabled && authorized ? frame : null;
}
