/**
 * Material management masters. One definition per master drives the list columns, the
 * form, the Excel import/export and the server-side validation, so they cannot drift apart.
 */

export const MASTER_KINDS = ['rm', 'uom', 'sfg', 'location', 'fg', 'vendor', 'customer', 'vertical'] as const;
export type MasterKind = (typeof MASTER_KINDS)[number];

export interface MasterField {
  key: string;
  label: string;
  type: 'text' | 'textarea' | 'number' | 'select' | 'checkbox' | 'ref' | 'file';
  required?: boolean;
  /** Fixed choices for `select`. */
  options?: readonly string[];
  /** For `ref`: the master whose records are offered. Several kinds = any of them. */
  ref?: readonly MasterKind[];
  /** Shown as a column in the list. */
  list?: boolean;
  /** Short column heading when it differs from the form label. */
  short?: string;
  /** Starts a new block in the form and the detail panel; later fields join it until the next one. */
  section?: string;
  /** A rupee amount. */
  money?: boolean;
  /** For `ref`: several choices, stored as a list. */
  multiple?: boolean;
}

export interface MasterGroup {
  key: string;
  label: string;
  addLabel: string;
  fields: readonly MasterField[];
}

export interface MasterDef {
  kind: MasterKind;
  title: string;
  singular: string;
  /** Automatic code: prefix + zero-padded running number. Absent = no code. */
  code?: { label: string; prefix: string; pad: number };
  /** The field that names the record in dropdowns and search. */
  nameKey: string;
  hasStatus: boolean;
  /** Show Created At / Updated At / Created By in the list. */
  showAudit?: boolean;
  fields: readonly MasterField[];
  groups?: readonly MasterGroup[];
}

/** An uploaded file as a record remembers it. The bytes are stored apart and fetched by id. */
export interface MasterFile { id: string; name: string; size: number; type: string }

/** Extensions that may be attached (images, PDF, Excel), with the content type each is served as. No HTML or SVG: those could run script. */
export const MASTER_FILE_TYPES: Record<string, string> = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', xls: 'application/vnd.ms-excel', csv: 'text/csv',
};
export const MASTER_FILE_MAX_COUNT = 20;
export const MASTER_FILE_MAX_BYTES = 3 * 1024 * 1024;

const QI = ['Required', 'Not-required'] as const;
const NOB = ['JOB WORK', 'TRANSPORT', 'MANUFACTURER', 'SUPPLIER', 'EQUIPMENT SUPPLIER', 'SERVICE PROVIDER', 'DEPARTMENT', 'OTHERS'] as const;

const contact: readonly MasterField[] = [
  { key: 'person', label: 'Contact Person', type: 'text' },
  { key: 'designation', label: 'Designation', type: 'text' },
  { key: 'phone', label: 'Phone', type: 'text' },
  { key: 'email', label: 'Email', type: 'text' },
];

const consumed: MasterGroup = {
  key: 'components', label: 'List of Consumed Components', addLabel: 'Add component',
  fields: [
    { key: 'item', label: 'Consumed Item', type: 'ref', ref: ['rm', 'sfg'], required: true },
    { key: 'quantity', label: 'Quantity', type: 'number', required: true },
  ],
};
// An FG can also be built from other FGs.
const consumedFg: MasterGroup = { ...consumed, fields: [{ ...consumed.fields[0], ref: ['rm', 'sfg', 'fg'] }, consumed.fields[1]] };

export const MASTERS: Record<MasterKind, MasterDef> = {
  rm: {
    kind: 'rm', title: 'Raw Materials', singular: 'Raw Material', nameKey: 'itemName', hasStatus: true,
    code: { label: 'SKU Code', prefix: 'RM-', pad: 4 },
    fields: [
      { key: 'itemName', label: 'Item Name', type: 'text', required: true, list: true, section: 'Item' },
      { key: 'description', label: 'Description', type: 'text', list: true },
      { key: 'hsn', label: 'HSN/SAC', type: 'text', list: true },
      { key: 'qualityInspection', label: 'Quality Inspection', short: 'Qual. Insp.', type: 'select', options: QI, required: true },
      { key: 'location', label: 'Location', type: 'ref', ref: ['location'], required: true, list: true, section: 'Stock and pricing' },
      { key: 'baseQty', label: 'Base Qty', type: 'number', list: true },
      { key: 'pkgQty', label: 'Pkg Qty', type: 'number', list: true },
      { key: 'moq', label: 'MOQ', type: 'number', required: true, list: true },
      { key: 'reorderLevel', label: 'Reorder Level', short: 'Reorder', type: 'number', list: true },
      { key: 'purchaseUom', label: 'Purchase UOM', short: 'Pur. UOM', type: 'ref', ref: ['uom'], required: true, list: true },
      { key: 'basePrice', label: 'Base Price', type: 'number', required: true, list: true, money: true },
      { key: 'gstPercent', label: 'GST %', type: 'number', required: true },
      { key: 'stockQty', label: 'Stock Qty', type: 'number', list: true },
      { key: 'stockUom', label: 'Stock UOM', type: 'ref', ref: ['uom'], required: true, list: true },
      { key: 'attachment', label: 'Attachment', short: 'Files', type: 'file', list: true, section: 'Attachment' },
      { key: 'companies', label: 'Companies', short: 'Companies', type: 'ref', ref: ['vertical'], multiple: true, list: true, section: 'Companies' },
    ],
  },
  uom: {
    kind: 'uom', title: 'Units of Measure', singular: 'UOM', nameKey: 'description', hasStatus: false, showAudit: true,
    fields: [
      { key: 'name', label: 'Unit Name', type: 'text', required: true, list: true },
      { key: 'description', label: 'Unit Description', type: 'text', required: true, list: true },
      { key: 'companies', label: 'Companies', short: 'Companies', type: 'ref', ref: ['vertical'], multiple: true, list: true, section: 'Companies' },
    ],
  },
  sfg: {
    kind: 'sfg', title: 'Semi Finished Goods (SFG)', singular: 'SFG', nameKey: 'itemName', hasStatus: true,
    code: { label: 'SKU Code', prefix: 'SFG-', pad: 3 },
    fields: [
      { key: 'itemName', label: 'Item Name', type: 'text', required: true, list: true, section: 'Item' },
      { key: 'description', label: 'Description', type: 'textarea', list: true },
      { key: 'hsn', label: 'HSN/SAC', type: 'text', required: true },
      { key: 'qualityInspection', label: 'Quality Inspection', type: 'select', options: QI, required: true },
      { key: 'location', label: 'Location', type: 'ref', ref: ['location'], required: true, section: 'Stock and pricing' },
      { key: 'basePrice', label: 'Base Price', short: 'Base Price', type: 'number', required: true, list: true, money: true },
      { key: 'gstPercent', label: 'GST %', type: 'number', required: true },
      { key: 'moq', label: 'MOQ', type: 'number', required: true },
      { key: 'uom', label: 'UOM', type: 'ref', ref: ['uom'], required: true, list: true },
      { key: 'companies', label: 'Companies', short: 'Companies', type: 'ref', ref: ['vertical'], multiple: true, list: true, section: 'Companies' },
    ],
    groups: [consumed],
  },
  location: {
    kind: 'location', title: 'Locations', singular: 'Location', nameKey: 'storeNo', hasStatus: false, showAudit: true,
    code: { label: 'Location Id', prefix: 'LOC-', pad: 3 },
    fields: [
      { key: 'storeNo', label: 'Store No', short: 'Store No.', type: 'text', required: true, list: true },
      { key: 'rackNo', label: 'Store Rack No', short: 'Store R. No.', type: 'text', required: true, list: true },
      { key: 'binNo', label: 'Bin No', short: 'Bin No.', type: 'text', required: true, list: true },
      { key: 'companies', label: 'Companies', short: 'Companies', type: 'ref', ref: ['vertical'], multiple: true, list: true, section: 'Companies' },
    ],
  },
  fg: {
    kind: 'fg', title: 'Finished Goods (FG)', singular: 'FG', nameKey: 'itemName', hasStatus: true,
    code: { label: 'SKU Code', prefix: 'FG-', pad: 3 },
    fields: [
      { key: 'itemName', label: 'Item Name', type: 'text', required: true, list: true, section: 'Item' },
      { key: 'description', label: 'Description', type: 'textarea', list: true },
      { key: 'hsn', label: 'HSN/SAC', type: 'text' },
      { key: 'qualityInspection', label: 'Quality Inspection', type: 'select', options: QI },
      { key: 'location', label: 'Location', type: 'ref', ref: ['location'], required: true, section: 'Stock and pricing' },
      { key: 'gstPercent', label: 'GST %', type: 'number' },
      { key: 'uom', label: 'UOM', type: 'ref', ref: ['uom'], required: true, list: true },
      { key: 'companies', label: 'Companies', short: 'Companies', type: 'ref', ref: ['vertical'], multiple: true, list: true, section: 'Companies' },
    ],
    groups: [consumedFg],
  },
  vendor: {
    kind: 'vendor', title: 'Vendors', singular: 'Vendor', nameKey: 'name', hasStatus: true,
    code: { label: 'Vendor Code', prefix: 'VEND', pad: 4 },
    fields: [
      { key: 'name', label: 'Vendor Name', type: 'text', required: true, list: true, section: 'Vendor details' },
      { key: 'email', label: 'Vendor Email (optional)', type: 'text' },
      { key: 'natureOfBusiness', label: 'Nature of Business', type: 'select', options: NOB, list: true },
      { key: 'address', label: 'Address', type: 'text', section: 'Registered address' },
      { key: 'country', label: 'Country', type: 'text' },
      { key: 'state', label: 'State', type: 'text' },
      { key: 'city', label: 'City', type: 'text', list: true },
      { key: 'postalCode', label: 'Postal Code', type: 'text' },
      { key: 'gstin', label: 'GSTIN', type: 'text', list: true },
      { key: 'factoryAddress', label: 'Factory/Store Address', type: 'text', section: 'Factory / store address' },
      { key: 'factoryCountry', label: 'Factory Country', type: 'text' },
      { key: 'factoryState', label: 'Factory State', type: 'text' },
      { key: 'factoryCity', label: 'Factory City', type: 'text' },
      { key: 'factoryPostalCode', label: 'Factory Postal Code', type: 'text' },
      { key: 'bankName', label: 'Bank Name', type: 'text', section: 'Bank and commercial terms' },
      { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'accountNo', label: 'Account No.', type: 'text' },
      { key: 'ifsc', label: 'IFSC Code', type: 'text' },
      { key: 'priceTerms', label: 'Price Terms', type: 'text' },
      { key: 'paymentTerms', label: 'Payment Terms', type: 'text' },
      { key: 'companies', label: 'Companies', short: 'Companies', type: 'ref', ref: ['vertical'], multiple: true, list: true, section: 'Companies' },
    ],
    groups: [
      { key: 'contacts', label: 'Contact Persons', addLabel: 'Add contact', fields: [...contact, { key: 'information', label: 'Information', type: 'text' }] },
      {
        key: 'materials', label: 'Raw Materials Supplied', addLabel: 'Add raw material',
        fields: [
          { key: 'item', label: 'Raw Material', type: 'ref', ref: ['rm'], required: true },
          { key: 'leadTimeDays', label: 'Lead Time (days)', type: 'number' },
          { key: 'moqQty', label: 'MOQ Qty', type: 'number' },
          { key: 'moqUom', label: 'MOQ UOM', type: 'ref', ref: ['uom'] },
          { key: 'rate', label: 'Rate', type: 'number', money: true },
          { key: 'preferenceIndex', label: 'Preference Index', type: 'text' },
        ],
      },
    ],
  },
  customer: {
    kind: 'customer', title: 'Customers', singular: 'Customer', nameKey: 'name', hasStatus: true,
    code: { label: 'Cust. Code', prefix: 'CUST', pad: 4 },
    fields: [
      { key: 'name', label: 'Customer Name', short: 'Customer', type: 'text', required: true, list: true, section: 'Customer details' },
      { key: 'alias', label: 'Alias Name', short: 'Alias', type: 'text', list: true },
      { key: 'natureOfBusiness', label: 'Nature of Business', short: 'NOB', type: 'text', list: true },
      { key: 'address', label: 'Address', type: 'text', section: 'Registered address' },
      { key: 'country', label: 'Country', type: 'text' },
      { key: 'state', label: 'State', type: 'text' },
      { key: 'city', label: 'City', type: 'text', list: true },
      { key: 'postalCode', label: 'Postal Code', type: 'text' },
      { key: 'gstin', label: 'GSTIN', type: 'text', list: true },
      { key: 'bankName', label: 'Bank Name', type: 'text', section: 'Bank and commercial terms' },
      { key: 'branch', label: 'Branch', type: 'text' },
      { key: 'ifsc', label: 'IFSC Code', type: 'text' },
      { key: 'agentName', label: 'Agent Name', type: 'text' },
      { key: 'paymentTerms', label: 'Payment Terms', type: 'text' },
      { key: 'leadCompetitor', label: 'Lead Competitor', type: 'text' },
      { key: 'transportationTime', label: 'Transportation Time', type: 'text' },
      { key: 'madeToStock', label: 'Made to Stock', type: 'checkbox', list: true },
      { key: 'companies', label: 'Companies', short: 'Companies', type: 'ref', ref: ['vertical'], multiple: true, list: true, section: 'Companies' },
    ],
    groups: [
      { key: 'contacts', label: 'Contact Persons', addLabel: 'Add contact', fields: contact },
      {
        key: 'deliveryLocations', label: 'Delivery Locations', addLabel: 'Add delivery location',
        fields: [
          { key: 'consigneeName', label: 'Consignee Name', type: 'text' },
          { key: 'consigneeAddress', label: 'Consignee Address', type: 'text' },
          { key: 'country', label: 'Country', type: 'text' },
          { key: 'state', label: 'State', type: 'text' },
          { key: 'city', label: 'City', type: 'text' },
          { key: 'pinCode', label: 'Pin Code', type: 'text' },
          { key: 'gstin', label: 'GSTIN of Consignee', type: 'text' },
          { key: 'storeIncharge', label: 'Store Incharge', type: 'text' },
          { key: 'contactNo', label: 'Contact No', type: 'text' },
          { key: 'email', label: 'Email', type: 'text' },
        ],
      },
      { key: 'items', label: 'Items Mapping', addLabel: 'Add item', fields: [{ key: 'item', label: 'Item', type: 'ref', ref: ['fg', 'sfg'], required: true }] },
    ],
  },
  vertical: {
    kind: 'vertical', title: 'Vertical Master', singular: 'Vertical', nameKey: 'name', hasStatus: true,
    fields: [
      { key: 'name', label: 'Vertical Name', type: 'text', required: true, list: true },
      { key: 'gstNumber', label: 'GST Number', type: 'text', required: true, list: true },
      { key: 'address', label: 'Address', type: 'textarea', required: true, list: true },
      { key: 'poSeriesPrefix', label: 'PO Series Prefix', short: 'PO Series', type: 'text', list: true },
      { key: 'grnSeriesPrefix', label: 'GRN Series Prefix', short: 'GRN Series', type: 'text', list: true },
    ],
  },
};

export function isMasterKind(value: unknown): value is MasterKind {
  return MASTER_KINDS.includes(value as MasterKind);
}

export type MasterData = Record<string, unknown>;

const MAX_TEXT = 2000;
const MAX_ROWS = 500;

function cleanFields(fields: readonly MasterField[], input: unknown, where: string, errors: string[]): MasterData {
  const source = (input && typeof input === 'object' ? input : {}) as MasterData;
  const out: MasterData = {};
  for (const field of fields) {
    const raw = source[field.key];
    const empty = raw === undefined || raw === null || raw === '';
    if (field.type === 'checkbox') { out[field.key] = raw === true || raw === 'true' || raw === 'Yes' || raw === 1; continue; }
    if (empty) {
      if (field.required) errors.push(`${where}${field.label} is required.`);
      continue;
    }
    if (field.type === 'file') {
      // A list of stored files; a single one (records saved before several were allowed) counts as a list of one.
      const list = (Array.isArray(raw) ? raw : [raw]) as Partial<MasterFile>[];
      const files = list.filter(file => file && typeof file.id === 'string' && typeof file.name === 'string' && /^[0-9a-f-]{36}$/i.test(file.id))
        .map(file => ({ id: file.id!, name: file.name!.slice(0, 200), size: Number(file.size) || 0, type: String(file.type ?? '').slice(0, 120) }));
      if (files.length !== list.length) errors.push(`${where}${field.label} is not a stored file.`);
      else if (files.length > MASTER_FILE_MAX_COUNT) errors.push(`${where}${field.label} holds at most ${MASTER_FILE_MAX_COUNT} files.`);
      else if (files.length) out[field.key] = files;
      continue;
    }
    if (field.type === 'number') {
      const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/,/g, ''));
      if (!Number.isFinite(n) || n < 0) errors.push(`${where}${field.label} must be a number, zero or more.`);
      else out[field.key] = n;
      continue;
    }
    if (field.multiple) {
      // A list, or comma-separated text from Excel; repeats dropped.
      const list = [...new Set((Array.isArray(raw) ? raw : String(raw).split(',')).map(item => String(item ?? '').trim().slice(0, MAX_TEXT)).filter(Boolean))].slice(0, MAX_ROWS);
      if (list.length) out[field.key] = list;
      else if (field.required) errors.push(`${where}${field.label} is required.`);
      continue;
    }
    const text = String(raw).trim().slice(0, MAX_TEXT);
    if (!text) { if (field.required) errors.push(`${where}${field.label} is required.`); continue; }
    // Choices match regardless of case ("Service Provider" = "SERVICE PROVIDER") and are stored as defined.
    const choice = field.type === 'select' && field.options ? field.options.find(option => option.toLowerCase() === text.toLowerCase()) : text;
    if (choice === undefined) {
      errors.push(`${where}${field.label} must be one of: ${field.options!.join(', ')}.`);
      continue;
    }
    out[field.key] = choice;
  }
  return out;
}

/**
 * Keeps only the fields the master defines, with the right types. Unknown keys are dropped.
 * Returns the cleaned data and every problem found, in the user's words.
 */
export function cleanMasterData(kind: MasterKind, input: unknown): { data: MasterData; errors: string[] } {
  const def = MASTERS[kind];
  const errors: string[] = [];
  const data = cleanFields(def.fields, input, '', errors);
  const source = (input && typeof input === 'object' ? input : {}) as MasterData;
  for (const group of def.groups ?? []) {
    const rows = Array.isArray(source[group.key]) ? (source[group.key] as unknown[]).slice(0, MAX_ROWS) : [];
    data[group.key] = rows.map((row, index) => cleanFields(group.fields, row, `${group.label}, row ${index + 1}: `, errors));
  }
  return { data, errors };
}

/** RM-0007 after RM-0006; ignores codes that do not follow the pattern. */
export function nextMasterCode(kind: MasterKind, existingCodes: readonly string[]): string | null {
  const code = MASTERS[kind].code;
  if (!code) return null;
  let max = 0;
  for (const existing of existingCodes) {
    if (!existing.toUpperCase().startsWith(code.prefix.toUpperCase())) continue;
    const n = Number(existing.slice(code.prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return code.prefix + String(max + 1).padStart(code.pad, '0');
}

export interface MasterRecord {
  id: string;
  kind: MasterKind;
  code: string | null;
  status: 'active' | 'inactive';
  data: MasterData;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
}

const text = (value: unknown): string => (value === undefined || value === null ? '' : String(value));

/**
 * What a `ref` field stores for this record.
 * shortcut: UOMs and locations are stored by their visible name so Excel imports match as typed;
 * renaming one does not update records that already use it. Switch to ids if renames become common.
 */
export function masterRefValue(record: Pick<MasterRecord, 'kind' | 'code' | 'data'>): string {
  if (record.kind === 'uom') return text(record.data.description);
  if (record.kind === 'location') return [record.data.storeNo, record.data.rackNo, record.data.binNo].map(text).join(' - ');
  return record.code ?? text(record.data[MASTERS[record.kind].nameKey]);
}

/** Other records whose dropdown fields point at `target`, so it is not deleted from under them. */
export function masterUses(target: MasterRecord, records: readonly MasterRecord[]): MasterRecord[] {
  const value = masterRefValue(target);
  const holds = (stored: unknown) => (Array.isArray(stored) ? stored.includes(value) : stored === value);
  const points = (fields: readonly MasterField[], row: unknown): boolean =>
    fields.some((field) => field.type === 'ref' && field.ref?.includes(target.kind) === true
      && holds((row as MasterData | null | undefined)?.[field.key]));
  return records.filter((record) => record.id !== target.id && (points(MASTERS[record.kind].fields, record.data)
    || (MASTERS[record.kind].groups ?? []).some((group) => Array.isArray(record.data[group.key])
      && (record.data[group.key] as unknown[]).some((row) => points(group.fields, row)))));
}

/** What the user sees for that choice in a dropdown. */
export function masterRefLabel(record: Pick<MasterRecord, 'kind' | 'code' | 'data'>): string {
  if (record.kind === 'uom' || record.kind === 'location') return masterRefValue(record);
  const name = text(record.data[MASTERS[record.kind].nameKey]);
  return record.code ? `${record.code} — ${name}` : name;
}

/** Column filters from the list's filter panel, keyed by field. */
export type MasterFilter =
  | { kind: 'values'; values: string[] }
  | { kind: 'range'; min?: number; max?: number }
  | { kind: 'text'; text: string };
export type MasterFilters = Record<string, MasterFilter>;

/** A stored value as the filter panel groups it: files by whether there are any, Yes/No for ticks, blank as ''. */
export function filterValueOf(field: MasterField, value: unknown): string {
  if (field.type === 'checkbox') return value ? 'Yes' : 'No';
  if (field.type === 'file') return (Array.isArray(value) ? value.length : value) ? 'Has attachments' : 'No attachments';
  if (Array.isArray(value)) return value.join(', ');
  return value === undefined || value === null ? '' : String(value).trim();
}

/** The filter panel's choices for one stored value: a list counts under each of its entries, an empty one as blank. */
export function filterValuesOf(field: MasterField, value: unknown): string[] {
  if (field.multiple && Array.isArray(value)) return value.length ? value.map(String) : [''];
  return [filterValueOf(field, value)];
}

/** True when the record passes every column filter. */
export function matchesMasterFilters(def: MasterDef, record: MasterRecord, filters: MasterFilters): boolean {
  return Object.entries(filters).every(([key, filter]) => {
    const field = def.fields.find(item => item.key === key);
    if (!field) return true;
    const raw = record.data[key];
    if (filter.kind === 'values') return filterValuesOf(field, raw).some(item => filter.values.includes(item));
    if (filter.kind === 'text') return filterValueOf(field, raw).toLowerCase().includes(filter.text.trim().toLowerCase());
    // A range leaves blanks out: "MOQ from 5" should not list records with no MOQ.
    if (raw === undefined || raw === null || raw === '') return false;
    const number = Number(raw);
    return Number.isFinite(number) && (filter.min === undefined || number >= filter.min) && (filter.max === undefined || number <= filter.max);
  });
}

/** One field that differs between two versions of a record, as people read it. '' means it was empty. */
export interface MasterChange { key: string; label: string; from: string; to: string }

const changeMoney = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });

function changeText(field: MasterField, value: unknown): string {
  if (field.type === 'checkbox') return value ? 'Yes' : 'No';
  if (value === undefined || value === null || value === '') return '';
  if (field.multiple && Array.isArray(value)) return value.map(String).join(', ');
  if (field.type === 'file') return (Array.isArray(value) ? value : [value]).map(file => String((file as Partial<MasterFile>)?.name ?? '')).filter(Boolean).join(', ');
  if (field.type === 'number' && field.money && Number.isFinite(Number(value))) return changeMoney.format(Number(value));
  return String(value).trim();
}

/** Field-by-field differences, in form order, then status, then any sub-lists (as a line count). */
export function masterChanges(def: MasterDef, before: Pick<MasterRecord, 'status' | 'data'>, after: Pick<MasterRecord, 'status' | 'data'>): MasterChange[] {
  const out: MasterChange[] = [];
  for (const field of def.fields) {
    const from = changeText(field, before.data[field.key]); const to = changeText(field, after.data[field.key]);
    if (from !== to) out.push({ key: field.key, label: field.label, from, to });
  }
  if (def.hasStatus && before.status !== after.status) {
    const word = (status: string) => (status === 'inactive' ? 'Inactive' : 'Active');
    out.push({ key: '__status', label: 'Status', from: word(before.status), to: word(after.status) });
  }
  for (const group of def.groups ?? []) {
    const a = Array.isArray(before.data[group.key]) ? before.data[group.key] as unknown[] : [];
    const b = Array.isArray(after.data[group.key]) ? after.data[group.key] as unknown[] : [];
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      const lines = (n: number) => `${n} ${n === 1 ? 'line' : 'lines'}`;
      out.push({ key: group.key, label: group.label, from: lines(a.length), to: a.length === b.length ? `${lines(b.length)}, edited` : lines(b.length) });
    }
  }
  return out;
}

/** Everything a person might type to find one value: the stored text, plus money as shown (₹1,240.00) and its digits without commas. */
function searchText(field: MasterField, value: unknown): string {
  const shown = changeText(field, value);
  if (field.type === 'number' && field.money && shown) return `${String(value)} ${shown} ${shown.replace(/[₹,]/g, '')}`;
  // Codes like "CS - 112 - 1" are also findable as typed without spaces: "CS-112-1".
  return /\s-\s/.test(shown) ? `${shown} ${shown.replace(/\s*-\s*/g, '-')}` : shown;
}

/**
 * List search. Every word typed must appear somewhere (in any order, across any columns),
 * or only in one column when `column` names a field key, '__code' or '__status'.
 */
export function matchesMasterSearch(def: MasterDef, record: Pick<MasterRecord, 'code' | 'status' | 'data'>, search: string, column = ''): boolean {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const parts: string[] = [];
  if (!column || column === '__code') parts.push(record.code ?? '');
  if (def.hasStatus && (!column || column === '__status')) parts.push(record.status === 'inactive' ? 'inactive' : 'active');
  for (const field of def.fields) if (!column || column === field.key) parts.push(searchText(field, record.data[field.key]));
  const haystack = parts.join(' \u0001 ').toLowerCase();
  return words.every(word => haystack.includes(word));
}

/** The companies a request may see: null = every company. */
export type CompanyScope = readonly string[] | null;

/**
 * A master record shows under the companies ticked on it. With a company chosen, a record with
 * none ticked is hidden. A Vertical shows to the accounts allowed that company.
 */
export function masterInScope(record: Pick<MasterRecord, 'kind' | 'data'>, scope: CompanyScope): boolean {
  if (!scope) return true;
  if (record.kind === 'vertical') return scope.includes(text(record.data.name));
  const list = record.data.companies;
  return Array.isArray(list) && list.some(company => scope.includes(String(company)));
}

/** A document (GRN, PO, plan…) belongs to the company it was made for. */
export function docInScope(record: Pick<MasterRecord, 'data'>, scope: CompanyScope): boolean {
  return !scope || scope.includes(text(record.data.company));
}
