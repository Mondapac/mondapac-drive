import { minorUnitExponent, type Money } from '@mondapac-drive/shared-kernel';
import type { CourierStatement } from '../application/use-cases/courier-statements.use-case';

// A courier's statement as a file to keep for a tax return (handoff 97): CSV for a spreadsheet,
// PDF to print or send to an accountant. Both hold the same rows: the period, the totals, then
// the week's deliveries or the year's months. No name, address or account is in either.

/** Minor units as decimal text in the currency's own places: 12345 AUD → "123.45". */
export function decimalOf(value: Money): string {
  const places = minorUnitExponent(value.currency);
  const negative = value.amount < 0n;
  const digits = (negative ? -value.amount : value.amount).toString().padStart(places + 1, '0');
  const text = places === 0 ? digits : `${digits.slice(0, -places)}.${digits.slice(-places)}`;
  return negative ? `-${text}` : text;
}

/** The statement as rows of cells: a label and its values, the same for CSV and PDF. */
export function statementRows(statement: CourierStatement): string[][] {
  const { period, totals, currency } = statement;
  const rows: string[][] = [
    ['Earnings statement', period.kind === 'week' ? 'Week' : 'Tax year'],
    ['From', period.firstDay.toString()],
    ['To', period.endDay.subtract({ days: 1 }).toString()],
    ['Currency', currency],
    ['Engagement', statement.view],
    ['Deliveries', String(statement.deliveries)],
  ];
  if (statement.view === 'employee') {
    rows.push(['Tips', decimalOf(totals.tips)]);
    rows.push(['Note', 'Wages are paid through payroll and are not in this statement']);
  } else {
    rows.push(
      ['Delivery pay', decimalOf(totals.deliveryPay)],
      ['Tips', decimalOf(totals.tips)],
      ['Adjustments', decimalOf(totals.adjustments)],
      ['Reversed', decimalOf(totals.reversed)],
      ['Gross pay before tax', decimalOf(totals.gross)],
      ['Tax collected (GST)', decimalOf(totals.tax)],
      ['Cash-out fees', decimalOf(totals.fees)],
      ['Paid out', decimalOf(totals.paidOut)],
    );
  }
  if (statement.truncated) rows.push(['Note', 'Too many rows: totals are incomplete']);
  if (statement.deliveryLines.length > 0) {
    rows.push([]);
    rows.push([
      'Delivered at',
      'Delivery',
      'Vehicle',
      'Km',
      'Base',
      'Distance',
      'Cold chain',
      'Waiting',
      'Boost',
      'Total before tax',
    ]);
    for (const line of statement.deliveryLines) {
      const { earning } = line;
      rows.push([
        line.deliveredAt.toString(),
        line.deliveryId,
        line.vehicle,
        (line.distanceMetres / 1000).toFixed(1),
        decimalOf(earning.base),
        decimalOf(earning.distance),
        decimalOf(earning.coldChain),
        decimalOf(earning.waiting),
        decimalOf(earning.boost),
        decimalOf(earning.total),
      ]);
    }
  }
  if (statement.months.length > 0) {
    rows.push([]);
    rows.push(['Month', 'Gross pay before tax', 'Tax collected', 'Deliveries']);
    for (const month of statement.months) {
      rows.push([
        month.month,
        decimalOf(month.gross),
        decimalOf(month.tax),
        String(month.deliveries),
      ]);
    }
  }
  return rows;
}

/**
 * A CSV cell: quoted when it holds a separator, a quote or a line break; a cell that a
 * spreadsheet could read as a formula (starting, after any spaces, with `=`, `+`, `-`, `@`, a
 * tab or a carriage return) is prefixed with `'`, unless the whole cell is a plain number.
 */
export function csvCell(text: string): string {
  const formula = /^\s*[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text);
  const safe = formula ? `'${text}` : text;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function statementCsv(statement: CourierStatement): string {
  return `${statementRows(statement)
    .map((row) => row.map(csvCell).join(','))
    .join('\r\n')}\r\n`;
}

/** Text a PDF string can carry: printable ASCII, with `\`, `(` and `)` escaped. */
function pdfText(text: string): string {
  return text
    .replace(/[^\x20-\x7e]/g, '?')
    .replaceAll('\\', '\\\\')
    .replaceAll('(', '\\(')
    .replaceAll(')', '\\)');
}

const LINES_PER_PAGE = 60;

/**
 * The statement as a small PDF 1.4: A4 pages of 9-point Courier, one row per line with its cells
 * in fixed columns. Hand-written (no dependency): a catalog, a page tree, one font and one
 * content stream per page, with a cross-reference table of exact byte offsets.
 */
export function statementPdf(statement: CourierStatement): Buffer {
  const rows = statementRows(statement);
  const widths = rows.reduce<number[]>((sizes, row) => {
    row.forEach((cell, index) => {
      sizes[index] = Math.min(Math.max(sizes[index] ?? 0, cell.length), 26);
    });
    return sizes;
  }, []);
  const lines = rows.map((row) =>
    row
      .map((cell, index) => cell.slice(0, 26).padEnd((widths[index] ?? 0) + 1))
      .join(' ')
      .trimEnd()
      .slice(0, 110),
  );
  const pages: string[][] = [];
  for (let start = 0; start < Math.max(lines.length, 1); start += LINES_PER_PAGE) {
    pages.push(lines.slice(start, start + LINES_PER_PAGE));
  }
  const objects: string[] = [];
  const pageIds = pages.map((_, index) => 4 + index * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>';
  pages.forEach((page, index) => {
    const pageId = pageIds[index]!;
    const body = [
      'BT',
      '/F1 9 Tf',
      '11 TL',
      '36 800 Td',
      ...page.map((line) => `(${pdfText(line)}) '`),
      'ET',
    ].join('\n');
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] =
      `<< /Length ${Buffer.byteLength(body, 'latin1')} >>\nstream\n${body}\nendstream`;
  });
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(out, 'latin1');
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
