import qrcode from 'qrcode-generator';
import type { LabelSheet } from '../application/use-cases/parcel-custody.use-case';

// Parcel labels as a PDF (package 93): one A6 page per parcel with the delivery number, the
// merchant's reference, the drop-off area, "parcel i of n", the code in text, and the code as a
// QR symbol or a Code 128 barcode (the Market's `labelFormat`). Written by hand (no PDF
// library): text in the standard Helvetica font and the symbol as filled rectangles.

const PAGE_WIDTH = 298; // A6 in points
const PAGE_HEIGHT = 420;
const MARGIN = 20;

/** Code 128 symbols 0..106 as bar and space widths in modules; 106 is the stop. */
export const CODE128_PATTERNS: readonly string[] = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112',
];
const START_B = 104;
const STOP = 106;

/**
 * The modules of a Code 128 (set B) symbol for printable ASCII: true is a bar. Start B, the
 * data, the checksum (weighted sum modulo 103) and the stop.
 */
export function code128Modules(text: string): boolean[] {
  const values = [START_B];
  for (const char of text) {
    const code = char.charCodeAt(0);
    if (code < 32 || code > 127) throw new Error('Code 128 B takes printable ASCII only');
    values.push(code - 32);
  }
  const checksum =
    values.reduce((sum, value, index) => sum + value * (index === 0 ? 1 : index), 0) % 103;
  values.push(checksum, STOP);
  const modules: boolean[] = [];
  for (const value of values) {
    const pattern = CODE128_PATTERNS[value]!;
    [...pattern].forEach((width, index) => {
      for (let i = 0; i < Number(width); i += 1) modules.push(index % 2 === 0);
    });
  }
  return modules;
}

/** The dark modules of a QR symbol (error correction M), row by row. */
export function qrModules(text: string): boolean[][] {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const size = qr.getModuleCount();
  return Array.from({ length: size }, (_, row) =>
    Array.from({ length: size }, (__, col) => qr.isDark(row, col)),
  );
}

/** Text a standard PDF font shows: printable ASCII only, escaped. */
function pdfText(value: string): string {
  // Cut first, then escape: a cut inside an escape would leave a lone backslash (Hassan L1).
  return value
    .slice(0, 60)
    .replace(/[^ -~]/gu, '?')
    .replace(/[\\()]/gu, (char) => `\\${char}`);
}

function num(value: number): string {
  return Number(value.toFixed(2)).toString();
}

function textLine(x: number, y: number, size: number, text: string): string {
  return `BT /F1 ${size} Tf ${num(x)} ${num(y)} Td (${pdfText(text)}) Tj ET`;
}

function pageContent(sheet: LabelSheet, index: number): string {
  const parcel = sheet.parcels[index]!;
  const ops: string[] = [];
  let y = PAGE_HEIGHT - MARGIN - 14;
  ops.push(textLine(MARGIN, y, 14, 'Mondapac Drive'));
  y -= 24;
  if (sheet.deliveryNumber !== undefined) {
    ops.push(textLine(MARGIN, y, 18, `Delivery #${sheet.deliveryNumber}`));
    y -= 20;
  }
  ops.push(textLine(MARGIN, y, 10, `Ref ${sheet.externalReference}`));
  y -= 14;
  if (sheet.dropoffArea !== '') {
    ops.push(textLine(MARGIN, y, 12, `To ${sheet.dropoffArea}`));
    y -= 16;
  }
  ops.push(textLine(MARGIN, y, 12, `Parcel ${parcel.seq} of ${sheet.parcels.length}`));
  y -= 16;
  const top = y - 8;
  const width = PAGE_WIDTH - 2 * MARGIN;
  if (sheet.format === 'qr') {
    const modules = qrModules(parcel.code);
    const cell = Math.min(width, top - MARGIN - 30) / (modules.length + 8);
    const side = cell * (modules.length + 8);
    const left = (PAGE_WIDTH - side) / 2 + 4 * cell;
    const start = top - 4 * cell;
    modules.forEach((row, r) =>
      row.forEach((dark, c) => {
        if (dark) {
          ops.push(
            `${num(left + c * cell)} ${num(start - (r + 1) * cell)} ${num(cell)} ${num(cell)} re`,
          );
        }
      }),
    );
    ops.push('f');
    ops.push(textLine(MARGIN, start - side + 4 * cell - 18, 12, parcel.code));
  } else {
    const modules = code128Modules(parcel.code);
    const bar = width / (modules.length + 20);
    const left = MARGIN + 10 * bar;
    const height = 90;
    modules.forEach((dark, i) => {
      if (dark)
        ops.push(`${num(left + i * bar)} ${num(top - height)} ${num(bar)} ${num(height)} re`);
    });
    ops.push('f');
    ops.push(textLine(MARGIN, top - height - 20, 12, parcel.code));
  }
  return ops.join('\n');
}

/** The labels of one delivery as a PDF document. */
export function parcelLabelsPdf(sheet: LabelSheet): Buffer {
  const objects: string[] = [];
  const pageCount = sheet.parcels.length;
  // 1 catalog, 2 pages, 3 font, then a page and its content per parcel.
  const pageIds = Array.from({ length: pageCount }, (_, i) => 4 + i * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  sheet.parcels.forEach((_, i) => {
    const pageId = pageIds[i]!;
    const content = pageContent(sheet, i);
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] =
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;
  });
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
