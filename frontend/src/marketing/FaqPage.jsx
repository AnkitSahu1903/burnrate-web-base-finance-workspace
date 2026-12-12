import { DesignText } from './VisualDesign.jsx';
import { defaultWebsite, faqItems } from '../../../shared/website.js';
import { ChevronDown, CircleHelp } from 'lucide-react';
import { OrbitRings } from './MarketingGraphics.jsx';

export function FaqPage({ overview = false, site = defaultWebsite }) {
  const copy = site.content.faq;
  return <MarketingFaq id="landing-faq-title" title={copy.title} accent={copy.accent} items={faqItems(copy, overview)} overview={overview} pageTitle={!overview} editCopy />;
}

export function MarketingFaq({ id, title, accent, items, overview = false, pageTitle = false, editCopy = false }) {
  const Title = pageTitle ? 'h1' : 'h2';
  const editableCount = pageTitle ? faqItems(defaultWebsite.content.faq, false).length - 1 : items.length;
  return <section className={`landing-faq${overview ? ' landing-faq-overview' : ''}`} aria-labelledby={id}>
    <div className="landing-wrap landing-faq-inner">
      <div className="landing-faq-lead" data-reveal data-motion>
        <Title className={pageTitle ? 'landing-page-title' : undefined} id={id}>{editCopy ? <DesignText target="copy.faq.title">{title}</DesignText> : title} <span className="landing-heading-accent">{editCopy ? <DesignText target="copy.faq.accent">{accent}</DesignText> : accent}</span></Title>
        <div className="landing-faq-orbits" aria-hidden="true">
          <OrbitRings />
          <span className="landing-faq-orbit-icon"><CircleHelp size={26} strokeWidth={1.65} /></span>
        </div>
      </div>
      <div>{items.map(([question, answer], index) => <details key={index} data-reveal><summary>{editCopy && index < editableCount ? <DesignText target={`copy.faq.question${index}`}>{question}</DesignText> : question}<ChevronDown size={19} aria-hidden="true" /></summary><p>{editCopy && index < editableCount ? <DesignText target={`copy.faq.answer${index}`}>{answer}</DesignText> : answer}</p></details>)}</div>
    </div>
  </section>;
}
