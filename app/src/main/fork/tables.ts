export interface MdTable {
  title: string;
  headers: string[];
  rows: string[][];
}

const SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const out: string[] = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '`') code = !code;
    if (c === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (c === '|' && !code) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  out.push(cur.trim());
  return out;
}

function headingBefore(lines: string[], at: number): string {
  for (let i = at - 1; i >= 0; i--) {
    const t = lines[i].trim();
    if (!t) continue;
    const h = /^#{1,6}\s+(.+)$/.exec(t);
    if (h) return h[1].replace(/[*_`]/g, '').trim();
    break;
  }
  return '';
}

/** Extract GitHub-style markdown tables from a message. */
export function parseMarkdownTables(text: string): MdTable[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: MdTable[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    if (!lines[i].includes('|') || !SEP.test(lines[i + 1])) continue;
    const headers = cells(lines[i]);
    if (headers.length < 1 || headers.every((h) => !h)) continue;
    const rows: string[][] = [];
    let j = i + 2;
    while (j < lines.length && lines[j].includes('|') && !SEP.test(lines[j])) {
      rows.push(cells(lines[j]));
      j++;
    }
    const title = headingBefore(lines, i) || `Table ${out.length + 1}`;
    out.push({ title, headers, rows });
    i = j - 1;
  }
  return out;
}

export function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/^```[^\n]*\n?/, '').replace(/```$/, ''))
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[\[comfy:[^\]]+\]\][^\n]*/gi, '')
    .trim();
}
