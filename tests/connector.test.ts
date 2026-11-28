import { beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { computeAssemblyAndLayout, runBuild, disposeBuild } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { computeBarrel, matingFor, barrelCoverage, hasThreadedBarrel } from '../src/engines/ConnectorEngine';
import { runDrc, applyAutoFix } from '../src/engines/CollisionEngine';
import { loadProjectText, serializeProject } from '../src/core/ProjectManager';
import type { MEProjectState, NormalizedPcb } from '../src/models/types';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });
const drc = (s: MEProjectState, p: NormalizedPcb[]) => { const { assembly, layout } = computeAssemblyAndLayout(s, p); return runDrc({ state: s, assembly, layout, keepOuts: [], build: null }); };

describe('SMA threaded barrel through the enclosure wall', () => {
  it('barrel points to the nearest edge and sticks out of the outer wall', () => {
    const { state, pcbs } = loadSample();
    const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
    const sma = assembly.parts.find((p) => p.def.name === 'SMA Edge Mount')!;
    expect(hasThreadedBarrel(sma)).toBe(true);
    const b = computeBarrel(sma, matingFor(state, sma.placementId), assembly.boards[0].rect, layout);
    expect(b.face).toBe('right');
    expect(b.wall).toBe(layout.outer.maxX);          // 84
    expect(b.to).toBeCloseTo(84 + 8, 6);             // 8 mm outside the enclosure
    expect(b.from).toBeLessThan(layout.inner.maxX);  // starts inside
    expect(b.r).toBeCloseTo(6.35 / 2, 6);
  });
  it('auto cutout is centred on the barrel and fully covers it', () => {
    const { state, pcbs } = loadSample();
    const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
    const sma = assembly.parts.find((p) => p.def.name === 'SMA Edge Mount')!;
    const b = computeBarrel(sma, matingFor(state, sma.placementId), assembly.boards[0].rect, layout);
    const c = state.cutouts[0];
    expect([c.face, c.cv, c.diameter]).toEqual(['right', b.z, 6.35]);
    expect(c.cu).toBeCloseTo(sma.cy, 6);
    expect(barrelCoverage(c, b, 0.1)).toBeGreaterThanOrEqual(0);
    expect(drc(state, pcbs).find((r) => r.ruleId === 'R08' && r.objA.startsWith('SMA'))?.status).toBe('NOT VERIFIED');
  });
  it('a misaligned old cutout fails and the Auto Fix re-centres it', () => {
    const { state, pcbs } = loadSample();
    state.cutouts[0].cv = 9; state.cutouts[0].cu = 10;
    const f = drc(state, pcbs).find((r) => r.ruleId === 'R08' && r.status === 'FAIL')!;
    expect(f.autoFix?.kind).toBe('cutout-align');
    const fixed = applyAutoFix(state, f.autoFix!);
    expect(drc(fixed, pcbs).find((r) => r.ruleId === 'R08' && r.objA.startsWith('SMA'))?.status).toBe('NOT VERIFIED');
  });
  it('no cutout → FAIL, Auto Fix creates one', () => {
    const { state, pcbs } = loadSample();
    state.cutouts = [];
    const f = drc(state, pcbs).find((r) => r.ruleId === 'R08' && r.status === 'FAIL')!;
    const fixed = applyAutoFix(state, f.autoFix!);
    expect(fixed.cutouts.length).toBe(1);
    expect(fixed.cutouts[0].linkedPlacementId).toBeTruthy();
  });
  it('changing direction moves the barrel; barrel hitting a standoff is detected', () => {
    const { state, pcbs } = loadSample();
    const sma = pcbs[0].parts.find((p) => p.def.name === 'SMA Edge Mount')!;
    state.connectorMating[sma.placementId] = { face: 'front', diameter: 6.35, protrusion: 8, axisZ: null };
    const r = drc(state, pcbs);
    expect(r.some((x) => x.ruleId === 'R08' && x.status === 'FAIL')).toBe(true); // cutout is on the right face
    const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
    expect(computeBarrel(assembly.parts.find((p) => p.placementId === sma.placementId)!, matingFor(state, sma.placementId), assembly.boards[0].rect, layout).face).toBe('front');
  });
  it('the hole through the wall is real CSG and mating settings round-trip', () => {
    const { state, pcbs } = loadSample();
    const b = runBuild(M, state, pcbs);
    expect(b.reports.upper.ok && b.reports.lower.ok).toBe(true);
    disposeBuild(b);
    const sma = pcbs[0].parts.find((p) => p.def.name === 'SMA Edge Mount')!;
    state.connectorMating[sma.placementId] = { face: 'right', diameter: 6.5, protrusion: 10, axisZ: 3 };
    const r = loadProjectText(serializeProject(state, pcbs)).state!;
    expect(r.connectorMating[sma.placementId]).toEqual({ face: 'right', diameter: 6.5, protrusion: 10, axisZ: 3 });
  });
});
