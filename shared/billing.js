export const trialDays = 7;
export const trialDuration = trialDays * 86_400_000;
export const billingCycles = ['monthly', 'yearly'];
export const razorpayMandateAuthTypes = ['netbanking', 'debitcard', 'aadhaar'];

export const plans = [
  {
    id: 'starter', name: 'Starter', title: 'Track your cash', seats: 1,
    description: 'For solo founders who want to see where their money goes.',
    monthly: 499, yearly: 399,
    includes: 'Core features',
    highlights: [
      'Income and expense ledger with search and filters',
      'Bank statement imports with suggested categories',
      'Cash balance, cash movement by category, and monthly burn',
      'Baseline runway estimate',
    ],
  },
  {
    id: 'growth', name: 'Growth', title: 'Plan your runway', seats: 3,
    description: 'For startups deciding when to hire, spend, or raise.',
    monthly: 999, yearly: 799, recommended: true,
    includes: 'Everything in Starter, plus',
    highlights: [
      'Monthly and quarterly cash-flow trends and expense breakdowns',
      'Preset, custom, and saved runway scenarios',
      'In-app alerts and optional low-runway emails for the owner',
      'Filtered PDF and Excel reports',
    ],
  },
  {
    id: 'team', name: 'Team', title: 'Manage team access', seats: 10,
    description: 'For finance teams that share reports and need control over who can make changes.',
    monthly: 1499, yearly: 1199,
    includes: 'Everything in Growth, plus',
    highlights: [
      'Admin, finance, and read-only permissions',
      'Recent transaction activity log',
      'Record transactions and bank balances in multiple currencies',
      'Password-protected PDF exports',
      'Workspace ownership transfer',
    ],
  },
];

export const seatLimit = (seats) => seats === 1 ? '1' : `Up to ${seats}`;

export const planComparison = [
  ['Cash tracking', [
    ['Users per workspace', plans.map(({ seats }) => seatLimit(seats))],
    ['Income, expenses, funding, loans, and internal transfers', [true, true, true]],
    ['Ledger search and filters by date, category, and type', [true, true, true]],
    ['CSV template and bank statement import (CSV, XLSX, text-based PDF)', [true, true, true]],
    ['Import validation, suggested categories, and review before saving', [true, true, true]],
    ['Closing cash balance adjustment and cash movement by category', [true, true, true]],
    ['Month-to-date burn and baseline runway estimate', [true, true, true]],
    ['Multiple transaction and bank account currencies per workspace', [false, false, true]],
  ]],
  ['Runway planning and reporting', [
    ['Monthly and quarterly cash-flow analytics', [false, true, true]],
    ['±15% expense presets and custom expense and income scenarios', [false, true, true]],
    ['Low-runway and high-spending alerts in the app', [false, true, true]],
    ['Optional email when runway falls below the owner’s threshold', [false, true, true]],
    ['PDF and Excel exports by period and transaction type', [false, true, true]],
  ]],
  ['Team access and controls', [
    ['Invite teammates', [false, 'Finance users', 'Admin, finance, viewer']],
    ['Recent transaction activity log and ownership transfer', [false, false, true]],
    ['Password-protected PDF exports', [false, false, true]],
  ]],
];

export function planById(id) {
  return plans.find((plan) => plan.id === id);
}

export function isPlanUpgrade(current, next) {
  const index = plans.findIndex(({ id }) => id === current);
  return index >= 0 && plans.findIndex(({ id }) => id === next) > index;
}

export function billingSelection(plan, cycle) {
  return planById(plan) && billingCycles.includes(cycle) ? { plan, cycle } : null;
}

export function basePrice(selection, prices) {
  return (prices?.[selection.plan]?.[selection.cycle] ?? planById(selection.plan)[selection.cycle]) * (selection.cycle === 'yearly' ? 1200 : 100);
}

export const seatCount = (terms) => terms.seats ?? planById(terms.plan).seats;
export const workspaceCount = (terms) => terms.workspaces ?? 1;

export function validWorkspaceCount(selection, prices) {
  const { seats = 1, workspaces } = selection;
  return Number.isSafeInteger(workspaces) && workspaces >= 1 &&
    Number.isSafeInteger(basePrice(selection, prices) * seats * workspaces * 10000);
}

export const minimumCheckoutAmountCents = 100;

function withTax(terms, baseCents, taxBps) {
  const taxCents = Math.round(baseCents * taxBps / 10000);
  return { ...terms, baseCents, taxCents, amountCents: baseCents + taxCents };
}

export function priceTerms(selection, taxBps, prices) {
  const baseCents = basePrice(selection, prices) * (selection.seats ?? 1) * workspaceCount(selection);
  return withTax(selection, baseCents, taxBps);
}

export function discountedTerms(regularTerms, taxBps, { percent, amountPaise, maximumPaise }) {
  const discountCents = Math.min(maximumPaise ?? Infinity, amountPaise ?? Math.round(regularTerms.baseCents * Math.round(percent * 100) / 10000));
  const terms = withTax(regularTerms, regularTerms.baseCents - discountCents, taxBps);
  return terms.amountCents >= minimumCheckoutAmountCents ? { terms, discountCents } : null;
}

export function eligiblePaymentMethods(terms, config) {
  return (config.methods ?? []).filter((method) => terms.amountCents <= (config.paymentLimits?.[method] ?? Infinity));
}

export function planAccess(plan) {
  return { growth: plan !== 'starter', team: plan !== 'starter' && plan !== 'growth', multiCurrency: plan === 'team' };
}

export function trialHref({ plan, cycle }) {
  return `/#start-trial=${plan}.${cycle}`;
}

export function nextPeriod(date, cycle) {
  const result = new Date(date);
  const originalDay = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + (cycle === 'yearly' ? 12 : 1));
  const endOfMonth = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(originalDay, endOfMonth));
  return result;
}
