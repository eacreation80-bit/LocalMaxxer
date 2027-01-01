import * as fs from 'node:fs';
import * as path from 'node:path';
import { fillWorkflow, loadWorkflow, type FillVars } from './workflows';
import type { ForkSettings } from './settings';

export interface ComfyStatus {
  ok: boolean;
  url: string;
  error?: string;
  french?: string;
}

export interface GenerateRequest {
  prompt: string;
  preset?: string;
  negative?: string;
  seed?: number;
  width?: number;
  height?: number;
}

export interface GenerateResult {
  ok: boolean;
  path?: string;
  seed?: number;
  preset?: string;
  error?: string;
  french?: string;
}

const NOT_RUNNING_EN = 'ComfyUI is not running. Start ComfyUI, then try again. The default address is http://127.0.0.1:8188 (Settings → ComfyUI images).';
const NOT_RUNNING_FR = 'ComfyUI n’est pas démarré. Lancez ComfyUI, puis réessayez. L’adresse par défaut est http://127.0.0.1:8188 (Réglages → Images ComfyUI).';

function joinUrl(base: string, p: string): string {
  return `${base.replace(/\/+$/, '')}${p}`;
}

async function fetchJson(url: string, init: RequestInit | undefined, ms: number): Promise<unknown> {
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), ms);
  try {
    const res = await fetch(url, { ...init, signal: ac.signal });
    const text = await res.text();
    if (!res.ok) throw new Error(text.slice(0, 400) || `HTTP ${res.status}`);
    return text ? JSON.parse(text) : {};
  } finally {
    clearTimeout(t);
  }
}

export async function pingComfy(url: string): Promise<ComfyStatus> {
  try {
    await fetchJson(joinUrl(url, '/system_stats'), undefined, 2500);
    return { ok: true, url };
  } catch {
    return { ok: false, url, error: NOT_RUNNING_EN, french: NOT_RUNNING_FR };
  }
}

function firstImage(history: Record<string, unknown>, promptId: string): { filename: string; subfolder: string; type: string } | null {
  const job = history[promptId] as { outputs?: Record<string, { images?: { filename: string; subfolder?: string; type?: string }[] }>; status?: { status_str?: string; messages?: unknown[] } } | undefined;
  if (!job) return null;
  if (job.status?.status_str && job.status.status_str !== 'success') {
    const messages = job.status.messages ?? [];
    const err = messages.map((m) => (Array.isArray(m) ? JSON.stringify(m[1] ?? m) : String(m))).join(' ').slice(0, 400);
    throw new Error(err || `ComfyUI status: ${job.status.status_str}`);
  }
  for (const out of Object.values(job.outputs ?? {})) {
    const img = out.images?.[0];
    if (img?.filename) return { filename: img.filename, subfolder: img.subfolder ?? '', type: img.type ?? 'output' };
  }
  return null;
}

export async function generateImage(opts: {
  settings: ForkSettings;
  assetsRoot: string;
  userData: string;
  imagesDir: string;
  req: GenerateRequest;
}): Promise<GenerateResult> {
  const url = opts.settings.comfyUrl;
  const ping = await pingComfy(url);
  if (!ping.ok) return { ok: false, error: ping.error, french: ping.french };

  const presetId = opts.req.preset || opts.settings.preset;
  let loaded;
  try {
    loaded = loadWorkflow(opts.assetsRoot, opts.userData, presetId);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  const seed = Number.isFinite(opts.req.seed) ? Math.abs(Math.floor(Number(opts.req.seed))) % 1_000_000_000_000 : Math.floor(Math.random() * 1_000_000_000);
  const vars: FillVars = {
    prompt: String(opts.req.prompt || '').trim(),
    negative: String(opts.req.negative || (loaded.preset.id === 'moss-image' ? 'nsfw, worst quality, bad anatomy, watermark, jpeg artifact' : '')),
    seed,
    width: opts.req.width || loaded.preset.width || opts.settings.width,
    height: opts.req.height || loaded.preset.height || opts.settings.height,
  };
  if (!vars.prompt) return { ok: false, error: 'The image prompt is empty.', french: 'Le texte de l’image est vide.' };

  const graph = fillWorkflow(loaded.graph, vars);
  let promptId = '';
  try {
    const queued = (await fetchJson(joinUrl(url, '/prompt'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: graph, client_id: 'localmaxxer-fork' }),
    }, 15_000)) as { prompt_id?: string; error?: unknown; node_errors?: unknown };
    if (!queued.prompt_id) {
      const detail = queued.error ? JSON.stringify(queued.error) : JSON.stringify(queued.node_errors ?? queued);
      return { ok: false, error: `ComfyUI refused the workflow: ${detail}`.slice(0, 500) };
    }
    promptId = queued.prompt_id;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/abort|fetch|ECONNREFUSED|network/i.test(msg)) return { ok: false, error: NOT_RUNNING_EN, french: NOT_RUNNING_FR };
    return { ok: false, error: `ComfyUI request failed: ${msg}` };
  }

  const deadline = Date.now() + opts.settings.timeoutMs;
  let image: { filename: string; subfolder: string; type: string } | null = null;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 800));
    try {
      const history = (await fetchJson(joinUrl(url, `/history/${encodeURIComponent(promptId)}`), undefined, 8000)) as Record<string, unknown>;
      image = firstImage(history, promptId);
      if (image) break;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/ComfyUI status|execution/i.test(msg)) return { ok: false, error: msg };
    }
  }
  if (!image) return { ok: false, error: 'ComfyUI did not return an image in time.', french: 'ComfyUI n’a pas renvoyé d’image à temps.' };

  const q = new URLSearchParams({ filename: image.filename, subfolder: image.subfolder, type: image.type });
  const view = await fetch(joinUrl(url, `/view?${q.toString()}`));
  if (!view.ok) return { ok: false, error: `Could not download the image from ComfyUI (${view.status}).` };
  const buf = Buffer.from(await view.arrayBuffer());
  fs.mkdirSync(opts.imagesDir, { recursive: true });
  const ext = path.extname(image.filename).toLowerCase() || '.png';
  const file = path.join(opts.imagesDir, `comfy-${Date.now()}-${seed}${ext === '.jpg' || ext === '.jpeg' || ext === '.webp' || ext === '.png' ? ext : '.png'}`);
  fs.writeFileSync(file, buf);
  return { ok: true, path: file, seed, preset: loaded.preset.id };
}
