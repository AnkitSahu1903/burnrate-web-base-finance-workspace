import { Button } from '@astryxdesign/core/Button';
import { useEffect, useRef, useState } from 'react';
import { Menu, X } from 'lucide-react';
import '@fontsource/playball/latin-400.css';
import { useData } from '../api.js';
import { assetUrl, inWindow, mergeCms, publicPagePath } from '../../../shared/cms.js';
import { withDefaultLegalDocuments } from '../../../shared/legal.js';
import { defaultWebsite } from '../../../shared/website.js';
import { pageMetadata } from '../../../shared/search.js';
import { Announcements, PublicDocument, SiteBrand, SiteNavigation } from './CmsContent.jsx';
import { ContactPage } from './ContactPage.jsx';
import { FaqPage } from './FaqPage.jsx';
import { FeaturesPage } from './FeaturesPage.jsx';
import { HomePage } from './HomePage.jsx';
import { MarketingFooter } from './MarketingFooter.jsx';
import { RunwayCalculatorPage } from './RunwayCalculatorPage.jsx';
import { PricingPage } from './PricingPage.jsx';
import { CookiePreferences } from './VisitorDialogs.jsx';
import { brandTypography, DesignContext, DesignSlot, DesignText, useCanvasBridge, visualStyle } from './VisualDesign.jsx';
import { useWebsiteAnalytics } from './website-analytics.js';
import './marketing.css';
import './editorial.css';
import './cms.css';

export const marketingPages = [
  { id: 'features', path: '/features', label: 'Features', legacyHash: 'features', Content: FeaturesPage },
  { id: 'calculator', path: '/runway-calculator', label: 'Runway calculator', legacyHash: 'calculator', Content: RunwayCalculatorPage },
  { id: 'pricing', path: '/pricing', label: 'Pricing', Content: PricingPage },
  { id: 'faq', path: '/faq', label: 'FAQ', legacyHash: 'faq', Content: FaqPage },
  { id: 'contact', path: '/contact', label: 'Contact', Content: ContactPage },
];

function usableLinks(links, cms) {
  const allowed = (href) => !href.startsWith('/legal/') && (!href.startsWith('/p/') || cms.pages.some((item) => publicPagePath(item) === href));
  const disabled = new Set(marketingPages.filter((page) => !cms.pages.some(({ id }) => id === page.id)).map(({ path }) => path));
  return links.map((item, index) => ({
    ...item, index, children: item.children?.map((child, i) => ({ ...child, index: i })).filter(({ href }) => !disabled.has(href) && allowed(href)) ?? [],
  })).filter(({ href }) => !disabled.has(href) && allowed(href));
}

export function MarketingLayout({ hasSession, page, signupHref = '/#register', trialEnabled }) {
  const root = useRef(null);
  const menuButton = useRef(null);
  const query = new URLSearchParams(window.location.search);
  const preview = query.get('cmsPreview') === '1';
  const editing = preview && query.get('cmsEditor') === '1' && window.parent !== window;
  const site = useData(preview ? '/admin/website/preview' : '/website');
  const frame = useCanvasBridge(root, editing, Boolean(site.data));
  const value = frame?.draft ?? site.data ?? { ...defaultWebsite, cms: mergeCms() };
  const cms = mergeCms(value.cms);
  const legalDocuments = preview ? cms.legal : withDefaultLegalDocuments(cms.legal);
  const path = page?.path ?? '/';
  const custom = page?.custom && cms.pages.find((item) => publicPagePath(item) === path);
  const legal = page?.custom && path.startsWith('/legal/') && legalDocuments.find(({ id }) => `/legal/${id}` === path);
  const pageConfig = page?.path === '/privacy' ? { title: 'Privacy policy', id: 'privacy' } : page?.custom ? custom || legal : cms.pages.find(({ id }) => id === (page?.id ?? 'home'));
  const designPage = legal ? `legal:${legal.id}` : pageConfig?.id ?? 'home';
  function region(target, scope = 'site') {
    const entry = cms.design.styles.find((item) => item.page === scope && item.target === target);
    return { ...visualStyle(entry), ...(editing && { 'data-canvas-target': target, 'data-canvas-active': frame?.selected === target ? 'true' : undefined }) };
  }
  const maintenance = !preview && cms.technical.maintenance && inWindow(cms.technical) && !legal;
  const [mobile, setMobile] = useState(false);
  const [preferences, setPreferences] = useState(false);
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('burnrate-site-theme'); } catch { return null; } });
  const analytics = useWebsiteAnalytics({ enabled: Boolean(site.data && !preview && !maintenance && cms.technical.analytics && pageConfig), path });
  const header = usableLinks(cms.navigation.header, cms);
  const footer = usableLinks(cms.navigation.footer, cms);

  useEffect(() => {
    document.title = pageConfig ? pageMetadata(path, pageConfig, cms.branding).title : 'Page unavailable | BurnRate';
    const icon = document.querySelector('link[rel=icon]');
    if (icon && cms.branding.favicon) icon.href = assetUrl(cms.branding.favicon, preview);
    if (page && !page.custom && window.location.pathname === '/') {
      window.history.replaceState(window.history.state, '', `${page.path}${window.location.search}`);
      window.scrollTo(0, 0);
    }
    const hash = window.location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView();

    if (!('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (target.hasAttribute('data-motion')) target.toggleAttribute('data-in-view', isIntersecting);
        if (!isIntersecting || target.dataset.revealState !== 'waiting') continue;
        target.dataset.revealState = 'shown';
        if (!target.hasAttribute('data-motion')) observer.unobserve(target);
      }
    }, { rootMargin: '0px 0px -36px 0px' });
    for (const element of root.current?.querySelectorAll('[data-reveal], [data-motion]') ?? []) {
      if (element.hasAttribute('data-reveal') && !element.dataset.revealState) element.dataset.revealState = 'waiting';
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [path, page, pageConfig, cms.branding, preview, value]);

  function changeTheme() {
    const next = (theme ?? cms.branding.theme) === 'dark' ? 'light' : 'dark';
    setTheme(next);
    try { localStorage.setItem('burnrate-site-theme', next); } catch { /* Storage is optional. */ }
  }

  const typography = brandTypography(cms.branding, preview);
  const style = {
    '--landing-violet': cms.branding.primary,
    '--landing-lavender': cms.branding.accent,
    '--landing-paper': cms.branding.background,
    '--landing-ink': cms.branding.ink,
    '--landing-line': cms.branding.border,
    '--landing-display': typography.head,
    '--cms-primary': cms.branding.primary, '--cms-accent': cms.branding.accent, '--cms-background': cms.branding.background,
    '--cms-ink': cms.branding.ink, '--cms-dark': cms.branding.dark, '--cms-border': cms.branding.border,
    '--cms-radius': `${cms.branding.radius}px`, '--cms-spacing': `${cms.branding.spacing}px`,
    '--cms-width': `${cms.branding.width}px`, '--heading': typography.head, '--cms-body-font': typography.body, fontFamily: typography.body,
  };
  const Content = page?.Content || HomePage;
  const settings = cms.technical;
  const banners = Boolean(site.data && pageConfig && !maintenance);
  const consentOpen = !preview && Boolean(site.data) && (preferences || (settings.analytics && !analytics.preference));
  function saveCookiePreference(value) {
    analytics.updatePreference(value);
    setPreferences(false);
  }
  return <DesignContext.Provider value={{ page: designPage, design: cms.design, preview, editing, selected: frame?.selected }}>
    <div className={`landing cms-site ${cms.branding.motion ? '' : 'cms-motion-off'}`} data-cms-theme={editing ? cms.branding.theme : theme ?? cms.branding.theme} data-canvas-editor={editing || undefined} data-canvas-interact={frame?.interact || undefined}
    style={style} ref={root} onClick={(event) => {
      if (event.target.closest('.cms-announcement, .cms-popup')) return;
      const link = event.target.closest('a');
      if (link?.closest('nav')) analytics.record('navigation');
      else if (link?.matches('.landing-button, .pricing-overview-link')) analytics.record('cta');
    }}>
    {typography.rules && <style>{typography.rules}</style>}
    <a className="landing-skip" href="#landing-main"><DesignText target="text.site.layout.skip-to-content">Skip to content</DesignText></a>
    {preview && !editing && <div className="cms-preview-note"><DesignText target="text.site.layout.website-draft-preview">Website draft preview</DesignText></div>}
    {banners && <Announcements items={cms.announcements} pageId={page?.id ?? 'home'} placement="top" preview={preview}
      hasSession={hasSession} returning={analytics.returning} record={analytics.record} />}
    <header {...region('site.header')} className={`landing-header ${cms.navigation.sticky ? '' : 'cms-header-static'}`} onKeyDown={(event) => {
      if (event.key === 'Escape' && mobile) { setMobile(false); menuButton.current?.focus(); }
    }}>
      <div className="landing-wrap landing-header-inner">
        <a href="/" className="landing-home" {...region('site.brand')} aria-label={`${cms.branding.name} home`} aria-current={page ? undefined : 'page'}>
          <SiteBrand branding={cms.branding} preview={preview} />
        </a>
        <div className="landing-header-actions"><a href={hasSession ? '/#overview' : '/#login'}>
          {hasSession ? 'Workspace' : <DesignText target="navigation.login">{cms.navigation.login}</DesignText>}</a>
          {settings.registration && <a className="landing-button" href={signupHref}><DesignText target="navigation.signup">{cms.navigation.signup}</DesignText></a>}
          <Button className="landing-menu" size="sm" isIconOnly ref={menuButton} aria-expanded={mobile} aria-controls="landing-navigation"
            label={mobile ? 'Close navigation' : 'Open navigation'} onClick={() => setMobile(!mobile)}
            icon={mobile ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />} />
        </div>
        <nav id="landing-navigation" className="landing-nav" data-open={mobile || undefined} aria-label="Product navigation">
          <SiteNavigation items={header} path={path} />
        </nav>
      </div>
    </header>
    <main id="landing-main" tabIndex={-1} {...region('page', designPage)}>
      {pageConfig && !maintenance && <DesignSlot slot="start" />}
      {preview && !site.data ? <div className="landing-wrap cms-document" role="status">{site.error || 'Loading website preview…'}</div> :
        maintenance ? <div className="landing-wrap cms-document"><h1>Website maintenance</h1><p>{settings.message}</p></div> :
          page?.custom && site.loading && !legal ? <div className="landing-wrap cms-document" role="status">Loading page…</div> :
            !pageConfig ? <div className="landing-wrap cms-document"><h1>Page unavailable</h1><p>{settings.missing}</p><a href="/">Go to BurnRate home</a></div> :
              page?.custom ? <PublicDocument key={path} item={pageConfig} preview={preview} legal={Boolean(legal)} hasSession={hasSession} /> :
                <Content signupHref={signupHref} trialEnabled={trialEnabled && settings.registration} site={value} ratesReady={Boolean(site.data)} ratesError={site.error}
                  preview={preview} record={analytics.record} />}
      {pageConfig && !maintenance && <DesignSlot slot="end" />}
      {banners && <Announcements items={cms.announcements} pageId={page?.id ?? 'home'} placement="content" preview={preview}
        hasSession={hasSession} returning={analytics.returning} record={analytics.record} pausePopup={consentOpen} />}
    </main>
    <MarketingFooter hasSession={hasSession} page={page} pages={footer} signupHref={signupHref} cms={cms} legalDocuments={legalDocuments} preview={preview} site={value}
      changeTheme={changeTheme} showPreferences={() => setPreferences(true)} />
    {consentOpen && <CookiePreferences settings={settings} save={saveCookiePreference} close={() => {
      if (analytics.preference) setPreferences(false);
      else saveCookiePreference('decline');
    }} />}
    </div>
  </DesignContext.Provider>;
}
