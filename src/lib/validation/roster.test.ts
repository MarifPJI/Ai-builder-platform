import { describe, expect, it } from 'vitest';

import { parseRosterText, parseStudentRow } from './roster';

describe('parseRosterText', () => {
  it('parses comma, semicolon, and tab separated rows', () => {
    const rows = parseRosterText('12345, Budi Santoso\n12346; Siti Aminah\n12347\tAndi Pratama');
    expect(rows).toEqual([
      { nis: '12345', fullName: 'Budi Santoso' },
      { nis: '12346', fullName: 'Siti Aminah' },
      { nis: '12347', fullName: 'Andi Pratama' },
    ]);
  });

  it('skips optional header row and UTF-8 BOM', () => {
    const rows = parseRosterText('\uFEFFNIS,Nama\r\n36001,Adelia Rahma\r\n36002,Aditya Pranata');
    expect(rows).toEqual([
      { nis: '36001', fullName: 'Adelia Rahma' },
      { nis: '36002', fullName: 'Aditya Pranata' },
    ]);
  });

  it('strips CSV double quotes around values', () => {
    const rows = parseRosterText('"NIS";"Nama Lengkap"\n"36001";"Adelia Rahma"');
    expect(rows).toEqual([{ nis: '36001', fullName: 'Adelia Rahma' }]);
    expect(parseStudentRow(rows[0]!)).toEqual({
      valid: true,
      value: { nis: '36001', fullName: 'Adelia Rahma' },
    });
  });

  it('flags incomplete rows without separator as invalid', () => {
    const rows = parseRosterText('36001');
    expect(rows).toHaveLength(1);
    expect(parseStudentRow(rows[0]!).valid).toBe(false);
  });
});
