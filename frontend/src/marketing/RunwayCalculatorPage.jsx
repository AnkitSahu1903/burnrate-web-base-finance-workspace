import { DesignText } from './VisualDesign.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { Hourglass } from 'lucide-react';
import { useState } from 'react';
import { project } from '../../../shared/finance.js';
import { money, runwayLabel, shortMoney, signedMoney } from '../api.js';
import { sample } from './sample.js';

const calculatorFields = [
  ['cash', 'Cash on hand'], ['expense', 'Monthly operating expenses'], ['income', 'Monthly operating income'],
];
const projectionMonths = [0, 3, 6, 9, 12];
const expenseScenarios = [
  { label: 'Spend 15% less', multiplier: .85 },
  { label: 'Current plan', multiplier: 1 },
  { label: 'Spend 15% more', multiplier: 1.15 },
];

function RunwayScenarios({ cash, forecast, today }) {
  return <section className="landing-wrap landing-calculator-detail" aria-labelledby="landing-scenarios-title">
    <div data-reveal>
      <h2 id="landing-scenarios-title">Compare <span className="landing-heading-accent">spending scenarios</span></h2>
      <p>See how a 15% change in monthly expenses affects runway with the same cash and income.</p>
    </div>
    <div className="landing-scenario-grid">
      {expenseScenarios.map(({ label, multiplier }) => {
        const result = forecast && project(cash, { expense: Math.round(forecast.expense * multiplier), income: forecast.income }, today);
        return <article className="landing-scenario-card" data-current={multiplier === 1 || undefined} key={label} data-reveal>
          <h3>{label}</h3>
          <strong>{result ? runwayLabel(result) : '—'}</strong>
          {result && <dl>
            <div><dt>Monthly expenses</dt><dd>{money(result.expense)}</dd></div>
            <div><dt>Monthly net cash flow</dt><dd data-flow={Math.sign(-result.net)}>{signedMoney(-result.net)}</dd></div>
          </dl>}
        </article>;
      })}
    </div>
  </section>;
}

export function RunwayCalculatorPage({ overview = false, site = defaultWebsite }) {
  const copy = site.content.calculator;
  const description = copy.description.replace('Enter your amounts in US dollars.', 'Enter your amounts in Indian rupees.');
  const [values, setValues] = useState({ cash: sample.cash / 100, expense: sample.expense / 100, income: sample.income / 100 });
  const amounts = calculatorFields.map(([key]) => {
    const value = values[key] === '' ? NaN : Number(values[key]);
    return value >= 0 ? Math.round(value * 100) : NaN;
  });
  const [cash, expense, income] = amounts;
  const today = new Date();
  const forecast = amounts.every(Number.isSafeInteger) ? project(cash, { expense, income }, today) : null;
  const balances = forecast ? projectionMonths.map((month) => Math.max(0, cash - forecast.net * month)) : [];
  const maxBalance = Math.max(1, ...balances);
  const calculator = <section className="landing-calculator landing-wrap" aria-labelledby="landing-calculator-title">
      <div className="landing-calculator-intro" data-reveal>
        {overview ? <>
          <p className="landing-kicker">Runway calculator</p>
          <h2 id="landing-calculator-title">What would a <span className="landing-heading-accent">change in spending</span> do?</h2>
          <p>Try different amounts to see how long your cash might last. This example assumes the same expenses and income each month.</p>
        </> : <>
          <h1 className="landing-page-title" id="landing-calculator-title"><DesignText target="copy.calculator.title">{copy.title}</DesignText> <DesignText target="copy.calculator.accent" className="landing-heading-accent">{copy.accent}</DesignText></h1>
          <DesignText as="p" target="copy.calculator.description">{description}</DesignText>
        </>}
        <div className="landing-calculator-inputs" role="group" aria-label="Runway calculator inputs in Indian rupees">
          {calculatorFields.map(([key, label]) => <label key={key}>{label}<span><span aria-hidden="true">₹</span><input type="number" min="0" step="0.01" inputMode="decimal" value={values[key]} onChange={(event) => setValues({ ...values, [key]: event.target.value })} /></span></label>)}
        </div>
      </div>
      <figure className="landing-projection" data-reveal data-motion>
        <figcaption><Hourglass size={20} /> Estimated cash runway</figcaption>
        <div className="landing-projection-result" role="status">
          <strong>{forecast ? runwayLabel(forecast) : '—'}</strong>
          <p>{!forecast ? 'Enter a nonnegative amount in all three fields.' : forecast.net > 0 ? `${money(forecast.net)} in monthly net burn` : forecast.net === 0 ? 'Monthly income covers operating expenses.' : `${money(-forecast.net)} in monthly cash surplus`}</p>
        </div>
        {forecast && <div className="landing-balance-chart" data-reveal>
          <p>{overview ? 'Projected cash balance' : 'Projected cash balance over 12 months'}</p>
          <ul>{projectionMonths.map((month, index) => <li key={month}>
            <span className="landing-balance-value">{shortMoney(balances[index])}</span>
            <span className="landing-balance-track" aria-hidden="true"><i style={{ '--balance': `${balances[index] / maxBalance * 100}%`, '--bar-index': index }} /></span>
            <span>{month === 0 ? 'Today' : `Mo ${month}`}</span>
          </li>)}</ul>
        </div>}
      </figure>
  </section>;
  if (overview) return calculator;
  return <div className="landing-planning">
    {calculator}
    <RunwayScenarios cash={cash} forecast={forecast} today={today} />
    <section className="landing-wrap landing-calculator-detail landing-calculator-method" aria-labelledby="landing-method-title" data-reveal>
      <h2 id="landing-method-title">How runway <span className="landing-heading-accent">is calculated</span></h2>
      <dl>
        <div><dt>Monthly net burn</dt><dd>Operating expenses minus operating income, when expenses are higher.</dd></div>
        <div><dt>Months of runway</dt><dd>Cash on hand divided by monthly net burn. At break-even, cash stays level. A surplus adds cash each month.</dd></div>
      </dl>
      <p>The calculator holds income and expenses steady. In your workspace, BurnRate uses recorded cash and up to three completed months of operating activity. Recent months carry more weight. If there is no completed month with activity, BurnRate can estimate from the current month’s pace.</p>
    </section>
  </div>;
}
