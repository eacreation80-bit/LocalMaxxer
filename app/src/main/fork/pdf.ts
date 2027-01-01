import * as fs from 'node:fs';
import { nativeImage } from 'electron';
import { parseMarkdownTables, stripMarkdown } from './tables';
import type { ExportMessage } from './xlsx';

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 48;
const LINE = 14;

const WINANSI: Record<string, number> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87,
  'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b, 'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91,
  '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98,
  '™': 0x99, 'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
};

function winAnsi(s: string): Buffer {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0) ?? 63;
    if (c === 9) out.push(32);
    else if (c >= 32 && c <= 126) out.push(c);
    else if (c >= 160 && c <= 255) out.push(c);
    else if (WINANSI[ch] !== undefined) out.push(WINANSI[ch]);
    else out.push(63);
  }
  return Buffer.from(out);
}

function pdfEscape(s: string): string {
  const b = winAnsi(s);
  let r = '';
  for (const c of b) {
    if (c === 0x28 || c === 0x29 || c === 0x5c) r += `\\${String.fromCharCode(c)}`;
    else if (c < 32 || c > 126) r += `\\${c.toString(8).padStart(3, '0')}`;
    else r += String.fromCharCode(c);
  }
  return r;
}

function wrap(text: string, width: number, size: number): string[] {
  const max = Math.max(8, Math.floor(width / (size * 0.5)));
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let cur = '';
    for (const w of words) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length > max && cur) {
        lines.push(cur);
        cur = w;
      } else cur = next;
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

interface JpegImg {
  data: Buffer;
  w: number;
  h: number;
}

function loadJpeg(file: string): JpegImg | null {
  try {
    if (!fs.existsSync(file)) return null;
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return null;
    const size = img.getSize();
    const data = img.toJPEG(86);
    if (!data.length) return null;
    return { data, w: size.width, h: size.height };
  } catch {
    return null;
  }
}

class PdfDoc {
  private objs: Buffer[] = [];
  add(body: Buffer | string): number {
    this.objs.push(typeof body === 'string' ? Buffer.from(body, 'latin1') : body);
    return this.objs.length;
  }
  set(id: number, body: Buffer | string): void {
    this.objs[id - 1] = typeof body === 'string' ? Buffer.from(body, 'latin1') : body;
  }
  get(id: number): string {
    return this.objs[id - 1].toString('latin1');
  }
  build(root: number): Buffer {
    const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n', 'latin1')];
    const offsets = [0];
    let pos = chunks[0].length;
    this.objs.forEach((body, i) => {
      const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
      const tail = Buffer.from('\nendobj\n', 'latin1');
      offsets.push(pos);
      chunks.push(head, body, tail);
      pos += head.length + body.length + tail.length;
    });
    const xref = pos;
    let table = `xref\n0 ${this.objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= this.objs.length; i++) table += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    table += `trailer\n<< /Size ${this.objs.length + 1} /Root ${root} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    chunks.push(Buffer.from(table, 'latin1'));
    return Buffer.concat(chunks);
  }
}

interface Page {
  ops: string[];
  images: { name: string; img: JpegImg }[];
}

export function buildPdf(title: string, messages: ExportMessage[]): Buffer {
  const pages: Page[] = [{ ops: [], images: [] }];
  let y = PAGE_H - MARGIN;
  const contentW = PAGE_W - MARGIN * 2;

  const ensure = (need: number) => {
    if (y - need < MARGIN) {
      pages.push({ ops: [], images: [] });
      y = PAGE_H - MARGIN;
    }
  };
  const page = () => pages[pages.length - 1];
  const write = (text: string, size: number, color = '0 0 0') => {
    for (const line of wrap(text, contentW, size)) {
      ensure(LINE);
      page().ops.push(`BT /F1 ${size} Tf ${color} rg ${MARGIN} ${y} Td (${pdfEscape(line)}) Tj ET`);
      y -= size + 4;
    }
  };

  write(title || 'LocalMaxxer chat', 16);
  y -= 8;

  for (const m of messages) {
    write(m.role === 'user' ? 'You' : 'Assistant', 11, '0.35 0.35 0.35');
    const tables = parseMarkdownTables(m.text || '');
    const plain = stripMarkdown(m.text || '');
    if (plain) write(plain, 11);
    for (const t of tables) {
      y -= 4;
      write(t.title, 11);
      const cols = Math.max(t.headers.length, 1);
      const colW = contentW / cols;
      const drawRow = (cells: string[], header: boolean) => {
        const wrapped = cells.map((c) => wrap(c, colW - 6, 9));
        const h = Math.max(1, ...wrapped.map((w) => w.length)) * 12 + 6;
        ensure(h);
        page().ops.push(`${header ? '0.92 0.92 0.92' : '1 1 1'} rg ${MARGIN} ${y - h + 10} ${contentW} ${h} re f`);
        page().ops.push(`0.7 0.7 0.7 RG ${MARGIN} ${y - h + 10} ${contentW} ${h} re S`);
        wrapped.forEach((lines, i) => {
          lines.forEach((ln, k) => {
            page().ops.push(`BT /F1 9 Tf 0 0 0 rg ${MARGIN + 3 + i * colW} ${y - k * 12} Td (${pdfEscape(ln)}) Tj ET`);
          });
        });
        y -= h;
      };
      drawRow(t.headers, true);
      for (const r of t.rows) drawRow(t.headers.map((_, i) => r[i] ?? ''), false);
      y -= 8;
    }
    for (const im of m.images ?? []) {
      const jpeg = loadJpeg(im.path);
      if (!jpeg) continue;
      const maxW = contentW;
      const maxH = 320;
      const scale = Math.min(maxW / jpeg.w, maxH / jpeg.h, 1);
      const w = jpeg.w * scale;
      const h = jpeg.h * scale;
      ensure(h + 16);
      const name = `Im${page().images.length + 1}`;
      page().images.push({ name, img: jpeg });
      y -= h;
      page().ops.push(`q ${w} 0 0 ${h} ${MARGIN} ${y} cm /${name} Do Q`);
      y -= 12;
      if (im.prompt) write(im.prompt, 9, '0.4 0.4 0.4');
    }
    y -= 10;
  }

  const doc = new PdfDoc();
  const fontId = doc.add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const pageIds: number[] = [];
  const kids: string[] = [];

  for (const p of pages) {
    const xobjs: string[] = [];
    for (const im of p.images) {
      const id = doc.add(Buffer.concat([
        Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${im.img.w} /Height ${im.img.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.img.data.length} >>\nstream\n`, 'latin1'),
        im.img.data,
        Buffer.from('\nendstream', 'latin1'),
      ]));
      xobjs.push(`/${im.name} ${id} 0 R`);
    }
    const stream = Buffer.from(p.ops.join('\n'), 'latin1');
    const contentId = doc.add(Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, 'latin1'),
      stream,
      Buffer.from('\nendstream', 'latin1'),
    ]));
    const pageId = doc.add(`<< /Type /Page /Parent PAGES /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 ${fontId} 0 R >> /XObject << ${xobjs.join(' ')} >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
    kids.push(`${pageId} 0 R`);
  }

  const pagesId = doc.add(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageIds.length} >>`);
  // Patch parent refs now that pages id is known.
  for (const id of pageIds) {
    doc.set(id, doc.get(id).replace('/Parent PAGES', `/Parent ${pagesId} 0 R`));
  }
  const catalogId = doc.add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);
  return doc.build(catalogId);
}
