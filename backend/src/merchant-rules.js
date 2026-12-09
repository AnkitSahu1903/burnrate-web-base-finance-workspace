import { financeQuery } from './finance-store.js';

export function merchantKey(description) {
  return description.normalize('NFKC').toLowerCase()
    .replace(/\b[a-z]*\d{6,}[a-z\d]*\b/gi, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const ruleKey = ({ type, description }) => `${type}:${merchantKey(description)}`;

export async function merchantHints(company, rows) {
  if (!rows.length) return [];
  const keys = [...new Set(rows.map(({ description }) => merchantKey(description)))];
  const { rows: rules } = await financeQuery('select type, key, merchant, category from burnrate.merchant_rules where company_id = $1 and key = any($2)',
    [String(company), keys]);
  const byKey = new Map(rules.map(({ type, key, merchant, category }) => [`${type}:${key}`, { merchant, category }]));
  return rows.map((row) => byKey.get(ruleKey(row)) ?? null);
}

export async function teachMerchant(company, type, key, merchant, category) {
  await financeQuery(`insert into burnrate.merchant_rules (company_id, type, key, merchant, category) values ($1, $2, $3, $4, $5)
    on conflict (company_id, type, key) do update set merchant = excluded.merchant, category = excluded.category`,
  [String(company), type, key, merchant, category]);
}
