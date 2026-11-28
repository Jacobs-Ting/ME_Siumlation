// Browser text rasteriser: draws text with the computer's installed fonts (Traditional Chinese
// included) on a canvas. The alpha channel feeds the outline tracer; the canvas doubles as the
// decal texture for print / laser-mark text.
import type { TextFont } from '../models/types';
import type { Bitmap } from '../engines/TextEngine';

export const FONT_STACK: Record<TextFont, string> = {
  sans: '"Noto Sans TC","PingFang TC","Microsoft JhengHei","Heiti TC","Helvetica Neue",Arial,sans-serif',
  serif: '"Noto Serif TC","Songti TC","PMingLiU","MingLiU","Times New Roman",serif',
  mono: '"SF Mono",Menlo,Consolas,"Noto Sans Mono CJK TC",monospace',
};

export interface RenderedText extends Bitmap { canvas: HTMLCanvasElement; ink: { x0: number; x1: number; y0: number; y1: number } | null }

const cache = new Map<string, RenderedText>();

export function renderText(text: string, font: TextFont, bold: boolean, sizeMm: number): RenderedText {
  const key = `${font}|${bold}|${sizeMm}|${text}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const lines = text.replace(/\r/g, '').split('\n');
  let ppm = Math.min(40, Math.max(4, 96 / Math.max(sizeMm, 0.5)));
  const draw = (): RenderedText => {
    const px = sizeMm * ppm;
    const c = document.createElement('canvas');
    const g = c.getContext('2d', { willReadFrequently: true })!;
    const f = `${bold ? 700 : 400} ${px}px ${FONT_STACK[font]}`;
    g.font = f;
    const lh = px * 1.25;
    const wmax = Math.max(1, ...lines.map((l) => g.measureText(l).width));
    const pad = Math.ceil(px * 0.3);
    c.width = Math.ceil(wmax + 2 * pad);
    c.height = Math.ceil(lines.length * lh + 2 * pad);
    g.font = f;
    g.fillStyle = '#ffffff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    lines.forEach((l, i) => g.fillText(l, c.width / 2, pad + lh * (i + 0.5)));
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const alpha = new Uint8ClampedArray(c.width * c.height);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < alpha.length; i++) {
      const a = data[i * 4 + 3];
      alpha[i] = a;
      if (a >= 128) { const x = i % c.width, y = (i / c.width) | 0; if (x < x0) x0 = x; if (x + 1 > x1) x1 = x + 1; if (y < y0) y0 = y; if (y + 1 > y1) y1 = y + 1; }
    }
    return { alpha, w: c.width, h: c.height, ppm, canvas: c, ink: Number.isFinite(x0) ? { x0, x1, y0, y1 } : null };
  };
  let r = draw();
  if (r.w > 4096 || r.h > 4096) { ppm *= 4096 / Math.max(r.w, r.h); r = draw(); }
  if (cache.size > 100) cache.clear();
  cache.set(key, r);
  return r;
}

export const canvasRasterizer = (text: string, font: TextFont, bold: boolean, size: number): Bitmap | null => {
  try { return renderText(text, font, bold, size); } catch { return null; }
};
