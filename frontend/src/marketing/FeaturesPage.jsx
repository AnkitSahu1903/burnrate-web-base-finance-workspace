import { Text } from '@astryxdesign/core/Text';
import { ProductCatalogue } from './CmsContent.jsx';
import { DesignText } from './VisualDesign.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { Bell, ChartNoAxesCombined, FileSpreadsheet, ReceiptText, Users, Wallet } from 'lucide-react';
import { shortMoney, signedMoney } from '../api.js';
import { BurnInfographic, OrbitRings } from './MarketingGraphics.jsx';
import { sample } from './sample.js';
import { WorkflowTimeline } from './WorkflowTimeline.jsx';

const spendMix = [
  ['Payroll', 52, '#7151cf'], ['Infrastructure', 25, '#9c81ea'],
  ['Marketing', 15, '#43ac94'], ['Other', 8, '#eea08e'],
];
let spendShare = 0;
const spendStops = spendMix.map(([, share, color]) => {
  const start = spendShare;
  spendShare += share;
  return `${color} ${start}% ${spendShare}%`;
}).join(', ');

const workspaceFeatures = [
  { id: 'cash-balances', Icon: Wallet, title: 'Reconcile your', accent: 'cash balance', description: 'Review overlapping statements, confirm a closing balance for each account, and see which disputed payments could change your estimated runway.' },
  { Icon: Bell, title: 'Plan runway and', accent: 'get alerts', description: 'Schedule receipts and bills, see your projected cash over 13 weeks, and compare saved scenarios. Review weekly runway changes or set a low-runway alert.' },
  { id: 'finance-reports', Icon: FileSpreadsheet, title: 'Export and share', accent: 'financial reports', description: 'Download PDF or Excel reports for one, two, or three months, or all records. Reports include operating totals, spending by category, and the matching transactions.' },
  { Icon: Users, title: 'Manage team access', accent: 'and activity', description: 'Invite admins, finance members, and viewers with role-based permissions. See who added, edited, imported, or deleted a transaction in the activity log.' },
];
const featureHighlights = [
  { Icon: Bell, Preview: RunwayAlertPreview, title: 'Get a heads-up', accent: 'when runway gets short', description: 'See when projected cash first falls below your target. Test a hiring plan or a late invoice in a saved scenario.' },
  { Icon: FileSpreadsheet, Preview: TeamReportingPreview, title: 'Give your team', accent: 'the same numbers', description: 'Invite teammates with role-based access and export finance reports to PDF or Excel.' },
];

function RunwayAlertPreview() {
  const cashTarget = 40;
  const projectedCash = [90, 65, 35, 15];
  return (
    <figure className="landing-feature-preview landing-runway-preview">
      <figcaption>
        <strong>Sample cash forecast</strong>
        <Text type="supporting" color="secondary">Below target in month 3</Text>
      </figcaption>
      <figure className="landing-runway-plot" aria-hidden="true">
        <i className="landing-runway-target" style={{ insetBlockEnd: `${cashTarget}%` }} />
        {projectedCash.map((cash) => (
          <i key={cash} className="landing-runway-bar" data-below-target={cash < cashTarget} style={{ blockSize: `${cash}%` }} />
        ))}
      </figure>
      <ol className="landing-runway-months" aria-hidden="true">
        {projectedCash.map((cash, index) => <li key={cash}>Month {index + 1}</li>)}
      </ol>
    </figure>
  );
}

function TeamReportingPreview() {
  return (
    <ul className="landing-ledger landing-feature-preview landing-team-preview" aria-label="Team access and report export examples">
      <li>
        <Users size={18} aria-hidden="true" />
        <strong>Team access</strong>
        <Text type="supporting" color="secondary">Finance member</Text>
      </li>
      <li>
        <FileSpreadsheet size={18} aria-hidden="true" />
        <strong>Finance report</strong>
        <Text type="supporting" color="secondary">PDF / Excel</Text>
      </li>
    </ul>
  );
}

export function FeaturesPage({ overview = false, site = defaultWebsite, preview }) {
  const copy = site.content.features;
  const Title = overview ? 'h2' : 'h1';
  const CardTitle = overview ? 'h3' : 'h2';
  return <>
    <section className="landing-features landing-dark" aria-labelledby="landing-features-title">
      <div className="landing-feature-orbits" aria-hidden="true" data-motion><OrbitRings /></div>
      <div className="landing-wrap">
        <div className="landing-section-heading" data-reveal>
          {overview ? <p className="landing-kicker">Inside BurnRate</p> : null}
          <Title className={overview ? undefined : 'landing-page-title'} id="landing-features-title">
            {overview ? 'From daily expenses to' : <DesignText target="copy.features.title">{copy.title}</DesignText>} <span className="landing-heading-accent">{overview ? 'your next decision' : <DesignText target="copy.features.accent">{copy.accent}</DesignText>}</span>
          </Title>
          <p>{overview ? defaultWebsite.content.features.description : <DesignText target="copy.features.description">{copy.description}</DesignText>}</p>
        </div>
        <div className={overview ? 'landing-feature-grid landing-feature-grid-overview' : 'landing-feature-grid'}>
          <article className="landing-feature" id={overview ? undefined : 'expense-tracking'} data-reveal>
            <span className="landing-feature-icon"><ChartNoAxesCombined size={21} /></span>
            <CardTitle><DesignText target="text.features.spendingTitle">See where</DesignText> <DesignText target="text.features.spendingAccent" className="landing-heading-accent">your money goes</DesignText></CardTitle>
            <p>{overview ? 'Compare income with expenses over time. Break down operating spend by category to see what drives your burn.' : <DesignText target="text.features.spendingDescription">Compare monthly income and expenses, track net operating cash flow, and see which spending categories contribute most to your burn.</DesignText>}</p>
            <figure className="landing-spend-chart" data-reveal data-motion>
              <div className="landing-spend-ring" style={{ '--spend-stops': spendStops }} aria-hidden="true"><span><strong>{shortMoney(sample.expense)}</strong><small>Expenses</small></span></div>
              <figcaption><strong>Sample expense mix</strong><ul>{spendMix.map(([label, share, color]) => <li key={label}><i style={{ backgroundColor: color }} /><span>{label}</span><b>{share}%</b></li>)}</ul></figcaption>
            </figure>
          </article>
          <article className="landing-feature landing-feature-ledger" data-reveal>
            <span className="landing-feature-icon"><ReceiptText size={21} /></span>
            <CardTitle><DesignText target="text.features.ledgerTitle">Keep one</DesignText> <DesignText target="text.features.ledgerAccent" className="landing-heading-accent">company ledger</DesignText></CardTitle>
            <p>{overview ? 'Import bank statements, review possible duplicates, and confirm the closing balance. Track funding separately from operating burn.' : <DesignText target="text.features.ledgerDescription">Record income, expenses, and funding as they happen. Use the CSV template to import up to 1,000 entries per file and filter the ledger by date or category.</DesignText>}</p>
            <ul className="landing-ledger" aria-label="Sample transactions" data-reveal>
              <li><span><ReceiptText size={16} /></span><div>Cloud hosting<small>Infrastructure</small></div><strong>{signedMoney(-124_000)}</strong></li>
              <li><span><Wallet size={16} /></span><div>Client payment<small>Operating income</small></div><strong>{signedMoney(480_000)}</strong></li>
            </ul>
          </article>
          {(overview ? featureHighlights : workspaceFeatures).map(({ id, Icon, Preview, title, accent, description }, index) => <article className={overview ? 'landing-feature landing-feature-highlight' : 'landing-feature landing-feature-highlight landing-feature-compact'} id={id} key={title} data-reveal>
            <span className="landing-feature-icon"><Icon size={21} /></span>
            <header>
              <CardTitle><DesignText target={`text.features.card${index}Title`}>{title}</DesignText> <DesignText target={`text.features.card${index}Accent`} className="landing-heading-accent">{accent}</DesignText></CardTitle>
              <DesignText as="p" target={`text.features.card${index}Description`}>{description}</DesignText>
            </header>
            {Preview && <Preview />}
          </article>)}
        </div>
      </div>
    </section>
    {!overview && <WorkflowTimeline />}
    {!overview && <ProductCatalogue items={site.cms?.products.items ?? []} preview={preview} />}
    {!overview && <section className="landing-feature-example" aria-labelledby="landing-feature-example-title">
      <div className="landing-wrap landing-feature-example-inner">
        <div data-reveal>
          <h2 id="landing-feature-example-title">See what drives <span className="landing-heading-accent">net burn</span></h2>
          <p>When operating costs exceed income, the difference is net burn. BurnRate tracks funding and loan transactions in your cash balance while keeping them out of operating burn. That lets you see how much cash the business uses to run each month.</p>
        </div>
        <BurnInfographic />
      </div>
    </section>}
  </>;
}
