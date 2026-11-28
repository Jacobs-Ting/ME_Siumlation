import { beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { runBuild, disposeBuild, computeAssemblyAndLayout } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { newCutout, suggestCutouts, cutoutArea } from '../src/engines/CutoutEngine';
import { classifyConnector } from '../src/libraries/ConnectorLibrary';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });

describe('Connector cutouts', () => {
  it('auto-recommends a Draft cutout for the SMA on the right face only', () => {
    const { state } = loadSample();
    expect(state.cutouts.length).toBe(1);
    const c = state.cutouts[0];
    expect(c.face).toBe('right');
    expect(c.status).toBe('draft');
    expect(c.shape).toBe('circle');
    expect(c.cv).toBeCloseTo(1.6 + 1.2);
  });
  it('generic bottom connector is only an "uncertain" suggestion', () => {
    const { pcbs } = loadSample();
    const s = suggestCutouts(pcbs[0].parts, { minX: 0, maxX: 80, minY: 0, maxY: 80 });
    const gen = s.find((x) => x.part.def.name === 'Connector');
    expect(gen?.confidence).toBe('uncertain');
    expect(gen?.face).toBe('left'); // B2B-style connector sits at source X 3–11 under the STRATUM rule
  });
  it('B2B connectors are internal', () => {
    expect(classifyConnector('B2B Connector 80pin', true)).toBe('B2B');
    expect(classifyConnector('USB Type-C receptacle', true)).toBe('USB-C');
  });
  it('real CSG subtract removes material from the wall', () => {
    const { state, pcbs } = loadSample();
    state.cutouts = [];
    const b0 = runBuild(M, state, pcbs);
    const v0 = b0.reports.upper.volume + b0.reports.lower.volume;
    disposeBuild(b0);
    const { layout } = computeAssemblyAndLayout(state, pcbs);
    const c = newCutout('front', 40, 5);
    c.shape = 'rect'; c.width = 10; c.height = 4; c.tolerance = 0;
    state.cutouts = [c];
    const b1 = runBuild(M, state, pcbs);
    const v1 = b1.reports.upper.volume + b1.reports.lower.volume;
    expect(b1.reports.upper.ok).toBe(true);
    expect(v0 - v1).toBeCloseTo(10 * 4 * state.enclosure.wall, 0);
    expect(layout.outer.minY).toBe(-4);
    disposeBuild(b1);
  });
  it('every shape builds', () => {
    const { state, pcbs } = loadSample();
    state.cutouts = (['circle', 'rect', 'roundrect', 'slot', 'dshape', 'custom'] as const).map((s, i) => ({ ...newCutout('left', 10 + i * 11, 4), shape: s, width: 6, height: 3, diameter: 5, rotation: 15 }));
    const b = runBuild(M, state, pcbs);
    expect(b.errors).toEqual([]);
    expect(b.reports.upper.ok && b.reports.lower.ok).toBe(true);
    for (const c of state.cutouts) expect(cutoutArea(M, c)).toBeGreaterThan(5);
    disposeBuild(b);
  });
  it('ventilation patterns subtract real holes', () => {
    const { state, pcbs } = loadSample();
    state.cutouts = [];
    const b0 = runBuild(M, state, pcbs);
    const v0 = b0.reports.upper.volume;
    disposeBuild(b0);
    state.ventilation = [{ id: 'v1', name: 'Vent', face: 'top', cu: 40, cv: 40, pattern: 'hex', holeSize: 3, slotLength: 10, pitch: 5, rows: 5, cols: 6, rotation: 0, edgeMargin: 3, locked: false }];
    const b1 = runBuild(M, state, pcbs);
    const info = b1.vents.get('v1')!;
    expect(info.withinMargin).toBe(true);
    expect(v0 - b1.reports.upper.volume).toBeCloseTo(info.area * state.enclosure.upperT, -1);
    disposeBuild(b1);
  });
});

describe('connector classification on real-world names', () => {
  it('USB Hub (QFN) is an IC, USB receptacle / RJ45 / SMA are connectors', async () => {
    const { classifyPackage } = await import('../src/libraries/PackageLibrary');
    const d = (o: Record<string, unknown>) => ({ id: 'x', name: '', type: '', category: '', vendor: '', partNumber: '', icWidth: 1, icHeight: 1, icThickness: 1, icPackage: '', icPinCount: null, keepOutSame: null, keepOutOpposite: null, keepOutMargin: null, powerW: null, powerMaxW: null, heatsinkHeightMm: null, heatsinkThetaSa: null, heatsinkThetaCs: null, screwSize: null, holeDiameter: null, padDiameter: null, ...o });
    expect(classifyPackage(d({ name: 'USB Hub', type: 'USB Hub', category: 'Communication', icPackage: 'QFN' }))).toBe('QFN');
    expect(classifyPackage(d({ name: 'USB 接口', type: 'USB Receptacle', category: 'Mechanical', icPackage: 'Custom' }))).toBe('Connector');
    expect(classifyPackage(d({ name: 'RJ45 網路接口', type: 'RJ45 Jack', category: 'Mechanical', icPackage: 'Custom' }))).toBe('Connector');
    expect(classifyPackage(d({ name: 'SMA 側插接頭', type: 'SMA Edge Mount', category: 'Connector', icPackage: 'Custom' }))).toBe('SMA');
  });
});
