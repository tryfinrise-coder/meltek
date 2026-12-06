import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { buildWorkbook } from '../../../apps/web/src/shared/xlsxWriter';

describe('styled Excel export', () => {
  it('reads back like any spreadsheet: headings in row 1, numbers as numbers, every sheet present', () => {
    const bytes = buildWorkbook([
      { name: 'Raw Materials', freezeColumns: 2, columns: [{ header: 'SKU Code' }, { header: 'Item Name' }, { header: 'Base Price', kind: 'money' }, { header: 'HSN/SAC' }, { header: 'Status', kind: 'status' }],
        rows: [['RM-0001', 'Core <30 & 47>', 1240.5, '72261100', 'active'], ['RM-0002', 'Wire', '', '85441110', 'inactive']] },
      { name: 'About: this/file?', intro: ['Title', 'note'], columns: [{ header: 'Column' }], rows: [['x']] },
    ]);
    const book = XLSX.read(bytes);
    expect(book.SheetNames).toEqual(['Raw Materials', 'About  this file']);
    expect(XLSX.utils.sheet_to_json(book.Sheets['Raw Materials']!, { defval: '' })).toEqual([
      { 'SKU Code': 'RM-0001', 'Item Name': 'Core <30 & 47>', 'Base Price': 1240.5, 'HSN/SAC': '72261100', Status: 'Active' },
      { 'SKU Code': 'RM-0002', 'Item Name': 'Wire', 'Base Price': '', 'HSN/SAC': '85441110', Status: 'Inactive' },
    ]);
    expect(XLSX.utils.sheet_to_json(book.Sheets['About  this file']!, { header: 1 })[3]).toEqual(['Column']);
  });
});
