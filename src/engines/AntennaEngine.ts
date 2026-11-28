// Foldable dipole antenna on an SMA / RP-SMA barrel. Vendor part — the geometry here is a set of
// capsules (nut, sleeve, body) used for the 3D visual and for the interference check of the current
// pose and of the whole 0–90° folding sweep. Dimensions are typical values, editable per antenna.
import type { Antenna, MEProjectState, PanelFeature, PartInstance } from '../models/types';
import type { EnclosureLayout } from './EnclosureEngine';
import type { AssemblyModel } from './EnclosureEngine';
import { computeBarrel, hasThreadedBarrel, matingFor, SMA_NUT_AF, SMA_NUT_T, type Barrel } from './ConnectorEngine';
import { faceFrame, facePoint } from './CutoutEngine';
import { openingHalf } from './PanelFeatureEngine';

export type V3 = [number, number, number];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);

export interface AntennaPreset { key: string; label: string; v: Pick<Antenna, 'nutD' | 'nutL' | 'hingeOffset' | 'hingeD' | 'bodyLength' | 'bodyD' | 'tipD' | 'engage'> }
/** Typical catalogue envelopes (not a specific vendor). Total length ≈ hingeOffset + bodyLength. */
export const ANTENNA_PRESETS: AntennaPreset[] = [
  { key: 'wifi24', label: '2.4 GHz（約 108 mm）', v: { engage: 5, nutD: 9, nutL: 9, hingeOffset: 18, hingeD: 9, bodyLength: 90, bodyD: 10, tipD: 8 } },
  { key: 'dual', label: '2.4／5 GHz 雙頻（約 120 mm）', v: { engage: 5, nutD: 9, nutL: 9, hingeOffset: 18, hingeD: 9, bodyLength: 102, bodyD: 10, tipD: 8 } },
  { key: 'lte', label: 'LTE／5G sub-6 寬頻（約 200 mm）', v: { engage: 5, nutD: 10, nutL: 10, hingeOffset: 20, hingeD: 11, bodyLength: 180, bodyD: 13, tipD: 10 } },
  { key: 'subg', label: '868／915 MHz（約 195 mm）', v: { engage: 5, nutD: 10, nutL: 10, hingeOffset: 20, hingeD: 11, bodyLength: 175, bodyD: 12, tipD: 10 } },
  { key: 'stubby', label: '短型 2.4 GHz（約 50 mm）', v: { engage: 5, nutD: 9, nutL: 9, hingeOffset: 16, hingeD: 9, bodyLength: 34, bodyD: 10, tipD: 9 } },
];
export const ANTENNA_COLORS: [string, string][] = [['#1c1d20', '黑'], ['#f1f1ee', '白'], ['#6b7078', '灰']];

let k = 0;
export function newAntenna(p: PartInstance, index = 1): Antenna {
  return { id: `ant-${Date.now().toString(36)}-${(k++).toString(36)}`, name: `天線 ${index}`, placementId: p.placementId, preset: 'dual', plug: p.connector === 'RP-SMA' ? 'rp-sma' : 'sma', ...ANTENNA_PRESETS[1].v, angle: 90, swivel: 0, color: '#1c1d20', showSweep: true, locked: false };
}

export function antennaTotalLength(a: Antenna) { return a.hingeOffset + a.bodyLength; }

export interface Seg { key: 'nut' | 'sleeve' | 'body'; p0: V3; p1: V3; r0: number; r1: number }
export interface AntennaPose { axis: V3; fold: V3; dir: V3; hinge: V3; tip: V3; start: V3; segs: Seg[]; hingeAxis: V3 }

export function barrelAxis(b: Barrel): V3 { return b.axis === 'x' ? [b.sign, 0, 0] : [0, b.sign, 0]; }
export function barrelTip(b: Barrel): V3 { return b.axis === 'x' ? [b.to, b.u, b.z] : [b.u, b.to, b.z]; }

/** Pose for a given hinge angle (defaults to the antenna's own). */
export function antennaPose(a: Antenna, b: Barrel, angle = a.angle): AntennaPose {
  const ax = barrelAxis(b);
  const up: V3 = [0, 0, 1];
  // fold direction: world up rotated about the connector axis by `swivel`
  const s = (a.swivel * Math.PI) / 180;
  const side = cross(ax, up); // horizontal, perpendicular to the axis
  const fold = add(mul(up, Math.cos(s)), mul(side, Math.sin(s)));
  const t = (Math.max(0, Math.min(90, angle)) * Math.PI) / 180;
  const dir = add(mul(ax, Math.cos(t)), mul(fold, Math.sin(t)));
  const start = sub(barrelTip(b), mul(ax, Math.min(a.engage, a.nutL)));
  const nutEnd = add(start, mul(ax, a.nutL));
  const hinge = add(start, mul(ax, Math.max(a.nutL, a.hingeOffset)));
  const tip = add(hinge, mul(dir, a.bodyLength));
  const segs: Seg[] = [
    { key: 'nut', p0: start, p1: nutEnd, r0: a.nutD / 2, r1: a.nutD / 2 },
    { key: 'sleeve', p0: nutEnd, p1: hinge, r0: a.hingeD / 2, r1: a.hingeD / 2 },
    { key: 'body', p0: add(hinge, mul(dir, a.hingeD / 2)), p1: tip, r0: a.bodyD / 2, r1: a.tipD / 2 },
  ];
  return { axis: ax, fold, dir, hinge, tip, start, segs, hingeAxis: cross(ax, fold) };
}

// ---- signed distance helpers ----
/** Box with vertical edges rounded by R (enclosure outer shell). */
function sdRoundBox(p: V3, c: V3, h: V3, R: number) {
  const r = Math.max(0, Math.min(R, h[0], h[1]));
  const qx = Math.abs(p[0] - c[0]) - (h[0] - r), qy = Math.abs(p[1] - c[1]) - (h[1] - r), qz = Math.abs(p[2] - c[2]) - h[2];
  const d2 = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  return Math.min(Math.max(d2, qz), 0) + Math.hypot(Math.max(d2, 0), Math.max(qz, 0));
}
/** Exact SDF of a flat-capped cylinder a→b, radius r. */
function sdCappedCylinder(p: V3, a: V3, b: V3, r: number) {
  const ba = sub(b, a), pa = sub(p, a);
  const baba = dot(ba, ba), paba = dot(pa, ba);
  if (baba < 1e-12) return len(pa) - r;
  const x = len(sub(mul(pa, baba), mul(ba, paba))) - r * baba;
  const y = Math.abs(paba - baba * 0.5) - baba * 0.5;
  const x2 = x * x, y2 = y * y * baba;
  const d = Math.max(x, y) < 0 ? -Math.min(x2, y2) : (x > 0 ? x2 : 0) + (y > 0 ? y2 : 0);
  return (Math.sign(d) * Math.sqrt(Math.abs(d))) / baba;
}
export type Obstacle =
  | { kind: 'shell'; name: string; c: V3; h: V3; R: number }
  | { kind: 'floor'; name: string; z: number }
  | { kind: 'box'; name: string; c: V3; h: V3 }
  | { kind: 'cap'; name: string; seg: Seg; owner: string };

/** Sample points on and inside a flat-capped (tapered) cylinder. */
function segSamples(seg: Seg): V3[] {
  const ax = sub(seg.p1, seg.p0), L = len(ax);
  const u: V3 = L > 1e-9 ? mul(ax, 1 / L) : [0, 0, 1];
  const ref: V3 = Math.abs(u[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  const e1 = cross(u, ref); const n1 = len(e1); const E1 = mul(e1, 1 / n1); const E2 = cross(u, E1);
  const pts: V3[] = [];
  const n = Math.max(1, Math.ceil(L / 1));
  for (let i = 0; i <= n; i++) {
    const t = i / n, c = add(seg.p0, mul(ax, t)), r = seg.r0 + (seg.r1 - seg.r0) * t;
    pts.push(c);
    const rings = i === 0 || i === n ? [r, r * 0.5] : [r];
    for (const rr of rings) for (let j = 0; j < 16; j++) { const th = (j / 16) * 2 * Math.PI; pts.push(add(c, add(mul(E1, rr * Math.cos(th)), mul(E2, rr * Math.sin(th))))); }
  }
  return pts;
}
const sampleCache = new WeakMap<Seg, V3[]>();
function samples(seg: Seg) { let s = sampleCache.get(seg); if (!s) { s = segSamples(seg); sampleCache.set(seg, s); } return s; }

/** Smallest obstacle distance over the segment's sampled volume (< 0 = interference, ≈ depth). */
export function segClearance(seg: Seg, o: Obstacle): number {
  let f: (p: V3) => number;
  switch (o.kind) {
    case 'shell': f = (p) => sdRoundBox(p, o.c, o.h, o.R); break;
    case 'floor': f = (p) => p[2] - o.z; break;
    case 'box': f = (p) => {
      const q = [Math.abs(p[0] - o.c[0]) - o.h[0], Math.abs(p[1] - o.c[1]) - o.h[1], Math.abs(p[2] - o.c[2]) - o.h[2]];
      return Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(Math.max(q[0], q[1], q[2]), 0);
    }; break;
    case 'cap': { const r = Math.max(o.seg.r0, o.seg.r1); f = (p) => sdCappedCylinder(p, o.seg.p0, o.seg.p1, r); break; }
  }
  let m = Infinity;
  for (const p of samples(seg)) { const d = f(p); if (d < m) m = d; }
  return m;
}

export function featureCapBox(f: PanelFeature, L: EnclosureLayout, wall: number, upperT: number, lowerT: number): Obstacle {
  const fr = faceFrame(f.face, L, wall, upperT, lowerT);
  const [hu, hv] = openingHalf(f);
  const c0 = facePoint(fr, f.cu, f.cv);
  const c = add(c0 as V3, mul(fr.N as V3, f.protrusion / 2));
  const h = [0, 1, 2].map((i) => Math.abs(fr.U[i]) * hu + Math.abs(fr.V[i]) * hv + Math.abs(fr.N[i]) * f.protrusion / 2) as V3;
  return { kind: 'box', name: f.name, c, h };
}

export interface AntennaContext { antenna: Antenna; part: PartInstance; barrel: Barrel }

/** Resolve each antenna to its connector part and barrel (null when the connector is missing). */
export function resolveAntennas(state: MEProjectState, A: AssemblyModel, L: EnclosureLayout): { ok: AntennaContext[]; missing: Antenna[] } {
  const boardRect = A.boards[0]?.rect ?? A.rect;
  const ok: AntennaContext[] = [], missing: Antenna[] = [];
  for (const a of state.antennas) {
    const p = A.parts.find((x) => x.placementId === a.placementId);
    if (!p || !hasThreadedBarrel(p)) { missing.push(a); continue; }
    ok.push({ antenna: a, part: p, barrel: computeBarrel(p, matingFor(state, p.placementId), boardRect, L) });
  }
  return { ok, missing };
}

export function antennaObstacles(state: MEProjectState, A: AssemblyModel, L: EnclosureLayout, self: AntennaContext, all: AntennaContext[]): Obstacle[] {
  const o = L.outer, e = state.enclosure;
  const obs: Obstacle[] = [
    { kind: 'shell', name: '外殼', c: [(o.minX + o.maxX) / 2, (o.minY + o.maxY) / 2, (o.minZ + o.maxZ) / 2], h: [(o.maxX - o.minX) / 2, (o.maxY - o.minY) / 2, (o.maxZ - o.minZ) / 2], R: L.outerRadius },
    { kind: 'floor', name: '桌面（外殼底面）', z: o.minZ },
  ];
  const boardRect = A.boards[0]?.rect ?? A.rect;
  for (const p of A.parts) {
    if (!hasThreadedBarrel(p)) continue;
    const b = p.placementId === self.part.placementId ? self.barrel : computeBarrel(p, matingFor(state, p.placementId), boardRect, L);
    const ax = barrelAxis(b);
    const wallP: V3 = b.axis === 'x' ? [b.wall, b.u, b.z] : [b.u, b.wall, b.z];
    const nutR = SMA_NUT_AF / Math.sqrt(3);
    obs.push({ kind: 'cap', owner: p.placementId, name: `${p.def.name} 面板螺帽`, seg: { key: 'nut', p0: wallP, p1: add(wallP, mul(ax, SMA_NUT_T)), r0: nutR, r1: nutR } });
    if (p.placementId !== self.part.placementId && !all.some((x) => x.part.placementId === p.placementId)) obs.push({ kind: 'cap', owner: p.placementId, name: `${p.def.name} 螺紋`, seg: { key: 'nut', p0: wallP, p1: barrelTip(b), r0: b.r, r1: b.r } });
  }
  for (const f of state.panelFeatures) if (f.protrusion > 0) obs.push(featureCapBox(f, L, e.wall, e.upperT, e.lowerT));
  for (const x of all) if (x.antenna.id !== self.antenna.id) for (const s of antennaPose(x.antenna, x.barrel).segs) obs.push({ kind: 'cap', owner: x.antenna.id, name: x.antenna.name, seg: s });
  return obs;
}

export interface PoseHit { name: string; clearance: number; seg: Seg['key'] }
/** Worst clearance per obstacle (< `report`), for one pose. Own panel nut is ignored for the nut itself only when it does not overlap. */
export function poseHits(pose: AntennaPose, obs: Obstacle[], report: number, onlyBody = false): PoseHit[] {
  const best = new Map<string, PoseHit>();
  for (const s of pose.segs) {
    if (onlyBody && s.key !== 'body') continue;
    for (const o of obs) {
      const c = segClearance(s, o);
      if (c < report) { const cur = best.get(o.name); if (!cur || c < cur.clearance) best.set(o.name, { name: o.name, clearance: c, seg: s.key }); }
    }
  }
  return [...best.values()].sort((a, b) => a.clearance - b.clearance);
}

/** Fold sweep 0–90°: angles where the body/hinge hits something. */
export function sweepHits(a: Antenna, b: Barrel, obs: Obstacle[], step = 5): { angle: number; hits: PoseHit[] }[] {
  const out: { angle: number; hits: PoseHit[] }[] = [];
  for (let ang = 0; ang <= 90 + 1e-9; ang += step) {
    const hits = poseHits(antennaPose(a, b, ang), obs, 0, true);
    if (hits.length) out.push({ angle: ang, hits });
  }
  return out;
}

export function angleRanges(angles: number[], step = 5): string {
  if (!angles.length) return '';
  const r: string[] = [];
  let s = angles[0], p = angles[0];
  for (const x of angles.slice(1)) { if (x - p > step + 1e-6) { r.push(s === p ? `${s}°` : `${s}–${p}°`); s = x; } p = x; }
  r.push(s === p ? `${s}°` : `${s}–${p}°`);
  return r.join('、');
}
