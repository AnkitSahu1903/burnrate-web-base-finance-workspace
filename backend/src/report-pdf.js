import PDFDocument from 'pdfkit';
import { randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { brandAccent, emberPath, flamePath } from '../../shared/brand.js';
import { moneyLocale } from '../../shared/finance.js';
import { reportScopes } from '../../shared/report-scopes.js';
import { reportFilename, reportRunway } from './reports.js';

const palette = {
  ink: '#252140', muted: '#555269', violet: '#5b44c4', forest: '#17634a', red: '#a2312b',
  dark: '#211b3e', pale: '#f6f3fc', mint: '#ecf7f3', rose: '#fdf1f1', line: '#e4dfee', white: '#ffffff',
};
const date = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const month = new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const amountColor = (cents) => cents > 0 ? palette.forest : cents < 0 ? palette.red : palette.ink;
const dayLabel = (value) => value ? date.format(new Date(value)) : 'Unavailable';
const pdfText = (value) => String(value).normalize('NFC').replace(/\s+/g, ' ').trim()
  .replace(/[–—−]/g, '-').replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e\u00a0-\u00ff\u0900-\u097f\u200c\u200d₹]/gu, '?');
const needsNoto = /[\p{Script=Devanagari}₹]/u;
const fontFor = (value, fallback = 'Helvetica') => needsNoto.test(String(value)) ? 'NotoDevanagari' : fallback;
const passwordCharacters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function sendPdf(res, company, report, { encrypted = false, font } = {}) {
  const userPassword = encrypted ? Array.from({ length: 8 }, () => passwordCharacters[randomInt(passwordCharacters.length)]).join('') : undefined;
  const doc = new PDFDocument({
    autoFirstPage: false, margin: 0, size: 'A4',
    info: { Title: `${company.name} | BurnRate Financial Report`, Author: 'BurnRate' },
    ...(userPassword && { pdfVersion: '1.7ext3', userPassword }),
  });
  doc.registerFont('NotoDevanagari', font ?? fileURLToPath(new URL('../assets/fonts/NotoSansDevanagari-Regular.ttf', import.meta.url)));
  const number = new Intl.NumberFormat(moneyLocale(company.currency), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (cents) => number.format(cents / 100);
  const signedMoney = (cents) => `${cents > 0 ? '+' : ''}${money(cents)}`;
  const filename = reportFilename(report, 'pdf');
  res.attachment(userPassword ? filename.replace(/\.pdf$/, '-protected.pdf') : filename);
  if (userPassword) res.set('X-Report-Password', userPassword);
  doc.pipe(res);
  res.once('close', () => { if (!res.writableFinished) doc.destroy(); });
  doc.addPage();

  const left = 42;
  const right = doc.page.width - left;
  const width = right - left;
  const bottom = doc.page.height - 69;
  const companyName = pdfText(company.name);
  const { period, scope } = report;
  const fullReport = scope === 'all';
  const visibleCategoryLimit = 7;
  const periodLabel = period.start ? `${dayLabel(period.start)} - ${dayLabel(period.end)}` : `Through ${dayLabel(period.end)}`;
  let page = 1;
  let cursor = 0;

  function type(size, font = 'Helvetica', color = palette.ink) {
    doc.font(font).fontSize(size).fillColor(color);
  }

  function write(value, x, y, options = {}) {
    const { size = 10, font = 'Helvetica', color = palette.ink, ...layout } = options;
    type(size, fontFor(value, font), color);
    doc.text(String(value), x, y, layout);
  }

  function line(x1, y, x2, color = palette.line) {
    doc.moveTo(x1, y).lineTo(x2, y).lineWidth(0.7).stroke(color);
  }

  function wordmark(x, y, size, dark = true) {
    doc.roundedRect(x, y, size, size, size * 0.25).fill(palette.violet);
    doc.save().translate(x + size * 0.12, y + size * 0.10).scale(size * 0.76 / 24);
    doc.path(flamePath).fill(palette.white);
    doc.path(emberPath).fill('#ffab8c');
    doc.restore();
    const font = 'Helvetica-Bold';
    const textSize = size * 0.71;
    const start = x + size + 8;
    const textY = y + size * 0.21;
    write('Burn', start, textY, { font, size: textSize, color: dark ? palette.white : palette.ink, lineBreak: false });
    const wordWidth = doc.widthOfString('Burn');
    write('Rate', start + wordWidth, textY, { font, size: textSize, color: dark ? brandAccent : palette.violet, lineBreak: false });
  }

  function footer() {
    const y = doc.page.height - 50;
    line(left, y, right);
    write(`${companyName}  /  ${company.currency}`, left, y + 10, { size: 8, color: palette.muted, width: width - 90, height: 11, ellipsis: true });
    write(`Page ${page}`, right - 80, y + 10, { size: 8, color: palette.muted, width: 80, align: 'right' });
  }

  function nextPage() {
    footer();
    doc.addPage();
    page += 1;
    wordmark(left, 28, 19, false);
    write(companyName, left + 123, 32, { size: 9, width: width - 123, height: 12, align: 'right', ellipsis: true });
    line(left, 57, right);
    cursor = 75;
  }

  const headerHeight = 164;
  const ink = doc.linearGradient(0, 0, doc.page.width, headerHeight).stop(0, palette.dark).stop(1, '#3e2e75');
  doc.rect(0, 0, doc.page.width, headerHeight).fill(ink);
  doc.save().rect(0, 0, doc.page.width, headerHeight).clip();
  for (const radius of [59, 83, 107, 131]) {
    doc.circle(right + 3, 46, radius).lineWidth(0.9).stroke('#675292');
  }
  doc.circle(right - 73, 87, 4).fill('#84ddc4');
  doc.circle(right + 23, 119, 3).fill(brandAccent);
  doc.restore();
  doc.rect(0, headerHeight - 3, doc.page.width * 0.69, 3).fill('#a48af2');
  doc.rect(doc.page.width * 0.69, headerHeight - 3, doc.page.width * 0.31, 3).fill('#83e0c9');
  wordmark(left, 28, 27);
  const titleWidth = width - 88;
  type(29, fontFor(companyName, 'Helvetica-Bold'));
  let titleSize = 29;
  while (doc.heightOfString(companyName, { width: titleWidth }) > 67 && titleSize > 11) {
    doc.fontSize(--titleSize);
  }
  write(companyName, left, 68, { font: 'Helvetica-Bold', size: titleSize, color: palette.white, width: titleWidth, lineGap: 0 });
  write(fullReport ? 'FINANCIAL REPORT' : reportScopes[scope].toUpperCase(), left, 139,
    { font: 'Helvetica-Bold', size: 8.5, color: brandAccent, characterSpacing: 1.3 });

  const label = (value, x, y) => write(value, x, y, { font: 'Helvetica-Bold', color: palette.muted, size: 8, characterSpacing: 0.65 });
  label('REPORTING PERIOD', left, 182);
  write(periodLabel, left, 196, { font: 'Helvetica-Bold', size: 10 });
  label('PREPARED ON', left + 259, 182);
  write(dayLabel(report.asOf), left + 259, 196, { size: 10 });
  label('CURRENCY', right - 71, 182);
  write(company.currency, right - 71, 196, { size: 10 });

  function section(title, y) {
    write(title, left, y, { font: 'Helvetica-Bold', size: 15 });
  }

  function metric(title, value, x, cardWidth, bg, color) {
    doc.roundedRect(x, 254, cardWidth, 62, 9).fill(bg);
    label(title, x + 12, 267);
    type(20, 'Helvetica-Bold');
    const size = Math.min(20, 20 * (cardWidth - 24) / Math.max(1, doc.widthOfString(value)));
    write(value, x + 12, 285, { font: 'Helvetica-Bold', size, color, lineBreak: false });
  }

  section('Period overview', 231);
  const transactionCount = report.entries.length;
  const countLabel = transactionCount.toLocaleString(moneyLocale(company.currency));
  if (fullReport) writeFinancialOverview();
  else {
    const cardWidth = (width - 10) / 2;
    metric('TOTAL AMOUNT', money(report.cents), left, cardWidth, palette.pale, palette.ink);
    metric('TRANSACTIONS', countLabel, left + cardWidth + 10, cardWidth, palette.pale, palette.violet);
    if (!transactionCount) write('No matching transactions in this reporting period.', left, 338, { color: palette.muted });
  }

  function writeFinancialOverview() {
    const { cash, currentBurn, forecast, totals } = report;
    const cardWidth = (width - 20) / 3;
    metric('OPERATING INCOME', money(totals.income), left, cardWidth, palette.mint, palette.forest);
    metric('OPERATING EXPENSES', money(totals.expense), left + cardWidth + 10, cardWidth, palette.pale, palette.violet);
    metric('NET OPERATING CASH FLOW', money(totals.net), left + (cardWidth + 10) * 2, cardWidth,
      totals.net < 0 ? palette.rose : palette.pale, totals.net < 0 ? palette.red : palette.ink);

    section('Cash reserve, burn, and runway', 340);
    write(`Workspace snapshot as of ${dayLabel(report.asOf)}`, left, 361, { size: 9, color: palette.muted });
    doc.roundedRect(left, 380, width, 136, 9).lineWidth(0.8).stroke(palette.line);
    const inner = left + 13;
    const mid = left + width / 2;
    doc.moveTo(mid, 392).lineTo(mid, 504).lineWidth(0.7).stroke(palette.line);
    label('LAST RECONCILED BANK RESERVE', inner, 393);
    write(cash.reconciledAsOf ? signedMoney(cash.reconciled) : 'Not recorded', inner, 409,
      { font: 'Helvetica-Bold', size: 17, width: width / 2 - 25, color: cash.reconciledAsOf ? amountColor(cash.reconciled) : palette.muted });
    label('NET CASH BURN THIS MONTH', mid + 13, 393);
    write(signedMoney(currentBurn), mid + 13, 409,
      { font: 'Helvetica-Bold', size: 17, width: width / 2 - 25, color: amountColor(currentBurn) });
    const runway = reportRunway(forecast);
    const caption = (key, value, x, y, color) => {
      write(key, x, y, { size: 9, color: palette.muted });
      write(value, x + 128, y, { size: 9, font: 'Helvetica-Bold', color, width: width / 2 - 154, align: 'right' });
    };
    caption('Last reconciled date', dayLabel(cash.reconciledAsOf), inner, 438);
    caption('Estimated current reserve', signedMoney(cash.balance), inner, 455, amountColor(cash.balance));
    caption(cash.reconciledAsOf ? 'Cash movement since then' : 'Recorded cash movement', money(cash.netChange), inner, 472);
    caption('Projected runway', typeof runway === 'number' ? `${runway} months` : runway, mid + 13, 438);
    caption('Alert threshold', `${forecast.target.months} months`, mid + 13, 455);
    caption('Projected monthly cash flow', forecast.net === null ? 'Unavailable' : money(-forecast.net), mid + 13, 472);
    caption('Estimated depletion', dayLabel(forecast.depletion), mid + 13, 489);

    section('Expense breakdown', 529);
    const visibleCategories = report.categories.slice(0, visibleCategoryLimit);
    if (!visibleCategories.length) write('No expenses in this reporting period.', left, 553, { color: palette.muted });
    for (const [index, category] of visibleCategories.entries()) {
      const y = 555 + index * 25;
      const share = category.cents / totals.expense;
      write(pdfText(category.name), left, y, { font: 'Helvetica-Bold', size: 9, width: 119 });
      doc.roundedRect(left + 130, y + 2, 203, 6, 3).fill(palette.pale);
      doc.roundedRect(left + 130, y + 2, Math.max(1, share * 203), 6, Math.min(3, share * 101.5)).fill(category.color);
      write(`${Math.round(share * 100)}%`, left + 345, y, { color: palette.muted, size: 9, width: 38, align: 'right' });
      write(money(category.cents), right - 117, y, { font: 'Helvetica-Bold', size: 9, width: 117, align: 'right' });
    }
    write(`${countLabel} ${transactionCount === 1 ? 'transaction' : 'transactions'} in this reporting period`, left, 747,
      { size: 8.5, color: palette.muted });
  }

  function table(title, columns, rows) {
    const header = (continued) => {
      section(continued ? `${title} (continued)` : title, cursor);
      cursor += 24;
      doc.roundedRect(left, cursor, width, 23, 5).fill(palette.pale);
      let x = left;
      for (const column of columns) {
        write(column.title, x + 8, cursor + 7, { width: column.width - 16, align: column.align, font: 'Helvetica-Bold', size: 8 });
        x += column.width;
      }
      cursor += 23;
    };
    if (cursor + 75 > bottom) nextPage();
    header(false);
    for (const cells of rows) {
      const sizes = cells.map((cell, index) => {
        const textWidth = columns[index].width - 16;
        type(9, fontFor(cell.text));
        const body = doc.heightOfString(cell.text, { width: textWidth });
        type(8, fontFor(cell.notes));
        const notes = cell.notes ? doc.heightOfString(cell.notes, { width: textWidth }) + 3 : 0;
        return { body, notes };
      });
      const height = Math.max(24, ...sizes.map(({ body, notes }) => body + notes + 12));
      if (cursor + height > bottom) {
        nextPage();
        header(true);
      }
      let x = left;
      for (const [index, cell] of cells.entries()) {
        const column = columns[index];
        write(cell.text, x + 8, cursor + 6, { size: 9, color: cell.color, width: column.width - 16, align: column.align });
        if (cell.notes) write(cell.notes, x + 8, cursor + 9 + sizes[index].body, { size: 8, color: palette.muted, width: column.width - 16 });
        x += column.width;
      }
      cursor += height;
      line(left, cursor, right);
    }
    cursor += 22;
  }

  const tableCell = (text, color) => ({ text, color });
  const amountCell = (value) => tableCell(money(value), value < 0 ? palette.red : palette.ink);
  const monthCell = (value) => tableCell(month.format(new Date(`${value}-01`)));
  if (transactionCount && fullReport) {
    nextPage();
    const monthWidth = width - 327;
    table('Monthly operating cash flow', [
      { title: 'Month', width: monthWidth }, { title: 'Income', width: 109, align: 'right' },
      { title: 'Expenses', width: 109, align: 'right' }, { title: 'Net cash flow', width: 109, align: 'right' },
    ], report.trend.map((row) => [
      monthCell(row.month), amountCell(row.income), amountCell(row.expense), amountCell(row.net),
    ]));
    if (report.categories.length > visibleCategoryLimit) {
      table('All expense categories', [
        { title: 'Category', width: width - 155 }, { title: 'Amount', width: 155, align: 'right' },
      ], report.categories.map((row) => [tableCell(pdfText(row.name)), amountCell(row.cents)]));
    }
  }
  if (transactionCount && !fullReport) {
    cursor = 344;
    table('Monthly totals', [
      { title: 'Month', width: width - 155 }, { title: 'Amount', width: 155, align: 'right' },
    ], report.trend.map((row) => [monthCell(row.month), amountCell(row.cents)]));
  }
  if (transactionCount) {
    table('Transaction ledger', [
      { title: 'Date', width: 70 }, { title: 'Description and notes', width: width - 317 },
      { title: 'Category', width: 86 }, { title: 'Type', width: 57 }, { title: 'Amount', width: 104, align: 'right' },
    ], report.entries.map((entry) => [
      tableCell(entry.date), { text: pdfText(entry.description), notes: [entry.foreignAmount && `Original: ${entry.foreignAmount.currency} ${(entry.foreignAmount.cents / 100).toFixed(2)} at ${entry.foreignAmount.rate}`,
        entry.excludeFromBurn ? 'Excluded from burn' : '', entry.notes ? pdfText(entry.notes) : ''].filter(Boolean).join(' | ') },
      tableCell(pdfText(entry.category)), tableCell(entry.type === 'income' ? 'Income' : 'Expense'),
      amountCell(entry.type === 'income' ? entry.cents : -entry.cents),
    ]));
  }
  footer();
  doc.end();
}
