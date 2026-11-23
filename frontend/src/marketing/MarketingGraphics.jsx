import { Flame } from 'lucide-react';
import { shortMoney } from '../api.js';
import { latestMonth, sample, sampleForecast } from './sample.js';

export function OrbitRings() {
  return <>
    <span className="landing-orbit landing-orbit-outer"><i /><i /></span>
    <span className="landing-orbit landing-orbit-middle"><i /></span>
    <span className="landing-orbit landing-orbit-inner" />
  </>;
}

export function BurnInfographic() {
  const incomeShare = sample.income / sample.expense;
  const percent = new Intl.NumberFormat('en', { style: 'percent', maximumFractionDigits: 1 });
  return <figure className="landing-burn-graphic" data-reveal data-motion>
    <figcaption>
      <span className="landing-burn-icon" aria-hidden="true"><Flame size={22} /></span>
      <strong>How net burn adds up</strong>
      <small className="landing-sample">{latestMonth} example</small>
    </figcaption>
    <div className="landing-burn-orbits" aria-hidden="true"><OrbitRings /></div>
    <div className="landing-burn-equation" role="group" aria-label="Expenses minus income equals net burn">
      <div><span>Expenses</span><strong>{shortMoney(sample.expense, 'USD')}</strong></div>
      <span aria-hidden="true">−</span>
      <div><span>Income</span><strong>{shortMoney(sample.income, 'USD')}</strong></div>
      <span aria-hidden="true">=</span>
      <div><span>Net burn</span><strong>{shortMoney(sampleForecast.net, 'USD')}</strong></div>
    </div>
    <div className="landing-burn-breakdown">
      <strong>Share of operating expenses</strong>
      <div className="landing-burn-bar" style={{ '--income-share': `${incomeShare * 100}%` }} aria-hidden="true"><i /><i /></div>
      <ul className="landing-burn-key">
        <li><i /><span>Covered by income</span><strong>{percent.format(incomeShare)}</strong></li>
        <li><i /><span>Net burn</span><strong>{percent.format(1 - incomeShare)}</strong></li>
      </ul>
    </div>
  </figure>;
}
