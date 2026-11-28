import { beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { computeAssemblyAndLayout, runBuild, disposeBuild } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { runDrc, applyAutoFix } from '../src/engines/CollisionEngine';
import { clearance, xySeparation } from '../src/engines/CollisionGeometry';
import { buildKeepOuts } from '../src/engines/KeepOutEngine';
import { newBoss } from '../src/engines/StandoffEngine';
import type { MEProjectState, NormalizedPcb } from '../src/models/types';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });

function drc(state: MEProjectState, pcbs: NormalizedPcb[]) {
  const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
  const ko = buildKeepOuts(assembly.parts, pcbs[0].holes, pcbs[0].zones, state.keepOutZones, assembly.boardThickness);
  const b = runBuild(M, state, pcbs);
  const r = runDrc({ state, assembly, layout, keepOuts: ko, build: b });
  disposeBuild(b);
  return r;
}

describe('Collision primitives', () => {
  it('rotated boxes: AABB overlap but no real intersection', () => {
    const a = { kind: 'obb' as const, cx: 0, cy: 0, l: 10, w: 1, angleDeg: 45 };
    const b = { kind: 'obb' as const, cx: 4, cy: -4, l: 2, w: 2, angleDeg: 0 };
    expect(xySeparation(a, b)).toBeGreaterThan(0);
  });
  it('penetration depth and contact', () => {
    const A = { id: 'a', name: 'a', shape: { kind: 'obb' as const, cx: 0, cy: 0, l: 2, w: 2, angleDeg: 0 }, z0: 0, z1: 1 };
    const B = { id: 'b', name: 'b', shape: { kind: 'cyl' as const, cx: 1.5, cy: 0, r: 1 }, z0: 0, z1: 1 };
    expect(clearance(A, B)).toBeCloseTo(-0.5);
    const C = { ...B, z0: 1, z1: 2 };
    expect(clearance(A, C)).toBeCloseTo(0); // touching in Z = contact, not collision
  });
});

describe('Mechanical DRC', () => {
  it('sample in auto mode has no FAIL; standoff/PCB contact is not a collision', () => {
    const { state, pcbs } = loadSample();
    const r = drc(state, pcbs);
    expect(r.filter((x) => x.status === 'FAIL')).toEqual([]);
    expect(r.some((x) => x.ruleId === 'R04' && x.status === 'PASS')).toBe(true);
    expect(r.find((x) => x.ruleId === 'R08' && x.objA.startsWith('SMA Edge Mount'))?.status).toBe('NOT VERIFIED');
    expect(r.find((x) => x.ruleId === 'R10')?.status).toBe('NOT VERIFIED');
  });
  it('manual box too low → FAIL with undoable auto fix', () => {
    const { state, pcbs } = loadSample();
    state.enclosure.mode = 'manual'; state.enclosure.manualL = 88; state.enclosure.manualW = 88; state.enclosure.manualH = 20;
    const r = drc(state, pcbs);
    const f = r.find((x) => x.ruleId === 'R02' && x.status === 'FAIL');
    expect(f).toBeTruthy();
    expect(f!.autoFix?.kind).toBe('enclosure-grow');
    const fixed = applyAutoFix(state, f!.autoFix!);
    expect(fixed.enclosure.manualH).toBeGreaterThan(20);
    expect(state.enclosure.manualH).toBe(20); // original untouched (undo-able)
    expect(fixed.sources[0].raw).toBe(state.sources[0].raw);
  });
  it('enclosure boss over the PCB is detected', () => {
    const { state, pcbs } = loadSample();
    state.screwBosses = [newBoss(40, 70)];
    const r = drc(state, pcbs);
    expect(r.some((x) => x.ruleId === 'R05' && x.status === 'FAIL' && x.objB === 'PCB 1')).toBe(true);
  });
  it('heatsink growing over a neighbour is detected', () => {
    const { state, pcbs } = loadSample();
    const imx = pcbs[0].parts.find((p) => p.def.name === 'I.MX95')!;
    const hs = state.heatsinks.find((h) => h.placementId === imx.placementId)!;
    hs.enabled = true; hs.length = 40; hs.width = 22;
    const r = drc(state, pcbs);
    // heatsink sits 0.3 mm above DDR top (2.8 vs 3.1) → below the 0.5 mm rule → WARNING, not a collision
    const hit = r.find((x) => x.ruleId === 'R07b' && x.objB === 'DDR')!;
    expect(hit.status).toBe('WARNING');
    expect(hit.actual).toBeCloseTo(0.3, 6);
    hs.timThickness = 0; pcbs[0].parts.find((p) => p.def.name === 'DDR')!.z1 = 3.5;
    expect(drc(state, pcbs).find((x) => x.ruleId === 'R07b' && x.objB === 'DDR')?.status).toBe('FAIL');
  });
  it('standoff height mismatch is detected and fixable', () => {
    const { state, pcbs } = loadSample();
    state.standoffs[0].heightMode = 'manual'; state.standoffs[0].height = 10;
    const r = drc(state, pcbs);
    const f = r.find((x) => x.ruleId === 'R04a')!;
    expect(f.status).toBe('FAIL');
    expect(applyAutoFix(state, f.autoFix!).standoffs[0].heightMode).toBe('auto');
  });
  it('undersized confirmed cutout fails, enlarge fix passes', () => {
    const { state, pcbs } = loadSample();
    const c = state.cutouts[0];
    c.status = 'confirmed'; c.diameter = 3;
    let r = drc(state, pcbs);
    const f = r.find((x) => x.ruleId === 'R08' && x.status === 'FAIL')!;
    expect(f).toBeTruthy();
    const s2 = applyAutoFix(state, f.autoFix!);
    r = drc(s2, pcbs);
    expect(r.find((x) => x.ruleId === 'R08' && x.objA.startsWith('SMA Edge Mount'))?.status).toBe('PASS');
  });
});

describe('Auto Fix clears all top-clearance failures at once', () => {
  it('manual 20 mm high box → one fix → no R02 issues', () => {
    const { state, pcbs } = loadSample();
    state.enclosure.mode = 'manual'; state.enclosure.manualL = 88; state.enclosure.manualW = 88; state.enclosure.manualH = 20;
    const f = drc(state, pcbs).find((x) => x.ruleId === 'R02' && x.status === 'FAIL')!;
    const fixed = applyAutoFix(state, f.autoFix!);
    expect(fixed.enclosure.manualH).toBeCloseTo(24, 6);
    expect(drc(fixed, pcbs).filter((x) => x.ruleId === 'R02' && x.status !== 'PASS')).toEqual([]);
  });
});
