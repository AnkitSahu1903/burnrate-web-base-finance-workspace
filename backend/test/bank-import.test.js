import assert from 'node:assert/strict';
import { test } from 'node:test';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { bankTransactions, readBankFile } from '../../frontend/src/bank-import.js';
import { pdfTables } from '../../frontend/src/bank-pdf.js';

const company = { currency: 'INR' };
const movements = ({ records }) => records.map(({ date, description, type, amount, notes }) => [date, description, type, amount, notes]);

test('a bank spreadsheet imports dated debits and credits and skips its balances and totals', async () => {
  const workbook = new ExcelJS.Workbook();
  const summary = workbook.addWorksheet('Balance sheet');
  summary.addRows([['Assets', 'Amount'], ['Cash', 43000]]);
  const statement = workbook.addWorksheet('Account activity');
  statement.addRows([
    ['Account statement'],
    ['Transaction Date', 'Value Date', 'Narration', 'Chq./Ref.No.', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
    ['01/07/2024', '', 'Opening Balance', '', '', 1000, 1000],
    [new Date('2024-07-02'), new Date('2024-07-03'), 'Bank charge', '0012', 40.50, '', 959.50],
    ['03-Jul-24', '', 'Client payment', '', '', '₹1,25,000.75', 125960.25],
    ['04/07/2024', '', 'Memo only', '', '0.00', '', 125960.25],
    ['', '', 'Totals', '', 40.50, 125000.75, 125960.25],
  ]);
  const tables = await readBankFile(new File([await workbook.xlsx.writeBuffer()], 'balance-sheet.xlsx'));
  const result = bankTransactions(tables, company, 'dmy');
  assert.equal(result.skipped, 1);
  assert.deepEqual(movements(result), [
    ['2024-07-02', 'Bank charge', 'expense', '40.50', 'Reference 0012'],
    ['2024-07-03', 'Client payment', 'income', '125000.75', ''],
  ]);
});

test('bank CSV supports signed amounts, debit and credit labels, and the chosen date order', async () => {
  const csv = [
    'Transactions for July', 'Date;Description;Amount;DR/CR;Currency',
    '07/02/2024;Service fee;-12.75;;INR', '07/03/2024;Refund;45.50 CR;;INR',
    '07/04/2024;Transfer;25;Debit;INR', '07/05/2024;Cash back;25;Credit;INR',
  ].join('\n');
  const tables = await readBankFile(new File([csv], 'bank.csv'));
  assert.deepEqual(movements(bankTransactions(tables, company, 'mdy')), [
    ['2024-07-02', 'Service fee', 'expense', '12.75', ''],
    ['2024-07-03', 'Refund', 'income', '45.50', ''],
    ['2024-07-04', 'Transfer', 'expense', '25.00', ''],
    ['2024-07-05', 'Cash back', 'income', '25.00', ''],
  ]);
  assert.equal(bankTransactions(tables, company, 'dmy').records[0].date, '2024-02-07');
  assert.throws(() => bankTransactions(tables, { currency: 'USD' }, 'mdy'), /CSV line 3.*workspace currency/);
  const foreign = await readBankFile(new File(['Date,Description,Debit (USD)\n2024-07-02,Service fee,12.75'], 'bank.csv'));
  assert.throws(() => bankTransactions(foreign, company, 'dmy'), /CSV line 2.*workspace currency/);
  const summary = new File(['Assets,Amount\nCash,1200\nLiabilities,400'], 'summary.csv');
  await assert.rejects(readBankFile(summary), /No transaction details found/);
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
  assert.deepEqual(movements(bankTransactions(tables, company, 'dmy')), [
    ['2024-07-02', 'Office supplies second line', 'expense', '1234.00', ''],
    ['2024-07-03', 'Client payment', 'income', '225000.00', ''],
    ['2024-07-04', 'Bank charge', 'expense', '40.50', ''],
  ]);
});
