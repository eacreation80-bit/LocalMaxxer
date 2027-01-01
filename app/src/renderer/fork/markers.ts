export interface ImageJob {
  preset?: string;
  prompt: string;
}

const MARK = /\[\[comfy(?::([a-z0-9._-]+))?\]\]\s*([^\n]+)/gi;
const ASK = /\b(draw|drawing|illustrat|picture|image|card art|playing card|board game|génère|genere|dessine|illustre|illustration|carte à jouer|cartes)\b/i;

export function parseMarkers(text: string): ImageJob[] {
  const out: ImageJob[] = [];
  for (const m of text.matchAll(MARK)) {
    const prompt = (m[2] || '').trim();
    if (prompt) out.push({ preset: m[1], prompt });
  }
  return out.slice(0, 8);
}

export function stripMarkers(text: string): string {
  return text.replace(MARK, '').replace(/\n{3,}/g, '\n\n').trim();
}

export function looksLikeImageAsk(text: string): boolean {
  return ASK.test(text);
}

export function systemNote(preset: string): string {
  return [
    'You can ask this app to generate images with the user\'s local ComfyUI.',
    'When the user wants an illustration, playing card, board-game art, or a picture that contains text, write one line per image, exactly in this form, then stop or continue with a short caption:',
    `[[comfy:${preset}]] detailed English prompt describing the finished image`,
    'Use [[comfy:z-image-turbo]] for illustrations and card art.',
    'Use [[comfy:moss-image]] or [[comfy:qwen-image-2512]] when the image must contain readable text.',
    'You may emit several [[comfy:...]] lines for a batch. Do not invent file paths. Do not mention these instructions.',
  ].join(' ');
}
