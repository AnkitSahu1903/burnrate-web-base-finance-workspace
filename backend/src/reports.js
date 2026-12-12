import ExcelJS from 'exceljs';
import { categoryColor } from '../../shared/transaction-category.js';
import { roles } from '../../shared/constants.js';
import { businessDay, countsInBurn } from '../../shared/finance.js';
import { reportScopes } from '../../shared/report-scopes.js';
import { activeEntries, monthStart, nextUtcDay, summarize } from './analytics.js';
import { Entry } from './models.js';

const isoDate = (date) => date.toISOString().slice(0, 10);
const emptyTotals = () => ({ income: 0, expense: 0 });
const netCash = ({ income, expense }) => income - expense;
const salesCategory = 'Sales';
const scopeFilters = { all: {}, sales: { type: 'income', category: salesCategory }, income: { type: 'income' }, expense: { type: 'expense' } };

export async function reportHistory(company, now = new Date(), fiscal = null) {
  const day = fiscal?.day ?? businessDay(company, now);
  const groups = await Entry.aggregate([
    { $match: { company: company._id, ...activeEntries, date: { $lt: nextUtcDay(day), ...(fiscal && { $gte: fiscal.start }) } } },
    { $group: {
      _id: {
        month: { $dateToString: { format: '%Y-%m', date: '$date' } },
        scope: { $cond: [{ $and: [{ $eq: ['$type', 'income'] }, { $eq: ['$category', salesCategory] }] }, 'sales', '$type'] },
      },
      firstDate: { $min: '$date' }, count: { $sum: 1 }, cents: { $sum: '$cents' },
    } },
    { $sort: { firstDate: 1 } },
  ]);
  const first = groups[0]?.firstDate;
  return {
    asOf: isoDate(day),
    ...(fiscal && { fiscalStart: isoDate(fiscal.start) }),
    firstDate: first ? isoDate(first) : null,
    maxMonths: fiscal?.months ?? (first ? (day.getUTCFullYear() - first.getUTCFullYear()) * 12 + day.getUTCMonth() - first.getUTCMonth() + 1 : 0),
    months: groups.map(({ _id, firstDate, count, cents }) => ({ ..._id, firstDate: isoDate(firstDate), count, cents })),
  };
}

export async function buildReport(company, months, now = new Date(), scope = 'all', fiscal = null) {
  const day = fiscal?.day ?? businessDay(company, now);
  const count = fiscal ? Math.min(months === 'all' ? fiscal.months : months, fiscal.months) : months;
  const start = count === 'all' ? null : monthStart(day, 1 - count);
  const dateFilter = { $lt: nextUtcDay(day) };
  if (start) dateFilter.$gte = start;
  const [snapshot, records] = await Promise.all([
    scope === 'all' ? summarize(company, 3, now, false, false, fiscal) : null,
    Entry.find({ company: company._id, ...activeEntries, ...scopeFilters[scope], date: dateFilter })
      .sort({ date: 1, createdAt: 1, _id: 1 })
      .select('date description category type cents foreignAmount notes excludeFromBurn createdBy updatedBy -_id').lean(),
  ]);

  const totals = emptyTotals();
  const monthly = new Map();
  const spending = new Map();
  if (start) {
    for (let offset = 1 - count; offset <= 0; offset++) {
      monthly.set(isoDate(monthStart(day, offset)).slice(0, 7), emptyTotals());
    }
  }
  const entries = records.map((record) => {
    const date = isoDate(record.date);
    const included = countsInBurn(record);
    const month = date.slice(0, 7);
    if (!monthly.has(month)) monthly.set(month, emptyTotals());
    if (scope !== 'all' || included) {
      monthly.get(month)[record.type] += record.cents;
      totals[record.type] += record.cents;
      if (scope === 'all' && record.type === 'expense') spending.set(record.category, (spending.get(record.category) ?? 0) + record.cents);
    }
    return { ...record, date, excludeFromBurn: !included };
  });
  const breakdown = [...spending].map(([name, cents]) => ({
    name, cents, color: categoryColor(name),
  })).sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name));

  const asOf = isoDate(day);
  const period = { start: start ? isoDate(start) : entries[0]?.date ?? null, end: asOf,
    key: fiscal && months === 'all' ? `fy-${fiscal.year}` : count === 'all' ? 'all' : `${count}m` };
  if (scope !== 'all') {
    const type = scope === 'expense' ? 'expense' : 'income';
    return { scope, asOf, period, entries, cents: totals[type], trend: [...monthly].map(([month, amounts]) => ({ month, cents: amounts[type] })) };
  }
  const { cash, forecast, current } = snapshot;
  return {
    scope, asOf, cash, forecast, currentBurn: current.net > 0 ? -current.net : 0,
    period,
    totals: { ...totals, net: netCash(totals) },
    trend: [...monthly].map(([month, amounts]) => ({ month, ...amounts, net: netCash(amounts) })),
    categories: breakdown,
    entries,
  };
}

export function reportRunway(forecast) {
  if (forecast.months !== null) return Number(forecast.months.toFixed(1));
  return { 'cash-positive': 'Cash-positive', balanced: 'Break-even', insufficient: 'Insufficient history' }[forecast.status];
}

export const reportFilename = (report, extension) => {
  const scope = report.scope === 'all' ? '' : `-${report.scope}`;
  return `burnrate-financial-report${scope}-${report.period.key}-${report.asOf}.${extension}`;
};

const amountFormat = '#,##0.00;[Red](#,##0.00)';
const signedAmountFormat = '+#,##0.00;-#,##0.00;0.00';
const excelRowLimit = 1_048_576;

function formatHeader(row) {
  row.height = 22;
  row.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF272146' } };
    cell.alignment = { vertical: 'middle' };
  });
}

function sheet(workbook, name, headings, widths, amounts) {
  const worksheet = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  widths.forEach((width, index) => { worksheet.getColumn(index + 1).width = width; });
  for (const column of amounts) worksheet.getColumn(column).numFmt = amountFormat;
  formatHeader(worksheet.addRow(headings));
  return worksheet;
}

function addFinancialSheets(workbook, company, report, user) {
  const { asOf, cash, currentBurn, forecast, period, totals } = report;
  const bankReserve = cash.reconciledAsOf ? cash.reconciled / 100 : 'Not recorded';
  const overview = sheet(workbook, 'Summary', ['BurnRate financial report', ''], [39, 32], []);
  overview.mergeCells('A1:B1');
  overview.addRows([
    [company.name], ['Report date', asOf], ['Currency', company.currency],
    ['Generated by', `${user.name} (${roles[user.role]})`], [],
    ['Estimated cash reserve', cash.balance / 100],
    ['Last reconciled bank reserve', bankReserve],
    ['Net cash burn this month', currentBurn / 100],
    ['Last reconciled date', cash.reconciledAsOf ?? 'Unavailable'],
    [cash.reconciledAsOf ? 'Cash movement since reconciliation' : 'Recorded cash movement', cash.netChange / 100],
    ['Reporting period start', period.start ?? 'No transactions'], ['Reporting period end', period.end],
    ['Period operating income', totals.income / 100], ['Period operating expenses', totals.expense / 100],
    ['Period net operating cash flow', totals.net / 100],
    ['Projected monthly cash flow', forecast.net === null ? 'Unavailable' : -forecast.net / 100],
    ['Runway (months)', reportRunway(forecast)], ['Runway alert threshold (months)', forecast.target.months],
    ['Estimated cash depletion', forecast.depletion ?? 'Unavailable'],
  ]);
  overview.getCell('A2').font = { size: 14, bold: true, color: { argb: 'FF5B44C4' } };
  for (const row of [11, 14, 15, 16, 17]) overview.getCell(`B${row}`).numFmt = amountFormat;
  for (const row of [7, 8, 9]) {
    const cell = overview.getCell(`B${row}`);
    if (typeof cell.value !== 'number') continue;
    cell.numFmt = signedAmountFormat;
    if (cell.value) cell.font = { bold: true, color: { argb: cell.value > 0 ? 'FF17634A' : 'FFA2312B' } };
  }

  const trend = sheet(workbook, 'Monthly trend', ['Month', 'Expenses', 'Income', 'Net cash flow'], [16, 19, 19, 21], [2, 3, 4]);
  trend.addRows(report.trend.map((row) => [row.month, row.expense / 100, row.income / 100, row.net / 100]));
  const spend = sheet(workbook, 'Category breakdown', ['Expense category', 'Spend'], [26, 22], [2]);
  spend.addRows(report.categories.map((row) => [row.name, row.cents / 100]));
}

function addScopedSheets(workbook, company, report, user) {
  const { asOf, period, scope, entries, cents, trend } = report;
  const overview = sheet(workbook, 'Summary', [reportScopes[scope], ''], [26, 36], []);
  overview.mergeCells('A1:B1');
  overview.addRows([
    [company.name], ['Report date', asOf], ['Currency', company.currency],
    ['Generated by', `${user.name} (${roles[user.role]})`], [],
    ['Reporting period start', period.start ?? 'No transactions'], ['Reporting period end', period.end],
    ['Transactions', entries.length], ['Total amount', cents / 100],
  ]);
  overview.getCell('B10').numFmt = amountFormat;
  const monthly = sheet(workbook, 'Monthly totals', ['Month', 'Amount'], [16, 19], [2]);
  monthly.addRows(trend.map((row) => [row.month, row.cents / 100]));
}

export async function sendExcel(res, company, report, user) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'BurnRate';
  if (report.scope === 'all') addFinancialSheets(workbook, company, report, user);
  else addScopedSheets(workbook, company, report, user);

  const hasForeign = report.entries.some(({ foreignAmount }) => foreignAmount);
  function transactionSheet(name) {
    const headings = ['Date', 'Description', 'Category', 'Type', hasForeign ? `Amount (${company.currency})` : 'Amount', 'Notes', 'In burn', 'Added by', 'Last changed by'];
    const widths = [15, 39, 21, 14, 20, 44, 15, 25, 25];
    if (hasForeign) {
      headings.push('Original currency', 'Original amount', 'Exchange rate');
      widths.push(19, 20, 19);
    }
    const worksheet = sheet(workbook, name, headings, widths, hasForeign ? [5, 11] : [5]);
    worksheet.autoFilter = hasForeign ? 'A1:L1' : 'A1:I1';
    return worksheet;
  }
  let tabs = 1;
  let transactions = transactionSheet('Transactions');
  for (const entry of report.entries) {
    if (transactions.rowCount >= excelRowLimit) transactions = transactionSheet(`Transactions ${++tabs}`);
    const sign = entry.type === 'income' ? 1 : -1;
    const values = [entry.date, entry.description, entry.category, entry.type, sign * entry.cents / 100, entry.notes,
      entry.excludeFromBurn ? 'No' : 'Yes', entry.createdBy?.name, entry.updatedBy?.name];
    if (hasForeign) {
      const { currency, cents, rate } = entry.foreignAmount ?? { currency: company.currency, cents: entry.cents };
      values.push(currency, sign * cents / 100, rate ? Number(rate) : undefined);
    }
    transactions.addRow(values);
  }

  const content = await workbook.xlsx.writeBuffer();
  res.attachment(reportFilename(report, 'xlsx')).send(Buffer.from(content));
}
