import mongoose from 'mongoose';
import { Company, Entry, ForecastSnapshot, PlannedPayment, SavedScenario, User } from './models.js';
import { shiftDay, weekStart } from '../../shared/planning.js';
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
  ledger.push({ date: today, description: 'Card processing adjustment', category: 'Bank fees',
    type: 'expense', cents: 1_500_000, excludeFromBurn: true, expiresAt: expiry });
  const todayChange = ledger.filter(({ date }) => +date === +today)
    .reduce((sum, { type, cents }) => sum + (type === 'income' ? cents : -cents), 0);
  const bankAccount = new mongoose.Types.ObjectId();
  const closing = new Date(shiftDay(today, -1));
  const company = await Company.create({
    name: 'Acme Studio', threshold: 6, cashMinimum: 15_000_000, demo: true, expiresAt: expiry,
    bankAccounts: [{ _id: bankAccount, name: 'Operating account', cashCents: 28_450_000 - todayChange,
      cashAsOf: closing, coverage: [{ start: ledger[0].date, end: closing }] }],
  });
  const user = await User.create({
    company: company._id, name: 'Alex Morgan', email: `demo-${token().slice(0, 24)}@example.test`,
    role: 'admin', verified: true, expiresAt: expiry,
  });
  const after = (days) => new Date(shiftDay(today, days));
  const payment = (description, type, amount, days, repeat = 'once') => ({
    company: company._id, expiresAt: expiry, description, type, cents: amount * 100, date: after(days), repeat,
  });
  const [, payments] = await Promise.all([
    Entry.insertMany(ledger.map((entry) => ({ ...entry, bankAccount, company: company._id }))),
    PlannedPayment.insertMany([
      payment('Studio payroll', 'expense', 56_000, 3, 'monthly'),
      payment('Office rent', 'expense', 8_000, 6, 'monthly'),
      payment('Cloud infrastructure', 'expense', 4_400, 9, 'monthly'),
      payment('Northstar client invoice', 'income', 47_000, 10),
      payment('Quarterly taxes', 'expense', 48_000, 16),
      payment('Fieldwork client invoice', 'income', 22_500, 35),
      payment('Figma subscription', 'expense', 240, -1),
    ]),
    ForecastSnapshot.create({
      company: company._id, expiresAt: expiry, week: new Date(shiftDay(weekStart(today), -7)), asOf: after(-7),
      cash: 31_250_000, income: 1_895_000, expense: 4_856_000, months: 31_250_000 / 2_961_000,
      status: 'projected', anchorDate: shiftDay(today, -8), source: 'accounts', provisional: false, historyMonths: 3,
      lowest: 16_720_000, forecastMinimum: 15_000_000, firstBelow: null, modelVersion: 1,
    }),
  ]);
  const invoice = payments.find(({ description }) => description === 'Northstar client invoice');
  await SavedScenario.insertMany([
    { company: company._id, expiresAt: expiry, name: 'Northstar pays 30 days late',
      changes: [{ action: 'move', payment: invoice._id, occurrence: invoice.date, date: after(40) }] },
    { company: company._id, expiresAt: expiry, name: 'Hire a developer',
      changes: [{ action: 'add', description: 'Developer payroll', type: 'expense', cents: 750_000, date: after(10), repeat: 'monthly' }] },
  ]);
  return { company, user };
}
