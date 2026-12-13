import { useEffect, useId, useRef, useState } from 'react';
import { ChartNoAxesCombined, ChevronDown, Clock3, FileText, Link2, LockKeyhole, Send, Users, Wallet, X } from 'lucide-react';
import { Button } from '@astryxdesign/core/Button';
import { Field } from '@astryxdesign/core/Field';
import { FormLayout } from '@astryxdesign/core/FormLayout';
import { Heading } from '@astryxdesign/core/Heading';
import { Link } from '@astryxdesign/core/Link';
import { Text } from '@astryxdesign/core/Text';
import { Stack } from '@astryxdesign/core/Stack';
import { DesignText, useDesign, useDesignCopy } from './VisualDesign.jsx';
import { assetUrl, inWindow, publicContactFields } from '../../../shared/cms.js';
import { privacyPolicyId, termsAndConditionsId } from '../../../shared/legal.js';
import { api } from '../api.js';
import { Brand, ErrorBox, Modal } from '../ui.jsx';
import { OrbitRings } from './MarketingGraphics.jsx';
import { ContactSuccess } from './VisitorDialogs.jsx';

const icons = { chart: ChartNoAxesCombined, wallet: Wallet, file: FileText, team: Users, lock: LockKeyhole, link: Link2, clock: Clock3 };
export function SiteBrand({ branding, preview, dark = false }) {
  const logo = (dark && branding.darkLogo) || branding.logo;
  if (logo) return <img className="cms-logo" src={assetUrl(logo, preview)} alt={branding.name} />;
  return branding.name === 'BurnRate' ? <Brand /> : <DesignText as="strong" global className="cms-brand-name" target="branding.name">{branding.name}</DesignText>;
}

export function CmsMedia({ id, preview, video, label = '' }) {
  if (!id) return null;
  return video ? <video className="cms-media" src={assetUrl(id, preview)} controls playsInline preload="metadata" aria-label={label || 'Product video'} />
    : <img className="cms-media" src={assetUrl(id, preview)} alt={label} loading="lazy" />;
}

export function ProductCatalogue({ items, preview }) {
  const { mark } = useDesign();
  const visible = items.filter(({ status }) => status !== 'Hidden');
  if (!visible.length) return null;
  return <section className="landing-wrap cms-section" {...mark('region.feature-catalogue')}><DesignText as="h2" target="text.features.catalogueTitle">BurnRate feature catalogue</DesignText>
    <div className="cms-card-grid">{visible.map((item) => {
      const Icon = icons[item.icon] ?? FileText;
      return <article className="cms-card" key={item.id} {...mark(`product.${item.id}`)}><Icon size={20} aria-hidden="true" />
        <DesignText as="h3" target={`product.${item.id}.title`}>{item.title}</DesignText><DesignText as="p" target={`product.${item.id}.description`}>{item.description}</DesignText>{item.benefit && <DesignText as="p" target={`product.${item.id}.benefit`}>{item.benefit}</DesignText>}
        <small>{item.category} · {item.status}</small>
        {item.plans.length > 0 && <small>{item.plans.map((plan) => plan[0].toUpperCase() + plan.slice(1)).join(', ')}</small>}
        <CmsMedia id={item.image} preview={preview} label={item.title} />
      </article>;
    })}</div>
  </section>;
}

export function HomeHighlights({ items, preview }) {
  const { mark } = useDesign();
  const visible = items.filter(({ enabled }) => enabled);
  if (!visible.length) return null;
  return <section className="landing-wrap cms-section"><h2><DesignText target="text.content.burnrate-highlights">BurnRate highlights</DesignText></h2><div className="cms-card-grid">
    {visible.map((item) => <article className="cms-card" key={item.id} {...mark(`highlight.${item.id}`)}><DesignText as="h3" target={`highlight.${item.id}.title`}>{item.title}</DesignText><DesignText as="p" target={`highlight.${item.id}.description`}>{item.description}</DesignText>
      <CmsMedia id={item.image} preview={preview} label="" /></article>)}
  </div></section>;
}

export function PublicDocument({ item, preview, hasSession, legal }) {
  const { mark } = useDesign();
  const [status, setStatus] = useState(null);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!legal || !item.acceptance || !hasSession || preview) return;
    const controller = new AbortController();
    api('/website/legal/consent', { signal: controller.signal }).then((rows) =>
      setStatus(rows.find(({ document }) => document === item.id))).catch(() => {});
    return () => controller.abort();
  }, [item.id, item.acceptance, hasSession, legal, preview]);
  async function consent(accepted) {
    setBusy(true);
    try {
      await api('/website/legal/consent', { method: 'POST', body: { document: item.id, version: status.version, accepted } });
      setStatus({ ...status, accepted });
      setNotice(accepted ? 'Acceptance recorded.' : 'Acceptance withdrawn.');
    } catch (failure) { setNotice(failure.message); }
    finally { setBusy(false); }
  }
  const sections = legal && item.body.startsWith('## ') ? item.body.slice(3).split(/\n## /).map((section, index) => {
    const [heading, ...lines] = section.split('\n');
    return { id: `legal-section-${index + 1}`, heading, paragraphs: lines.join('\n').trim().split(/\n\s*\n/) };
  }) : null;
  const privacy = item.id === privacyPolicyId;
  return <article className={`landing-wrap cms-document ${legal ? 'cms-legal-document' : item.template === 'campaign' ? 'cms-campaign' : ''}`}>
    {legal && <Stack className="cms-legal-art cms-legal-art-start" aria-hidden="true">
      <Stack className="landing-faq-orbits">
        <OrbitRings />
        <Stack className="landing-faq-orbit-icon">{privacy ? <LockKeyhole /> : <FileText />}</Stack>
      </Stack>
    </Stack>}
    {legal && <Stack className="cms-legal-art cms-legal-art-end" aria-hidden="true">
      <Stack className="landing-faq-orbits">
        <OrbitRings />
        <Stack className="landing-faq-orbit-icon">{privacy ? <Users /> : <Link2 />}</Stack>
      </Stack>
    </Stack>}
    <DesignText as="h1" className="landing-page-title" target="document.title">{item.title}</DesignText>
    {item.description && <DesignText as="p" className="cms-intro" target="document.description">{item.description}</DesignText>}
    {legal && item.startsAt && <small><DesignText target="text.content.effective">Effective</DesignText> {new Date(item.startsAt).toLocaleDateString()}</small>}
    {(item.image || item.video) && <section {...mark('document.media', { label: 'Page media' })}>
      <CmsMedia id={item.image} preview={preview} label={item.imageAlt ?? item.title} />
      <CmsMedia id={item.video} preview={preview} video label={item.videoLabel || item.title} />
    </section>}
    {sections ? <Stack className="cms-prose cms-legal-prose" gap={4}>
      {sections.map(({ id, heading, paragraphs }) => <Stack as="section" key={id} gap={2}>
        <Heading level={2} id={id} color="inherit">{heading}</Heading>
        {paragraphs.map((paragraph, index) => <Text key={index} as="p" color="inherit">{paragraph}</Text>)}
      </Stack>)}
    </Stack> : <DesignText as="div" className="cms-prose" target="document.body">{item.body}</DesignText>}
    {legal && <Stack className="cms-legal-links" direction="horizontal" gap={3} wrap="wrap">
      <Link href="/contact" hasUnderline><DesignText target="text.content.contact-support">Contact support</DesignText></Link>
      {item.id === termsAndConditionsId && <Link href={`/legal/${privacyPolicyId}`} hasUnderline><DesignText target="text.content.read-the-privacy-policy">Read the Privacy Policy</DesignText></Link>}
      {item.id === privacyPolicyId && <Link href={`/legal/${termsAndConditionsId}`} hasUnderline><DesignText target="text.content.read-the-terms-and-conditions">Read the Terms and Conditions</DesignText></Link>}
    </Stack>}
    {item.cta && item.href && <a className="landing-button" href={item.href}><DesignText target="document.cta">{item.cta}</DesignText></a>}
    {item.attachment && <a className="landing-button" href={assetUrl(item.attachment, preview)}><DesignText target="text.content.download-document">Download document</DesignText></a>}
    {legal && item.acceptance && !preview && <div className="cms-legal-acceptance">
      {status ? <><p>{status.accepted ? 'You accepted this version.' : 'Review and accept this version.'}</p>
        <button className="landing-button" type="button" onClick={() => consent(!status.accepted)} disabled={busy}>
          {status.accepted ? 'Withdraw acceptance' : 'Accept this version'}
        </button></> : !hasSession && <a className="landing-button" href="/#login"><DesignText target="text.content.sign-in-to-record-acceptance">Sign in to record acceptance</DesignText></a>}
      {notice && <p role="status">{notice}</p>}
    </div>}
  </article>;
}

export function SiteNavigation({ items, path }) {
  const { mark } = useDesign();
  return items.filter(({ enabled }) => enabled).map((item, index) => {
    const children = item.children?.filter(({ enabled }) => enabled) ?? [];
    return children.length ? <details className="cms-nav-group" key={`${item.href}:${index}`} data-current={path === item.href || children.some(({ href }) => href === path) || undefined}><summary>
      <span {...mark(`nav.header.${item.index}`, { inline: true })}>{item.label}</span><ChevronDown size={14} aria-hidden="true" />
    </summary>
      <div><a href={item.href} aria-current={path === item.href ? 'page' : undefined}>{item.label}</a>
        {children.map(({ href, label, index: child }, childIndex) => <a key={`${href}:${childIndex}`} {...mark(`nav.header.${item.index}.${child}`, { inline: true })} href={href} aria-current={path === href ? 'page' : undefined}>{label}</a>)}</div></details>
      : <a key={`${item.href}:${index}`} {...mark(`nav.header.${item.index}`, { inline: true })} href={item.href} aria-current={path === item.href ? 'page' : undefined}>{item.label}</a>;
  });
}

export function Announcements({ items, pageId, placement, preview, hasSession, returning, record, pausePopup }) {
  const { editing, mark } = useDesign();
  const [dismissed, setDismissed] = useState(() => new Set());
  const [popupId, setPopupId] = useState('');
  const impressions = useRef(new Set());
  const active = items.filter((item) => {
    const audience = item.audience === 'all' || (hasSession && item.audience === 'signed-in') ||
      (item.audience === 'new' && !returning) || (item.audience === 'returning' && returning);
    return item.enabled && inWindow(item) && audience && (item.target === 'all' || item.target === pageId) && !dismissed.has(item.id);
  }).sort((a, b) => b.priority - a.priority);
  const popup = placement === 'content' && !pausePopup ? active.find(({ type, id }) => {
    if (editing || type !== 'popup') return false;
    try { return !sessionStorage.getItem(`burnrate-popup-${id}`); } catch { return true; }
  }) : null;
  const displayed = active.filter(({ type }) => type === (placement === 'top' ? 'bar' : 'banner')).slice(0, 1);
  const popupVisible = popup?.id === popupId && Boolean(popup);
  const previewPopup = editing && placement === 'content' ? active.find(({ type }) => type === 'popup') : null;
  function dismiss(item) {
    if (item.type === 'popup') {
      try { if (!preview) sessionStorage.setItem(`burnrate-popup-${item.id}`, '1'); } catch { /* Storage is optional. */ }
    }
    setDismissed((previous) => new Set([...previous, item.id]));
    record('dismiss', item.id);
  }
  useEffect(() => {
    if (!popup?.id) return;
    const timer = setTimeout(() => setPopupId(popup.id), popup.delay * 1000);
    return () => clearTimeout(timer);
  }, [popup?.id, popup?.delay]);
  useEffect(() => {
    for (const item of [...displayed, ...(popupVisible ? [popup] : [])]) {
      if (impressions.current.has(item.id)) continue;
      if (record('impression', item.id)) impressions.current.add(item.id);
    }
  }, [displayed, popupVisible, record]);
  const body = (item) => <>
    <DesignText as="p" target={`announcement.${item.id}.message`}>{item.message}</DesignText>
    {item.promo && <strong><DesignText target="text.content.use-code">Use code</DesignText> {item.promo}</strong>}
    <CmsMedia id={item.image} preview={preview} />
    {item.cta && item.href && <a className="landing-button" href={item.href} onClick={() => record('cta', item.id)}>
      <DesignText target={`announcement.${item.id}.cta`}>{item.cta}</DesignText>
    </a>}
  </>;
  return <>
    {[...displayed, ...(previewPopup ? [previewPopup] : [])].map((item) => <section className={`cms-announcement ${item.type === 'bar' ? 'cms-announcement-bar' : 'landing-wrap'}`} key={item.id} aria-label={item.title} {...mark(`announcement.${item.id}`)}>
      <Stack><DesignText as="strong" target={`announcement.${item.id}.title`}>{item.title}</DesignText>{body(item)}</Stack>
      {item.dismissible && <button className="icon-button" aria-label="Dismiss announcement" type="button" onClick={() => dismiss(item)}><X size={18} /></button>}
    </section>)}
    {popupVisible && <Modal title={popup.title} close={() => dismiss(popup)} className="cms-popup">{body(popup)}</Modal>}
  </>;
}

export function PublicContactForm({ site, preview, record, planSubject }) {
  const config = site.cms.contact;
  const { mark } = useDesign();
  const [sendLabel, sendMark] = useDesignCopy('text.contact.send-enquiry', 'Send enquiry');
  const fieldId = useId();
  const requestKey = useRef(null);
  const submitButton = useRef(null);
  const [error, setError] = useState('');
  const [submission, setSubmission] = useState(null);
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    if (preview) return setSubmission({ message: config.success });
    setBusy(true);
    setError('');
    const form = event.currentTarget;
    const body = Object.fromEntries(new FormData(form));
    if (planSubject) body.subject = planSubject;
    try {
      requestKey.current ??= crypto.randomUUID();
      const result = await api('/website/contact', { method: 'POST', body: { ...body, requestKey: requestKey.current } });
      if (result.created !== false) record('contact');
      requestKey.current = null;
      form.reset();
      setSubmission({ message: result.message });
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  if (!config.enabled) return null;
  return <section className="cms-contact" aria-labelledby="enquiry-title" {...mark('region.enquiry-form', { label: 'Enquiry form' })}><h2 id="enquiry-title"><DesignText target="text.content.send-an-enquiry">Send an enquiry</DesignText></h2>
    {config.instructions && <DesignText as="p" target="contact.instructions">{config.instructions}</DesignText>}
    <form className="cms-form" onSubmit={submit}>
      <FormLayout defaultOptionality="required">
        <Stack className="cms-form-grid">
          {publicContactFields(config.fields).map(({ key, label, placeholder }) => {
            const inputId = `${fieldId}-${key}`;
            const isMessage = key === 'message';
            return <section key={key} className={isMessage ? 'cms-wide' : undefined} {...mark(`contact-field.${key}`, { inline: true })}>
              <Field inputID={inputId} label={label} isRequired>
              {isMessage ? <textarea id={inputId} rows={5} name={key} required maxLength={5000} placeholder={placeholder} /> :
                <input id={inputId} name={key} type={key === 'email' ? 'email' : 'text'} autoComplete={key}
                  required maxLength={254} placeholder={placeholder} />}
              </Field>
            </section>;
          })}
        </Stack>
      </FormLayout>
      <input className="sr-only" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" />
      {error && <ErrorBox>{error}</ErrorBox>}
      <section {...sendMark}>
        <Button variant="primary" size="lg" width="100%" type="submit" label={busy ? 'Sending…' : sendLabel} isLoading={busy}
          icon={<Send aria-hidden="true" strokeWidth={1.75} />} ref={submitButton} />
      </section>
    </form>
    {submission && <ContactSuccess message={submission.message} preview={preview} close={() => setSubmission(null)} returnFocusRef={submitButton} />}
    {(config.supportEmail || config.businessPhone || config.address || config.hours) && <Stack className="cms-contact-details">
      {config.supportEmail && <p><DesignText target="text.content.support">Support ·</DesignText> <DesignText target="contact.supportEmail">{config.supportEmail}</DesignText></p>}{config.businessPhone && <DesignText as="p" target="contact.businessPhone">{config.businessPhone}</DesignText>}
      {config.address && <DesignText as="p" target="contact.address">{config.address}</DesignText>}{config.hours && <DesignText as="p" target="contact.hours">{config.hours}</DesignText>}
    </Stack>}
  </section>;
}
