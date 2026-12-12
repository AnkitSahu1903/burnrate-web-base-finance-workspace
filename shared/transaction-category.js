import { categories, expenseCategories, incomeCategories } from './constants.js';
import { fundingCategory, nonOperatingCategories, transferCategory } from './finance.js';

const normalize = (text) => String(text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const fallbackCategory = (type) => type === 'income' ? 'Other income' : 'Other';
export const categoryKey = (name) => String(name ?? '').trim().normalize('NFKC').toLowerCase();
export const defaultCategories = (type) => type === 'income' ? incomeCategories : expenseCategories;
export function categoryColor(name) {
  const builtIn = categories.find((item) => item.name === name);
  if (builtIn) return builtIn.color;
  const index = Array.from(categoryKey(name)).reduce((value, character) =>
    (value * 31 + character.codePointAt(0)) % categories.length, 0);
  return categories[index].color;
}

export function categorySettings(company, type) {
  return company?.transactionCategories?.[type] ?? { mode: 'default', custom: [] };
}

export function categoryOptions(company, type, history = false) {
  const { mode, custom } = categorySettings(company, type);
  if (history) return [...defaultCategories(type), ...custom.map(({ name }) => name)];
  if (mode === 'default') return defaultCategories(type);
  return [fallbackCategory(type), ...nonOperatingCategories, ...custom.filter(({ archived }) => !archived).map(({ name }) => name)];
}

export function categoryLabels(company, type, value) {
  const key = categoryKey(value);
  const item = categorySettings(company, type).custom.find(({ name, aliases }) =>
    categoryKey(name) === key || aliases?.some((alias) => categoryKey(alias) === key));
  if (item) {
    const labels = [item.name, ...(item.aliases ?? [])];
    const source = labels.find((name) => name === String(value).trim()) ?? labels.find((name) => categoryKey(name) === key);
    return { name: item.name, source };
  }
  const name = defaultCategories(type).find((option) => categoryKey(option) === key);
  return { name, source: name };
}

// Match specific transaction purposes before broader merchant and account keywords.
const commonRules = [
  ['Refunds', /\b(?:refunds?|chargebacks?|cashback|cash back|purchase returns?|sales returns?)\b/],
  [transferCategory, /\b(?:internal transfers?|self transfers?|own account(?:s)?|between (?:my|our) accounts?|inter ?account transfers?|xfer to savings)\b/],
  [fundingCategory, /\b(?:loan (?:proceeds|disbursement|repayments?|payments?|deposit|principal|install?ments?)|(?:received|repaid) (?:a )?loan|loan emi|investor funding|investment proceeds|capital (?:contributions?|injection|introduced)|equity (?:financing|investment|funding)|(?:owner|shareholder|director) (?:contributions?|draws?|loan)|dividend payments?|financing activities)\b/],
];

const expenseRules = [
  ['Bank fees', /\b(?:(?:bank|statement|atm|overdraft|wire|processing|stripe|razorpay|paypal) (?:fees?|charges?)|bank service charge|monthly maintenance fee|merchant fees?|loan interest|interest (?:paid|charge))\b/],
  ['Taxes', /\b(?:tax(?:es)?|gst|vat|tds|irs|hmrc|advance tax|income tax)\b/],
  ['Payroll', /\b(?:payroll|salar(?:y|ies)|wages?|employee benefits?|employee bonus|provident fund|epf|pf contribution|gusto|adp payroll)\b/],
  ['Marketing', /\b(?:marketing|advertis(?:ing|ements?)|ad spend|google ads|meta ads|facebook ads|instagram ads|linkedin ads|promoted posts?|sponsorship)\b/],
  ['Infrastructure', /\b(?:infrastructure|aws|amazon web services|google cloud|gcp|azure|digitalocean|cloudflare|cloud hosting|web hosting|server hosting|domain registration|data cent(?:er|re))\b/],
  ['Travel', /\b(?:travel|airlines?|airways|airfare|flights?|hotels?|lodging|accommodation|car rental|uber|lyft|ola cabs|taxi|train tickets?|irctc|booking com)\b/],
  ['Software', /\b(?:software|saas|software licen[cs]es?|google workspace|microsoft (?:365|office)|office 365|adobe|figma|slack|notion|github|zoom|atlassian|quickbooks|chatgpt|openai)\b/],
  ['Operations', /\b(?:operations?|office (?:rent|supplies|expenses?|equipment)|rent|lease|utilit(?:y|ies)|electricity|internet|broadband|telecom|insurance|supplies|vendor payments?|supplier payments?|courier|shipping|maintenance|accounting|legal fees?|professional fees?|inventory|cost of goods|cogs)\b/],
];

const incomeRules = [
  ['Sales', /\b(?:sales|product (?:revenue|payments?|orders?)|point of sale|(?:stripe|shopify|square|razorpay|ecommerce) (?:payout|settlement)|retail revenue|customer (?:orders?|payments?))\b/],
  ['Services', /\b(?:services?|consulting|consultancy|client payments?|professional fees?|project (?:fees?|milestone)|retainers?|freelance)\b/],
];

export function classifyTransaction({ type, description, notes, sourceCategory, account, counterparty }, company) {
  const fallback = fallbackCategory(type);
  const options = categoryOptions(company, type);
  const { mode, custom } = categorySettings(company, type);
  const label = normalize(sourceCategory);
  const exact = options.find((option) => normalize(option) === label);
  if (exact && exact !== fallback) return exact;

  const details = [sourceCategory, account, description, counterparty, notes].map(normalize).filter(Boolean);
  const rules = type === 'income' ? incomeRules : expenseRules;
  const explicitMovement = commonRules.find(([name, pattern]) => options.includes(name) && details.some((value) => pattern.test(value)));
  if (explicitMovement) return explicitMovement[0];
  for (const value of details) {
    const matchCustom = mode === 'custom' && custom.find(({ name, archived }) =>
      !archived && ` ${value} `.includes(` ${normalize(name)} `));
    if (matchCustom) return matchCustom.name;
    const match = rules.find(([name, pattern]) => options.includes(name) && pattern.test(value));
    if (match) return match[0];
  }
  return fallback;
}
