import { describe, expect, it } from 'vitest';
import { loadSample } from './helpers';
import { computeAssemblyAndLayout } from '../src/engines/BuildPipeline';
import { hasThreadedBarrel } from '../src/engines/ConnectorEngine';
import { antennaPose, newAntenna, resolveAntennas } from '../src/engines/AntennaEngine';
import { runDrc } from '../src/engines/CollisionEngine';
import { loadProjectText, serializeProject } from '../src/core/ProjectManager';

function setup(mod?: (a: ReturnType<typeof newAntenna>) => void) {
  const { state, pcbs } = loadSample();
  let { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
  const sma = assembly.parts.find(hasThreadedBarrel)!;
  const a = newAntenna(sma);
  mod?.(a);
  state.antennas = [a];
  ({ assembly, layout } = computeAssemblyAndLayout(state, pcbs));
  const ctx = resolveAntennas(state, assembly, layout).ok[0];
  const r20 = runDrc({ state, assembly, layout, keepOuts: [], build: null }).filter((r) => r.ruleId === 'R20');
  return { state, pcbs, a, ctx, r20, layout, sma };
}

describe('antenna pose', () => {
  it('screws onto the barrel tip; 0° straight out, 90° folded up', () => {
    const { ctx, a } = setup();
    const b = ctx.barrel;
    const p0 = antennaPose(a, b, 0), p90 = antennaPose(a, b, 90);
    const ax = b.axis === 'x' ? 0 : 1;
    // nut starts `engage` behind the barrel tip
    expect(p0.start[ax]).toBeCloseTo(b.to - b.sign * a.engage);
    expect(p0.tip[2]).toBeCloseTo(b.z);
    expect(Math.abs(p0.tip[ax] - p0.hinge[ax])).toBeCloseTo(a.bodyLength);
    expect(p90.tip[2] - p90.hinge[2]).toBeCloseTo(a.bodyLength);
    expect(p90.tip[ax]).toBeCloseTo(p90.hinge[ax]);
    // swivel 180 folds down
    expect(antennaPose({ ...a, swivel: 180 }, b, 90).tip[2]).toBeLessThan(b.z - 50);
  });
});

describe('antenna DRC (R20)', () => {
  it('default upright antenna passes', () => {
    const { r20 } = setup();
    expect(r20.map((r) => r.status)).toEqual(['PASS']);
  });
  it('folded down into the table is FAIL', () => {
    const { r20 } = setup((a) => { a.swivel = 180; a.angle = 90; });
    expect(r20.some((r) => r.status === 'FAIL' && r.objB.includes('桌面'))).toBe(true);
  });
  it('straight but folding down sweeps into the table → WARNING with angle range', () => {
    const { r20 } = setup((a) => { a.swivel = 180; a.angle = 0; });
    expect(r20.some((r) => r.status === 'FAIL')).toBe(false);
    const w = r20.find((r) => r.status === 'WARNING' && r.type.includes('折疊到'))!;
    expect(w.type).toMatch(/–90°/);
  });
  it('folding back toward the enclosure is caught; too-short barrel makes the nut hit the wall', () => {
    const { state, pcbs, sma } = setup();
    state.connectorMating[sma.placementId] = { face: 'auto', diameter: 6.35, protrusion: 2, axisZ: null };
    const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
    const r = runDrc({ state, assembly, layout, keepOuts: [], build: null }).filter((x) => x.ruleId === 'R20');
    expect(r.some((x) => x.status === 'FAIL' && x.type.includes('螺帽'))).toBe(true);
  });
  it('RP-SMA plug on an SMA jack is flagged', () => {
    const { r20 } = setup((a) => { a.plug = 'rp-sma'; });
    expect(r20.some((r) => r.type.includes('極性'))).toBe(true);
  });
  it('save / load with sanitizing', () => {
    const { state, pcbs } = setup();
    const o = JSON.parse(serializeProject(state, pcbs));
    o.antennas[0].angle = 400; o.antennas[0].plug = 'n-type'; o.antennas[0].color = 'red';
    const a = loadProjectText(JSON.stringify(o)).state!.antennas[0];
    expect([a.angle, a.plug, a.color]).toEqual([90, 'sma', '#1c1d20']);
  });
});
