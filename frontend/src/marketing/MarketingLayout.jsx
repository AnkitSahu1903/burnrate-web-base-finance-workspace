import { Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Brand } from '../ui.jsx';
import { ContactPage } from './ContactPage.jsx';
import { FaqPage } from './FaqPage.jsx';
import { FeaturesPage } from './FeaturesPage.jsx';
import { HomePage } from './HomePage.jsx';
import { MarketingFooter } from './MarketingFooter.jsx';
import { RunwayCalculatorPage } from './RunwayCalculatorPage.jsx';
import { PricingPage } from './PricingPage.jsx';
import './marketing.css';
import './editorial.css';

export const marketingPages = [
  { path: '/features', label: 'Features', legacyHash: 'features', Content: FeaturesPage },
  { path: '/runway-calculator', label: 'Runway calculator', legacyHash: 'calculator', Content: RunwayCalculatorPage },
  { path: '/pricing', label: 'Pricing', Content: PricingPage },
  { path: '/faq', label: 'FAQ', legacyHash: 'faq', Content: FaqPage },
  { path: '/contact', label: 'Contact', Content: ContactPage },
];

export function MarketingLayout({ hasSession, page, signupHref = '/#register', trialEnabled }) {
  const root = useRef(null);
  const menuButton = useRef(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    document.title = page ? `${page.label} | BurnRate` : 'BurnRate — Cash Flow and Runway';
    if (page && window.location.pathname === '/') {
      window.history.replaceState(window.history.state, '', `${page.path}${window.location.search}`);
      window.scrollTo(0, 0);
    }
    const hash = window.location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView();

    if (!('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        const hasAmbientMotion = target.hasAttribute('data-motion');
        if (hasAmbientMotion) target.toggleAttribute('data-in-view', isIntersecting);
        if (!isIntersecting || target.dataset.revealState !== 'waiting') continue;
        target.dataset.revealState = 'shown';
        if (!hasAmbientMotion) observer.unobserve(target);
      }
    }, { rootMargin: '0px 0px -36px 0px' });
    for (const element of root.current.querySelectorAll('[data-reveal], [data-motion]')) {
      if (element.hasAttribute('data-reveal')) element.dataset.revealState = 'waiting';
      observer.observe(element);
    }
    return () => observer.disconnect();
  }, [page]);

  const Content = page?.Content || HomePage;
  return <div className="landing" ref={root}>
    <a className="landing-skip" href="#landing-main">Skip to content</a>
    <header className="landing-header" onKeyDown={(event) => {
      if (event.key === 'Escape' && menuOpen) {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    }}>
      <div className="landing-wrap landing-header-inner">
        <a href="/" className="landing-home" aria-label="BurnRate home" aria-current={page ? undefined : 'page'}><Brand /></a>
        <div className="landing-header-actions"><a href={hasSession ? '/#overview' : '/#login'}>{hasSession ? 'Workspace' : 'Sign in'}</a><a className="landing-button" href={signupHref}>Sign up</a>
          <button type="button" className="landing-menu" ref={menuButton} aria-expanded={menuOpen} aria-controls="landing-navigation"
            aria-label={menuOpen ? 'Close navigation' : 'Open navigation'} onClick={() => setMenuOpen(!menuOpen)}>
            {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
          </button>
        </div>
        <nav id="landing-navigation" className="landing-nav" data-open={menuOpen || undefined} aria-label="Product navigation">{marketingPages.map(({ path, label }) => <a key={path} href={path} aria-current={page?.path === path ? 'page' : undefined}>{label}</a>)}</nav>
      </div>
    </header>
    <main id="landing-main" tabIndex={-1}>
      <Content signupHref={signupHref} trialEnabled={trialEnabled} />
    </main>
    <MarketingFooter hasSession={hasSession} page={page} pages={marketingPages} signupHref={signupHref} />
  </div>;
}
