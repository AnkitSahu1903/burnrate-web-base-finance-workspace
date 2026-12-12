import { ChartNoAxesCombined } from 'lucide-react';
import { shortMoney } from '../api.js';
import { DesignSlot, DesignText, useDesign } from './VisualDesign.jsx';
import { SiteBrand } from './CmsContent.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { sample, sampleForecast } from './sample.js';

const checkpointMonths = [0, .25, .5, .75, 1].map((fraction) => sampleForecast.months * fraction);

function scrollToLandingTop(event) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  const { hash } = event.currentTarget;
  const main = document.getElementById(hash.slice(1));
  if (!main) return;

  event.preventDefault();
  if (window.location.hash !== hash) window.history.pushState(window.history.state, '', hash);
  main.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

export function MarketingFooter({ hasSession, page, pages, signupHref, cms, legalDocuments, preview, showPreferences, site = defaultWebsite }) {
  const { mark } = useDesign();
  return <footer className="landing-footer landing-dark" {...mark('site.footer', { global: true })}>
    {cms.home.sections.some(({ id, enabled }) => id === 'signup' && enabled) && <div className="landing-wrap landing-footer-invite">
      <div data-reveal>
        <h2><DesignText target="copy.home.signupTitle">{site.content.home.signupTitle}</DesignText> <em><DesignText target="copy.home.signupAccent">{site.content.home.signupAccent}</DesignText></em></h2>
        <DesignText as="p" target="copy.home.signupDescription">{site.content.home.signupDescription}</DesignText>
      </div>
      <a className="landing-button" href={signupHref}>Create your workspace</a>
    </div>}
    <DesignSlot slot="after-signup" />
    <div className="landing-wrap landing-footer-inner">
      <div className="landing-footer-brand" data-reveal>
        <a href="/" className="landing-home" aria-label={`${cms.branding.name} home`}><SiteBrand branding={cms.branding} preview={preview} dark /></a>
        <DesignText as="p" target="branding.tagline">{cms.branding.tagline}</DesignText>
      </div>
      <nav className="landing-footer-nav" aria-label="Footer navigation" data-reveal>
        <div><DesignText as="h2" target="navigation.footerTitle">{cms.navigation.footerTitle}</DesignText><ul>{pages.filter(({ enabled }) => enabled).map(({ href, label, children, index }, position) => <li key={position}><a {...mark(`nav.footer.${index}`, { inline: true })} href={href} aria-current={page?.path === href ? 'page' : undefined}>{label}</a>{children?.filter(({ enabled }) => enabled).map((item, child) => <a key={child} {...mark(`nav.footer.${index}.${item.index}`, { inline: true })} href={item.href}>{item.label}</a>)}</li>)}</ul></div>
        <section>
          <h2>Account</h2>
          <ul>
            <li><a href={hasSession ? '/#overview' : '/#login'}>{hasSession ? 'Workspace' : cms.navigation.login}</a></li>
            {cms.technical.registration && <li><a href={signupHref}>{cms.navigation.signup}</a></li>}
          </ul>
        </section>
        <section>
          <h2>Legal</h2>
          <ul>
            {legalDocuments.map(({ id, title }) => <li key={id}>
              <a href={`/legal/${id}`} aria-current={page?.path === `/legal/${id}` ? 'page' : undefined}>{title}</a>
            </li>)}
            {!preview && cms.technical.analytics && <li>
              <button type="button" className="landing-footer-preferences" onClick={showPreferences}>Cookie preferences</button>
            </li>}
          </ul>
        </section>
      </nav>
      <figure className="landing-footer-chart" data-reveal>
        <figcaption><span className="landing-footer-chart-icon"><ChartNoAxesCombined size={18} /></span><strong>Cash runway example</strong><small>Sample data</small></figcaption>
        <dl className="landing-footer-metrics">
          <div><dt>Cash on hand</dt><dd>{shortMoney(sample.cash)}</dd></div>
          <div><dt>Monthly net burn</dt><dd>{shortMoney(sampleForecast.net)}</dd></div>
          <div><dt>Cash runway</dt><dd>{sampleForecast.months} <small>months</small></dd></div>
        </dl>
        <ol className="landing-footer-plot" role="list" aria-label="Projected cash balance">
          {checkpointMonths.map((month, index) => {
            const balance = Math.max(0, sample.cash - sampleForecast.net * month);
            return <li key={month} style={{ '--checkpoint': index }}>
              <span>{month === 0 ? 'Today' : 'Month ' + month}</span>
              <strong>{shortMoney(balance)}</strong>
              <span className="landing-footer-column" aria-hidden="true">
                <i style={{ '--balance': balance / sample.cash * 100 + '%' }} />
              </span>
            </li>;
          })}
        </ol>
        <p className="sr-only">At the same monthly burn, the sample cash balance falls to zero in {sampleForecast.months} months.</p>
      </figure>
    </div>
    <div className="landing-wrap landing-footer-base" data-motion><small>© {new Date().getFullYear()} <DesignText target="navigation.copyright">{cms.navigation.copyright}</DesignText></small><a href="#landing-main" onClick={scrollToLandingTop}>Back to top</a></div>
  </footer>;
}
