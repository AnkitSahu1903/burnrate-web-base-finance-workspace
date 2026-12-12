import { plans } from './billing.js';

export const productSummary = 'BurnRate is a finance workspace for founders and finance teams to track company cash flow and operating expenses, reconcile cash balances, and forecast cash runway.';
export const runwayDefinitions = [
  ['Monthly net burn', 'Operating expenses minus operating income, when expenses are higher.'],
  ['Months of runway', 'Cash on hand divided by monthly net burn. At break-even, cash stays level. A surplus adds cash each month.'],
];
const standardFaq = [
  ['Who is BurnRate for?', 'BurnRate is for founders and finance teams who want to track company cash, understand operating spend, and see how long their funds may last.'],
  ['How does BurnRate estimate runway?', 'The workspace divides its estimated cash balance by projected monthly net burn. It uses up to three completed months of operating history, weighting recent months more heavily. If there is no completed month with activity, it can estimate from the current month’s pace.'],
  ['Do loans and funding count toward burn?', 'Funding and loans can change your cash balance. BurnRate excludes financing transactions from operating burn so you can see how much cash operations are using.'],
  ['Can I bring my existing transactions?', 'Yes. Download the CSV template in Transactions and import up to 1,000 entries per file. You can also enter transactions individually.'],
  ['How do I open a workspace?', 'Choose a plan on the Pricing page, create an account, and verify your email. Enter your organization details to create the workspace and start your seven-day trial.'],
];
const extraFaq = [
  ['How do I reconcile the cash balance?', 'In Settings, enter the closing cash balance and statement date. BurnRate uses that balance and transactions dated after the statement to estimate available cash. Earlier transactions still appear in historical reports.'],
  ['Who can make changes in a workspace?', 'Admins manage settings, team access, and transactions. Finance members can manage transactions and view analytics and reports. Viewers have read-only access.'],
  ['What can I download for a finance review?', 'Reports offers PDF and Excel downloads for the last one, two, or three months, or all records. Downloads include operating totals, expenses by category, and the transactions in that period.'],
];

const allFaq = [...standardFaq, ...extraFaq];
export const faqItems = (content, overview) => [
  ...allFaq.slice(0, overview ? standardFaq.length : allFaq.length)
    .map(([question, answer], index) => [content[`question${index}`] || question, content[`answer${index}`] || answer]),
  ...(!overview ? [['What is BurnRate?', productSummary]] : []),
];

export const websiteSections = [
  { id: 'home', label: 'Home', fields: [
    { id: 'title', label: 'Hero title', max: 70 },
    { id: 'accent', label: 'Highlighted title', max: 70 },
    { id: 'description', label: 'Hero description', max: 360 },
    { id: 'cta', label: 'Hero button text', max: 45 },
    { id: 'signupTitle', label: 'Signup title', max: 105 },
    { id: 'signupAccent', label: 'Highlighted signup title', max: 105 },
    { id: 'signupDescription', label: 'Signup description', max: 250 },
  ] },
  { id: 'pricing', label: 'Pricing', fields: [
    { id: 'title', label: 'Page title', max: 80 },
    { id: 'accent', label: 'Highlighted title', max: 65 },
    { id: 'description', label: 'Page description', max: 240 },
    { id: 'note', label: 'Pricing note', max: 220 },
  ] },
  { id: 'features', label: 'Features', fields: [
    { id: 'accent', label: 'Highlighted title', max: 100 },
    { id: 'title', label: 'Page title', max: 100 },
    { id: 'description', label: 'Page description', max: 320 },
  ] },
  { id: 'calculator', label: 'Runway calculator', fields: [
    { id: 'accent', label: 'Highlighted title', max: 100 },
    { id: 'title', label: 'Page title', max: 90 },
    { id: 'description', label: 'Page description', max: 260 },
  ] },
  { id: 'faq', label: 'FAQ', fields: [
    { id: 'title', label: 'Page title', max: 90 },
    { id: 'accent', label: 'Highlighted title', max: 90 },
    ...allFaq.flatMap((_, index) => [
      { id: `question${index}`, label: `Question ${index + 1}`, max: 140 },
      { id: `answer${index}`, label: `Answer ${index + 1}`, max: 550 },
    ]),
  ] },
  { id: 'contact', label: 'Contact', fields: [
    { id: 'title', label: 'Page title prefix', max: 85 },
    { id: 'description', label: 'Page description', max: 240 },
    { id: 'email', label: 'Contact email', max: 254 },
  ] },
];

export const defaultWebsite = {
  content: {
    home: { title: 'Know your burn.', accent: 'Plan your runway.',
      description: 'Track what comes in, what goes out, and how long your cash can support your next move.',
      cta: 'Create your workspace', signupTitle: 'See what your', signupAccent: 'cash can do.',
      signupDescription: 'Open a workspace and see what your numbers say about the months ahead.' },
    pricing: { title: 'Choose your', accent: 'BurnRate plan',
      description: 'Choose a plan and set up your workspace to start your seven-day free trial.',
      note: 'Prices are in INR per user in each workspace. Applicable GST is extra.' },
    features: { title: 'Features for your', accent: 'finance workflow', description: 'Bring your ledger, cash balance, and runway forecast into one workspace.' },
    calculator: { title: 'Runway', accent: 'calculator', description: 'Estimate how long your company cash will last at the same income and spending each month. Enter your amounts in Indian rupees.' },
    faq: { title: 'Frequently asked', accent: 'questions', ...Object.fromEntries(allFaq.flatMap(([question, answer], index) => [[`question${index}`, question], [`answer${index}`, answer]])) },
    contact: { title: 'Talk to our team', description: 'Send us your questions about BurnRate, share product feedback, or get help with your workspace.', email: 'contact@editjoymedia.in' },
  },
  plans: Object.fromEntries(plans.map(({ id, monthly, yearly, title, description }) => [id, { monthly, yearly, title, description }])),
};
