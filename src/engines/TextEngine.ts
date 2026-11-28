// Enclosure text: font glyphs → outline polygons → CSG.
// Glyphs are rasterised by an injectable rasteriser (canvas in the browser, so any installed font
// including Traditional Chinese works), traced into closed contours along pixel edges, simplified,
// and then extruded into the face (engrave) or out of it (emboss). Print mode is visual only.
import type { Cutout, EnclosureText, Face, PanelFeature, TextFont } from '../models/types';
import type { EnclosureLayout } from './EnclosureEngine';
import { faceFrame, orient, type FaceFrame } from './CutoutEngine';
import type { CS, ManifoldAPI, MF } from './GeometryEngine';
import { openingHalf } from './PanelFeatureEngine';

export interface Bitmap { alpha: Uint8Array | Uint8ClampedArray; w: number; h: number; ppm: number }
export type Rasterizer = (text: string, font: TextFont, bold: boolean, sizeMm: number) => Bitmap | null;

let rasterizer: Rasterizer | null = null;
export function setTextRasterizer(r: Rasterizer | null) { rasterizer = r; outlineCache.clear(); }
export function hasTextRasterizer() { return !!rasterizer; }

export const FONT_LABEL: Record<TextFont, string> = { sans: '黑體（無襯線）', serif: '明體（襯線）', mono: '等寬' };
export const MODE_LABEL = { engrave: '凹刻（雕刻）', emboss: '凸字', print: '印刷／雷雕（外觀）' } as const;

/** Closed loops along pixel edges; filled region kept to the right (y-down), 4-connected. */
export function traceBitmap(alpha: ArrayLike<number>, w: number, h: number, threshold = 128): [number, number][][] {
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && alpha[y * w + x] >= threshold;
  const W = w + 1;
  type E = { sx: number; sy: number; ex: number; ey: number; d: number; used: boolean };
  const out = new Map<number, E[]>();
  const add = (sx: number, sy: number, ex: number, ey: number, d: number) => {
    const k = sy * W + sx;
    const e: E = { sx, sy, ex, ey, d, used: false };
    const l = out.get(k); if (l) l.push(e); else out.set(k, [e]);
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!filled(x, y)) continue;
    if (!filled(x, y - 1)) add(x, y, x + 1, y, 0);         // right
    if (!filled(x + 1, y)) add(x + 1, y, x + 1, y + 1, 1); // down
    if (!filled(x, y + 1)) add(x + 1, y + 1, x, y + 1, 2); // left
    if (!filled(x - 1, y)) add(x, y + 1, x, y, 3);         // up
  }
  const loops: [number, number][][] = [];
  for (const list of out.values()) for (const start of list) {
    if (start.used) continue;
    const loop: [number, number][] = [];
    let e: E | undefined = start;
    let guard = 0;
    while (e && !e.used && guard++ < 4_000_000) {
      e.used = true;
      loop.push([e.sx, e.sy]);
      const cand: E[] = (out.get(e.ey * W + e.ex) ?? []).filter((c) => !c.used);
      const dir: number = e.d;
      const pref: number[] = [(dir + 1) % 4, dir, (dir + 3) % 4];
      let next: E | undefined;
      for (const d of pref) { next = cand.find((c) => c.d === d); if (next) break; }
      e = next;
    }
    if (loop.length >= 4) loops.push(dropCollinear(loop));
  }
  return loops;
}

function dropCollinear(p: [number, number][]): [number, number][] {
  const r: [number, number][] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) r.push(b);
  }
  return r;
}

function rdp(pts: [number, number][], eps: number): [number, number][] {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let idx = -1, dmax = 0;
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / L;
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax <= eps) return [a, b];
  const l = rdp(pts.slice(0, idx + 1), eps), r = rdp(pts.slice(idx), eps);
  return [...l.slice(0, -1), ...r];
}

export function simplifyLoop(loop: [number, number][], eps: number): [number, number][] {
  if (loop.length < 8) return loop;
  let far = 0, dmax = -1;
  for (let i = 1; i < loop.length; i++) { const d = Math.hypot(loop[i][0] - loop[0][0], loop[i][1] - loop[0][1]); if (d > dmax) { dmax = d; far = i; } }
  const a = rdp(loop.slice(0, far + 1), eps), b = rdp([...loop.slice(far), loop[0]], eps);
  const r = [...a.slice(0, -1), ...b.slice(0, -1)];
  return r.length >= 3 ? r : loop;
}

function area(p: [number, number][]) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }

export interface TextOutline { polys: [number, number][][]; width: number; height: number }

const outlineCache = new Map<string, TextOutline | null>();

/** Outline in mm, y-up, centred on the ink bounding box. null = no rasteriser or empty text. */
export function textOutline(t: Pick<EnclosureText, 'text' | 'font' | 'bold' | 'size'>): TextOutline | null {
  const text = t.text.replace(/\r/g, '').slice(0, 200);
  if (!text.trim() || !rasterizer) return null;
  const key = `${t.font}|${t.bold}|${t.size}|${text}`;
  if (outlineCache.has(key)) return outlineCache.get(key)!;
  const bm = rasterizer(text, t.font, t.bold, t.size);
  let res: TextOutline | null = null;
  if (bm && bm.w > 0 && bm.h > 0) {
    const loops = traceBitmap(bm.alpha, bm.w, bm.h).map((l) => simplifyLoop(l, 0.6)).filter((l) => Math.abs(area(l)) >= 2);
    if (loops.length) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const l of loops) for (const [x, y] of l) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      res = { polys: loops.map((l) => l.map(([x, y]) => [(x - cx) / bm.ppm, -(y - cy) / bm.ppm] as [number, number])), width: (x1 - x0) / bm.ppm, height: (y1 - y0) / bm.ppm };
    }
  }
  if (outlineCache.size > 200) outlineCache.clear();
  outlineCache.set(key, res);
  return res;
}

/** Faces whose outward view has U pointing to the viewer's left — text must be mirrored to read correctly. */
export const MIRRORED_FACES: Face[] = ['rear', 'left', 'bottom'];

export function textCrossSection(M: ManifoldAPI, t: EnclosureText, o: TextOutline): CS {
  let cs = new M.CrossSection(o.polys, 'EvenOdd');
  if (t.rotation) cs = cs.rotate(t.rotation);
  if (MIRRORED_FACES.includes(t.face)) cs = cs.scale([-1, 1]);
  return cs;
}

/** engrave → cutter to subtract; emboss → solid to add. */
export function textSolid(M: ManifoldAPI, t: EnclosureText, fr: FaceFrame): { kind: 'cut' | 'add'; solid: MF } | null {
  if (t.mode === 'print') return null;
  const o = textOutline(t);
  if (!o) return null;
  const cs = textCrossSection(M, t, o);
  const d = Math.max(0.05, t.depth);
  const solid = t.mode === 'engrave'
    ? orient(cs.extrude(d + 0.5), fr, t.cu, t.cv, 0.5)      // from 0.5 mm outside to `depth` into the wall
    : orient(cs.extrude(d + 0.05), fr, t.cu, t.cv, d);       // from `depth` outside to 0.05 mm into the wall
  cs.delete();
  return { kind: t.mode === 'engrave' ? 'cut' : 'add', solid };
}

/** Half extents of the text block on the face (rotation-aware). */
export function textHalf(t: EnclosureText): [number, number] | null {
  const o = textOutline(t);
  if (!o) return null;
  const a = (t.rotation * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return [(o.width * c + o.height * s) / 2, (o.width * s + o.height * c) / 2];
}

let k = 0;
export function newText(face: Face, cu: number, cv: number, index = 1): EnclosureText {
  return { id: `txt-${Date.now().toString(36)}-${(k++).toString(36)}`, name: `文字 ${index}`, text: 'ME Studio', face, cu, cv, rotation: 0, size: 5, font: 'sans', bold: true, mode: 'engrave', depth: 0.4, color: '#ffffff', locked: false };
}

export interface TextIssue { kind: 'edge' | 'split' | 'overlap' | 'depth' | 'small' | 'nooutline'; level: 'WARNING' | 'FAIL' | 'NOT VERIFIED'; message: string }

export function textIssues(t: EnclosureText, L: EnclosureLayout, wall: number, upperT: number, lowerT: number, ctx: { cutouts: Cutout[]; features: PanelFeature[]; texts: EnclosureText[]; minWall: number }): TextIssue[] {
  const out: TextIssue[] = [];
  const half = textHalf(t);
  if (!half) return [{ kind: 'nooutline', level: 'NOT VERIFIED', message: t.text.trim() ? '無法產生文字輪廓（此環境沒有字型繪製功能）' : '文字內容是空的' }];
  const [hu, hv] = half;
  const fr = faceFrame(t.face, L, wall, upperT, lowerT);
  const side = t.face !== 'top' && t.face !== 'bottom';
  const rng = (ax: 'x' | 'y' | 'z'): [number, number] => ax === 'x' ? [L.inner.minX, L.inner.maxX] : ax === 'y' ? [L.inner.minY, L.inner.maxY] : [L.inner.minZ, L.inner.maxZ];
  // print may also use the wall band; engrave/emboss must stay on the cavity-backed area
  const [u0, u1] = t.mode === 'print' ? fr.uRange : rng(fr.uAxis);
  const [v0, v1] = t.mode === 'print' ? fr.vRange : rng(fr.vAxis);
  const m = 0.5 + (t.mode === 'print' ? L.outerRadius : side ? Math.max(L.innerRadius, 0) : 0);
  if (t.cu - hu < u0 + m || t.cu + hu > u1 - m || t.cv - hv < v0 + 0.5 || t.cv + hv > v1 - 0.5) out.push({ kind: 'edge', level: 'WARNING', message: '文字超出面板可用範圍（邊緣、圓角或蓋板厚度區）' });
  if (side && t.cv - hv < L.splitZ + 0.3 && t.cv + hv > L.splitZ - 0.3) out.push({ kind: 'split', level: 'WARNING', message: '文字跨越上下蓋分割線，會被分成兩半' });
  const others: { name: string; face: Face; u: number; v: number; hu: number; hv: number }[] = [
    ...ctx.cutouts.map((c) => { const r = c.shape === 'circle' || c.shape === 'dshape' ? c.diameter / 2 + c.tolerance : 0; return { name: c.name, face: c.face, u: c.cu, v: c.cv, hu: r || c.width / 2 + c.tolerance, hv: r || c.height / 2 + c.tolerance }; }),
    ...ctx.features.map((f) => { const [a, b] = openingHalf(f); return { name: f.name, face: f.face, u: f.cu, v: f.cv, hu: a, hv: b }; }),
    ...ctx.texts.filter((x) => x.id !== t.id).map((x) => { const hh = textHalf(x); return hh ? { name: x.name, face: x.face, u: x.cu, v: x.cv, hu: hh[0], hv: hh[1] } : null; }).filter((x): x is NonNullable<typeof x> => !!x),
  ];
  for (const r of others) if (r.face === t.face && Math.abs(r.u - t.cu) < r.hu + hu + 0.3 && Math.abs(r.v - t.cv) < r.hv + hv + 0.3) out.push({ kind: 'overlap', level: 'WARNING', message: `與「${r.name}」重疊` });
  if (t.mode === 'engrave') {
    const remain = fr.thickness - t.depth;
    if (remain <= 0.05) out.push({ kind: 'depth', level: 'FAIL', message: `雕刻深度 ${t.depth} mm ≥ 壁厚 ${fr.thickness} mm，會刻穿外殼` });
    else if (remain < ctx.minWall * 0.5) out.push({ kind: 'depth', level: 'WARNING', message: `雕刻後剩餘壁厚僅 ${remain.toFixed(2)} mm` });
  }
  if (t.mode !== 'print' && t.size < 3) out.push({ kind: 'small', level: 'WARNING', message: `字級 ${t.size} mm 小於 3 mm，3D 列印的凹刻／凸字可能不清楚` });
  return out;
}
