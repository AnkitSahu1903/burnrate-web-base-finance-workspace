import { ChartNoAxesCombined } from 'lucide-react';
import { shortMoney } from '../api.js';
import { Brand } from '../ui.jsx';
import { sample, sampleForecast } from './sample.js';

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

export function MarketingFooter({ hasSession, page, pages, signupHref }) {
  return <footer className="landing-footer landing-dark">
    <div className="landing-wrap landing-footer-invite">
      <div data-reveal>
        <h2>See what your <em>cash can do.</em></h2>
        <p>Open a workspace and see what your numbers say about the months ahead.</p>
      </div>
      <a className="landing-button" href={signupHref}>Create your workspace</a>
    </div>
    <div className="landing-wrap landing-footer-inner">
      <div className="landing-footer-brand" data-reveal>
        <a href="/" className="landing-home" aria-label="BurnRate home"><Brand /></a>
        <p>Track spending, understand your cash position, and plan your runway.</p>
      </div>
      <nav className="landing-footer-nav" aria-label="Footer navigation" data-reveal>
        <div><h2>Explore</h2><ul>{pages.map(({ path, label }) => <li key={path}><a href={path} aria-current={page?.path === path ? 'page' : undefined}>{label}</a></li>)}</ul></div>
        <div><h2>Account</h2><ul><li><a href={hasSession ? '/#overview' : '/#login'}>{hasSession ? 'Workspace' : 'Sign in'}</a></li><li><a href={signupHref}>Sign up</a></li></ul></div>
      </nav>
      <figure className="landing-footer-chart" data-reveal>
        <figcaption><span className="landing-footer-chart-icon"><ChartNoAxesCombined size={18} /></span><strong>Cash runway example</strong><small>Sample data</small></figcaption>
        <dl className="landing-footer-metrics">
          <div><dt>Cash on hand</dt><dd>{shortMoney(sample.cash, 'USD')}</dd></div>
          <div><dt>Monthly net burn</dt><dd>{shortMoney(sampleForecast.net, 'USD')}</dd></div>
          <div><dt>Cash runway</dt><dd>{sampleForecast.months} <small>months</small></dd></div>
        </dl>
        <div className="landing-footer-trend" aria-hidden="true">
          <div className="landing-footer-plot">
            <span className="landing-footer-trace" />
            <span className="landing-footer-marker" />
          </div>
          <div className="landing-footer-axis"><span>Today</span><span>Month {sampleForecast.months}</span></div>
        </div>
        <p className="sr-only">At the same monthly burn, the sample cash balance falls to zero in {sampleForecast.months} months.</p>
      </figure>
    </div>
    <div className="landing-wrap landing-footer-wordmark" aria-hidden="true" data-reveal>
      <span>Burn</span><span>Rate.</span>
    </div>
    <div className="landing-wrap landing-footer-base" data-motion><small>© {new Date().getFullYear()} BurnRate</small><a href="/privacy" aria-current={page?.path === '/privacy' ? 'page' : undefined}>Privacy policy</a><a href="#landing-main" onClick={scrollToLandingTop}>Back to top</a></div>
  </footer>;
}
