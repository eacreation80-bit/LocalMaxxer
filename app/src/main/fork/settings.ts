import * as fs from 'node:fs';
import * as path from 'node:path';

export interface ForkSettings {
  comfyUrl: string;
  preset: string;
  autoImages: boolean;
  unloadChat: boolean;
  width: number;
  height: number;
  timeoutMs: number;
}

export const DEFAULT_FORK_SETTINGS: ForkSettings = {
  comfyUrl: 'http://127.0.0.1:8188',
  preset: 'z-image-turbo',
  autoImages: true,
  unloadChat: true,
  width: 1024,
  height: 1024,
  timeoutMs: 600_000,
};

export function settingsPath(userData: string): string {
  return path.join(userData, 'fork-settings.json');
}

export function loadForkSettings(userData: string): ForkSettings {
  try {
    const raw = JSON.parse(fs.readFileSync(settingsPath(userData), 'utf8')) as Partial<ForkSettings>;
    return normalizeSettings({ ...DEFAULT_FORK_SETTINGS, ...raw });
  } catch {
    return { ...DEFAULT_FORK_SETTINGS };
  }
}

export function saveForkSettings(userData: string, patch: Partial<ForkSettings>): ForkSettings {
  const next = normalizeSettings({ ...loadForkSettings(userData), ...patch });
  fs.mkdirSync(userData, { recursive: true });
  fs.writeFileSync(settingsPath(userData), JSON.stringify(next, null, 2));
  return next;
}

export function normalizeSettings(s: ForkSettings): ForkSettings {
  const url = String(s.comfyUrl || DEFAULT_FORK_SETTINGS.comfyUrl).trim().replace(/\/+$/, '');
  const width = clampDim(s.width, 1024);
  const height = clampDim(s.height, 1024);
  const timeoutMs = Math.min(1_800_000, Math.max(30_000, Number(s.timeoutMs) || DEFAULT_FORK_SETTINGS.timeoutMs));
  return {
    comfyUrl: /^https?:\/\//i.test(url) ? url : DEFAULT_FORK_SETTINGS.comfyUrl,
    preset: String(s.preset || DEFAULT_FORK_SETTINGS.preset).replace(/[^\w.-]/g, '') || DEFAULT_FORK_SETTINGS.preset,
    autoImages: s.autoImages !== false,
    unloadChat: s.unloadChat !== false,
    width,
    height,
    timeoutMs,
  };
}

function clampDim(n: unknown, fallback: number): number {
  const v = Math.round(Number(n) || fallback);
  const snapped = Math.max(256, Math.min(1536, v));
  return Math.round(snapped / 16) * 16;
}
