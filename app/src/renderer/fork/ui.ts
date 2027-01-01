import { h, icon } from '../dom.js';
import { t } from './i18n.js';
import { looksLikeImageAsk, parseMarkers, stripMarkers, systemNote } from './markers.js';

export interface ForkImage {
  path: string;
  prompt: string;
  preset: string;
  seed?: number;
}

export interface ForkMsg {
  role: 'user' | 'assistant';
  text: string;
  images?: ForkImage[];
  imageError?: string;
  imageBusy?: boolean;
}

export interface ForkChat {
  title: string;
  messages: ForkMsg[];
}

export interface ForkSettings {
  comfyUrl: string;
  preset: string;
  autoImages: boolean;
  unloadChat: boolean;
  width: number;
  height: number;
  timeoutMs: number;
}

export interface ForkPreset {
  id: string;
  name: string;
  license: string;
  purpose: string;
}

interface Bridge {
  forkSettings(patch?: Partial<ForkSettings>): Promise<ForkSettings | null>;
  forkPresets(): Promise<ForkPreset[]>;
  forkPing(): Promise<{ ok: boolean; error?: string; french?: string }>;
  forkGenerate(req: { prompt: string; preset?: string; width?: number; height?: number }): Promise<{ ok: boolean; path?: string; seed?: number; preset?: string; error?: string; french?: string }>;
  forkSaveImage(p: string): Promise<{ ok: boolean; canceled?: boolean }>;
  forkExport(req: { kind: 'pdf' | 'xlsx'; title: string; messages: ForkMsg[] }): Promise<{ ok: boolean; canceled?: boolean; error?: string }>;
  forkOpenWorkflows(): Promise<boolean>;
  forkOpenImages(): Promise<boolean>;
}

const lmx = (): Bridge => window.lmx as unknown as Bridge;

let cached: ForkSettings | null = null;

export async function forkSettings(): Promise<ForkSettings> {
  cached = (await lmx().forkSettings()) ?? cached ?? {
    comfyUrl: 'http://127.0.0.1:8188',
    preset: 'z-image-turbo',
    autoImages: true,
    unloadChat: true,
    width: 1024,
    height: 1024,
    timeoutMs: 600000,
  };
  return cached;
}

export async function forkSystemNote(): Promise<string | null> {
  const s = await forkSettings();
  return s.autoImages ? systemNote(s.preset) : null;
}

export function forkSystemNoteNow(): string | null {
  if (cached && !cached.autoImages) return null;
  return systemNote(cached?.preset ?? 'z-image-turbo');
}

function btn(label: string, ic: string, onclick: () => void): HTMLButtonElement {
  return h('button', { class: 'copy-btn', type: 'button', title: label, onclick }, icon(ic, 14), h('span', null, label)) as HTMLButtonElement;
}

async function paintImages(host: HTMLElement, msg: ForkMsg): Promise<void> {
  host.replaceChildren();
  if (msg.imageBusy) host.append(h('div', { class: 'fork-busy' }, t.generating));
  if (msg.imageError) host.append(h('div', { class: 'fork-error' }, msg.imageError));
  for (const im of msg.images ?? []) {
    const url = await window.lmx.mediaUrl(im.path);
    const pic = url ? h('img', { class: 'fork-img', src: url, alt: im.prompt }) : h('div', { class: 'fork-error' }, im.path);
    const row = h('div', { class: 'fork-img-acts' },
      btn(t.save, 'download', () => void lmx().forkSaveImage(im.path)),
      btn('Copy', 'copy', () => void window.lmx.copyImage(im.path)),
      h('button', { class: 'copy-btn', type: 'button', title: 'Show in folder', onclick: () => void window.lmx.showItem(im.path) }, icon('folder', 14), h('span', null, 'Folder')),
    );
    host.append(h('figure', { class: 'fork-figure' }, pic, h('figcaption', null, im.prompt), row));
  }
}

export function forkMessageBlock(msg: ForkMsg): HTMLElement | null {
  if (!msg.images?.length && !msg.imageError && !msg.imageBusy) return null;
  const box = h('div', { class: 'fork-images' });
  void paintImages(box, msg);
  return box;
}

export function forkDisplayText(msg: ForkMsg): string {
  return msg.role === 'assistant' ? stripMarkers(msg.text) : msg.text;
}

async function runJobs(msg: ForkMsg, jobs: { preset?: string; prompt: string }[], hooks: { persist: () => void; render: () => void; toast: (s: string) => void; unload?: () => void }): Promise<void> {
  if (!jobs.length) return;
  const settings = await forkSettings();
  msg.imageBusy = true;
  msg.imageError = undefined;
  hooks.render();
  if (settings.unloadChat) hooks.unload?.();
  const images = [...(msg.images ?? [])];
  for (const job of jobs) {
    const got = await lmx().forkGenerate({ prompt: job.prompt, preset: job.preset || settings.preset, width: settings.width, height: settings.height });
    if (!got.ok || !got.path) {
      msg.imageError = (navigator.language || '').toLowerCase().startsWith('fr') ? (got.french || got.error || t.notRunning) : (got.error || t.notRunning);
      hooks.toast(msg.imageError);
      break;
    }
    images.push({ path: got.path, prompt: job.prompt, preset: got.preset || job.preset || settings.preset, seed: got.seed });
    msg.images = images;
    hooks.persist();
    hooks.render();
  }
  msg.imageBusy = false;
  hooks.persist();
  hooks.render();
}

export function forkMessageActions(msg: ForkMsg, chat: ForkChat, hooks: { persist: () => void; render: () => void; toast: (s: string) => void; unload?: () => void }): HTMLElement {
  const wrap = h('span', { class: 'fork-acts' });
  wrap.append(
    btn(t.generate, 'image', () => {
      const marks = parseMarkers(msg.text);
      const jobs = marks.length ? marks : [{ prompt: stripMarkers(msg.text) || msg.text }];
      void runJobs(msg, jobs, hooks);
    }),
    btn(t.pdf, 'file', () => void exportOne('pdf', chat.title, [msg], hooks.toast)),
    btn(t.excel, 'doc', () => void exportOne('xlsx', chat.title, [msg], hooks.toast)),
    btn(t.exportPdf, 'file', () => void exportOne('pdf', chat.title, chat.messages, hooks.toast)),
    btn(t.exportExcel, 'doc', () => void exportOne('xlsx', chat.title, chat.messages, hooks.toast)),
  );
  return wrap;
}

export function forkChatExport(chat: ForkChat, toast: (s: string) => void): HTMLElement {
  return h('span', { class: 'fork-acts' },
    btn(t.exportPdf, 'file', () => void exportOne('pdf', chat.title, chat.messages, toast)),
    btn(t.exportExcel, 'doc', () => void exportOne('xlsx', chat.title, chat.messages, toast)),
  );
}

async function exportOne(kind: 'pdf' | 'xlsx', title: string, messages: ForkMsg[], toast: (s: string) => void): Promise<void> {
  const r = await lmx().forkExport({ kind, title, messages });
  if (r.canceled) return;
  toast(r.ok ? t.saved : (r.error || t.exportFailed));
}

export async function forkAfterAssistant(chat: ForkChat, assistant: ForkMsg, hooks: { persist: () => void; render: () => void; toast: (s: string) => void; unload?: () => void }): Promise<void> {
  const settings = await forkSettings();
  if (!settings.autoImages) return;
  const markers = parseMarkers(assistant.text);
  if (markers.length) {
    await runJobs(assistant, markers, hooks);
    return;
  }
  const user = [...chat.messages].reverse().find((m) => m.role === 'user');
  if (user && looksLikeImageAsk(user.text)) {
    await runJobs(assistant, [{ prompt: user.text, preset: settings.preset }], hooks);
  }
}

export function forkSettingsSection(setRow: (title: string, sub: string | null, control: HTMLElement | null) => HTMLElement, toast: (s: string) => void, refresh: () => void): HTMLElement {
  const card = h('div', { class: 'card set-card fork-settings' }, h('div', { class: 'set-note' }, 'Loading…'));
  void (async () => {
    const s = await forkSettings();
    const presets = await lmx().forkPresets();
    const url = h('input', { class: 'fork-input', type: 'text', value: s.comfyUrl }) as HTMLInputElement;
    url.addEventListener('change', () => void lmx().forkSettings({ comfyUrl: url.value }).then((n) => { cached = n; }));
    const preset = h('select', { class: 'fork-input' }) as HTMLSelectElement;
    for (const p of presets) preset.append(h('option', { value: p.id }, `${p.name}${p.license ? ` · ${p.license}` : ''}`));
    preset.value = s.preset;
    preset.addEventListener('change', () => void lmx().forkSettings({ preset: preset.value }).then((n) => { cached = n; }));
    const size = h('select', { class: 'fork-input' }) as HTMLSelectElement;
    for (const [v, label] of [['768', '768 × 768'], ['1024', '1024 × 1024'], ['1280', '1280 × 1280']] as const) size.append(h('option', { value: v }, label));
    size.value = String(s.width);
    size.addEventListener('change', () => {
      const n = Number(size.value);
      void lmx().forkSettings({ width: n, height: n }).then((x) => { cached = x; });
    });
    const sw = (on: boolean, key: 'autoImages' | 'unloadChat') => h('button', {
      class: `switch ${on ? 'on' : ''}`, role: 'switch', type: 'button',
      onclick: () => void lmx().forkSettings({ [key]: !on }).then(() => refresh()),
    }, h('span', { class: 'knob' }));
    card.replaceChildren(
      setRow(t.url, t.urlHelp, url),
      setRow(t.preset, presets.find((p) => p.id === s.preset)?.purpose ?? null, preset),
      setRow(t.size, null, size),
      setRow(t.auto, t.autoHelp, sw(s.autoImages, 'autoImages')),
      setRow(t.unload, t.unloadHelp, sw(s.unloadChat, 'unloadChat')),
      setRow(t.check, s.comfyUrl, h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: async () => {
        const p = await lmx().forkPing();
        toast(p.ok ? t.ready : ((navigator.language || '').toLowerCase().startsWith('fr') ? (p.french || t.notRunning) : (p.error || t.notRunning)));
      } }, t.check)),
      setRow(t.openWorkflows, 'Drop extra ComfyUI API JSON files here. Use {{PROMPT}}, {{SEED}}, {{WIDTH}}, {{HEIGHT}}.', h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => void lmx().forkOpenWorkflows() }, icon('folder', 14), t.openWorkflows)),
      setRow(t.openImages, null, h('button', { class: 'btn btn-sm btn-ghost', type: 'button', onclick: () => void lmx().forkOpenImages() }, icon('folder', 14), t.openImages)),
    );
  })();
  return card;
}
