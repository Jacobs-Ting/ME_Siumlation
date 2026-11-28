import { describe, expect, it } from 'vitest';
import { loadSample, sampleText, byName } from './helpers';
import { importPlacementText, importPlacementObject } from '../src/core/ProjectManager';
import { normalizePlacement } from '../src/adapters/PlacementAdapter';
import { DEFAULT_CONVENTION } from '../src/adapters/CoordinateAdapter';

describe('JSON import (acceptance §19)', () => {
  const { state, pcbs } = loadSample();
  const pcb = pcbs[0];
  it('reads project + board', () => {
    expect(state.sources[0].projectName).toBe('5G UAV Communication Platform');
    expect(state.sources[0].sourceVersion).toBe(3);
    expect(pcb.board).toMatchObject({ width: 80, height: 80, thickness: 1.6 });
  });
  it('counts placement instances', () => {
    expect(pcb.parts.length + pcb.holes.length).toBe(23);
    expect(pcb.parts.length).toBe(19);
    expect(pcb.parts.filter((p) => p.side === 'top').length).toBe(18);
    expect(pcb.parts.filter((p) => p.side === 'bottom').length).toBe(1);
    expect(pcb.holes.length).toBe(4);
  });
  it('mounting hole data', () => {
    for (const h of pcb.holes) expect(h).toMatchObject({ screwSize: 'M2', holeDiameter: 2.2, padDiameter: 4.5 });
  });
  it('uses placements, not block-diagram x/y; supports multiple instances per component', () => {
    const imx = byName(pcb.parts, 'I.MX95')[0];
    expect(imx.src.x).toBe(14);
    expect(imx.src.y).toBe(17);
    expect(byName(pcb.parts, 'Capacitor').length).toBe(3);
    expect(new Set(byName(pcb.parts, 'Capacitor').map((p) => p.componentId)).size).toBe(1);
  });
  it('does not place components missing from placements', () => {
    expect(pcb.parts.some((p) => p.def.name.startsWith('GNSS'))).toBe(false);
    expect(pcb.unplacedComponentIds.length).toBe(1);
  });
  it('key components dims and sides', () => {
    const exp: [string, number, number, number, number, number, number, string][] = [
      ['I.MX95', 14, 17, 20, 20, 1.5, 0, 'top'], ['LA1234', 15, 44, 12, 12, 1.5, 0, 'top'], ['RF Transceiver', 38, 45, 12, 12, 1.5, 0, 'top'],
      ['PA', 58, 44, 3, 3, 1.5, 0, 'top'], ['SMA Edge Mount', 73.65, 48, 6.35, 4.5, 2.4, 90, 'top'], ['Connector', 3, 16, 40, 8, 9, 90, 'bottom'],
    ];
    for (const [n, x, y, l, w, h, r, s] of exp) {
      const p = byName(pcb.parts, n)[0];
      expect(p, n).toBeTruthy();
      expect([p.src.x, p.src.y, p.bodyL, p.bodyW, p.height, p.src.rotation, p.side]).toEqual([x, y, l, w, h, r, s]);
    }
  });
  it('max heights exclude screw holes', () => {
    expect(Math.max(...pcb.parts.filter((p) => p.side === 'top').map((p) => p.height))).toBe(2.4);
    expect(Math.max(...pcb.parts.filter((p) => p.side === 'bottom').map((p) => p.height))).toBe(9);
  });
  it('never mutates the source JSON', () => {
    const text = sampleText();
    const raw = JSON.parse(text);
    const before = JSON.stringify(raw);
    const r = importPlacementObject(raw, 'x.json');
    expect(JSON.stringify(raw)).toBe(before);
    expect(JSON.stringify(r.state.sources[0].raw)).toBe(JSON.stringify(JSON.parse(text)));
    expect(Object.isFrozen(r.state.sources[0].raw)).toBe(true);
    // all unused root keys preserved
    for (const k of ['appearance', 'workspace', 'linkBudget', 'prd', 'ports', 'connections', 'textBoxes', 'rules', 'lines']) expect(k in (r.state.sources[0].raw as object)).toBe(true);
  });
  it('invalid input does not throw', () => {
    expect(importPlacementText('{not json', 'a').errors.length).toBeGreaterThan(0);
    expect(importPlacementText('[]', 'a').errors.length).toBeGreaterThan(0);
    const bad = JSON.parse(sampleText());
    bad.board.width = -5;
    expect(importPlacementObject(bad, 'b').errors.join()).toMatch(/board.width/);
    const nan = JSON.parse(sampleText());
    nan.placements[0].x = 'abc';
    nan.components[0].icThickness = 'NaN';
    const r = normalizePlacement(nan, DEFAULT_CONVENTION);
    expect(r.errors).toEqual([]);
    expect(r.parts.length).toBe(18);
    expect(r.warnings.join()).toMatch(/略過/);
  });
  it('rejects prototype pollution keys', () => {
    const r = importPlacementText(sampleText().replace('"appearance"', '"__proto__": {"polluted": 1}, "appearance"'), 'p');
    expect(r.errors).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
