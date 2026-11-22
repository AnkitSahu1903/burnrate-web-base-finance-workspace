import { Company, Entry, User } from './models.js';
import { token } from './auth.js';

const historical = [
  [35100, 12500], [33140, 10500], [40880, 13100], [38420, 15000],
  [44620, 14100], [42130, 17800], [50280, 18600], [48250, 15800],
];

export async function createDemo() {
  const now = new Date();
  const expiry = new Date(+now + 7 * 86_400_000);
  const ledger = historical.flatMap(([spend, revenue], index) => {
    const current = index === historical.length - 1;
    const lastDay = current ? now.getUTCDate() : Math.min(26, now.getUTCDate());
    const date = (offset) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (7 - index), Math.max(1, lastDay - offset)));
    const payroll = Math.round(spend * 0.6);
    const infra = Math.round(spend * 0.15);
    const marketing = Math.round(spend * 0.12);
    const software = Math.round(spend * 0.085);
    const figma = 240;
    const monthlyRows = [
      ['Team payroll', 'Payroll', payroll, 4],
      ['Amazon Web Services', 'Infrastructure', infra, 1],
      ['Google Ads', 'Marketing', marketing, 2],
      ['Figma subscription', 'Software', figma, 0],
      ['Software licenses', 'Software', software - figma, 7],
      ['Studio rent & operations', 'Operations', spend - payroll - infra - marketing - software, 5],
      ['Client revenue', 'Sales', revenue, 3, 'income'],
    ];
    return monthlyRows.map(([description, category, amount, offset, type = 'expense']) => ({
      type, description, category, date: date(offset), cents: amount * 100, expiresAt: expiry,
    }));
  });
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const todayChange = ledger.filter(({ date }) => +date === +today)
    .reduce((sum, { type, cents }) => sum + (type === 'income' ? cents : -cents), 0);
  const company = await Company.create({
    name: 'Acme Studio', cashCents: 28450000 - todayChange, cashAsOf: new Date(+today - 86_400_000),
    threshold: 6, demo: true, expiresAt: expiry,
  });
  const user = await User.create({
    company: company._id, name: 'Alex Morgan', email: `demo-${token().slice(0, 24)}@example.test`,
    role: 'admin', verified: true, expiresAt: expiry,
  });
  await Entry.insertMany(ledger.map((entry) => ({ ...entry, company: company._id })));
  return { company, user };
}
