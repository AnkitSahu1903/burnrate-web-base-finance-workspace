import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { bankTransactions, readBankFile } from '../../frontend/src/bank-import.js';
import { pdfTables } from '../../frontend/src/bank-pdf.js';

const company = { currency: 'INR' };
const movements = ({ records }) => records.map(({ date, description, type, amount, notes }) => [date, description, type, amount, notes]);
const readWorkbook = async (workbook) => readBankFile(new File([await workbook.xlsx.writeBuffer()], 'statement.xlsx'));

test('a bank spreadsheet imports dated debits and credits and skips its balances and totals', async () => {
  const workbook = new ExcelJS.Workbook();
  const summary = workbook.addWorksheet('Balance sheet');
  summary.addRows([['Assets', 'Amount'], ['Cash', 43000]]);
  const statement = workbook.addWorksheet('Account activity');
  statement.addRows([
    ['Account statement'],
    ['Transaction Date', 'Value Date', 'Narration', 'Chq./Ref.No.', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance', 'Category', 'GL Account', 'Payee', 'Notes'],
    ['01/07/2024', '', 'Opening Balance', '', '', 1000, 1000],
    [new Date('2024-07-02'), new Date('2024-07-03'), 'Bank charge', '0012', 40.50, '', 959.50],
    ['03-Jul-24', '', 'Client payment', '', '', '₹1,25,000.75', 125960.25],
    ['04/07/2024', '', 'Memo only', '', '0.00', '', 125960.25],
    ['05/07/2024', '', 'Payment', '', 100, '', 125860.25, '', 'Staff salaries'],
    ['06/07/2024', '', 'Online payment', '', 30, '', 125830.25, '', '', 'Google Ads'],
    ['07/07/2024', '', 'Monthly payment', '', 20, '', 125810.25, 'Software', 'Office expenses'],
    ['08/07/2024', '', 'Credit received', '', '', 11, 125821.25, '', '', '', 'Refund for unused supplies'],
    ['09/07/2024', '', 'UPI 0123456789', '', 5, '', 125816.25],
    ['', '', 'Totals', '', 195.50, 125011.75, 125816.25],
    ['09/07/2024', '', 'Total current assets', '', '', 125816.25],
  ]);
  const result = bankTransactions(await readWorkbook(workbook), company);
  assert.deepEqual(result.issues, []);
  assert.equal(result.skipped, 1);
  assert.deepEqual(movements(result), [
    ['2024-07-02', 'Bank charge', 'expense', '40.50', 'Reference 0012'],
    ['2024-07-03', 'Client payment', 'income', '125000.75', ''],
    ['2024-07-05', 'Payment', 'expense', '100.00', ''],
    ['2024-07-06', 'Online payment', 'expense', '30.00', ''],
    ['2024-07-07', 'Monthly payment', 'expense', '20.00', ''],
    ['2024-07-08', 'Credit received', 'income', '11.00', ''],
    ['2024-07-09', 'UPI 0123456789', 'expense', '5.00', ''],
  ]);
  assert.deepEqual(result.records.map(({ category }) => category), ['Bank fees', 'Services', 'Payroll', 'Marketing', 'Software', 'Refunds', 'Other']);
});

test('bank CSV supports signed amounts and infers date order from the transaction rows', async () => {
  const csv = [
    'Transactions for July', 'Date;Description;Amount;DR/CR;Currency',
    '07/02/2024;Service fee;-12.75;;INR', '07/03/2024;Refund;45.50 CR;;INR',
    '07/04/2024;Transfer;25;Debit;INR', '07/05/2024;Cash back;25;Credit;INR',
    '07/15/2024;Month-end fee;-10;;INR',
  ].join('\n');
  const tables = await readBankFile(new File([csv], 'bank.csv'));
  const result = bankTransactions(tables, company);
  assert.equal(result.assumedDateOrder, null);
  assert.deepEqual(movements(result), [
    ['2024-07-02', 'Service fee', 'expense', '12.75', ''],
    ['2024-07-03', 'Refund', 'income', '45.50', ''],
    ['2024-07-04', 'Transfer', 'expense', '25.00', ''],
    ['2024-07-05', 'Cash back', 'income', '25.00', ''],
    ['2024-07-15', 'Month-end fee', 'expense', '10.00', ''],
  ]);
  assert.deepEqual(result.records.map(({ category }) => category), ['Other', 'Refunds', 'Other', 'Refunds', 'Other']);
  const invalidCurrency = bankTransactions(tables, { currency: 'USD' });
  assert.deepEqual(invalidCurrency.records, []);
  assert.deepEqual(invalidCurrency.issues[0], { location: 'CSV line 3', field: 'Currency', message: 'Use the workspace currency (USD).' });
  const foreign = await readBankFile(new File(['Date,Description,Debit (USD)\n2024-07-02,Service fee,12.75'], 'bank.csv'));
  assert.equal(bankTransactions(foreign, company).issues[0].field, 'Currency');
  const summary = new File(['Assets,Amount\nCash,1200\nLiabilities,400'], 'summary.csv');
  await assert.rejects(readBankFile(summary), /No transaction details found/);
});

test('Excel uses date hints and sheet evidence before falling back to the workspace convention', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Day first').addRows([
    ['Transaction Date (DD/MM/YYYY)', 'Description', 'Amount'],
    ['02/07/2024', 'Service fee', -10],
  ]);
  workbook.addWorksheet('Month first').addRows([
    ['Date', 'Description', 'Amount'],
    ['07/02/2024', 'Refund', 10],
    ['07/15/2024', 'Payment', 20],
  ]);
  const result = bankTransactions(await readWorkbook(workbook), company);
  assert.deepEqual(result.issues, []);
  assert.equal(result.assumedDateOrder, null);
  assert.deepEqual(result.records.map(({ date }) => date), ['2024-07-02', '2024-07-02', '2024-07-15']);

  const ambiguous = new ExcelJS.Workbook();
  ambiguous.addWorksheet('Transactions').addRows([['Date', 'Description', 'Amount'], ['02/07/2024', 'Service fee', -10]]);
  const tables = await readWorkbook(ambiguous);
  const dayFirst = bankTransactions(tables, company);
  const monthFirst = bankTransactions(tables, { currency: 'USD' });
  assert.equal(dayFirst.records[0].date, '2024-07-02');
  assert.equal(dayFirst.assumedDateOrder, 'dmy');
  assert.equal(monthFirst.records[0].date, '2024-02-07');
  assert.equal(monthFirst.assumedDateOrder, 'mdy');
});

test('Excel reports errors by worksheet, row, and field and prevents partial imports', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('Bank details').addRows([
    ['Date', 'Narration', 'Debit', 'Credit'],
    ['31/02/2024', '', 'wrong', 'bad amount'],
    ['', 'Bank fee', '', ''],
    ['2024-07-03', 'Two movements', '10', '20'],
    ['2024-07-04', 'Valid expense', '15', ''],
    ['2999-01-01', 'Future movement', '15', ''],
  ]);
  workbook.addWorksheet('Other transactions').addRows([['Date', 'Debit'], ['2024-07-03', '15']]);
  const result = bankTransactions(await readWorkbook(workbook), company);
  assert.deepEqual(result.records, []);
  assert.deepEqual(result.issues.map(({ location, field }) => [location, field]), [
    ['Bank details, row 2', 'Date'], ['Bank details, row 2', 'Description'], ['Bank details, row 2', 'Debit'], ['Bank details, row 2', 'Credit'],
    ['Bank details, row 3', 'Date'], ['Bank details, row 3', 'Amount'], ['Bank details, row 4', 'Debit and credit'],
    ['Bank details, row 6', 'Date'], ['Other transactions, row 1', 'Columns'],
  ]);
  assert.match(result.issues[0].message, /31\/02\/2024/);
  assert.match(result.issues[7].message, /today or earlier/);
  assert.match(result.issues[8].message, /description column/);
});

test('mixed date formats report the ambiguous row while unambiguous dates can still be read', async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Transactions');
  sheet.addRows([
    ['Date', 'Description', 'Amount'], ['15/07/2024', 'Day first', 12], ['07/16/2024', 'Month first', 15], ['08/07/2024', 'Ambiguous', 20],
  ]);
  const mixed = bankTransactions(await readWorkbook(workbook), company);
  assert.equal(mixed.issues.length, 1);
  assert.equal(mixed.issues[0].location, 'Transactions, row 4');
  assert.match(mixed.issues[0].message, /both date formats/);
  assert.deepEqual(mixed.records, []);
  sheet.getCell('A4').value = '2024-07-17';
  const fixed = bankTransactions(await readWorkbook(workbook), company);
  assert.deepEqual(fixed.issues, []);
  assert.deepEqual(fixed.records.map(({ date }) => date), ['2024-07-15', '2024-07-16', '2024-07-17']);
});

async function statementPdf(password) {
  const pdf = new PDFDocument({ userPassword: password });
  const chunks = [];
  const buffer = new Promise((resolve, reject) => {
    pdf.on('data', (chunk) => chunks.push(chunk));
    pdf.on('end', () => resolve(Buffer.concat(chunks)));
    pdf.on('error', reject);
  });
  const header = (y) => {
    for (const [text, x] of [['Date', 40], ['Narration', 110], ['Withdrawal Amt.', 290], ['Deposit Amt.', 392], ['Balance', 510]]) {
      pdf.text(text, x, y, { lineBreak: false });
    }
  };
  const transaction = (y, date, description, amount, credit, balance) => {
    pdf.text(date, 40, y, { lineBreak: false });
    pdf.text(description, 110, y, { lineBreak: false });
    pdf.text(amount, (credit ? 460 : 370) - pdf.widthOfString(amount), y, { lineBreak: false });
    pdf.text(balance, 560 - pdf.widthOfString(balance), y, { lineBreak: false });
  };
  pdf.fontSize(9);
  pdf.text('Bank statement', 40, 25);
  header(60);
  transaction(75, '01/07/2024', 'Opening Balance', '50,000.00', true, '50,000.00');
  transaction(90, '02/07/2024', 'Office supplies', '1,234.00', false, '48,766.00');
  pdf.text('second line', 110, 101, { lineBreak: false });
  pdf.addPage();
  header(60);
  transaction(75, '03/07/2024', 'Client payment', '2,25,000.00', true, '2,73,766.00');
  pdf.addPage();
  transaction(60, '04/07/2024', 'Bank charge', '40.50', false, '2,73,725.50');
  pdf.end();
  return buffer;
}

test('a password-protected bank PDF keeps the debit and credit columns aligned across pages', async () => {
  const data = await statementPdf('opening-password');
  await assert.rejects(pdfTables(new Uint8Array(data), getDocument), { name: 'BankPdfPasswordError' });
  await assert.rejects(pdfTables(new Uint8Array(data), getDocument, 'wrong-password'), { name: 'BankPdfPasswordError' });
  const tables = await pdfTables(new Uint8Array(data), getDocument, 'opening-password');
  const result = bankTransactions(tables, company);
  assert.deepEqual(movements(result), [
    ['2024-07-02', 'Office supplies second line', 'expense', '1234.00', ''],
    ['2024-07-03', 'Client payment', 'income', '225000.00', ''],
    ['2024-07-04', 'Bank charge', 'expense', '40.50', ''],
  ]);
  assert.deepEqual(result.records.map(({ category }) => category), ['Operations', 'Services', 'Bank fees']);
});
