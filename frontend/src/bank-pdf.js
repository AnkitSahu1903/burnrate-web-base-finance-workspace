import { bankColumns } from './bank-import.js';

const maxPages = 50;
const maxPageItems = 20_000;
const lineTolerance = 2;

function textLines(items) {
  const positions = items.flatMap((item) => {
    if (!item.str?.trim()) return [];
    const [, , , , x, y] = item.transform;
    return [{ text: item.str.trim(), left: x, right: x + item.width, y }];
  }).sort((a, b) => b.y - a.y || a.left - b.left);
  const lines = [];
  for (const position of positions) {
    const line = lines.at(-1);
    if (line && line.y - position.y <= lineTolerance) line.items.push(position);
    else lines.push({ y: position.y, items: [position] });
  }
  for (const line of lines) line.items.sort((a, b) => a.left - b.left);
  return lines;
}

function headerCells(items) {
  const cells = [];
  for (const item of items) {
    const previous = cells.at(-1);
    if (previous && item.left - previous.right <= 6) {
      previous.text += ` ${item.text}`;
      previous.right = Math.max(previous.right, item.right);
    } else {
      cells.push({ ...item });
    }
  }
  return cells;
}

function placeCells(items, headers, columns) {
  const cells = [];
  const monetary = [columns.debit, columns.credit, columns.amount, columns.balance].filter((index) => index >= 0);
  for (const item of items) {
    let column = headers.findLastIndex((header) => header.left <= item.left + 4);
    // Right-aligned amounts can begin to the left of their column heading.
    if (/^(?:[+\-−(₹€£$]|\d)[\d\s,.()₹€£$+\-−]*(?:\s*(?:DR|CR))?$/i.test(item.text)) {
      const byRightEdge = headers.findLastIndex((header) => header.left <= item.right + 2);
      if (monetary.includes(byRightEdge)) column = Math.max(column, byRightEdge);
    }
    if (column >= 0) cells[column] = cells[column] ? `${cells[column]} ${item.text}` : item.text;
  }
  return cells;
}

export async function pdfTables(data, getDocument, password) {
  const task = getDocument({ data, password, isEvalSupported: false, useSystemFonts: false, verbosity: 0 });
  try {
    const document = await task.promise;
    if (document.numPages > maxPages) throw new Error('Choose a PDF with up to 50 pages. Export a shorter date range and try again.');
    const rows = [];
    let headers;
    let columns;
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const { items } = await page.getTextContent();
      if (items.length > maxPageItems) throw new Error('This PDF page has too much content. Try the bank’s Excel or CSV export.');
      const lines = textLines(items);
      if (!lines.length) throw new Error(`PDF page ${number} has no selectable text. Try the bank’s Excel or CSV export.`);
      let previous;
      for (const [index, line] of lines.entries()) {
        const headings = headerCells(line.items);
        const names = headings.map(({ text }) => text);
        const fields = bankColumns(names);
        if (fields) {
          headers = headings;
          columns = fields;
          rows.push({ cells: names });
          previous = null;
          continue;
        }
        if (!headers) continue;
        const cells = placeCells(line.items, headers, columns);
        const referenceColumn = columns.reference;
        if (cells[columns.date] || !previous || previous.y - line.y > 14 ||
            !cells[columns.description] || cells.some((cell, column) => cell && column !== columns.description && column !== referenceColumn)) {
          rows.push({ cells, location: `PDF page ${number}, line ${index + 1}` });
          previous = cells[columns.date] ? { cells, y: line.y } : null;
        } else {
          previous.cells[columns.description] = [previous.cells[columns.description], cells[columns.description]].filter(Boolean).join(' ');
          previous.y = line.y;
          if (cells[referenceColumn]) previous.cells[referenceColumn] = [previous.cells[referenceColumn], cells[referenceColumn]].filter(Boolean).join(' ');
        }
      }
      page.cleanup();
    }
    return [{ rows, pdf: true }];
  } catch (error) {
    if (error.name === 'PasswordException') {
      const failure = new Error(password ? 'That password could not open the PDF.' : 'Enter the PDF password provided by your bank.');
      failure.name = 'BankPdfPasswordError';
      throw failure;
    }
    if (error.name === 'InvalidPDFException' || error.name === 'UnknownErrorException') {
      throw new Error('Cannot read this PDF. Download the statement again or try the bank’s Excel or CSV export.');
    }
    throw error;
  } finally {
    await task.destroy();
  }
}
