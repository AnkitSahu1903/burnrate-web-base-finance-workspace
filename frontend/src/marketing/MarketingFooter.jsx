import { ChartNoAxesCombined } from 'lucide-react';
import { shortMoney } from '../api.js';
import { Brand } from '../ui.jsx';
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
        <ol className="landing-footer-plot" role="list" aria-label="Projected cash balance">
          {checkpointMonths.map((month, index) => {
            const balance = Math.max(0, sample.cash - sampleForecast.net * month);
            return <li key={month} style={{ '--checkpoint': index }}>
              <span>{month === 0 ? 'Today' : 'Month ' + month}</span>
              <strong>{shortMoney(balance, 'USD')}</strong>
              <span className="landing-footer-column" aria-hidden="true">
                <i style={{ '--balance': balance / sample.cash * 100 + '%' }} />
              </span>
            </li>;
          })}
        </ol>
        <p className="sr-only">At the same monthly burn, the sample cash balance falls to zero in {sampleForecast.months} months.</p>
      </figure>
    </div>
    <div className="landing-wrap landing-footer-wordmark" aria-hidden="true">
      <span>Burn</span><span>Rate.</span>
    </div>
    <div className="landing-wrap landing-footer-base" data-motion><small>© {new Date().getFullYear()} BurnRate</small><a href="/privacy" aria-current={page?.path === '/privacy' ? 'page' : undefined}>Privacy policy</a><a href="#landing-main" onClick={scrollToLandingTop}>Back to top</a></div>
  </footer>;
}
