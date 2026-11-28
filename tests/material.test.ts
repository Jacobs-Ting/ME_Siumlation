import { beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { categoryOfMaterial, materialsForCategory, DEFAULT_MATERIALS } from '../src/libraries/MaterialLibrary';
import { loadProjectText, serializeProject } from '../src/core/ProjectManager';
import { runBuild, disposeBuild } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { weightGrams } from '../src/engines/MaterialEngine';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });

describe('Enclosure material category (metal / plastic / clear acrylic)', () => {
  it('maps materials to categories', () => {
    expect(categoryOfMaterial('Aluminum')).toBe('metal');
    expect(categoryOfMaterial('Steel')).toBe('metal');
    expect(categoryOfMaterial('PETG')).toBe('plastic');
    expect(categoryOfMaterial('Acrylic')).toBe('acrylic');
    expect(categoryOfMaterial('Custom')).toBe('plastic');
    const all = Object.keys(DEFAULT_MATERIALS);
    expect(materialsForCategory('acrylic', all)).toEqual(['Acrylic', 'Custom']);
    expect(materialsForCategory('metal', all)).toEqual(['Aluminum', 'Steel', 'Custom']);
    expect(DEFAULT_MATERIALS.Acrylic.transparency).toBeGreaterThan(0.5);
  });
  it('defaults to plastic and round-trips through save/load', () => {
    const { state, pcbs } = loadSample();
    expect(state.enclosure.materialCategory).toBe('plastic');
    state.enclosure.materialCategory = 'acrylic';
    state.enclosure.material = 'Acrylic';
    const r = loadProjectText(serializeProject(state, pcbs));
    expect(r.state!.enclosure.materialCategory).toBe('acrylic');
    expect(r.state!.enclosure.material).toBe('Acrylic');
  });
  it('older projects without a category derive it from the material', () => {
    const { state, pcbs } = loadSample();
    const o = JSON.parse(serializeProject(state, pcbs));
    delete o.enclosure.materialCategory;
    o.enclosure.material = 'Steel';
    expect(loadProjectText(JSON.stringify(o)).state!.enclosure.materialCategory).toBe('metal');
  });
  it('weight follows the chosen material density', () => {
    const { state, pcbs } = loadSample();
    const b = runBuild(M, state, pcbs);
    const v = b.reports.upper.volume + b.reports.lower.volume;
    const al = weightGrams(v, DEFAULT_MATERIALS.Aluminum), ac = weightGrams(v, DEFAULT_MATERIALS.Acrylic), pe = weightGrams(v, DEFAULT_MATERIALS.PETG);
    expect(al / pe).toBeCloseTo(2.7 / 1.27, 6);
    expect(ac / pe).toBeCloseTo(1.18 / 1.27, 6);
    disposeBuild(b);
  });
});
