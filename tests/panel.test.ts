import { beforeAll, describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { runBuild, disposeBuild, computeAssemblyAndLayout } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { newPanelFeature, placementIssues } from '../src/engines/PanelFeatureEngine';
import { runDrc } from '../src/engines/CollisionEngine';
import { loadProjectText, serializeProject } from '../src/core/ProjectManager';
import type { MEProjectState, NormalizedPcb } from '../src/models/types';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });

function drc(state: MEProjectState, pcbs: NormalizedPcb[]) {
  const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
  return runDrc({ state, assembly, layout, keepOuts: [], build: null });
}

describe('Status LEDs / switch buttons', () => {
  it('LED opening is a real CSG hole through the front wall', () => {
    const { state, pcbs } = loadSample();
    state.cutouts = [];
    const b0 = runBuild(M, state, pcbs);
    const v0 = b0.reports.upper.volume;
    disposeBuild(b0);
    const led = newPanelFeature('led', 'front', 40, 4.5);
    state.panelFeatures = [led];
    const b1 = runBuild(M, state, pcbs);
    expect(b1.reports.upper.ok).toBe(true);
    const d = led.size + 2 * led.clearance;
    expect(v0 - b1.reports.upper.volume).toBeCloseTo(Math.PI * (d / 2) ** 2 * state.enclosure.wall, 0);
    disposeBuild(b1);
  });
  it('rocker switch and square button openings build', () => {
    const { state, pcbs } = loadSample();
    state.panelFeatures = [newPanelFeature('rocker', 'top', 30, 30), newPanelFeature('button-square', 'left', 40, 4.5), newPanelFeature('button-round', 'rear', 50, 4.5)];
    state.panelFeatures[0].rotation = 90;
    const b = runBuild(M, state, pcbs);
    expect(b.errors).toEqual([]);
    expect(b.reports.upper.ok && b.reports.lower.ok).toBe(true);
    disposeBuild(b);
  });
  it('body behind the panel colliding with a component is a DRC FAIL', () => {
    const { state, pcbs } = loadSample();
    const imx = pcbs[0].parts.find((p) => p.def.name === 'I.MX95')!;
    const btn = newPanelFeature('button-round', 'top', imx.cx, imx.cy);
    btn.depth = 6; // inner ceiling Z = 7, I.MX95 top Z = 3.1
    state.panelFeatures = [btn];
    const r = drc(state, pcbs).filter((x) => x.ruleId === 'R17' && x.status === 'FAIL');
    expect(r.some((x) => x.objB === 'I.MX95')).toBe(true);
    btn.depth = 2;
    expect(drc(state, pcbs).filter((x) => x.ruleId === 'R17' && x.status === 'FAIL')).toEqual([]);
  });
  it('placement checks: edge, split line, overlap', () => {
    const { state, pcbs } = loadSample();
    const { layout } = computeAssemblyAndLayout(state, pcbs);
    const e = state.enclosure;
    const ok = newPanelFeature('led', 'front', 40, 4.5);
    expect(placementIssues(ok, [ok], [], layout, e.wall, e.upperT, e.lowerT)).toEqual([]);
    const split = newPanelFeature('button-round', 'front', 40, 0);
    expect(placementIssues(split, [split], [], layout, e.wall, e.upperT, e.lowerT).map((i) => i.kind)).toContain('split');
    const edge = newPanelFeature('led', 'front', -1, 4.5);
    expect(placementIssues(edge, [edge], [], layout, e.wall, e.upperT, e.lowerT).map((i) => i.kind)).toContain('edge');
    const a = newPanelFeature('led', 'front', 40, 4.5), b2 = newPanelFeature('led', 'front', 42, 4.5);
    expect(placementIssues(a, [a, b2], [], layout, e.wall, e.upperT, e.lowerT).map((i) => i.kind)).toContain('overlap');
  });
  it('panel features, colour and hairline round-trip through save/load', () => {
    const { state, pcbs } = loadSample();
    state.panelFeatures = [newPanelFeature('led', 'front', 40, 4.5)];
    state.panelFeatures[0].color = '#ff3b30';
    state.panelFeatures[0].label = 'POWER';
    state.enclosure.materialCategory = 'metal'; state.enclosure.material = 'Aluminum';
    state.enclosure.color = '#4d5157'; state.enclosure.hairline = true; state.enclosure.hairlineDir = 'v'; state.enclosure.hairlineStrength = 0.8;
    const r = loadProjectText(serializeProject(state, pcbs)).state!;
    expect(r.panelFeatures[0]).toMatchObject({ kind: 'led', color: '#ff3b30', label: 'POWER', cu: 40 });
    expect(r.enclosure).toMatchObject({ color: '#4d5157', hairline: true, hairlineDir: 'v', hairlineStrength: 0.8 });
  });
  it('hostile panel feature values are sanitized', () => {
    const { state, pcbs } = loadSample();
    state.panelFeatures = [newPanelFeature('led', 'front', 40, 4.5)];
    const o = JSON.parse(serializeProject(state, pcbs));
    o.panelFeatures[0].kind = 'bomb'; o.panelFeatures[0].color = 'javascript:alert(1)'; o.panelFeatures[0].size = -5; o.enclosure.color = 'red;}';
    const r = loadProjectText(JSON.stringify(o)).state!;
    expect(r.panelFeatures[0].kind).toBe('led');
    expect(r.panelFeatures[0].color).toBe('#30d158');
    expect(r.panelFeatures[0].size).toBe(0.5);
    expect(r.enclosure.color).toBe('');
  });
});

describe('default placement', () => {
  it('every kind on every face starts at a valid spot', async () => {
    const { defaultFacePosition } = await import('../src/engines/PanelFeatureEngine');
    const { state, pcbs } = loadSample();
    const { layout } = computeAssemblyAndLayout(state, pcbs);
    const e = state.enclosure;
    for (const face of ['front', 'rear', 'left', 'right', 'top'] as const) for (const k of ['led', 'button-round', 'button-square', 'rocker'] as const) {
      const [cu, cv] = defaultFacePosition(face, layout, e.wall, e.upperT, e.lowerT);
      const f = newPanelFeature(k, face, cu, cv);
      expect(placementIssues(f, [f], [], layout, e.wall, e.upperT, e.lowerT), `${k} on ${face}`).toEqual([]);
    }
  });
});
