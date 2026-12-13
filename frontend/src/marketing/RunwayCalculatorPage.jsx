import { DesignSlot, DesignText, useDesign } from './VisualDesign.jsx';
import { defaultWebsite, runwayDefinitions } from '../../../shared/website.js';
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
  const { mark } = useDesign();
  return <section className="landing-wrap landing-calculator-detail" aria-labelledby="landing-scenarios-title" {...mark('region.scenarios')}>
    <div data-reveal>
      <h2 id="landing-scenarios-title"><DesignText target="text.calculator.scenarioTitle">Compare</DesignText> <DesignText target="text.calculator.scenarioAccent" className="landing-heading-accent">spending scenarios</DesignText></h2>
      <DesignText as="p" target="text.calculator.scenarioDescription">See how a 15% change in monthly expenses affects runway with the same cash and income.</DesignText>
    </div>
    <div className="landing-scenario-grid">
      {expenseScenarios.map(({ label, multiplier }) => {
        const result = forecast && project(cash, { expense: Math.round(forecast.expense * multiplier), income: forecast.income }, today);
        return <article className="landing-scenario-card" data-current={multiplier === 1 || undefined} key={label} data-reveal {...mark(`card.scenario-${multiplier}`)}>
          <DesignText as="h3" target={`text.calculator.scenario-${multiplier}.title`}>{label}</DesignText>
          <strong>{result ? runwayLabel(result) : '—'}</strong>
          {result && <dl>
            <div><dt><DesignText target={`text.calculator.scenario-${multiplier}.expenses`}>Monthly expenses</DesignText></dt><dd>{money(result.expense)}</dd></div>
            <div><dt><DesignText target={`text.calculator.scenario-${multiplier}.net-cash`}>Monthly net cash flow</DesignText></dt><dd data-flow={Math.sign(-result.net)}>{signedMoney(-result.net)}</dd></div>
          </dl>}
        </article>;
      })}
    </div>
  </section>;
}

export function RunwayCalculatorPage({ overview = false, site = defaultWebsite }) {
  const { mark } = useDesign();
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
  const calculator = <section className="landing-calculator landing-wrap" aria-labelledby="landing-calculator-title" {...(!overview && mark('region.calculator'))}>
      <div className="landing-calculator-intro" data-reveal>
        {overview ? <>
          <p className="landing-kicker"><DesignText target="text.calculator.runway-calculator">Runway calculator</DesignText></p>
          <h2 id="landing-calculator-title"><DesignText target="text.calculator.what-would-a">What would a</DesignText> <span className="landing-heading-accent"><DesignText target="text.calculator.change-in-spending">change in spending</DesignText></span> <DesignText target="text.calculator.do">do?</DesignText></h2>
          <p><DesignText target="text.calculator.try-different-amounts-to-see-how-long-your">Try different amounts to see how long your cash might last. This example assumes the same expenses and income each month.</DesignText></p>
        </> : <>
          <h1 className="landing-page-title" id="landing-calculator-title"><DesignText target="copy.calculator.title">{copy.title}</DesignText> <DesignText target="copy.calculator.accent" className="landing-heading-accent">{copy.accent}</DesignText></h1>
          <DesignText as="p" target="copy.calculator.description">{description}</DesignText>
        </>}
        <div className="landing-calculator-inputs" role="group" aria-label="Runway calculator inputs in Indian rupees">
          {calculatorFields.map(([key, label]) => <label key={key}>{label}<span><span aria-hidden="true">₹</span><input type="number" min="0" step="0.01" inputMode="decimal" value={values[key]} onChange={(event) => setValues({ ...values, [key]: event.target.value })} /></span></label>)}
        </div>
      </div>
      <figure className="landing-projection" data-reveal data-motion>
        <figcaption><Hourglass size={20} /> <DesignText target="text.calculator.resultTitle">Estimated cash runway</DesignText></figcaption>
        <div className="landing-projection-result" role="status">
          <strong>{forecast ? runwayLabel(forecast) : '—'}</strong>
          <p>{!forecast ? 'Enter a nonnegative amount in all three fields.' : forecast.net > 0 ? `${money(forecast.net)} in monthly net burn` : forecast.net === 0 ? 'Monthly income covers operating expenses.' : `${money(-forecast.net)} in monthly cash surplus`}</p>
        </div>
        {forecast && <div className="landing-balance-chart" data-reveal>
          <DesignText as="p" target="text.calculator.chart-title">{overview ? 'Projected cash balance' : 'Projected cash balance over 12 months'}</DesignText>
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
    <DesignSlot slot="after-calculator" />
    <RunwayScenarios cash={cash} forecast={forecast} today={today} />
    <DesignSlot slot="after-scenarios" />
    <section className="landing-wrap landing-calculator-detail landing-calculator-method" aria-labelledby="landing-method-title" data-reveal {...mark('region.method')}>
      <h2 id="landing-method-title"><DesignText target="text.calculator.methodTitle">How runway</DesignText> <DesignText target="text.calculator.methodAccent" className="landing-heading-accent">is calculated</DesignText></h2>
      <dl>
        <div><dt>{runwayDefinitions[0][0]}</dt><dd>{runwayDefinitions[0][1]}</dd></div>
        <div><dt>{runwayDefinitions[1][0]}</dt><dd>{runwayDefinitions[1][1]}</dd></div>
      </dl>
      <p><DesignText target="text.calculator.the-calculator-holds-income-and-expenses-st">The calculator holds income and expenses steady. In your workspace, BurnRate uses recorded cash and up to three completed months of operating activity. Recent months carry more weight. If there is no completed month with activity, BurnRate can estimate from the current month’s pace.</DesignText></p>
    </section>
    <DesignSlot slot="after-method" />
  </div>;
}
