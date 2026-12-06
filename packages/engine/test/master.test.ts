import { describe, expect, it } from 'vitest';
import { MASTERS, cleanMasterData, masterChanges, masterRefValue, masterUses, matchesMasterFilters, matchesMasterSearch, nextMasterCode, type MasterRecord } from '@meltek/schema';

describe('material masters', () => {
  it('numbers the next code after the highest existing one', () => {
    expect(nextMasterCode('rm', ['RM-1583', 'rm-0002', 'RM-abc', ''])).toBe('RM-1584');
    expect(nextMasterCode('vendor', [])).toBe('VEND0001');
    expect(nextMasterCode('uom', ['x'])).toBeNull();
  });
  it('keeps only defined fields, converts numbers and reports every problem', () => {
    const ok = cleanMasterData('sfg', { itemName: ' Core ', hsn: '8504', qualityInspection: 'Required', location: 'CS - 1 - 1', basePrice: '1,250.5', gstPercent: 18, moq: 1, uom: 'Nos', hack: 1, components: [{ item: 'RM-0001', quantity: '2' }] });
    expect(ok.errors).toEqual([]);
    expect(ok.data).toEqual({ itemName: 'Core', hsn: '8504', qualityInspection: 'Required', location: 'CS - 1 - 1', basePrice: 1250.5, gstPercent: 18, moq: 1, uom: 'Nos', components: [{ item: 'RM-0001', quantity: 2 }] });
    const bad = cleanMasterData('rm', { itemName: '', moq: -1, qualityInspection: 'Maybe' });
    expect(bad.errors).toContain('Item Name is required.');
    expect(bad.errors).toContain('MOQ must be a number, zero or more.');
    expect(bad.errors.some(e => e.startsWith('Quality Inspection must be one of'))).toBe(true);
    expect(cleanMasterData('vendor', { name: 'A', natureOfBusiness: 'Service Provider' }).data.natureOfBusiness).toBe('SERVICE PROVIDER');
  });
  it('refers to locations and units by their visible name and to items by code', () => {
    expect(masterRefValue({ kind: 'location', code: 'LOC-001', data: { storeNo: 'CS', rackNo: 'ROW-1', binNo: 1 } })).toBe('CS - ROW-1 - 1');
    expect(masterRefValue({ kind: 'uom', code: null, data: { name: 'NUMBERS', description: 'Nos' } })).toBe('Nos');
    expect(masterRefValue({ kind: 'rm', code: 'RM-0001', data: { itemName: 'Core' } })).toBe('RM-0001');
  });
});

describe('masterUses', () => {
  const rec = (kind: MasterRecord['kind'], code: string | null, data: Record<string, unknown>): MasterRecord =>
    ({ id: `${kind}-${code ?? data.name}`, kind, code, status: 'active', data, createdAt: '', updatedAt: '', createdBy: null });
  const nos = rec('uom', null, { name: 'NOS', description: 'Nos' });
  const rm = rec('rm', 'RM-0001', { itemName: 'Core', stockUom: 'Nos', purchaseUom: 'Kg' });
  const sfg = rec('sfg', 'SFG-001', { itemName: 'Wound core', uom: 'Kg', components: [{ item: 'RM-0001', quantity: 1 }] });

  it('finds a record used in a main field and in a sub-list, and nothing for an unused one', () => {
    expect(masterUses(nos, [nos, rm, sfg]).map((r) => r.code)).toEqual(['RM-0001']);
    expect(masterUses(rm, [nos, rm, sfg]).map((r) => r.code)).toEqual(['SFG-001']);
    expect(masterUses(sfg, [nos, rm, sfg])).toEqual([]);
  });
});

describe('attachments', () => {
  const base = { itemName: 'Core', qualityInspection: 'Required', location: 'A - 1 - 1', moq: 1, purchaseUom: 'Kg', basePrice: 1, gstPercent: 18, stockUom: 'Kg' };
  it('keeps a stored file reference and refuses anything else', () => {
    const file = { id: '3f2b1c9e-0000-4000-8000-1234567890ab', name: 'drawing.pdf', size: 1200, type: 'application/pdf', extra: 'dropped' };
    const kept = { id: file.id, name: 'drawing.pdf', size: 1200, type: 'application/pdf' };
    expect(cleanMasterData('rm', { ...base, attachment: file }).data.attachment).toEqual([kept]);
    expect(cleanMasterData('rm', { ...base, attachment: [file, file] }).data.attachment).toEqual([kept, kept]);
    expect(cleanMasterData('rm', { ...base, attachment: [file, 'x'] }).errors).toEqual(['Attachment is not a stored file.']);
    expect(cleanMasterData('rm', { ...base, attachment: Array(21).fill(file) }).errors).toEqual(['Attachment holds at most 20 files.']);
    expect(cleanMasterData('rm', { ...base, attachment: 'C:/secret.txt' }).errors).toEqual(['Attachment is not a stored file.']);
    expect(cleanMasterData('rm', base).errors).toEqual([]);
  });
});

describe('list filters', () => {
  const def = MASTERS.rm;
  const rec = (data: Record<string, unknown>): MasterRecord => ({ id: 'x', kind: 'rm', code: 'RM-1', status: 'active', data, createdAt: '', updatedAt: '', createdBy: '' });
  const a = rec({ itemName: 'Copper wire', purchaseUom: 'Kgs', moq: 5 });
  const b = rec({ itemName: 'Bobbin', purchaseUom: 'Nos', attachment: [{ id: '1', name: 'a.pdf', size: 1, type: 'application/pdf' }] });
  it('combines filters on several columns', () => {
    expect(matchesMasterFilters(def, a, { purchaseUom: { kind: 'values', values: ['Kgs', 'Nos'] }, moq: { kind: 'range', min: 5 } })).toBe(true);
    expect(matchesMasterFilters(def, a, { purchaseUom: { kind: 'values', values: ['Kgs'] }, moq: { kind: 'range', max: 4 } })).toBe(false);
  });
  it('treats blanks, text and attachments sensibly', () => {
    expect(matchesMasterFilters(def, b, { moq: { kind: 'range', min: 0 } })).toBe(false);
    expect(matchesMasterFilters(def, b, { moq: { kind: 'values', values: [''] } })).toBe(true);
    expect(matchesMasterFilters(def, a, { itemName: { kind: 'text', text: ' WIRE ' } })).toBe(true);
    expect(matchesMasterFilters(def, b, { attachment: { kind: 'values', values: ['Has attachments'] } })).toBe(true);
    expect(matchesMasterFilters(def, a, { attachment: { kind: 'values', values: ['Has attachments'] } })).toBe(false);
  });
});

describe('record history', () => {
  it('lists each changed field as people read it', () => {
    const before = { status: 'active' as const, data: { itemName: 'Core', basePrice: 1240, moq: 5, attachment: [{ id: '1', name: 'a.pdf', size: 1, type: 'application/pdf' }] } };
    const after = { status: 'inactive' as const, data: { itemName: 'Core', basePrice: 1300, moq: 5, description: 'New text' } };
    expect(masterChanges(MASTERS.rm, before, after)).toEqual([
      { key: 'description', label: 'Description', from: '', to: 'New text' },
      { key: 'basePrice', label: 'Base Price', from: '₹1,240.00', to: '₹1,300.00' },
      { key: 'attachment', label: 'Attachment', from: 'a.pdf', to: '' },
      { key: '__status', label: 'Status', from: 'Active', to: 'Inactive' },
    ]);
    expect(masterChanges(MASTERS.rm, before, before)).toEqual([]);
  });
});

describe('list search', () => {
  const def = MASTERS.rm;
  const rec = { code: 'RM-0001', status: 'inactive' as const, data: { itemName: 'CRGO core 30 x 47', location: 'CS - 112 - 1', basePrice: 1240, hsn: '72261100' } };
  it('matches every word in any column, in any order', () => {
    expect(matchesMasterSearch(def, rec, '  crgo  112 ')).toBe(true);
    expect(matchesMasterSearch(def, rec, '112 crgo inactive')).toBe(true);
    expect(matchesMasterSearch(def, rec, 'crgo bobbin')).toBe(false);
    expect(matchesMasterSearch(def, rec, '')).toBe(true);
  });
  it('finds prices as typed or as shown, and can stay inside one column', () => {
    expect(matchesMasterSearch(def, rec, '1240')).toBe(true);
    expect(matchesMasterSearch(def, rec, '₹1,240')).toBe(true);
    expect(matchesMasterSearch(def, rec, '7226', 'hsn')).toBe(true);
    expect(matchesMasterSearch(def, rec, '7226', 'location')).toBe(false);
    expect(matchesMasterSearch(def, rec, 'rm-0001', '__code')).toBe(true);
    expect(matchesMasterSearch(def, rec, 'cs-112-1', 'location')).toBe(true);
  });
  it('links records to several companies, blank meaning all', () => {
    expect(Object.values(MASTERS).filter(def => def.fields.some(field => field.key === 'companies')).map(def => def.kind).sort())
      .toEqual(['customer', 'fg', 'location', 'rm', 'sfg', 'uom', 'vendor']);
    const uom = cleanMasterData('uom', { name: 'Nos', description: 'Numbers', companies: ' Adhunik A , Adhunik B,Adhunik A,' });
    expect(uom.data.companies).toEqual(['Adhunik A', 'Adhunik B']);
    expect(cleanMasterData('uom', { name: 'Nos', description: 'Numbers', companies: [] }).data).not.toHaveProperty('companies');
    const at = '2026-01-01T00:00:00.000Z';
    const company: MasterRecord = { id: 'v', kind: 'vertical', code: null, status: 'active', data: { name: 'Adhunik B' }, createdAt: at, updatedAt: at, createdBy: null };
    const unit: MasterRecord = { id: 'u', kind: 'uom', code: null, status: 'active', data: uom.data, createdAt: at, updatedAt: at, createdBy: null };
    expect(masterUses(company, [company, unit]).map(record => record.id)).toEqual(['u']);
    expect(matchesMasterFilters(MASTERS.uom, unit, { companies: { kind: 'values', values: ['Adhunik B'] } })).toBe(true);
    expect(matchesMasterFilters(MASTERS.uom, unit, { companies: { kind: 'values', values: ['Other'] } })).toBe(false);
    expect(masterChanges(MASTERS.uom, { ...unit, data: { ...unit.data, companies: ['Adhunik A'] } }, unit).find(change => change.key === 'companies'))
      .toMatchObject({ from: 'Adhunik A', to: 'Adhunik A, Adhunik B' });
  });
});
