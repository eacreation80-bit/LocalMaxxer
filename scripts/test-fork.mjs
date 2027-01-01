import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = path.join(root, 'app');
const require = createRequire(path.join(app, 'package.json'));

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function compile() {
  const r = spawnSync('npx', ['tsc', '-p', 'tsconfig.main.json'], { cwd: app, stdio: 'inherit' });
  if (r.status) throw new Error('main tsc failed');
}

compile();

const { parseMarkdownTables, stripMarkdown } = require('./dist/main/fork/tables.js');
const { buildXlsx } = require('./dist/main/fork/xlsx.js');
const { fillWorkflow, loadWorkflow, listPresets } = require('./dist/main/fork/workflows.js');
const { zipStore } = require('./dist/main/fork/zip.js');
const { generateImage, pingComfy } = require('./dist/main/fork/comfy.js');
const { DEFAULT_FORK_SETTINGS } = require('./dist/main/fork/settings.js');

const tables = parseMarkdownTables(`# Cards\n\n| Name | Cost |\n| --- | --- |\n| Fox | 2 |\n| Owl | 3 |\n`);
assert(tables.length === 1, 'expected one table');
assert(tables[0].title === 'Cards', 'table title from heading');
assert(tables[0].rows[1][0] === 'Owl', 'table row');

assert(!stripMarkdown('Hello **fox** [[comfy:z-image-turbo]] a fox').includes('[[comfy'), 'markers stripped');

const xlsx = buildXlsx([{ role: 'assistant', text: '| A | B |\n| --- | --- |\n| 1 | 2 |' }]);
assert(xlsx.subarray(0, 2).toString() === 'PK', 'xlsx is a zip');
assert(xlsx.includes(Buffer.from('xl/worksheets/sheet1.xml')), 'xlsx has a sheet');

const packed = zipStore([{ name: 'hello.txt', data: Buffer.from('hi') }]);
assert(packed.subarray(0, 2).toString() === 'PK', 'zip magic');

const assets = path.join(app, 'assets');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lmx-fork-'));
const presets = listPresets(assets, tmp);
assert(presets.some((p) => p.id === 'z-image-turbo'), 'z-image preset');
assert(presets.some((p) => p.id === 'moss-image'), 'moss preset');
assert(presets.some((p) => p.id === 'qwen-image-2512'), 'qwen 2512 preset');
assert(!presets.some((p) => /2\.1|qwen-image-2-1|qwen-image-2\.1/i.test(`${p.id} ${p.name}`)), 'must not ship Qwen-Image 2.1 as a Comfy preset');

const loaded = loadWorkflow(assets, tmp, 'z-image-turbo');
const filled = fillWorkflow(loaded.graph, { prompt: 'a red fox card', negative: '', seed: 42, width: 768, height: 768 });
assert(filled['5'].inputs.text === 'a red fox card', 'prompt filled');
assert(filled['8'].inputs.seed === 42, 'seed filled');
assert(filled['7'].inputs.width === 768, 'width filled');

fs.writeFileSync(path.join(tmp, 'comfy-workflows', 'mine.json'), JSON.stringify({
  id: 'mine',
  name: 'Mine',
  prompt: { '1': { class_type: 'CLIPTextEncode', inputs: { text: '{{PROMPT}}' } } },
}));
assert(listPresets(assets, tmp).some((p) => p.id === 'mine' && p.custom), 'custom workflow listed');

const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
let lastPrompt = null;
const server = http.createServer((req, res) => {
  if (req.url === '/system_stats') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
    return;
  }
  if (req.url === '/prompt' && req.method === 'POST') {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      lastPrompt = JSON.parse(Buffer.concat(chunks).toString());
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ prompt_id: 'job1' }));
    });
    return;
  }
  if (req.url === '/history/job1') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ job1: { status: { status_str: 'success' }, outputs: { '10': { images: [{ filename: 'out.png', subfolder: '', type: 'output' }] } } } }));
    return;
  }
  if (req.url?.startsWith('/view?')) {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(png);
    return;
  }
  res.writeHead(404);
  res.end();
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const url = `http://127.0.0.1:${port}`;
const ping = await pingComfy(url);
assert(ping.ok, 'mock comfy ping');

const down = await pingComfy('http://127.0.0.1:9');
assert(!down.ok && /not running/i.test(down.error || ''), 'clear error when ComfyUI is down');

const imagesDir = path.join(tmp, 'images');
const gen = await generateImage({
  settings: { ...DEFAULT_FORK_SETTINGS, comfyUrl: url, timeoutMs: 10_000 },
  assetsRoot: assets,
  userData: tmp,
  imagesDir,
  req: { prompt: 'a blue meeple', preset: 'z-image-turbo', seed: 7 },
});
assert(gen.ok && gen.path && fs.existsSync(gen.path), 'generated image saved');
assert(lastPrompt?.prompt?.['5']?.inputs?.text === 'a blue meeple', 'workflow posted with prompt');

server.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('fork tests passed');
