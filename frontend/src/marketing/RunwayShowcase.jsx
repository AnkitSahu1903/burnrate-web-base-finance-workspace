import { DesignText, useDesign } from './VisualDesign.jsx';
import { ChartNoAxesCombined, Flame, Wallet } from 'lucide-react';
import { useRef, useState } from 'react';
import { project } from '../../../shared/finance.js';
import { runwayLabel, shortMoney } from '../api.js';
import { cashFlow, sample } from './sample.js';

const scenarios = [
  { label: 'Current pace', expense: sample.expense },
  { label: 'Lower spend', expense: Math.round(sample.expense * .85) },
  { label: 'Higher spend', expense: Math.round(sample.expense * 1.15) },
];
const months = [0, 3, 6, 9, 12];

export function RunwayShowcase() {
  const { mark } = useDesign();
  const [active, setActive] = useState(0);
  const pointer = useRef(null);
  const [pan, setPan] = useState(0);
  const scenario = scenarios[active];
  const forecast = project(sample.cash, { expense: scenario.expense, income: sample.income }, new Date());

  function startSwipe(event) {
    if (!event.isPrimary || event.button !== 0) return;
    pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveSwipe(event) {
    const start = pointer.current;
    if (start?.id !== event.pointerId) return;
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (Math.abs(x) > Math.abs(y)) setPan(Math.max(-34, Math.min(34, x * .28)));
  }

  function cancelSwipe(event) {
    if (pointer.current?.id !== event.pointerId) return;
    pointer.current = null;
    setPan(0);
  }

  function endSwipe(event) {
    const start = pointer.current;
    if (start?.id !== event.pointerId) return;
    cancelSwipe(event);
    const x = event.clientX - start.x;
    const y = event.clientY - start.y;
    if (Math.abs(x) < 36 || Math.abs(x) < Math.abs(y) * 1.4) return;
    setActive((index) => (index + (x < 0 ? 1 : -1) + scenarios.length) % scenarios.length);
  }

  return <div className="runway-showcase" {...mark('card.workspace-example', { label: 'Workspace example' })} data-scenario={active}>
    <div className="runway-showcase-stage" style={{ '--showcase-pan': pan + 'px' }} data-panning={pan !== 0 || undefined}
      onPointerDown={startSwipe} onPointerMove={moveSwipe} onPointerUp={endSwipe}
      onPointerCancel={cancelSwipe} onLostPointerCapture={cancelSwipe}>
      <div className="runway-showcase-halo" aria-hidden="true" />
      <div className="runway-showcase-slip runway-showcase-slip-ledger" aria-hidden="true">
        <span><Wallet size={15} /> <DesignText target="text.home.showcase.cash-on-hand">Cash on hand</DesignText></span>
        <strong>{shortMoney(sample.cash)}</strong>
        <div><i /><i /><i /><i /></div>
      </div>
      <div className="runway-showcase-slip runway-showcase-slip-burn" aria-hidden="true">
        <span><Flame size={15} /> <DesignText target="text.home.showcase.monthly-burn">Monthly burn</DesignText></span>
        <strong>{shortMoney(forecast.net)}</strong>
        <div className="runway-showcase-mini">{cashFlow.map(([month, , expense]) => <i key={month} style={{ height: expense / 60 * 100 + '%' }} />)}</div>
      </div>
      <figure className="runway-showcase-card" id="runway-showcase-result">
        <figcaption><ChartNoAxesCombined size={19} aria-hidden="true" /> <DesignText target="text.home.showcase.runway-forecast">Runway forecast</DesignText> <small><DesignText target="text.home.showcase.sample-data">Sample data</DesignText></small></figcaption>
        <div className="runway-showcase-result" role="status" aria-atomic="true">
          <strong key={active}>{runwayLabel(forecast)}</strong>
          <span>{scenario.label} · {shortMoney(forecast.net)} <DesignText target="text.home.showcase.net-burn-per-month">net burn per month</DesignText></span>
        </div>
        <div className="runway-showcase-chart">
          <p><DesignText target="text.home.showcase.projected-cash-balance">Projected cash balance</DesignText></p>
          <ol>{months.map((month, index) => {
            const balance = Math.max(0, sample.cash - forecast.net * month);
            return <li key={month}>
              <div aria-hidden="true"><i style={{ '--balance': balance / sample.cash * 100 + '%', '--column': index }} /></div>
              <span>{month ? 'Mo ' + month : 'Today'}</span>
              <span className="sr-only">{shortMoney(balance)}</span>
            </li>;
          })}</ol>
        </div>
      </figure>
    </div>
    <div className="runway-showcase-controls" role="group" aria-label="Sample spending scenario">
      {scenarios.map(({ label }, index) => <button type="button" key={label} aria-pressed={index === active}
        aria-controls="runway-showcase-result" onClick={() => setActive(index)}>{label}</button>)}
    </div>
    <p className="runway-showcase-hint"><DesignText target="text.home.showcase.drag-or-select-a-scenario-to-compare">Drag or select a scenario to compare</DesignText></p>
  </div>;
}
