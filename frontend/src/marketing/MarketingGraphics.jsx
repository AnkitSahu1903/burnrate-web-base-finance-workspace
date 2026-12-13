import { DesignText } from './VisualDesign.jsx';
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
      <strong><DesignText target="text.calculator.graphic.how-net-burn-adds-up">How net burn adds up</DesignText></strong>
      <small className="landing-sample">{latestMonth} <DesignText target="text.calculator.graphic.example">example</DesignText></small>
    </figcaption>
    <div className="landing-burn-orbits" aria-hidden="true"><OrbitRings /></div>
    <div className="landing-burn-equation" role="group" aria-label="Expenses minus income equals net burn">
      <div><span><DesignText target="text.calculator.graphic.expenses">Expenses</DesignText></span><strong>{shortMoney(sample.expense)}</strong></div>
      <span aria-hidden="true">−</span>
      <div><span><DesignText target="text.calculator.graphic.income">Income</DesignText></span><strong>{shortMoney(sample.income)}</strong></div>
      <span aria-hidden="true">=</span>
      <div><span><DesignText target="text.calculator.graphic.net-burn">Net burn</DesignText></span><strong>{shortMoney(sampleForecast.net)}</strong></div>
    </div>
    <div className="landing-burn-breakdown">
      <strong><DesignText target="text.calculator.graphic.share-of-operating-expenses">Share of operating expenses</DesignText></strong>
      <div className="landing-burn-bar" style={{ '--income-share': `${incomeShare * 100}%` }} aria-hidden="true"><i /><i /></div>
      <ul className="landing-burn-key">
        <li><i /><span><DesignText target="text.calculator.graphic.covered-by-income">Covered by income</DesignText></span><strong>{percent.format(incomeShare)}</strong></li>
        <li><i /><span><DesignText target="text.calculator.graphic.net-burn-2">Net burn</DesignText></span><strong>{percent.format(1 - incomeShare)}</strong></li>
      </ul>
    </div>
  </figure>;
}
