import { beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { computeAssemblyAndLayout, runBuild, disposeBuild } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });

describe('Auto enclosure (acceptance §19)', () => {
  it('88 × 88 × 24, standoff 13 without heatsinks', () => {
    const { state, pcbs } = loadSample();
    const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
    expect(assembly.topEnvelope).toBe(2.4);
    expect(assembly.bottomEnvelope).toBe(9);
    expect([layout.length, layout.width, layout.height, layout.standoffHeight]).toEqual([88, 88, 24, 13]);
  });
  it('heatsinks on I.MX95 + LA1234 → 11.5 envelope, 33.1 height', () => {
    const { state, pcbs } = loadSample();
    const ids = pcbs[0].parts.filter((p) => ['I.MX95', 'LA1234'].includes(p.def.name)).map((p) => p.placementId);
    for (const h of state.heatsinks) if (ids.includes(h.placementId)) { h.enabled = true; h.totalHeight = 10; h.timThickness = 0; }
    expect(state.heatsinks.filter((h) => h.enabled).length).toBe(2);
    const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
    expect(assembly.topEnvelope).toBeCloseTo(11.5, 9);
    expect(layout.height).toBeCloseTo(33.1, 9);
  });
  it('heatsinks are never auto-enabled', () => {
    const { state } = loadSample();
    expect(state.heatsinks.length).toBeGreaterThan(0);
    expect(state.heatsinks.every((h) => !h.enabled)).toBe(true);
  });
  it('builds a real hollow shell (volume much less than solid box)', () => {
    const { state, pcbs } = loadSample();
    state.cutouts = [];
    const b = runBuild(M, state, pcbs);
    expect(b.errors).toEqual([]);
    expect(b.reports.upper.ok && b.reports.lower.ok).toBe(true);
    const solid = 88 * 88 * 24;
    const v = b.reports.upper.volume + b.reports.lower.volume;
    expect(v).toBeGreaterThan(8000);
    expect(v).toBeLessThan(solid * 0.3);
    // PCB has real drilled holes: volume = slab - 4 holes
    const slab = 80 * 80 * 1.6, holes = 4 * Math.PI * 1.1 ** 2 * 1.6;
    expect(b.reports['pcb-pcb-1'].volume).toBeCloseTo(slab - holes, -1);
    expect(b.reports['pcb-pcb-1'].genus).toBe(4);
    disposeBuild(b);
  });
  it('responds to parameter changes', () => {
    const { state, pcbs } = loadSample();
    state.enclosure.wall = 3; state.enclosure.clearTop = 5;
    const { layout } = computeAssemblyAndLayout(state, pcbs);
    expect([layout.length, layout.height]).toEqual([90, 26]);
  });
  it('manual mode keeps electronics and reports a smaller box', () => {
    const { state, pcbs } = loadSample();
    state.enclosure.mode = 'manual';
    state.enclosure.manualL = 70; state.enclosure.manualW = 88; state.enclosure.manualH = 20;
    const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
    expect(layout.length).toBe(70);
    expect(assembly.rect).toEqual({ minX: 0, maxX: 80, minY: 0, maxY: 80 });
  });
  it('protruding parts grow the XY envelope', () => {
    const { state, pcbs } = loadSample();
    const sma = pcbs[0].parts.find((p) => p.def.name === 'SMA Edge Mount')!;
    sma.aabb = { ...sma.aabb, maxX: 83 };
    const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
    expect(assembly.rectExceedsBoard).toBe(true);
    expect(layout.length).toBe(91);
  });
});
