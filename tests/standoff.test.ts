import { beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { computeAssemblyAndLayout, runBuild, disposeBuild } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { standoffSolids, standoffHoleD } from '../src/engines/StandoffEngine';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });

describe('PCB standoffs', () => {
  it('four standoffs aligned to the four PCB holes, height 13', () => {
    const { state, pcbs } = loadSample();
    expect(state.standoffs.length).toBe(4);
    for (const s of state.standoffs) {
      const h = pcbs[0].holes.find((x) => x.id === s.holeId)!;
      expect([s.x, s.y]).toEqual([h.cx, h.cy]);
      expect(s.screw).toBe('M2');
      expect(s.height).toBe(13);
    }
  });
  it('standoff solid has a real screw hole', () => {
    const { state, pcbs } = loadSample();
    const { layout } = computeAssemblyAndLayout(state, pcbs);
    const s = state.standoffs[0];
    const r = standoffSolids(M, s, layout);
    const withHole = r.add.subtract(r.sub);
    const cyl = Math.PI * (s.od / 2) ** 2 * (13 + 0.05);
    const hole = Math.PI * (standoffHoleD(s) / 2) ** 2 * s.engagement;
    expect(withHole.volume()).toBeLessThan(r.add.volume() - hole * 0.9);
    expect(r.add.volume()).toBeCloseTo(cyl, -1);
    [r.add, r.sub, withHole].forEach((m) => m.delete());
  });
  it('PCB standoffs and enclosure bosses are separate collections', () => {
    const { state, pcbs } = loadSample();
    expect(state.screwBosses.length).toBe(0);
    const b = runBuild(M, state, pcbs);
    expect(b.standoffsOnly).not.toBeNull();
    expect(b.reports.standoffs.ok).toBe(true);
    disposeBuild(b);
  });
});
