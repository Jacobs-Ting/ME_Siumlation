import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { runBuild, disposeBuild, computeAssemblyAndLayout } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { newText, setTextRasterizer, textIssues, textOutline, traceBitmap, textCrossSection } from '../src/engines/TextEngine';
import { runDrc } from '../src/engines/CollisionEngine';
import { loadProjectText, serializeProject } from '../src/core/ProjectManager';

let M: ManifoldAPI;
// Fake rasteriser: every character = solid block (0.6 em × 1 em) with a hole, 10 px/mm.
const PPM = 10;
function fakeRaster(text: string, _f: string, _b: boolean, size: number) {
  const cw = Math.round(size * 0.6 * PPM), ch = Math.round(size * PPM), gap = Math.round(size * 0.1 * PPM), pad = 4;
  const n = text.length, w = n * cw + (n - 1) * gap + 2 * pad, h = ch + 2 * pad;
  const a = new Uint8Array(w * h);
  for (let i = 0; i < n; i++) {
    const x0 = pad + i * (cw + gap);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const hole = x > cw * 0.3 && x < cw * 0.7 && y > ch * 0.3 && y < ch * 0.7;
      if (!hole) a[(pad + y) * w + x0 + x] = 255;
    }
  }
  return { alpha: a, w, h, ppm: PPM };
}
const glyphArea = (size: number, n: number) => {
  const cw = Math.round(size * 0.6 * PPM), ch = Math.round(size * PPM);
  let holes = 0; for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (x > cw * 0.3 && x < cw * 0.7 && y > ch * 0.3 && y < ch * 0.7) holes++;
  return (n * (cw * ch - holes)) / (PPM * PPM);
};

beforeAll(async () => { M = await initGeometry(); setTextRasterizer(fakeRaster); });
afterAll(() => setTextRasterizer(null));

describe('text outline tracing', () => {
  it('square with hole → outer loop + hole loop', () => {
    const w = 10, h = 10, a = new Uint8Array(100);
    for (let y = 1; y < 9; y++) for (let x = 1; x < 9; x++) if (!(x > 3 && x < 6 && y > 3 && y < 6)) a[y * w + x] = 255;
    const loops = traceBitmap(a, w, h);
    expect(loops.length).toBe(2);
    const ar = loops.map((l) => { let s = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; s += p[0] * q[1] - q[0] * p[1]; } return s / 2; });
    expect(ar.map((x) => Math.abs(x)).sort((x, y) => x - y)).toEqual([4, 64]);
    expect(Math.sign(ar[0])).not.toBe(Math.sign(ar[1])); // hole has opposite winding
  });
  it('diagonal-touching pixels stay separate loops', () => {
    const a = new Uint8Array([255, 0, 0, 255]);
    expect(traceBitmap(a, 2, 2).length).toBe(2);
  });
  it('outline is in mm and centred', () => {
    const o = textOutline({ text: 'AB', font: 'sans', bold: false, size: 5 })!;
    expect(o.width).toBeCloseTo(2 * 3 + 0.5, 1);
    expect(o.height).toBeCloseTo(5, 1);
  });
});

describe('engraved / embossed text is real CSG', () => {
  it('engrave removes glyph area × depth from the front wall', () => {
    const { state, pcbs } = loadSample();
    state.cutouts = [];
    const b0 = runBuild(M, state, pcbs); const v0 = b0.reports.upper.volume; disposeBuild(b0);
    const t = newText('front', 40, 4.5); t.text = 'AB'; t.size = 4; t.depth = 0.5;
    state.texts = [t];
    const b1 = runBuild(M, state, pcbs);
    expect(b1.errors).toEqual([]);
    expect(v0 - b1.reports.upper.volume).toBeCloseTo(glyphArea(4, 2) * 0.5, 0);
    disposeBuild(b1);
  });
  it('emboss adds glyph area × height', () => {
    const { state, pcbs } = loadSample();
    state.cutouts = [];
    const b0 = runBuild(M, state, pcbs); const v0 = b0.reports.upper.volume; disposeBuild(b0);
    const t = newText('top', 40, 40); t.text = 'ABC'; t.size = 6; t.depth = 0.6; t.mode = 'emboss';
    state.texts = [t];
    const b1 = runBuild(M, state, pcbs);
    expect(b1.reports.upper.ok).toBe(true);
    expect(b1.reports.upper.volume - v0).toBeCloseTo(glyphArea(6, 3) * 0.6, 0);
    disposeBuild(b1);
  });
  it('print mode adds no geometry; all faces build', () => {
    const { state, pcbs } = loadSample();
    state.texts = (['front', 'rear', 'left', 'right', 'top', 'bottom'] as const).map((f, i) => ({ ...newText(f, f === 'left' || f === 'right' ? 40 : 40, f === 'top' || f === 'bottom' ? 40 : -6.5), text: 'X' + i, size: 4, rotation: i * 15 }));
    const b = runBuild(M, state, pcbs);
    expect(b.errors).toEqual([]);
    expect(b.reports.upper.ok && b.reports.lower.ok).toBe(true);
    disposeBuild(b);
  });
  it('rear / left / bottom text is mirrored in face coordinates so it reads correctly from outside', () => {
    const t = { ...newText('front', 0, 0), text: 'A' };
    const o = textOutline(t)!;
    const asym = { ...o, polys: [[[0, 0], [3, 0], [0, 1]] as [number, number][]] };
    const xs = (face: 'front' | 'rear') => textCrossSection(M, { ...t, face }, asym).bounds();
    expect(xs('front').max[0]).toBeCloseTo(3);
    expect(xs('rear').min[0]).toBeCloseTo(-3);
  });
});

describe('text DRC', () => {
  it('engrave through the wall is FAIL; tiny text and split line are WARNING', () => {
    const { state, pcbs } = loadSample();
    const { layout } = computeAssemblyAndLayout(state, pcbs);
    const e = state.enclosure;
    const ctx = { cutouts: [], features: [], texts: [], minWall: 1.2 };
    const deep = { ...newText('front', 40, 4.5), text: 'AB', depth: 2 };
    expect(textIssues(deep, layout, e.wall, e.upperT, e.lowerT, ctx).find((i) => i.kind === 'depth')?.level).toBe('FAIL');
    const tiny = { ...newText('front', 40, 4.5), text: 'AB', size: 2 };
    expect(textIssues(tiny, layout, e.wall, e.upperT, e.lowerT, ctx).map((i) => i.kind)).toContain('small');
    const split = { ...newText('front', 40, 0), text: 'AB', size: 5 };
    expect(textIssues(split, layout, e.wall, e.upperT, e.lowerT, ctx).map((i) => i.kind)).toContain('split');
    state.texts = [deep];
    const { assembly } = computeAssemblyAndLayout(state, pcbs);
    expect(runDrc({ state, assembly, layout, keepOuts: [], build: null }).some((r) => r.ruleId === 'R19' && r.status === 'FAIL')).toBe(true);
  });
  it('save / load round-trip with sanitizing', () => {
    const { state, pcbs } = loadSample();
    state.texts = [{ ...newText('top', 40, 40), text: '5G UAV 通訊平台', mode: 'print', color: '#ff0000' }];
    const o = JSON.parse(serializeProject(state, pcbs));
    expect(loadProjectText(JSON.stringify(o)).state!.texts[0]).toMatchObject({ text: '5G UAV 通訊平台', mode: 'print', color: '#ff0000' });
    o.texts[0].mode = 'laser'; o.texts[0].color = 'url(x)'; o.texts[0].depth = 99;
    const r = loadProjectText(JSON.stringify(o)).state!.texts[0];
    expect([r.mode, r.color, r.depth]).toEqual(['engrave', '#ffffff', 10]);
  });
});
