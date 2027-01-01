import * as fs from 'node:fs';
import * as path from 'node:path';

export interface WorkflowPreset {
  id: string;
  name: string;
  license: string;
  purpose: string;
  width: number;
  height: number;
  custom: boolean;
  file: string;
}

export interface FillVars {
  prompt: string;
  negative: string;
  seed: number;
  width: number;
  height: number;
}

interface WorkflowFile {
  id?: string;
  name?: string;
  license?: string;
  purpose?: string;
  width?: number;
  height?: number;
  prompt?: Record<string, unknown>;
  nodes?: unknown;
}

const SAFE_ID = /^[\w.-]{1,80}$/;

export function shippedDir(assetsRoot: string): string {
  return path.join(assetsRoot, 'fork', 'workflows');
}

export function customDir(userData: string): string {
  return path.join(userData, 'comfy-workflows');
}

function readJson(file: string): WorkflowFile | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as WorkflowFile;
  } catch {
    return null;
  }
}

function listDir(dir: string, custom: boolean): WorkflowPreset[] {
  if (!fs.existsSync(dir)) return [];
  const out: WorkflowPreset[] = [];
  for (const name of fs.readdirSync(dir).sort()) {
    if (!name.toLowerCase().endsWith('.json')) continue;
    const file = path.join(dir, name);
    const raw = readJson(file);
    if (!raw) continue;
    const id = (raw.id && SAFE_ID.test(raw.id) ? raw.id : name.replace(/\.json$/i, '')).replace(/[^\w.-]/g, '');
    if (!id) continue;
    out.push({
      id,
      name: raw.name || id,
      license: raw.license || (custom ? 'custom' : ''),
      purpose: raw.purpose || '',
      width: Number(raw.width) || 1024,
      height: Number(raw.height) || 1024,
      custom,
      file,
    });
  }
  return out;
}

export function listPresets(assetsRoot: string, userData: string): WorkflowPreset[] {
  const custom = customDir(userData);
  fs.mkdirSync(custom, { recursive: true });
  const shipped = listDir(shippedDir(assetsRoot), false);
  const extra = listDir(custom, true);
  const seen = new Set(shipped.map((p) => p.id));
  return [...shipped, ...extra.filter((p) => !seen.has(p.id))];
}

export function loadWorkflow(assetsRoot: string, userData: string, id: string): { preset: WorkflowPreset; graph: Record<string, unknown> } {
  const presets = listPresets(assetsRoot, userData);
  const preset = presets.find((p) => p.id === id) ?? presets[0];
  if (!preset) throw new Error('No ComfyUI workflow JSON was found.');
  const raw = readJson(preset.file);
  if (!raw) throw new Error(`Could not read workflow ${preset.file}`);
  if (raw.nodes) throw new Error('This JSON is a ComfyUI editor workflow. In ComfyUI use File → Export (API) and save that JSON.');
  const graph = (raw.prompt && typeof raw.prompt === 'object' ? raw.prompt : raw) as Record<string, unknown>;
  if (!graph || typeof graph !== 'object' || Array.isArray(graph)) throw new Error('Workflow JSON must be a ComfyUI API prompt object.');
  return { preset, graph };
}

function fillValue(v: unknown, vars: FillVars): unknown {
  if (typeof v === 'string') {
    if (v === '{{SEED}}') return vars.seed;
    if (v === '{{WIDTH}}') return vars.width;
    if (v === '{{HEIGHT}}') return vars.height;
    return v
      .replaceAll('{{PROMPT}}', vars.prompt)
      .replaceAll('{{NEGATIVE}}', vars.negative)
      .replaceAll('{{SEED}}', String(vars.seed))
      .replaceAll('{{WIDTH}}', String(vars.width))
      .replaceAll('{{HEIGHT}}', String(vars.height));
  }
  if (Array.isArray(v)) return v.map((x) => fillValue(x, vars));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) out[k] = fillValue(val, vars);
    return out;
  }
  return v;
}

function injectPrompt(graph: Record<string, unknown>, vars: FillVars): void {
  const nodes = Object.values(graph).filter((n): n is { class_type?: string; inputs?: Record<string, unknown> } => !!n && typeof n === 'object');
  const encodes = nodes.filter((n) => n.class_type === 'CLIPTextEncode' && n.inputs && typeof n.inputs.text === 'string');
  const withPlaceholder = encodes.filter((n) => String(n.inputs?.text).includes('{{PROMPT}}') || String(n.inputs?.text).includes('{{NEGATIVE}}'));
  if (withPlaceholder.length) return;
  if (encodes[0]?.inputs) encodes[0].inputs.text = vars.prompt;
  if (encodes[1]?.inputs && !String(encodes[1].inputs.text || '').trim()) encodes[1].inputs.text = vars.negative;
  for (const n of nodes) {
    if (!n.inputs) continue;
    if (n.class_type === 'KSampler' && (n.inputs.seed === undefined || n.inputs.seed === 0)) n.inputs.seed = vars.seed;
    if ((n.class_type === 'EmptySD3LatentImage' || n.class_type === 'EmptyFlux2LatentImage' || n.class_type === 'EmptyLatentImage') && n.inputs) {
      if (n.inputs.width === undefined) n.inputs.width = vars.width;
      if (n.inputs.height === undefined) n.inputs.height = vars.height;
    }
  }
}

export function fillWorkflow(graph: Record<string, unknown>, vars: FillVars): Record<string, unknown> {
  const filled = fillValue(graph, vars) as Record<string, unknown>;
  injectPrompt(filled, vars);
  return filled;
}
