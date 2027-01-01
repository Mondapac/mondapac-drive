import { money, Temporal } from '@mondapac-drive/shared-kernel';
import type { CourierStatement } from '../application/use-cases/courier-statements.use-case';
import { statementPeriod } from '../domain/statement';
import { csvCell, decimalOf, statementCsv, statementPdf, statementRows } from './statement-files';

// The statement files (handoff 97): decimals in the currency's places, CSV that no spreadsheet
// reads as a formula, and a PDF whose cross-reference table points at its objects.

describe.each([
  ['AU', 'AUD', 'Australia/Brisbane', 7],
  ['ZZ', 'JPY', 'Pacific/Auckland', 4],
] as const)('statement files in %s', (_, currency, timezone, startMonth) => {
  const minor = (value: number) => money(BigInt(value), currency);
  const zero = minor(0);
  const statement = (change: Partial<CourierStatement> = {}): CourierStatement => ({
    period: statementPeriod('week', Temporal.PlainDate.from('2031-01-08'), timezone, startMonth),
    view: 'contractor',
    currency,
    totals: {
      deliveryPay: minor(3650),
      tips: minor(500),
      adjustments: zero,
      reversed: zero,
      gross: minor(4150),
      tax: minor(365),
      fees: minor(-50),
      paidOut: minor(-2000),
    },
    deliveries: 1,
    deliveryLines: [
      {
        deliveryId: '=HYPERLINK("http://x")',
        engagement: 'contractor',
        vehicle: 'van',
        distanceMetres: 10_000,
        paidWaitingMinutes: 0,
        earning: {
          base: minor(1800),
          distance: minor(1600),
          coldChain: minor(250),
          waiting: zero,
          boost: zero,
          total: minor(3650),
        },
        deliveredAt: Temporal.Instant.from('2031-01-07T03:00:00Z'),
      },
    ],
    months: [],
    truncated: false,
    ...change,
  });

  it('writes money in the currency’s own decimal places', () => {
    expect(decimalOf(minor(3650))).toBe(currency === 'AUD' ? '36.50' : '3650');
    expect(decimalOf(minor(-5))).toBe(currency === 'AUD' ? '-0.05' : '-5');
  });

  it('writes CSV a spreadsheet never runs as a formula', () => {
    const csv = statementCsv(statement());
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain('Gross pay before tax,');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('prefixes any cell a spreadsheet could run, but not a plain number (Hassan L2)', () => {
    for (const cell of ['-1+2', ' =1', '\t=1', '@x', '+x', '=x']) {
      expect(csvCell(cell).startsWith("'") || csvCell(cell).startsWith(`"'`)).toBe(true);
    }
    expect(csvCell('-12.50')).toBe('-12.50');
    expect(csvCell('120')).toBe('120');
  });

  it('shows an employee deliveries and tips only', () => {
    const rows = statementRows(statement({ view: 'employee' })).map((row) => row[0]);
    expect(rows).toContain('Tips');
    expect(rows).not.toContain('Gross pay before tax');
    expect(rows).not.toContain('Tax collected (GST)');
  });

  it('writes a PDF whose cross-reference table points at each object', () => {
    const pdf = statementPdf(statement());
    const text = pdf.toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    const xref = Number(/startxref\n(\d+)\n/.exec(text)![1]);
    expect(text.slice(xref, xref + 4)).toBe('xref');
    const offsets = [...text.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) =>
      Number(m[1]),
    );
    offsets.forEach((offset, index) => {
      expect(text.slice(offset).startsWith(`${index + 1} 0 obj`)).toBe(true);
    });
    expect(text).toContain('Gross pay before tax');
  });
});
