import { CODE128_PATTERNS, code128Modules, parcelLabelsPdf, qrModules } from './parcel-label-pdf';

describe('parcel label PDF', () => {
  it('has 107 Code 128 symbols of 11 modules (the stop 13)', () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    CODE128_PATTERNS.forEach((pattern, value) => {
      const width = [...pattern].reduce((sum, digit) => sum + Number(digit), 0);
      expect(width).toBe(value === 106 ? 13 : 11);
    });
  });

  it('encodes Code 128 B with its checksum', () => {
    // "PJJ123C" is the worked example: 104 + 48 + 84 + 126 + 68 + 90 + 114 + 245 = 879, 879 mod 103 = 55.
    const modules = code128Modules('PJJ123C');
    // start + 7 data + checksum = 9 symbols of 11, plus a stop of 13.
    expect(modules).toHaveLength(9 * 11 + 13);
    const checksum = modules.slice(8 * 11, 9 * 11);
    const expected = [...CODE128_PATTERNS[55]!].flatMap((w, i) =>
      Array.from({ length: Number(w) }, () => i % 2 === 0),
    );
    expect(checksum).toEqual(expected);
    expect(() => code128Modules('é')).toThrow();
  });

  it('makes a square QR symbol', () => {
    const modules = qrModules('MDB2C3D4E5F601');
    expect(modules.length).toBeGreaterThanOrEqual(21);
    expect(modules.every((row) => row.length === modules.length)).toBe(true);
  });

  it('cuts long text before escaping it, so no lone backslash is left', () => {
    // "Ref " and 52 letters leave room for a backslash and three of the five brackets.
    const pdf = parcelLabelsPdf({
      format: 'code128',
      externalReference: `${'a'.repeat(52)}\\(((((`,
      dropoffArea: '',
      parcels: [{ seq: 1, code: 'A1', source: 'merchant' }],
    }).toString('latin1');
    const line = /\(Ref (.*)\) Tj/u.exec(pdf)![1]!;
    expect(line).toBe(`${'a'.repeat(52)}\\\\\\(\\(\\(`);
  });

  it.each(['qr', 'code128'] as const)('writes one page per parcel (%s)', (format) => {
    const pdf = parcelLabelsPdf({
      format,
      deliveryNumber: 42,
      externalReference: 'SO-1 (a)',
      dropoffArea: 'Fortitude Valley 4006',
      parcels: [
        { seq: 1, code: 'A1', source: 'merchant' },
        { seq: 2, code: 'MDB2C3D4E5F602', source: 'drive' },
      ],
    }).toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    expect(pdf).toContain('/Count 2');
    expect(pdf).toContain('(Delivery #42)');
    expect(pdf).toContain('(Ref SO-1 \\(a\\))');
    expect(pdf).toContain('(Parcel 2 of 2)');
    expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    const xref = Number(/startxref\n(\d+)/u.exec(pdf)![1]);
    expect(pdf.slice(xref, xref + 4)).toBe('xref');
  });
});
