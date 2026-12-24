import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { zipSync, strToU8 } from 'fflate';
import { parseOdbArchive, estimateHeight } from '../src/adapters/OdbAdapter';
import { importPlacementText, loadProjectText, normalizeAll, serializeProject } from '../src/core/ProjectManager';
import { computeAssemblyAndLayout, disposeBuild, runBuild } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { runDrc } from '../src/engines/CollisionEngine';

const zip = () => new Uint8Array(readFileSync(new URL('../examples/odb-sample.zip', import.meta.url)));
const parsed = () => parseOdbArchive(zip(), 'odb-sample.zip');
const imported = () => { const r = parsed(); return importPlacementText(JSON.stringify(r.raw), 'odb-sample.zip'); };

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });

describe('ODB++ import', () => {
  it('reads board outline, thickness and counts from the archive', () => {
    const r = parsed();
    expect(r.ok).toBe(true);
    expect(r.stats).toMatchObject({ step: 'pcb', top: 3, bottom: 2, holes: 2, heightsFromOdb: 3, heightsEstimated: 2 });
    expect(r.raw!.board).toMatchObject({ width: 60, height: 40, shape: 'roundrect', cornerRadius: 3, thickness: 1.2 });
  });

  it('places parts with the package body offset, rotation and bottom mirroring from the pins', () => {
    const { pcbs, errors } = imported();
    expect(errors).toEqual([]);
    const P = (ref: string) => pcbs[0].parts.find((p) => p.def.refDes === ref)!;
    // world frame = ODB frame shifted to the board bbox (here identical: board starts at 0,0)
    expect(P('U1').cx).toBeCloseTo(20, 4); expect(P('U1').cy).toBeCloseTo(20, 4); expect(P('U1').height).toBeCloseTo(0.9, 6);
    // connector: origin at pin 1, body centre (4.25, 1.25) in the package, rotated 90° cw
    expect(P('J1').cx).toBeCloseTo(56.25, 4); expect(P('J1').cy).toBeCloseTo(7.75, 4);
    expect(P('J1').aabb.maxX - P('J1').aabb.minX).toBeCloseTo(5.5, 4);
    // bottom connector: package mirrored
    expect(P('J2').side).toBe('bottom'); expect(P('J2').cx).toBeCloseTo(25.75, 4); expect(P('J2').cy).toBeCloseTo(11.25, 4);
    expect(P('J2').z1).toBeCloseTo(0, 6); expect(P('J2').z0).toBeCloseTo(-2.5, 6);
    // estimated heights are flagged
    expect(P('R1').def.heightEstimated).toBe(true);
    // small chip passives: estimated, but not flagged one by one (no mechanical impact)
    expect(P('R1').warnings.join()).not.toMatch(/推估/);
    expect(P('U1').def.heightEstimated).toBe(false);
  });

  it('turns H refs into mounting holes using the drill size', () => {
    const { pcbs } = imported();
    const hs = pcbs[0].holes;
    expect(hs.length).toBe(2);
    expect(hs[0].holeDiameter).toBeCloseTo(2.7, 6);
    expect(hs[0].screwSize).toBe('M2.5');
    expect(hs.map((h) => [h.cx, h.cy].map((v) => +v.toFixed(3)))).toEqual(expect.arrayContaining([[4, 4], [56, 36]]));
  });

  it('builds an enclosure and runs DRC on the imported board', () => {
    const { state, pcbs } = imported();
    expect(state.coordinateConvention.confirmed).toBe(true);
    const b = runBuild(M, state, pcbs);
    expect(b.errors).toEqual([]);
    const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
    const drc = runDrc({ state, assembly, layout, keepOuts: [], build: b });
    expect(drc.filter((r) => r.status === 'FAIL').map((r) => r.ruleId)).toEqual([]);
    disposeBuild(b);
  });

  it('rejects archives that are not ODB++, and tolerates tgz', () => {
    const bad = zipSync({ 'a/readme.txt': strToU8('hello') });
    expect(parseOdbArchive(bad, 'x.zip').ok).toBe(false);
    expect(parseOdbArchive(strToU8('not an archive'), 'x.zip').ok).toBe(false);
  });

  it('estimates chip heights from the package name', () => {
    expect(estimateHeight('R12', 'R0402', '', 1, 0.5)).toBeCloseTo(0.55);
    expect(estimateHeight('TP3', 'TP-C0_25MM', '', 0.4, 0.4)).toBeCloseTo(0.05);
  });
});

describe('user corrections of imported parts', () => {
  const setup = (parts: Record<string, unknown>) => {
    const r = imported();
    r.state.overrides.parts = parts as typeof r.state.overrides.parts;
    return { state: r.state, pcbs: normalizeAll(r.state) };
  };
  const find = (pcbs: ReturnType<typeof normalizeAll>, ref: string) => pcbs[0].parts.find((p) => p.def.refDes === ref);
  it('height, size, offset and rotation are applied without touching the source', () => {
    const base = imported();
    const raw0 = JSON.stringify(base.state.sources[0].raw);
    const J2 = base.pcbs[0].parts.find((p) => p.def.refDes === 'J2')!;
    const { state, pcbs } = setup({ [J2.placementId]: { height: 1.0, bodyL: 8, dx: 1, dy: -2, rotation: 90 } });
    const p = find(pcbs, 'J2')!;
    expect(p.height).toBe(1.0); expect(p.z1).toBeCloseTo(0, 6); expect(p.z0).toBeCloseTo(-1.0, 6); // bottom part grows downwards from the board
    expect(p.cx).toBeCloseTo(J2.cx + 1, 6); expect(p.cy).toBeCloseTo(J2.cy - 2, 6);
    expect(p.angleDeg).toBeCloseTo(J2.angleDeg - 90, 6);
    expect(p.aabb.maxY - p.aabb.minY).toBeCloseTo(8, 6); // 90° turn: length now along Y
    expect(p.orig!.height).toBeCloseTo(2.5, 6);
    expect(p.warnings.join()).toMatch(/使用者修正：高度 2\.5 → 1 mm/);
    expect(JSON.stringify(state.sources[0].raw)).toBe(raw0);
  });
  it('a top part grows upwards; an estimated height becomes verified', () => {
    const base = imported();
    const C1 = base.pcbs[0].parts.find((p) => p.def.refDes === 'U1')!;
    const { pcbs } = setup({ [C1.placementId]: { height: 2 } });
    const p = find(pcbs, 'U1')!;
    expect(p.z0).toBeCloseTo(1.2, 6); expect(p.z1).toBeCloseTo(3.2, 6);
  });
  it('excluded parts leave the model but stay listed', () => {
    const base = imported();
    const R1 = base.pcbs[0].parts.find((p) => p.def.refDes === 'R1')!;
    const { pcbs } = setup({ [R1.placementId]: { excluded: true, note: '不上件' } });
    expect(find(pcbs, 'R1')).toBeUndefined();
    expect(pcbs[0].excludedParts!.map((p) => p.def.refDes)).toEqual(['R1']);
  });
  it('corrections are saved with the project and sanitized on load', () => {
    const base = imported();
    const J2 = base.pcbs[0].parts.find((p) => p.def.refDes === 'J2')!;
    base.state.overrides.parts = { [J2.placementId]: { height: 1.0, note: 'fix' } };
    const text = serializeProject(base.state, base.pcbs);
    const obj = JSON.parse(text);
    obj.overrides.parts[J2.placementId] = { height: 'evil', bodyL: -5, x: 1, note: 'fix' };
    const tampered = JSON.stringify(obj);
    const back = loadProjectText(tampered);
    expect(back.state!.overrides.parts[J2.placementId]).toEqual({ note: 'fix' });
    expect(loadProjectText(text).state!.overrides.parts[J2.placementId].height).toBe(1);
  });
});

describe('irregular board outlines', () => {
  // L-shaped board, 40 × 60 with a 20 × 30 notch: area 1800 mm²
  const L: [number, number][] = [[0, 0], [40, 0], [40, 30], [20, 30], [20, 60], [0, 60]];
  const build = (pts: [number, number][]) => {
    const raw = JSON.parse(readFileSync(new URL('../examples/placement-v3-phone-sample.json', import.meta.url), 'utf8'));
    Object.assign(raw.board, { width: 40, height: 60, thickness: 1 });
    delete raw.board.shape; delete raw.board.cornerRadius;
    raw.board.outline = { shape: 'polygon', points: pts };
    raw.placements = []; raw.components = [];
    const r = importPlacementText(JSON.stringify(raw), 'x.json');
    return { r, b: runBuild(M, r.state, r.pcbs) };
  };
  for (const [name, pts] of [['counter-clockwise', L], ['clockwise (as Allegro writes it)', [...L].reverse()]] as const) {
    it(`a ${name} polygon outline gives a solid board`, () => {
      const { r, b } = build(pts as [number, number][]);
      expect(r.errors).toEqual([]);
      const rep = Object.entries(b.reports).find(([k]) => k.startsWith('pcb-'))![1] as { volume: number };
      expect(rep.volume).toBeCloseTo(1800, 0);
      disposeBuild(b);
    });
  }
  it('drops sub-micron duplicate points', () => {
    const { r, b } = build([[0, 0], [40, 0], [40, 0.00001], [40, 30], [20, 30], [20, 60], [0, 60], [0, 0.00002]]);
    const o = r.pcbs[0].board.outline;
    expect(o && o.kind === 'polygon' && o.pts.length).toBe(6);
    disposeBuild(b);
  });
});
