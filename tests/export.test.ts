import { beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { runBuild, disposeBuild } from '../src/engines/BuildPipeline';
import { initGeometry, toPlainMesh, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { toBinarySTL, validateMesh, parseBinarySTLTriangleCount, mergeMeshes } from '../src/engines/ExportEngine';
import { serializeProject, loadProjectText, normalizeAll } from '../src/core/ProjectManager';
import { thermalSummary } from '../src/engines/ThermalEngine';
import { weightGrams } from '../src/engines/MaterialEngine';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });

describe('STL export', () => {
  it('upper/lower/standoff meshes are watertight and manifold', () => {
    const { state, pcbs } = loadSample();
    state.heatsinks[0].enabled = true;
    const b = runBuild(M, state, pcbs);
    for (const m of [b.upper!, b.lower!, b.standoffsOnly!, ...b.heatsinks.values()]) {
      const mesh = toPlainMesh(m);
      const v = validateMesh(mesh, { kernelStatus: m.status(), booleanOk: true });
      expect(v.checks.filter((c) => c.status === 'FAIL'), JSON.stringify(v.checks)).toEqual([]);
      expect(v.volume).toBeCloseTo(m.volume(), 0);
      const stl = toBinarySTL(mesh, 'x');
      expect(stl.byteLength).toBe(84 + 50 * (mesh.indices.length / 3));
      expect(parseBinarySTLTriangleCount(stl)).toBe(mesh.indices.length / 3);
    }
    const asm = mergeMeshes([toPlainMesh(b.upper!), toPlainMesh(b.lower!)]);
    expect(validateMesh(asm).ok).toBe(true);
    disposeBuild(b);
  });
  it('detects an open mesh', () => {
    const v = validateMesh({ positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]) });
    expect(v.ok).toBe(false);
  });
});

describe('Project save / load', () => {
  it('round-trips design and keeps the source JSON byte-identical', () => {
    const { state, pcbs } = loadSample();
    state.enclosure.wall = 2.5;
    state.cutouts[0].note = 'hello';
    const text = serializeProject(state, pcbs);
    const parsed = JSON.parse(text);
    expect(parsed.sourcePlacement).toEqual(state.sources[0].raw);
    expect(parsed.pcbAssemblies[0].normalized.parts.length).toBe(19);
    const r = loadProjectText(text);
    expect(r.errors).toEqual([]);
    expect(r.state!.enclosure.wall).toBe(2.5);
    expect(r.state!.cutouts[0].note).toBe('hello');
    expect(r.state!.standoffs.length).toBe(4);
    expect(JSON.stringify(r.state!.sources[0].raw)).toBe(JSON.stringify(state.sources[0].raw));
    expect(normalizeAll(r.state!)[0].parts.length).toBe(19);
  });
  it('rejects placement files and garbage', () => {
    expect(loadProjectText('{"board":{}}').errors.length).toBe(1);
    expect(loadProjectText('nope').errors.length).toBe(1);
  });
  it('sanitizes hostile values', () => {
    const { state, pcbs } = loadSample();
    const o = JSON.parse(serializeProject(state, pcbs));
    o.enclosure.wall = 'x'; o.standoffs[0].screw = 'M99'; o.cutouts[0].shape = 'evil';
    const r = loadProjectText(JSON.stringify(o));
    expect(r.state!.enclosure.wall).toBe(2);
    expect(r.state!.standoffs[0].screw).toBe('M2');
    expect(r.state!.cutouts[0].shape).toBe('rect');
  });
});

describe('Thermal & material', () => {
  it('known nominal power = 35 W; unknown kept as Unknown', () => {
    const { pcbs } = loadSample();
    const t = thermalSummary(pcbs[0].parts);
    expect(t.knownNominalSum).toBe(35);
    expect(t.unknownNominal.length).toBe(19 - 7);
    expect(t.rows[0].part.def.name).toBe('PA');
  });
  it('weight from volume', () => {
    expect(weightGrams(1000, { name: 'x', density: 1.27, color: '', metalness: 0, roughness: 0, transparency: 0, thermalConductivity: 0 })).toBeCloseTo(1.27);
  });
});
