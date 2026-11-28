import type { Heatsink, PartInstance, Rect2 } from '../models/types';
import { rotatedAabb } from '../adapters/CoordinateAdapter';
import type { ManifoldAPI, MF } from './GeometryEngine';

export interface HeatsinkPlacement {
  hs: Heatsink;
  part: PartInstance;
  cx: number; cy: number; angleDeg: number;
  z0: number; z1: number;
  aabb: Rect2;
}

let hsCounter = 0;
export function defaultHeatsink(part: PartInstance): Heatsink {
  const h = part.def.heatsinkHeightMm && part.def.heatsinkHeightMm > 0 ? part.def.heatsinkHeightMm : 10;
  return {
    id: `hs-${Date.now().toString(36)}-${(hsCounter++).toString(36)}`,
    name: `散熱器・${part.def.name}`,
    placementId: part.placementId,
    enabled: false, // never auto-enabled just because heatsinkHeightMm exists
    length: part.bodyL,
    width: part.bodyW,
    totalHeight: h,
    baseThickness: Math.min(2, h / 3),
    finThickness: 1,
    finCount: Math.max(2, Math.floor(part.bodyW / 2.5)),
    finDirection: 'x',
    timThickness: 0,
    material: 'Aluminum',
    locked: false,
  };
}

export function placeHeatsink(hs: Heatsink, part: PartInstance): HeatsinkPlacement {
  const top = part.side === 'top';
  const z0 = top ? part.z1 + hs.timThickness : part.z0 - hs.timThickness - hs.totalHeight;
  const z1 = z0 + hs.totalHeight;
  return { hs, part, cx: part.cx, cy: part.cy, angleDeg: part.angleDeg, z0, z1, aabb: rotatedAabb(part.cx, part.cy, hs.length, hs.width, part.angleDeg) };
}

export function heatsinkSolid(M: ManifoldAPI, p: HeatsinkPlacement): MF {
  const { hs } = p;
  const top = p.part.side === 'top';
  const base = M.Manifold.cube([hs.length, hs.width, hs.baseThickness], true).translate([0, 0, hs.baseThickness / 2]);
  const finH = Math.max(hs.totalHeight - hs.baseThickness, 0);
  const parts: MF[] = [base];
  if (finH > 0.05 && hs.finCount > 0) {
    const n = Math.max(1, Math.round(hs.finCount));
    const span = hs.finDirection === 'x' ? hs.width : hs.length;
    const t = Math.min(hs.finThickness, span / n);
    const pitch = n > 1 ? (span - t) / (n - 1) : 0;
    for (let i = 0; i < n; i++) {
      const off = n > 1 ? -span / 2 + t / 2 + i * pitch : 0;
      const size: [number, number, number] = hs.finDirection === 'x' ? [hs.length, t, finH] : [t, hs.width, finH];
      const pos: [number, number, number] = hs.finDirection === 'x' ? [0, off, hs.baseThickness + finH / 2 - 0.001] : [off, 0, hs.baseThickness + finH / 2 - 0.001];
      parts.push(M.Manifold.cube(size, true).translate(pos));
    }
  }
  let s = M.Manifold.union(parts);
  if (!top) s = s.mirror([0, 0, 1]).translate([0, 0, hs.totalHeight]);
  return s.rotate([0, 0, p.angleDeg]).translate([p.cx, p.cy, p.z0]);
}
