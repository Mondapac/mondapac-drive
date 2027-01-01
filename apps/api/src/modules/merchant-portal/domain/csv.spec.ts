import { bookingOf, parseImportFile, parseRecords, REQUIRED_IMPORT_COLUMNS } from './csv';

const HEADER = REQUIRED_IMPORT_COLUMNS.join(',');
const ROW =
  'A-1,"1 Example St, Unit ""2""",4000,Sam,+61 400 000 000,2 Example St,4000,Kim,+61 400 000 001,2000,10,ambient';

describe('parseRecords', () => {
  it('reads quoted commas, doubled quotes and line breaks, LF or CRLF, and skips blank lines', () => {
    expect(parseRecords('﻿a,b\r\n"x,""y""","line\nbreak"\r\n\r\n1,\n')).toEqual([
      ['a', 'b'],
      ['x,"y"', 'line\nbreak'],
      ['1', ''],
    ]);
  });

  it.each(['a,"b', 'a,b"c', 'a,"b"c'])('refuses a misplaced quote: %s', (text) => {
    expect(parseRecords(text)).toBeNull();
  });
});

describe('parseImportFile', () => {
  it('names each row from 1 with its non-empty cells', () => {
    const file = parseImportFile(`${HEADER},pickupNotes\n${ROW},\n`, 10);

    expect(file).toMatchObject({
      ok: true,
      value: [{ row: 1, cells: { externalReference: 'A-1', pickupPostcode: '4000' } }],
    });
    expect(file.ok && file.value[0]!.cells).not.toHaveProperty('pickupNotes');
  });

  it.each<[string, string, object]>([
    ['no data row', HEADER, { reason: 'empty' }],
    ['an unknown column', `${HEADER},price\n${ROW},1`, { reason: 'unknown-column' }],
    ['a column twice', `${HEADER},vehicle,vehicle\n${ROW},,`, { reason: 'duplicate-column' }],
    [
      'a missing column',
      'externalReference\nA-1',
      { reason: 'missing-column', column: 'pickupAddress' },
    ],
    ['a short row', `${HEADER}\nA-1,x`, { reason: 'cell-count', row: 1 }],
    ['too many rows', `${HEADER}\n${ROW}\n${ROW}\n${ROW}`, { reason: 'too-many-rows', max: 2 }],
    ['a broken quote', `${HEADER}\n"A-1`, { reason: 'quotes' }],
  ])('refuses the whole file for %s', (_name, text, error) => {
    expect(parseImportFile(text, 2)).toEqual({ ok: false, error });
  });
});

describe('bookingOf', () => {
  const cells = (text: string) => {
    const file = parseImportFile(text, 10);
    if (!file.ok) throw new Error(file.error.reason);
    return file.value[0]!.cells;
  };

  it('builds an on-demand booking with whole numbers', () => {
    expect(bookingOf(cells(`${HEADER}\n${ROW}`))).toMatchObject({
      externalReference: 'A-1',
      pickup: { address: '1 Example St, Unit "2"', postcode: '4000' },
      parcel: { weightGrams: 2000, volumeLitres: 10, temperature: 'ambient' },
      mode: 'on_demand',
    });
  });

  it('leaves a number that is not whole as text, for the booking schema to refuse', () => {
    const row = ROW.replace(',2000,', ',2.5,');

    expect(bookingOf(cells(`${HEADER}\n${row}`))).toMatchObject({
      parcel: { weightGrams: '2.5' },
    });
  });

  it('is scheduled when a window is given', () => {
    const text = `${HEADER},windowStart,windowEnd\n${ROW},2027-01-02T09:00:00Z,2027-01-02T11:00:00Z`;

    expect(bookingOf(cells(text))).toMatchObject({
      mode: 'scheduled',
      window: { start: '2027-01-02T09:00:00Z', end: '2027-01-02T11:00:00Z' },
    });
  });
});
