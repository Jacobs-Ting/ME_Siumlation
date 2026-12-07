import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { importPlacementText } from '../src/core/ProjectManager';
import { detectProduct } from '../src/engines/ProductDetector';
import { applyProduct, choicesFromDetection } from '../src/engines/ProductApply';
import { computeAssemblyAndLayout } from '../src/engines/BuildPipeline';
import { runDrc } from '../src/engines/CollisionEngine';

function drcOf(f: string) {
  const r = importPlacementText(readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8'), f);
  const det = detectProduct(r.pcbs, r.state.sources[0].projectName);
  applyProduct(r.state, r.pcbs, choicesFromDetection(det, r.state.product), det);
  const { assembly, layout } = computeAssemblyAndLayout(r.state, r.pcbs);
  return { state: r.state, drc: runDrc({ state: r.state, assembly, layout, keepOuts: [], build: null }) };
}

describe('generated product mechanics pass their own DRC', () => {
  it('phone sample: no FAIL, breaks clear of keys / SIM / feeds', () => {
    const { drc, state } = drcOf('placement-v3-phone-sample.json');
    expect(drc.filter((r) => r.status === 'FAIL').map((r) => `${r.ruleId} ${r.objA} ${r.objB}`)).toEqual([]);
    expect(drc.filter((r) => r.ruleId === 'R21' && /斷點與開孔|饋點距斷點/.test(r.rule + r.type))).toEqual([]);
    expect(state.product.phone.breaks.length).toBeGreaterThanOrEqual(4);
  });
  it('watch sample: crown lines up with the side key, no FAIL', () => {
    const { drc, state } = drcOf('placement-v3-watch-sample.json');
    expect(drc.filter((r) => r.status === 'FAIL').map((r) => `${r.ruleId} ${r.objA} ${r.objB}`)).toEqual([]);
    expect(state.panelFeatures.find((f) => f.name === '錶冠')?.label).toMatch(/Side Key/);
  });
  it('TWS sample: no FAIL', () => {
    const { drc } = drcOf('placement-v3-tws-sample.json');
    expect(drc.filter((r) => r.status === 'FAIL').map((r) => `${r.ruleId} ${r.objA} ${r.objB}`)).toEqual([]);
  });
});
