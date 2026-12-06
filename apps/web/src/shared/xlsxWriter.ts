/**
 * A small Excel (.xlsx) writer with styling: branded header, frozen panes, filters, banded rows,
 * number formats, coloured status cells and drop-down lists. The SheetJS build we use reads well
 * but cannot write styles, so exports are built here: an .xlsx file is a zip of XML parts.
 */

export type CellKind = 'text' | 'number' | 'money' | 'percent' | 'status';
export interface SheetColumn { header: string; kind?: CellKind; width?: number; choices?: readonly string[] }
export interface SheetSpec {
  name: string;
  columns: SheetColumn[];
  rows: unknown[][];
  /** Lines above the table: the first is a title, the rest small grey notes. */
  intro?: string[];
  /** Columns kept in view when scrolling sideways. */
  freezeColumns?: number;
  /** Drop-down lists run this many rows below the header (for templates people fill in). */
  listRows?: number;
}

// ── styles: one cell format per (kind × banded) plus header, title, note, status ──
const KINDS: CellKind[] = ['text', 'number', 'money', 'percent'];
const NUMFMT: Record<CellKind, number> = { text: 49, number: 0, money: 164, percent: 165, status: 0 };
const X = { header: 1, title: 2, note: 3, body: 4 } as const; // body styles start at 4: kind index * 2 + banded
const STATUS_ACTIVE = X.body + KINDS.length * 2;
const STATUS_INACTIVE = STATUS_ACTIVE + 1;

function styleOf(kind: CellKind, banded: boolean, value: unknown): number {
  if (kind === 'status') return String(value).toLowerCase() === 'inactive' ? STATUS_INACTIVE : STATUS_ACTIVE;
  return X.body + KINDS.indexOf(kind) * 2 + (banded ? 1 : 0);
}

const STYLES = (() => {
  const xf = (numFmt: number, font: number, fill: number, border: number, align = '<alignment vertical="center"/>') =>
    `<xf numFmtId="${numFmt}" fontId="${font}" fillId="${fill}" borderId="${border}" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${align}</xf>`;
  const body = KINDS.flatMap(kind => [false, true].map(banded =>
    xf(NUMFMT[kind], 0, banded ? 3 : 0, 1, `<alignment vertical="center"${kind === 'text' ? ' wrapText="1"' : ''}/>`)));
  const xfs = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>',
    xf(49, 1, 2, 2, '<alignment horizontal="left" vertical="center" wrapText="1"/>'),
    xf(0, 4, 0, 0),
    xf(0, 5, 0, 0),
    ...body,
    xf(0, 2, 4, 1, '<alignment horizontal="center" vertical="center"/>'),
    xf(0, 3, 5, 1, '<alignment horizontal="center" vertical="center"/>'),
  ];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="&quot;₹&quot;#,##0.00"/><numFmt numFmtId="165" formatCode="General&quot;%&quot;"/></numFmts>
<fonts count="6">
<font><sz val="10"/><color rgb="FF1F2937"/><name val="Arial"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
<font><b/><sz val="10"/><color rgb="FF067647"/><name val="Arial"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font>
<font><b/><sz val="15"/><color rgb="FFC8102E"/><name val="Arial"/></font>
<font><sz val="9"/><color rgb="FF667085"/><name val="Arial"/></font>
</fonts>
<fills count="6">
<fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFC8102E"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF7F8FA"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFECFDF3"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFD92D20"/></patternFill></fill>
</fills>
<borders count="3">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left style="thin"><color rgb="FFE4E7EC"/></left><right style="thin"><color rgb="FFE4E7EC"/></right><top style="thin"><color rgb="FFE4E7EC"/></top><bottom style="thin"><color rgb="FFE4E7EC"/></bottom><diagonal/></border>
<border><left style="thin"><color rgb="FFA50D25"/></left><right style="thin"><color rgb="FFA50D25"/></right><top style="thin"><color rgb="FFA50D25"/></top><bottom style="medium"><color rgb="FF7A0A1B"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
})();

const esc = (value: string) => value.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!)
  // Characters XML 1.0 does not allow at all.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

const colName = (index: number) => { let name = ''; for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; };

/** Excel's sheet-name rules: at most 31 characters, none of \ / ? * [ ] : */
export const sheetName = (name: string) => name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet';

function cell(ref: string, style: number, value: unknown, kind: CellKind): string {
  if (value === null || value === undefined || value === '') return `<c r="${ref}" s="${style}"/>`;
  const numeric = typeof value === 'number' ? value : kind !== 'text' && kind !== 'status' && /^-?\d+(\.\d+)?$/.test(String(value).trim()) ? Number(value) : NaN;
  if (kind !== 'text' && kind !== 'status' && Number.isFinite(numeric)) return `<c r="${ref}" s="${style}"><v>${numeric}</v></c>`;
  const text = kind === 'status' ? (String(value).toLowerCase() === 'inactive' ? 'Inactive' : 'Active') : String(value);
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`;
}

function widthOf(column: SheetColumn, rows: unknown[][], at: number): number {
  if (column.width) return column.width;
  let longest = column.header.length + 2;
  for (const row of rows.slice(0, 400)) longest = Math.max(longest, String(row[at] ?? '').length);
  return Math.min(Math.max(longest + 2, column.kind === 'status' ? 11 : 9), column.kind === 'text' || !column.kind ? 48 : 18);
}

function sheetXml(spec: SheetSpec): { xml: string; filter: string } {
  const intro = spec.intro ?? [];
  const head = intro.length ? intro.length + 2 : 1; // a blank row between the notes and the table
  const last = colName(spec.columns.length - 1);
  const rows: string[] = intro.map((line, i) =>
    `<row r="${i + 1}"${i === 0 ? ' ht="24" customHeight="1"' : ''}>${cell(`A${i + 1}`, i === 0 ? X.title : X.note, line, 'text')}</row>`);
  rows.push(`<row r="${head}" ht="26" customHeight="1">${spec.columns.map((column, c) => cell(`${colName(c)}${head}`, X.header, column.header, 'text')).join('')}</row>`);
  spec.rows.forEach((row, r) => {
    const n = head + 1 + r;
    rows.push(`<row r="${n}">${spec.columns.map((column, c) => cell(`${colName(c)}${n}`, styleOf(column.kind ?? 'text', r % 2 === 1, row[c]), row[c], column.kind ?? 'text')).join('')}</row>`);
  });
  const end = head + Math.max(spec.rows.length, 1);
  const filter = `$A$${head}:$${last}$${end}`;
  const freezeCols = spec.freezeColumns ?? 0;
  const topLeft = `${colName(freezeCols)}${head + 1}`;
  const pane = `<pane${freezeCols ? ` xSplit="${freezeCols}"` : ''} ySplit="${head}" topLeftCell="${topLeft}" activePane="${freezeCols ? 'bottomRight' : 'bottomLeft'}" state="frozen"/>`;
  const listTo = head + Math.max(spec.listRows ?? 0, spec.rows.length, 1);
  const lists = spec.columns.flatMap((column, c) => {
    const choices = column.kind === 'status' ? ['Active', 'Inactive'] : column.choices;
    const formula = choices?.length ? `"${choices.join(',')}"` : '';
    // Excel caps a typed list at 255 characters, and a comma would split a choice in two.
    if (!formula || formula.length > 255 || choices!.some(choice => choice.includes(','))) return [];
    return [`<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="Not in the list" error="Choose one of the values in the drop-down." sqref="${colName(c)}${head + 1}:${colName(c)}${listTo}"><formula1>${esc(formula)}</formula1></dataValidation>`];
  });
  const merges = intro.length ? `<mergeCells count="${intro.length}">${intro.map((_, i) => `<mergeCell ref="A${i + 1}:${last}${i + 1}"/>`).join('')}</mergeCells>` : '';
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetViews><sheetView workbookViewId="0" showGridLines="0" zoomScale="110">${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="18" customHeight="1"/>
<cols>${spec.columns.map((column, c) => `<col min="${c + 1}" max="${c + 1}" width="${widthOf(column, spec.rows, c)}" customWidth="1"/>`).join('')}</cols>
<sheetData>${rows.join('')}</sheetData>
<autoFilter ref="${filter.replace(/\$/g, '')}"/>
${merges}${lists.length ? `<dataValidations count="${lists.length}">${lists.join('')}</dataValidations>` : ''}
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
  return { xml, filter };
}

/** The workbook as .xlsx bytes. */
export function buildWorkbook(sheets: SheetSpec[]): Uint8Array<ArrayBuffer> {
  const built = sheets.map(sheetXml);
  const names = sheets.map(sheet => sheetName(sheet.name));
  const files: [string, string][] = [
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((name, i) => `<sheet name="${esc(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><definedNames>${names.map((name, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${esc(name.replace(/'/g, "''"))}'!${built[i]!.filter}</definedName>`).join('')}</definedNames></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', STYLES],
    ...built.map((sheet, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, sheet.xml]),
  ];
  return zip(files.map(([name, body]) => [name, new TextEncoder().encode(body)]));
}

/** Builds the workbook and hands it to the browser as a download. */
export function saveWorkbook(fileName: string, sheets: SheetSpec[]): void {
  const blob = new Blob([buildWorkbook(sheets)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = fileName;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

// ── zip (stored, no compression): enough for spreadsheets of a few thousand rows ──
const CRC = (() => { const table = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } return table; })();
const crc32 = (bytes: Uint8Array) => { let c = 0xFFFFFFFF; for (const b of bytes) c = CRC[(c ^ b) & 0xFF]! ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

function zip(files: [string, Uint8Array][]): Uint8Array<ArrayBuffer> {
  const parts: Uint8Array[] = []; const central: Uint8Array[] = [];
  let offset = 0;
  for (const [name, data] of files) {
    const nameBytes = new TextEncoder().encode(name); const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034B50, true); local.setUint16(4, 20, true); local.setUint16(8, 0, true);
    local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true); local.setUint16(26, nameBytes.length, true);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014B50, true); entry.setUint16(4, 20, true); entry.setUint16(6, 20, true);
    entry.setUint32(16, crc, true); entry.setUint32(20, data.length, true); entry.setUint32(24, data.length, true);
    entry.setUint16(28, nameBytes.length, true); entry.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054B50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, size, true); end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let at = 0; for (const part of all) { out.set(part, at); at += part.length; }
  return out;
}
