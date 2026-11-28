import { describe, expect, it } from 'vitest';
import { loadSample, byName } from './helpers';
import { normalizePlacement } from '../src/adapters/PlacementAdapter';
import { DEFAULT_CONVENTION, placeInWorld } from '../src/adapters/CoordinateAdapter';

describe('Coordinate adapter', () => {
  const { pcbs, state } = loadSample();
  const pcb = pcbs[0];
  it('hole centres from top-left anchored pads (default convention)', () => {
    const c = pcb.holes.map((h) => [h.cx, h.cy]);
    // source y-down → world y-up (Y = 80 - y)
    expect(c).toContainEqual([77.25, 80 - 77.75]);
    expect(c).toContainEqual([2.25, 77.75]);
    expect(c).toContainEqual([77.75, 77.75]);
    expect(c).toContainEqual([2.25, 2.75]);
  });
  it('90° SMA: x/y = top-left of the ROTATED box (STRATUM rule)', () => {
    const p = byName(pcb.parts, 'SMA Edge Mount')[0];
    // rotated footprint 4.5 (X) × 6.35 (Y) with its top-left at source (73.65, 48)
    expect(p.aabb.minX).toBeCloseTo(73.65, 6);
    expect(p.aabb.maxX).toBeCloseTo(78.15, 6);
    expect(p.aabb.minY).toBeCloseTo(80 - 54.35, 6);
    expect(p.aabb.maxY).toBeCloseTo(80 - 48, 6);
  });
  it('90° bottom connector: 40×8 becomes 8 wide × 40 tall starting at (x, y)', () => {
    const p = byName(pcb.parts, 'Connector')[0];
    // source x 3..11, y 16..56 → world Y = 80 - y
    expect(p.aabb).toEqual({ minX: 3, maxX: 11, minY: 24, maxY: 64 });
    expect(p.z0).toBeCloseTo(-9);
    expect(p.z1).toBe(0);
  });
  it('alternate conventions are configurable', () => {
    const c = { ...state.coordinateConvention, originCorner: 'bottom-left' as const, anchor: 'center' as const };
    const n = normalizePlacement(state.sources[0].raw, c);
    const imx = byName(n.parts, 'I.MX95')[0];
    expect([imx.cx, imx.cy]).toEqual([14, 17]);
    const m = normalizePlacement(state.sources[0].raw, { ...DEFAULT_CONVENTION, bottomMirror: 'mirror-x' });
    expect(byName(m.parts, 'Connector')[0].cx).toBeCloseTo(80 - 7);
  });
  it('corner-pivot rotation', () => {
    const f = placeInWorld(0, 0, 90, 10, 4, 'top', 100, 100, { ...DEFAULT_CONVENTION, anchor: 'corner', rotationPivot: 'anchor' });
    // pivot at world (0,100); centre offset (5,-2) rotated by -90° (cw) → (-2,-5)
    expect(f.cx).toBeCloseTo(-2);
    expect(f.cy).toBeCloseTo(95);
    expect(f.angleDeg).toBe(270);
  });
  it('convention is flagged unconfirmed by default', () => {
    expect(state.coordinateConvention.confirmed).toBe(false);
  });
});

describe('STRATUM placement rule (regression: real-project geometry, numbers only)', () => {
  // placement records copied from a STRATUM v3 export; expected boxes read off STRATUM's own view
  const raw = {
    project: { name: 'stratum-regression', version: 3 },
    board: { width: 80, height: 80, thickness: 1.6, unit: 'mm' },
    components: [
      { id: 'c-b2b', name: 'Connector', type: 'Connector', category: 'Connector', icWidth: 40, icHeight: 8, icThickness: 9, icPackage: 'Custom' },
      { id: 'c-sma', name: 'SMA', type: 'SMA Edge Mount', category: 'Connector', icWidth: 6.35, icHeight: 4.5, icThickness: 2.4, icPackage: 'Custom' },
      { id: 'c-usb', name: 'USB', type: 'USB Receptacle', category: 'Mechanical', icWidth: 8.94, icHeight: 7.35, icThickness: 3.26, icPackage: 'Custom' },
      { id: 'c-sd', name: 'SD', type: 'SD Card Slot', category: 'Mechanical', icWidth: 14.5, icHeight: 15.2, icThickness: 1.85, icPackage: 'Custom' },
      { id: 'c-rj', name: 'RJ45', type: 'RJ45 Jack', category: 'Mechanical', icWidth: 15.9, icHeight: 21.3, icThickness: 13.5, icPackage: 'Custom' },
    ],
    placements: [
      { id: 'p-b2b', componentId: 'c-b2b', x: 4, y: 9, width: 40, height: 8, rotation: 90, side: 'bottom' },
      { id: 'p-sma', componentId: 'c-sma', x: 73.65, y: 48, width: 6.35, height: 4.5, rotation: 90, side: 'top' },
      { id: 'p-usb', componentId: 'c-usb', x: 29, y: 72, width: 8.94, height: 7.35, rotation: 180, side: 'bottom' },
      { id: 'p-sd', componentId: 'c-sd', x: 10, y: 64.8, width: 14.5, height: 15.2, rotation: 180, side: 'bottom' },
      { id: 'p-rj', componentId: 'c-rj', x: 58, y: 0, width: 15.9, height: 21.3, rotation: 0, side: 'top' },
    ],
  };
  const n = normalizePlacement(raw, DEFAULT_CONVENTION);
  const src = (id: string) => { const p = n.parts.find((q) => q.placementId === id)!; return [p.aabb.minX, p.aabb.maxX, +(80 - p.aabb.maxY).toFixed(4), +(80 - p.aabb.minY).toFixed(4)]; };
  it('B2B connector (bottom, 90°) occupies source X 4–12, Y 9–49 like STRATUM', () => expect(src('p-b2b')).toEqual([4, 12, 9, 49]));
  it('SMA (90°) occupies X 73.65–78.15, Y 48–54.35', () => { const [a, b, c, d] = src('p-sma'); expect([a, b, c, d].map((v) => +v.toFixed(2))).toEqual([73.65, 78.15, 48, 54.35]); });
  it('0° / 180° parts are unchanged', () => {
    expect(src('p-usb').map((v) => +v.toFixed(2))).toEqual([29, 37.94, 72, 79.35]);
    expect(src('p-sd').map((v) => +v.toFixed(2))).toEqual([10, 24.5, 64.8, 80]);
    expect(src('p-rj').map((v) => +v.toFixed(2))).toEqual([58, 73.9, 0, 21.3]);
  });
});

describe('project migration to the STRATUM rule', () => {
  it('old default convention in a saved project is upgraded with a warning', async () => {
    const { loadProjectText, serializeProject } = await import('../src/core/ProjectManager');
    const { state, pcbs } = loadSample();
    const o = JSON.parse(serializeProject(state, pcbs));
    o.coordinateConvention.anchor = 'corner';
    const r = loadProjectText(JSON.stringify(o));
    expect(r.state!.coordinateConvention.anchor).toBe('bbox-corner');
    expect(r.warnings.join()).toMatch(/STRATUM/);
  });
  it('a user-confirmed convention is never changed', async () => {
    const { loadProjectText, serializeProject } = await import('../src/core/ProjectManager');
    const { state, pcbs } = loadSample();
    const o = JSON.parse(serializeProject(state, pcbs));
    o.coordinateConvention.anchor = 'corner'; o.coordinateConvention.confirmed = true;
    expect(loadProjectText(JSON.stringify(o)).state!.coordinateConvention.anchor).toBe('corner');
  });
});
