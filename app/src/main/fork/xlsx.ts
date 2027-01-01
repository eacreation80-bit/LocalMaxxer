import { zipStore } from './zip';
import { parseMarkdownTables, stripMarkdown, type MdTable } from './tables';

export interface ExportMessage {
  role: string;
  text: string;
  images?: { path: string; prompt?: string }[];
}

function xmlEscape(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function colName(n: number): string {
  let s = '';
  let x = n;
  while (x > 0) {
    const m = (x - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s || 'A';
}

function sheetName(raw: string, used: Set<string>): string {
  let base = raw.replace(/[:\\/?*[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet';
  let name = base;
  let i = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` ${i++}`;
    name = (base.slice(0, 31 - suffix.length) + suffix).trim();
  }
  used.add(name.toLowerCase());
  return name;
}

function cellXml(ref: string, value: string): string {
  const n = Number(value);
  if (value !== '' && Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    return `<c r="${ref}"><v>${n}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
}

function sheetXml(table: MdTable): string {
  const rows: string[] = [];
  const width = Math.max(table.headers.length, ...table.rows.map((r) => r.length), 1);
  const heads = [...table.headers];
  while (heads.length < width) heads.push('');
  rows.push(`<row r="1">${heads.map((h, i) => cellXml(`${colName(i + 1)}1`, h)).join('')}</row>`);
  table.rows.forEach((r, ri) => {
    const line = [...r];
    while (line.length < width) line.push('');
    const n = ri + 2;
    rows.push(`<row r="${n}">${line.map((c, i) => cellXml(`${colName(i + 1)}${n}`, c)).join('')}</row>`);
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.join('')}</sheetData></worksheet>`;
}

function textSheet(messages: ExportMessage[]): MdTable {
  const rows: string[][] = [];
  for (const m of messages) {
    const text = stripMarkdown(m.text || '');
    if (text) rows.push([m.role, text]);
    for (const img of m.images ?? []) rows.push([m.role, img.prompt ? `[image] ${img.prompt}` : `[image] ${img.path}`]);
  }
  return { title: 'Conversation', headers: ['Role', 'Text'], rows };
}

export function collectTables(messages: ExportMessage[]): MdTable[] {
  const tables: MdTable[] = [];
  for (const m of messages) tables.push(...parseMarkdownTables(m.text || ''));
  return tables;
}

/** Build a .xlsx workbook. Markdown tables become sheets; otherwise the text is one sheet. */
export function buildXlsx(messages: ExportMessage[]): Buffer {
  const tables = collectTables(messages);
  const sheets = tables.length ? tables : [textSheet(messages)];
  const used = new Set<string>();
  const names = sheets.map((t) => sheetName(t.title, used));

  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names
    .map((n, i) => `<sheet name="${xmlEscape(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
    .join('')}</sheets></workbook>`;

  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names
    .map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`)
    .join('')}</Relationships>`;

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  return zipStore([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'xl/workbook.xml', data: Buffer.from(workbook, 'utf8') },
    { name: 'xl/_rels/workbook.xml.rels', data: Buffer.from(rels, 'utf8') },
    ...sheets.map((t, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: Buffer.from(sheetXml(t), 'utf8') })),
  ]);
}
