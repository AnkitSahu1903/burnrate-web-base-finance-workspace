import { DesignText, useDesign } from './VisualDesign.jsx';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import './workflow.css';

const steps = [
  ['Record', 'Add income and expenses or import a bank statement.'],
  ['Reconcile', 'Review duplicates and confirm the closing balance.'],
  ['Understand', 'See your burn rate, biggest expenses, and cash runway.'],
  ['Plan', 'Test spending changes and share the results.'],
];
const lastStep = steps.length - 1;

function scrollProgress(section, list, marker, stacked) {
  const firstCenter = list.getBoundingClientRect().top + marker.offsetHeight / 2;
  const sectionTop = section.getBoundingClientRect().top;
  const anchor = Number.parseFloat(getComputedStyle(section).scrollMarginTop) || 0;
  // Align the start with the section's deep link so it opens on Record.
  const guide = Math.min(window.innerHeight * .7, firstCenter - sectionTop + anchor);
  const distance = guide - firstCenter;
  if (distance <= 0) return 0;

  if (!stacked) {
    const travel = Math.max(96, guide - Math.max(anchor + 24, window.innerHeight * .2));
    return Math.min(distance / travel, 1) * lastStep;
  }

  // The vertical segments can have different heights when descriptions wrap.
  const items = list.children;
  for (let step = 1; step < items.length; step++) {
    const end = items[step].offsetTop;
    if (distance > end) continue;
    const start = items[step - 1].offsetTop;
    return step - 1 + (distance - start) / (end - start);
  }
  return lastStep;
}

export function WorkflowTimeline() {
  const { mark } = useDesign();
  const group = useId();
  const sectionRef = useRef(null);
  const listRef = useRef(null);
  const active = useRef(0);
  const manualAt = useRef(null);
  const [selection, setSelection] = useState({ index: 0, sparkle: false });

  const selectStep = useCallback((index, sparkle) => {
    if (index === active.current) return;
    active.current = index;
    setSelection({ index, sparkle });
  }, []);

  useEffect(() => {
    const section = sectionRef.current;
    const list = listRef.current;
    const marker = list.querySelector('.workflow-number');
    const stacked = window.matchMedia('(max-width: 760px)');
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;

    function update(sparkle) {
      if (manualAt.current !== null && Math.abs(window.scrollY - manualAt.current) < 8) return;
      manualAt.current = null;
      const progress = scrollProgress(section, list, marker, stacked.matches);
      // Keep the most recently reached step highlighted between markers in either direction.
      const lower = Math.min(lastStep, Math.floor(progress + .01));
      const upper = Math.max(0, Math.ceil(progress - .01));
      const index = Math.min(upper, Math.max(lower, active.current));
      const animated = !reducedMotion.matches && !section.closest('.cms-motion-off');
      list.style.setProperty('--workflow-progress', animated ? progress.toFixed(3) : index);
      selectStep(index, sparkle && animated);
    }

    function schedule() {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        update(true);
      });
    }

    update(false);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    reducedMotion.addEventListener('change', schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
      reducedMotion.removeEventListener('change', schedule);
    };
  }, [selectStep]);

  function selectManually(index) {
    manualAt.current = window.scrollY;
    listRef.current.style.setProperty('--workflow-progress', index);
    selectStep(index, true);
  }

  return <section className="landing-workflow" id="how-it-works" aria-labelledby="workflow-title" {...mark('region.workflow', { label: 'How it works' })} ref={sectionRef}>
    <div className="landing-wrap">
      <header className="workflow-intro" data-reveal>
        <p className="landing-kicker"><DesignText target="text.home.workflow.how-it-works">How it works</DesignText></p>
        <h2 id="workflow-title"><DesignText target="text.home.workflow.from-bank-statement-to">From bank statement to</DesignText> <span className="landing-heading-accent"><DesignText target="text.home.workflow.cash-decision">cash decision.</DesignText></span></h2>
        <p><DesignText target="text.home.workflow.four-steps-to-see-where-your-money-went-and">Four steps to see where your money went and what you can afford next.</DesignText></p>
      </header>
      <fieldset className="workflow-selector">
        <legend className="sr-only">Select a workflow step</legend>
        <ol className="workflow-steps" role="list" data-reveal ref={listRef}>
          {steps.map(([title, detail], index) => <li key={title} style={{ '--workflow-step': index, '--workflow-delay': `${90 + index * 120}ms` }}>
            <label className="workflow-option">
              <input className="sr-only" type="radio" name={group} value={title} checked={index === selection.index}
                aria-labelledby={`${group}-title-${index}`} aria-describedby={`${group}-detail-${index}`}
                onChange={() => selectManually(index)} />
              <span className="workflow-number" aria-hidden="true">
                {index + 1}
                {index === selection.index && selection.sparkle && <span className="workflow-sparks"><i /><i /><i /><i /><i /></span>}
              </span>
              <span className="workflow-copy"><span className="workflow-title" id={`${group}-title-${index}`}>{title}</span>
                <span className="workflow-detail" id={`${group}-detail-${index}`}>{detail}</span></span>
            </label>
          </li>)}
        </ol>
      </fieldset>
    </div>
  </section>;
}
