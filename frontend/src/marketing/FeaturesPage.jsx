import { Text } from '@astryxdesign/core/Text';
import { ProductCatalogue } from './CmsContent.jsx';
import { DesignSlot, DesignText, useDesign } from './VisualDesign.jsx';
import { defaultWebsite } from '../../../shared/website.js';
import { ArrowDown, ArrowRight, Bell, ChartNoAxesCombined, Check, DoorOpen, FileSpreadsheet, FileText, ReceiptText, ShieldCheck, Users, Wallet } from 'lucide-react';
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
  { id: 'cash-balances', Icon: Wallet, Preview: CashBalancePreview, title: 'Reconcile your', accent: 'cash balance', description: 'Review overlapping statements and confirm each account’s closing balance.' },
  { Icon: Bell, Preview: RunwayAlertPreview, title: 'Plan runway and', accent: 'get alerts', description: 'Compare cash scenarios and get alerted when projected cash falls below your target.' },
  { id: 'finance-reports', Icon: FileSpreadsheet, Preview: ReportPreview, title: 'Export and share', accent: 'financial reports', description: 'Share operating totals and transactions as PDF or Excel for the period you choose.' },
  { Icon: Users, Preview: AccessPreview, title: 'Manage team access', accent: 'and activity', description: 'Assign roles and see who changed transactions in the activity log.' },
];
const featureHighlights = [
  { Icon: Bell, Preview: RunwayAlertPreview, title: 'Get a heads-up', accent: 'when runway gets short', description: 'See when projected cash first falls below your target. Test a hiring plan or a late invoice in a saved scenario.' },
  { Icon: FileSpreadsheet, Preview: TeamReportingPreview, title: 'Give your team', accent: 'the same numbers', description: 'Invite teammates with role-based access and export finance reports to PDF or Excel.' },
];

function CashBalancePreview() {
  return (
    <figure className="landing-feature-preview landing-cash-preview">
      <figcaption>
        <Text type="supporting" color="secondary"><DesignText target="text.features.sample-closing-balance">Sample closing balance</DesignText></Text>
        <strong>{shortMoney(sample.cash)}</strong>
      </figcaption>
      <ol aria-label="Reconciliation steps">
        <li><FileText size={16} aria-hidden="true" /> <DesignText target="text.features.import">Import</DesignText> <ArrowRight className="landing-cash-arrow" size={14} aria-hidden="true" /></li>
        <li><ShieldCheck size={16} aria-hidden="true" /> <DesignText target="text.features.review">Review</DesignText> <ArrowRight className="landing-cash-arrow" size={14} aria-hidden="true" /></li>
        <li><Check size={16} aria-hidden="true" /> <DesignText target="text.features.confirm">Confirm</DesignText></li>
      </ol>
    </figure>
  );
}

function ReportPreview() {
  return (
    <ul className="landing-feature-preview landing-report-preview" aria-label="Financial report export examples">
      <li><FileText size={28} aria-hidden="true" /><strong><DesignText target="text.features.pdf-report">PDF report</DesignText></strong><ArrowDown size={16} aria-hidden="true" /></li>
      <li><FileSpreadsheet size={28} aria-hidden="true" /><strong><DesignText target="text.features.excel-workbook">Excel workbook</DesignText></strong><ArrowDown size={16} aria-hidden="true" /></li>
    </ul>
  );
}

function AccessPreview() {
  return (
    <ul className="landing-ledger landing-feature-preview landing-team-preview landing-access-preview" aria-label="Workspace role examples">
      <li><ShieldCheck size={18} aria-hidden="true" /><strong><DesignText target="text.features.admin">Admin</DesignText></strong><Text type="supporting" color="secondary"><DesignText target="text.features.manage-access">Manage access</DesignText></Text></li>
      <li><Users size={18} aria-hidden="true" /><strong><DesignText target="text.features.finance-member">Finance member</DesignText></strong><Text type="supporting" color="secondary"><DesignText target="text.features.edit-transactions">Edit transactions</DesignText></Text></li>
      <li><DoorOpen size={18} aria-hidden="true" /><strong><DesignText target="text.features.viewer">Viewer</DesignText></strong><Text type="supporting" color="secondary"><DesignText target="text.features.view-workspace">View workspace</DesignText></Text></li>
    </ul>
  );
}

function RunwayAlertPreview() {
  const cashTarget = 40;
  const projectedCash = [90, 65, 35, 15];
  return (
    <figure className="landing-feature-preview landing-runway-preview">
      <figcaption>
        <strong><DesignText target="text.features.sample-cash-forecast">Sample cash forecast</DesignText></strong>
        <Text type="supporting" color="secondary"><DesignText target="text.features.below-target-in-month-3">Below target in month 3</DesignText></Text>
      </figcaption>
      <figure className="landing-runway-plot" aria-hidden="true">
        <i className="landing-runway-target" style={{ insetBlockEnd: `${cashTarget}%` }} />
        {projectedCash.map((cash) => (
          <i key={cash} className="landing-runway-bar" data-below-target={cash < cashTarget} style={{ blockSize: `${cash}%` }} />
        ))}
      </figure>
      <ol className="landing-runway-months" aria-hidden="true">
        {projectedCash.map((cash, index) => <li key={cash}><DesignText target="text.features.month">Month</DesignText> {index + 1}</li>)}
      </ol>
    </figure>
  );
}

function TeamReportingPreview() {
  return (
    <ul className="landing-ledger landing-feature-preview landing-team-preview" aria-label="Team access and report export examples">
      <li>
        <Users size={18} aria-hidden="true" />
        <strong><DesignText target="text.features.team-access">Team access</DesignText></strong>
        <Text type="supporting" color="secondary"><DesignText target="text.features.finance-member-2">Finance member</DesignText></Text>
      </li>
      <li>
        <FileSpreadsheet size={18} aria-hidden="true" />
        <strong><DesignText target="text.features.finance-report">Finance report</DesignText></strong>
        <Text type="supporting" color="secondary"><DesignText target="text.features.pdf-excel">PDF / Excel</DesignText></Text>
      </li>
    </ul>
  );
}

export function FeaturesPage({ overview = false, site = defaultWebsite, preview }) {
  const copy = site.content.features;
  const { mark } = useDesign();
  const Title = overview ? 'h2' : 'h1';
  const CardTitle = overview ? 'h3' : 'h2';
  return <>
    <section className="landing-features landing-dark" aria-labelledby="landing-features-title" {...(!overview && mark('region.feature-grid'))}>
      <div className="landing-feature-orbits" aria-hidden="true" data-motion><OrbitRings /></div>
      <div className="landing-wrap">
        <header className={overview ? 'landing-section-heading' : 'landing-section-heading landing-features-intro'} data-reveal={overview || undefined}>
          {overview ? <p className="landing-kicker"><DesignText target="text.features.inside-burnrate">Inside BurnRate</DesignText></p> : null}
          <Title className={overview ? undefined : 'landing-page-title'} id="landing-features-title">
            {overview ? <DesignText target="text.features.overview-title">From daily expenses to</DesignText> : <DesignText target="copy.features.title">{copy.title}</DesignText>} <span className="landing-heading-accent">{overview ? <DesignText target="text.features.overview-accent">your next decision</DesignText> : <DesignText target="copy.features.accent">{copy.accent}</DesignText>}</span>
          </Title>
          <p>{overview ? defaultWebsite.content.features.description : <DesignText target="copy.features.description">{copy.description}</DesignText>}</p>
        </header>
        <div className={overview ? 'landing-feature-grid' : 'landing-feature-grid landing-feature-grid-page'}>
          <article className="landing-feature" id={overview ? undefined : 'expense-tracking'} data-reveal>
            <span className="landing-feature-icon"><ChartNoAxesCombined size={21} /></span>
            <CardTitle><DesignText target="text.features.spendingTitle">See where</DesignText> <DesignText target="text.features.spendingAccent" className="landing-heading-accent">your money goes</DesignText></CardTitle>
            <p><DesignText target="text.features.spendingDescription">{overview ? 'Compare income with expenses over time. Break down operating spend by category to see what drives your burn.' : 'Compare monthly income and expenses, track net operating cash flow, and see which spending categories contribute most to your burn.'}</DesignText></p>
            <figure className="landing-spend-chart" data-reveal data-motion>
              <div className="landing-spend-ring" style={{ '--spend-stops': spendStops }} aria-hidden="true"><span><strong>{shortMoney(sample.expense)}</strong><small><DesignText target="text.features.expenses">Expenses</DesignText></small></span></div>
              <figcaption><strong><DesignText target="text.features.sample-expense-mix">Sample expense mix</DesignText></strong><ul>{spendMix.map(([label, share, color]) => <li key={label}><i style={{ backgroundColor: color }} /><span>{label}</span><b>{share}%</b></li>)}</ul></figcaption>
            </figure>
          </article>
          <article className="landing-feature landing-feature-ledger" data-reveal data-motion={!overview || undefined}>
            <span className="landing-feature-icon"><ReceiptText size={21} /></span>
            <CardTitle><DesignText target="text.features.ledgerTitle">Keep one</DesignText> <DesignText target="text.features.ledgerAccent" className="landing-heading-accent">company ledger</DesignText></CardTitle>
            <p><DesignText target="text.features.ledgerDescription">{overview ? 'Import bank statements, review possible duplicates, and confirm the closing balance. Track funding separately from operating burn.' : 'Record income, expenses, and funding as they happen. Use the CSV template to import up to 1,000 entries per file and filter the ledger by date or category.'}</DesignText></p>
            <ul className="landing-ledger" aria-label="Sample transactions" data-reveal>
              <li><span><ReceiptText size={16} /></span><div><DesignText target="text.features.cloud-hosting">Cloud hosting</DesignText><small><DesignText target="text.features.infrastructure">Infrastructure</DesignText></small></div><strong>{signedMoney(-124_000)}</strong></li>
              <li><span><Wallet size={16} /></span><div><DesignText target="text.features.client-payment">Client payment</DesignText><small><DesignText target="text.features.operating-income">Operating income</DesignText></small></div><strong>{signedMoney(480_000)}</strong></li>
            </ul>
          </article>
          {(overview ? featureHighlights : workspaceFeatures).map(({ id, Icon, Preview, title, accent, description }, index) => <article className="landing-feature landing-feature-highlight" id={id} key={title} data-reveal data-motion={!overview || undefined}>
            <span className="landing-feature-icon"><Icon size={21} /></span>
            <header>
              <CardTitle><DesignText target={`text.features.card${index}Title`}>{title}</DesignText> <DesignText target={`text.features.card${index}Accent`} className="landing-heading-accent">{accent}</DesignText></CardTitle>
              <DesignText as="p" target={`text.features.card${index}Description`}>{description}</DesignText>
            </header>
            <Preview />
          </article>)}
        </div>
      </div>
    </section>
    {!overview && <WorkflowTimeline />}
    {!overview && <DesignSlot slot="after-feature-grid" />}
    {!overview && <ProductCatalogue items={site.cms?.products.items ?? []} preview={preview} />}
    {!overview && <DesignSlot slot="after-feature-catalogue" />}
    {!overview && <section className="landing-feature-example" aria-labelledby="landing-feature-example-title" {...mark('region.feature-example')}>
      <div className="landing-wrap landing-feature-example-inner">
        <div data-reveal>
          <h2 id="landing-feature-example-title"><DesignText target="text.features.exampleTitle">See what drives</DesignText> <DesignText target="text.features.exampleAccent" className="landing-heading-accent">net burn</DesignText></h2>
          <DesignText as="p" target="text.features.exampleDescription">When operating costs exceed income, the difference is net burn. BurnRate tracks funding and loan transactions in your cash balance while keeping them out of operating burn. That lets you see how much cash the business uses to run each month.</DesignText>
        </div>
        <BurnInfographic />
      </div>
    </section>}
    {!overview && <DesignSlot slot="after-feature-example" />}
  </>;
}
