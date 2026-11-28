// Threaded RF connectors (SMA / RP-SMA) must pass through the enclosure wall and stick out so a
// cable or antenna can be attached. The placement JSON only carries the package envelope, so the
// barrel (diameter, protrusion, axis height, direction) is modelled here with editable, clearly
// marked assumptions.
import type { Cutout, MEProjectState, PartInstance, Rect2 } from '../models/types';
import type { EnclosureLayout } from './EnclosureEngine';
import type { Body } from './CollisionGeometry';
import { externalConfidence } from '../libraries/ConnectorLibrary';

export type SideFace = 'front' | 'rear' | 'left' | 'right';

export interface ConnectorMating {
  /** outward direction; 'auto' = nearest board edge */
  face: 'auto' | SideFace;
  /** threaded barrel outer diameter */
  diameter: number;
  /** length outside the outer wall surface */
  protrusion: number;
  /** barrel axis height (world Z); null = middle of the package envelope */
  axisZ: number | null;
}

/** SMA interface thread 1/4"-36 UNS ≈ 6.35 mm. Tentative default — confirm with the datasheet. */
export const SMA_THREAD_D = 6.35;
export const DEFAULT_PROTRUSION = 8;
/** 5/16" hex nut, typical for bulkhead SMA (tentative, visual only). */
export const SMA_NUT_AF = 7.94;
export const SMA_NUT_T = 2;

export function defaultMating(): ConnectorMating {
  return { face: 'auto', diameter: SMA_THREAD_D, protrusion: DEFAULT_PROTRUSION, axisZ: null };
}

export function hasThreadedBarrel(p: PartInstance): boolean {
  return (p.connector === 'SMA' || p.connector === 'RP-SMA') && externalConfidence(p) === 'external';
}

export function matingFor(state: MEProjectState, placementId: string): ConnectorMating {
  return { ...defaultMating(), ...(state.connectorMating[placementId] ?? {}) };
}

export function nearestEdgeFace(p: PartInstance, rect: Rect2): SideFace {
  const gaps: [SideFace, number][] = [['left', p.aabb.minX - rect.minX], ['right', rect.maxX - p.aabb.maxX], ['front', p.aabb.minY - rect.minY], ['rear', rect.maxY - p.aabb.maxY]];
  return gaps.reduce((a, b) => (b[1] < a[1] ? b : a))[0];
}

/**
 * STRATUM rule for interface connectors: rotation is the opening direction —
 * 0° = up (source -Y → world rear), 90° = right, 180° = down (front), 270° = left.
 * Bottom-side parts share the top-view XY, so the same mapping applies.
 */
export function openingFaceFromRotation(p: PartInstance): SideFace | null {
  const r = ((Math.round(p.src.rotation) % 360) + 360) % 360;
  return r === 0 ? 'rear' : r === 90 ? 'right' : r === 180 ? 'front' : r === 270 ? 'left' : null;
}

export function autoFace(p: PartInstance, rect: Rect2): { face: SideFace; source: 'rotation' | 'edge' } {
  const f = openingFaceFromRotation(p);
  return f ? { face: f, source: 'rotation' } : { face: nearestEdgeFace(p, rect), source: 'edge' };
}

export interface Barrel {
  placementId: string;
  name: string;
  face: SideFace;
  /** coordinate along the face's horizontal axis (X for front/rear, Y for left/right) */
  u: number;
  z: number;
  r: number;
  /** along the outward normal axis: barrel runs from `from` to `to` (world coordinate) */
  axis: 'x' | 'y';
  sign: 1 | -1;
  from: number;
  to: number;
  /** outer wall surface coordinate on that axis */
  wall: number;
  length: number;
  autoFace: boolean;
}

export function computeBarrel(p: PartInstance, m: ConnectorMating, boardRect: Rect2, L: EnclosureLayout): Barrel {
  const face = m.face === 'auto' ? autoFace(p, boardRect).face : m.face;
  const axis: 'x' | 'y' = face === 'left' || face === 'right' ? 'x' : 'y';
  const sign: 1 | -1 = face === 'right' || face === 'rear' ? 1 : -1;
  const bodyEdge = axis === 'x' ? (sign > 0 ? p.aabb.maxX : p.aabb.minX) : (sign > 0 ? p.aabb.maxY : p.aabb.minY);
  const wall = axis === 'x' ? (sign > 0 ? L.outer.maxX : L.outer.minX) : (sign > 0 ? L.outer.maxY : L.outer.minY);
  const from = bodyEdge - sign * 0.5; // overlap the package slightly
  const to = wall + sign * Math.max(0, m.protrusion);
  const u = axis === 'x' ? p.cy : p.cx;
  const z = m.axisZ ?? (p.z0 + p.z1) / 2;
  return { placementId: p.placementId, name: p.def.name, face, u, z, r: m.diameter / 2, axis, sign, from, to, wall, length: Math.abs(to - from), autoFace: m.face === 'auto' };
}

/** Axis-aligned box around the barrel (horizontal cylinder) for the DRC. */
export function barrelBody(b: Barrel): Body {
  const lo = Math.min(b.from, b.to), hi = Math.max(b.from, b.to);
  const shape = b.axis === 'x'
    ? { kind: 'obb' as const, cx: (lo + hi) / 2, cy: b.u, l: hi - lo, w: 2 * b.r, angleDeg: 0 }
    : { kind: 'obb' as const, cx: b.u, cy: (lo + hi) / 2, l: 2 * b.r, w: hi - lo, angleDeg: 0 };
  return { id: b.placementId, name: `${b.name}（螺紋接頭）`, shape, z0: b.z - b.r, z1: b.z + b.r };
}

/** Margin (>= 0 covers) of a cutout over the barrel cross-section. */
export function barrelCoverage(c: Cutout, b: Barrel, tol: number): number {
  if (c.face !== b.face) return -Infinity;
  const du = c.cu - b.u, dv = c.cv - b.z;
  if (c.shape === 'circle') return c.diameter / 2 + c.tolerance - (Math.hypot(du, dv) + b.r + tol);
  if (c.shape === 'rect' || c.shape === 'roundrect' || c.shape === 'slot') {
    const a = (-c.rotation * Math.PI) / 180;
    const lu = du * Math.cos(a) - dv * Math.sin(a), lv = du * Math.sin(a) + dv * Math.cos(a);
    return Math.min(c.width / 2 + c.tolerance - Math.abs(lu), c.height / 2 + c.tolerance - Math.abs(lv)) - b.r - tol;
  }
  return -Infinity;
}

/** Cutout values that centre a circular hole on the barrel. */
export function alignedCutoutValues(b: Barrel): Pick<Cutout, 'face' | 'cu' | 'cv' | 'shape' | 'diameter'> {
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { face: b.face, cu: r(b.u), cv: r(b.z), shape: 'circle', diameter: r(2 * b.r) };
}
