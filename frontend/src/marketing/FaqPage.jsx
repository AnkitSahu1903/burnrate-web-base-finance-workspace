import { ChevronDown, CircleHelp } from 'lucide-react';
import { OrbitRings } from './MarketingGraphics.jsx';

const questions = [
  ['Who is BurnRate for?', 'BurnRate is for founders and finance teams who want to track company cash, understand operating spend, and see how long their funds may last.'],
  ['How does BurnRate estimate runway?', 'The workspace divides its estimated cash balance by projected monthly net burn. It uses up to three completed months of operating history, weighting recent months more heavily. If there is no completed month with activity, it can estimate from the current month’s pace.'],
  ['Do loans and funding count toward burn?', 'Funding and loans can change your cash balance. BurnRate excludes financing transactions from operating burn so you can see how much cash operations are using.'],
  ['Can I bring my existing transactions?', 'Yes. Download the CSV template in Transactions and import up to 1,000 entries per file. You can also enter transactions individually.'],
  ['How do I open a workspace?', 'Choose a plan on the Pricing page, create an account, and verify your email. Enter your organization details to create the workspace and start your seven-day trial.'],
];
const additionalQuestions = [
  ['How do I reconcile the cash balance?', 'In Settings, enter the closing cash balance and statement date. BurnRate uses that balance and transactions dated after the statement to estimate available cash. Earlier transactions still appear in historical reports.'],
  ['Who can make changes in a workspace?', 'Admins manage settings, team access, and transactions. Finance members can manage transactions and view analytics and reports. Viewers have read-only access.'],
  ['What can I download for a finance review?', 'Reports offers PDF and Excel downloads for the last one, two, or three months, or all records. Downloads include operating totals, expenses by category, and the transactions in that period.'],
];

export function FaqPage({ overview = false }) {
  return <MarketingFaq id="landing-faq-title" title="Frequently asked" accent="questions" items={overview ? questions : [...questions, ...additionalQuestions]} overview={overview} pageTitle={!overview} />;
}

export function MarketingFaq({ id, title, accent, items, overview = false, pageTitle = false }) {
  const Title = pageTitle ? 'h1' : 'h2';
  return <section className={`landing-faq${overview ? ' landing-faq-overview' : ''}`} aria-labelledby={id}>
    <div className="landing-wrap landing-faq-inner">
      <div className="landing-faq-lead" data-reveal data-motion>
        <Title className={pageTitle ? 'landing-page-title' : undefined} id={id}>{title} <span className="landing-heading-accent">{accent}</span></Title>
        <div className="landing-faq-orbits" aria-hidden="true">
          <OrbitRings />
          <span className="landing-faq-orbit-icon"><CircleHelp size={26} strokeWidth={1.65} /></span>
        </div>
      </div>
      <div>{items.map(([question, answer]) => <details key={question} data-reveal><summary>{question}<ChevronDown size={19} aria-hidden="true" /></summary><p>{answer}</p></details>)}</div>
    </div>
  </section>;
}
