// Narrow/broad-phase primitives for the Mechanical DRC. All bodies are prisms along Z with
// rotation only about Z, which is exact for the parametric parts ME Studio generates.
import type { PartInstance } from '../models/types';
import type { Box3 } from './EnclosureEngine';
import { rectCorners } from '../adapters/CoordinateAdapter';

export type Shape2 =
  | { kind: 'obb'; cx: number; cy: number; l: number; w: number; angleDeg: number }
  | { kind: 'cyl'; cx: number; cy: number; r: number };

export interface Body { id: string; name: string; shape: Shape2; z0: number; z1: number }

export const EPS = 1e-3;

function poly(s: Shape2): [number, number][] {
  return s.kind === 'obb' ? rectCorners(s.cx, s.cy, s.l, s.w, s.angleDeg) : [];
}

export function aabb2(s: Shape2) {
  if (s.kind === 'cyl') return { minX: s.cx - s.r, maxX: s.cx + s.r, minY: s.cy - s.r, maxY: s.cy + s.r };
  const p = poly(s);
  return { minX: Math.min(...p.map((q) => q[0])), maxX: Math.max(...p.map((q) => q[0])), minY: Math.min(...p.map((q) => q[1])), maxY: Math.max(...p.map((q) => q[1])) };
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const L = dx * dx + dy * dy;
  const t = L > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function polyDist(A: [number, number][], B: [number, number][]) {
  let d = Infinity;
  for (const [P, Q] of [[A, B], [B, A]] as const) {
    for (const p of P) for (let i = 0; i < Q.length; i++) {
      const a = Q[i], b = Q[(i + 1) % Q.length];
      d = Math.min(d, segDist(p[0], p[1], a[0], a[1], b[0], b[1]));
    }
  }
  return d;
}

/** XY separation: > 0 gap distance, < 0 penetration depth (minimum translation distance). */
export function xySeparation(a: Shape2, b: Shape2): number {
  if (a.kind === 'cyl' && b.kind === 'cyl') return Math.hypot(a.cx - b.cx, a.cy - b.cy) - a.r - b.r;
  if (a.kind === 'cyl' && b.kind === 'obb') return xySeparation(b, a);
  if (a.kind === 'obb' && b.kind === 'cyl') {
    const t = (-a.angleDeg * Math.PI) / 180;
    const dx = b.cx - a.cx, dy = b.cy - a.cy;
    const lx = dx * Math.cos(t) - dy * Math.sin(t), ly = dx * Math.sin(t) + dy * Math.cos(t);
    const hx = a.l / 2, hy = a.w / 2;
    if (Math.abs(lx) <= hx && Math.abs(ly) <= hy) return -(Math.min(hx - Math.abs(lx), hy - Math.abs(ly)) + b.r);
    const qx = Math.max(-hx, Math.min(hx, lx)), qy = Math.max(-hy, Math.min(hy, ly));
    return Math.hypot(lx - qx, ly - qy) - b.r;
  }
  const A = poly(a), B = poly(b);
  const axes: [number, number][] = [];
  for (const s of [a, b]) {
    if (s.kind !== 'obb') continue;
    const r = (s.angleDeg * Math.PI) / 180;
    axes.push([Math.cos(r), Math.sin(r)], [-Math.sin(r), Math.cos(r)]);
  }
  let minOverlap = Infinity;
  for (const [ax, ay] of axes) {
    const pa = A.map((p) => p[0] * ax + p[1] * ay), pb = B.map((p) => p[0] * ax + p[1] * ay);
    const o = Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb));
    if (o < 0) return polyDist(A, B);
    minOverlap = Math.min(minOverlap, o);
  }
  return -minOverlap;
}

export function zSeparation(a: { z0: number; z1: number }, b: { z0: number; z1: number }) {
  return Math.max(a.z0 - b.z1, b.z0 - a.z1);
}

/** 3D clearance (>0) or interference depth (<0) between Z-prisms. */
export function clearance(a: Body, b: Body): number {
  const xy = xySeparation(a.shape, b.shape);
  const z = zSeparation(a, b);
  if (xy < 0 && z < 0) return Math.max(xy, z);
  if (xy >= 0 && z < 0) return xy;
  if (xy < 0 && z >= 0) return z;
  return Math.hypot(xy, z);
}

/** Broad phase only — never used alone to declare a collision. */
export function aabbOverlap(a: Body, b: Body, margin = 0) {
  const A = aabb2(a.shape), B = aabb2(b.shape);
  return A.minX - margin <= B.maxX && B.minX - margin <= A.maxX && A.minY - margin <= B.maxY && B.minY - margin <= A.maxY && a.z0 - margin <= b.z1 && b.z0 - margin <= a.z1;
}

export function bodyBox(b: Body): Box3 { const r = aabb2(b.shape); return { ...r, minZ: b.z0, maxZ: b.z1 }; }

export function unionBox(bs: Box3[]): Box3 | null {
  if (!bs.length) return null;
  return bs.reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY), minZ: Math.min(a.minZ, b.minZ), maxZ: Math.max(a.maxZ, b.maxZ) }));
}

export function partBody(p: PartInstance): Body {
  return { id: p.placementId, name: p.def.name, shape: { kind: 'obb', cx: p.cx, cy: p.cy, l: p.bodyL, w: p.bodyW, angleDeg: p.angleDeg }, z0: p.z0, z1: p.z1 };
}
