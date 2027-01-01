import { app, dialog, ipcMain, shell } from 'electron';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { generateImage, pingComfy, type GenerateRequest } from './comfy';
import { loadForkSettings, saveForkSettings, type ForkSettings } from './settings';
import { customDir, listPresets } from './workflows';
import { buildPdf } from './pdf';
import { buildXlsx, type ExportMessage } from './xlsx';

export interface ForkHost {
  fromOurUI: (url: string | undefined) => boolean;
  imagesDir: () => string;
  assetsRoot: string;
}

function userData(): string {
  return app.getPath('userData');
}

function comfyImagesDir(host: ForkHost): string {
  const dir = path.join(host.imagesDir(), 'comfy');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeMessages(raw: unknown): ExportMessage[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 400).map((m) => {
    const x = (m ?? {}) as { role?: unknown; text?: unknown; images?: unknown };
    const images = Array.isArray(x.images)
      ? x.images
          .filter((i): i is { path: string; prompt?: string } => !!i && typeof i === 'object' && typeof (i as { path?: unknown }).path === 'string')
          .map((i) => ({ path: i.path, prompt: typeof i.prompt === 'string' ? i.prompt : undefined }))
      : undefined;
    return { role: x.role === 'user' ? 'user' : 'assistant', text: typeof x.text === 'string' ? x.text : '', images };
  });
}

function allowedImage(host: ForkHost, p: string): boolean {
  const abs = path.resolve(p);
  const roots = [comfyImagesDir(host), host.imagesDir(), userData()].map((d) => path.resolve(d) + path.sep);
  return roots.some((r) => abs.startsWith(r)) && /\.(png|jpe?g|webp)$/i.test(abs) && fs.existsSync(abs);
}

export function registerFork(host: ForkHost): void {
  ipcMain.handle('lmx:forkSettings', (e, patch: unknown) => {
    if (!host.fromOurUI(e.senderFrame?.url)) return null;
    if (patch && typeof patch === 'object') return saveForkSettings(userData(), patch as Partial<ForkSettings>);
    return loadForkSettings(userData());
  });

  ipcMain.handle('lmx:forkPresets', (e) => {
    if (!host.fromOurUI(e.senderFrame?.url)) return [];
    return listPresets(host.assetsRoot, userData()).map(({ file: _f, ...rest }) => rest);
  });

  ipcMain.handle('lmx:forkPing', async (e) => {
    if (!host.fromOurUI(e.senderFrame?.url)) return { ok: false, url: '', error: 'forbidden' };
    return pingComfy(loadForkSettings(userData()).comfyUrl);
  });

  ipcMain.handle('lmx:forkGenerate', async (e, req: unknown) => {
    if (!host.fromOurUI(e.senderFrame?.url) || !req || typeof req !== 'object') return { ok: false, error: 'Bad request' };
    const r = req as GenerateRequest;
    if (typeof r.prompt !== 'string') return { ok: false, error: 'The image prompt is empty.' };
    return generateImage({
      settings: loadForkSettings(userData()),
      assetsRoot: host.assetsRoot,
      userData: userData(),
      imagesDir: comfyImagesDir(host),
      req: r,
    });
  });

  ipcMain.handle('lmx:forkSaveImage', async (e, p: unknown) => {
    if (!host.fromOurUI(e.senderFrame?.url) || typeof p !== 'string' || !allowedImage(host, p)) return { ok: false };
    const ext = path.extname(p).toLowerCase() || '.png';
    const pick = await dialog.showSaveDialog({
      title: 'Save image',
      defaultPath: path.basename(p),
      filters: [{ name: 'Image', extensions: [ext.replace('.', '') || 'png'] }],
    });
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
    fs.copyFileSync(p, pick.filePath);
    return { ok: true, path: pick.filePath };
  });

  ipcMain.handle('lmx:forkExport', async (e, req: unknown) => {
    if (!host.fromOurUI(e.senderFrame?.url) || !req || typeof req !== 'object') return { ok: false, error: 'Bad request' };
    const { kind, title, messages } = req as { kind?: unknown; title?: unknown; messages?: unknown };
    const list = safeMessages(messages);
    if (!list.length) return { ok: false, error: 'Nothing to export.' };
    const name = String(title || 'chat').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'chat';
    const isPdf = kind === 'pdf';
    const pick = await dialog.showSaveDialog({
      title: isPdf ? 'Export PDF' : 'Export Excel',
      defaultPath: `${name}.${isPdf ? 'pdf' : 'xlsx'}`,
      filters: [isPdf ? { name: 'PDF', extensions: ['pdf'] } : { name: 'Excel', extensions: ['xlsx'] }],
    });
    if (pick.canceled || !pick.filePath) return { ok: false, canceled: true };
    try {
      const buf = isPdf ? buildPdf(String(title || 'LocalMaxxer chat'), list) : buildXlsx(list);
      fs.writeFileSync(pick.filePath, buf);
      return { ok: true, path: pick.filePath };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('lmx:forkOpenWorkflows', async (e) => {
    if (!host.fromOurUI(e.senderFrame?.url)) return false;
    const dir = customDir(userData());
    fs.mkdirSync(dir, { recursive: true });
    const err = await shell.openPath(dir);
    return !err;
  });

  ipcMain.handle('lmx:forkOpenImages', async (e) => {
    if (!host.fromOurUI(e.senderFrame?.url)) return false;
    const err = await shell.openPath(comfyImagesDir(host));
    return !err;
  });
}
