// Status LEDs and switch buttons on enclosure faces. The panel opening reuses the cutout CSG path,
// so every LED / button hole is a real boolean subtraction. Behind-panel bodies (switch body,
// light pipe) are modelled as axis-aligned boxes for the mechanical DRC.
import type { Cutout, Face, PanelFeature, PanelFeatureKind } from '../models/types';
import type { EnclosureLayout } from './EnclosureEngine';
import type { Body } from './CollisionGeometry';
import { faceFrame, type FaceFrame } from './CutoutEngine';

export const FEATURE_LABEL: Record<PanelFeatureKind, string> = {
  led: '狀態燈', 'button-round': '圓形按鈕', 'button-square': '方形按鈕', rocker: '翹板開關',
};

export const LED_COLORS: [string, string][] = [['#30d158', '綠'], ['#ff3b30', '紅'], ['#0a84ff', '藍'], ['#ffb000', '琥珀'], ['#ffffff', '白']];

let n = 0;
export function newPanelFeature(kind: PanelFeatureKind, face: Face, cu: number, cv: number, index = 1): PanelFeature {
  const base = { id: `pf-${Date.now().toString(36)}-${(n++).toString(36)}`, face, cu, cv, rotation: 0, lit: kind === 'led', label: '', locked: false };
  switch (kind) {
    case 'led': return { ...base, kind, name: `狀態燈 ${index}`, size: 3, height: 3, clearance: 0.1, protrusion: 0.6, depth: 5, color: '#30d158' };
    case 'button-round': return { ...base, kind, name: `圓形按鈕 ${index}`, size: 8, height: 8, clearance: 0.3, protrusion: 1.5, depth: 7, color: '#2b2f36' };
    case 'button-square': return { ...base, kind, name: `方形按鈕 ${index}`, size: 8, height: 8, clearance: 0.3, protrusion: 1.5, depth: 7, color: '#2b2f36' };
    case 'rocker': return { ...base, kind, name: `翹板開關 ${index}`, size: 13, height: 9, clearance: 0.2, protrusion: 3, depth: 12, color: '#1d1f23' };
  }
}

export const isRound = (f: PanelFeature) => f.kind === 'led' || f.kind === 'button-round';

/** Opening as a cutout so it goes through the same CSG path as connector cutouts. */
export function featureCutout(f: PanelFeature): Cutout {
  const round = isRound(f);
  return {
    id: `${f.id}-hole`, name: f.name, face: f.face, cu: f.cu, cv: f.cv,
    shape: round ? 'circle' : 'roundrect', width: f.size, height: f.height, diameter: f.size,
    rotation: f.rotation, cornerRadius: f.kind === 'rocker' ? 0.8 : 1, tolerance: f.clearance, depth: 0,
    customPoints: [], status: 'confirmed', linkedPlacementId: null, note: '', locked: f.locked,
  };
}

/** Half extents of the opening in face coordinates (rotation-aware bounding box). */
export function openingHalf(f: PanelFeature): [number, number] {
  const w = (isRound(f) ? f.size : f.size) / 2 + f.clearance;
  const h = (isRound(f) ? f.size : f.height) / 2 + f.clearance;
  if (isRound(f)) return [w, w];
  const a = (f.rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return [w * c + h * s, w * s + h * c];
}

/** Body behind the panel, from the inner wall surface `depth` mm inward. */
export function featureBody(f: PanelFeature, L: EnclosureLayout, fr: FaceFrame): Body {
  const [hu, hv] = openingHalf(f);
  const inner = fr.plane - fr.N[0] * fr.thickness - fr.N[1] * fr.thickness - fr.N[2] * fr.thickness;
  const a = inner, b = inner - (fr.N[0] + fr.N[1] + fr.N[2]) * f.depth;
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const name = `${f.name}（背後本體）`;
  switch (f.face) {
    case 'top': case 'bottom':
      return { id: f.id, name, shape: { kind: 'obb', cx: f.cu, cy: f.cv, l: 2 * hu, w: 2 * hv, angleDeg: 0 }, z0: lo, z1: hi };
    case 'front': case 'rear':
      return { id: f.id, name, shape: { kind: 'obb', cx: f.cu, cy: (lo + hi) / 2, l: 2 * hu, w: hi - lo, angleDeg: 0 }, z0: f.cv - hv, z1: f.cv + hv };
    case 'left': case 'right':
      return { id: f.id, name, shape: { kind: 'obb', cx: (lo + hi) / 2, cy: f.cu, l: hi - lo, w: 2 * hu, angleDeg: 0 }, z0: f.cv - hv, z1: f.cv + hv };
  }
  void L;
}

export interface FeaturePlacementIssue { kind: 'edge' | 'split' | 'overlap'; message: string; other?: string }

/** Checks: inside the usable face area, does not straddle the cover split line, no overlap with other openings. */
export function placementIssues(f: PanelFeature, all: PanelFeature[], cutouts: Cutout[], L: EnclosureLayout, wall: number, upperT: number, lowerT: number, margin = 0.5): FeaturePlacementIssue[] {
  const fr = faceFrame(f.face, L, wall, upperT, lowerT);
  const [hu, hv] = openingHalf(f);
  const out: FeaturePlacementIssue[] = [];
  const side = f.face !== 'top' && f.face !== 'bottom';
  // usable area = the part of the face that backs onto the inner cavity, minus a margin
  const rng = (ax: 'x' | 'y' | 'z'): [number, number] => ax === 'x' ? [L.inner.minX, L.inner.maxX] : ax === 'y' ? [L.inner.minY, L.inner.maxY] : [L.inner.minZ, L.inner.maxZ];
  const [u0, u1] = rng(fr.uAxis), [v0, v1] = rng(fr.vAxis);
  const ri = Math.max(L.innerRadius, 0);
  const uPad = margin + (side ? ri : 0), vPad = margin;
  if (f.cu - hu < u0 + uPad || f.cu + hu > u1 - uPad || f.cv - hv < v0 + vPad || f.cv + hv > v1 - vPad) {
    out.push({ kind: 'edge', message: '超出面板可用範圍（太靠近邊緣、圓角或上下蓋板）' });
  }
  if (side && f.cv - hv < L.splitZ + 0.3 && f.cv + hv > L.splitZ - 0.3) out.push({ kind: 'split', message: '開孔跨越上下蓋分割線' });
  const rects: { name: string; face: Face; u: number; v: number; hu: number; hv: number }[] = [
    ...all.filter((x) => x.id !== f.id).map((x) => { const [a, b] = openingHalf(x); return { name: x.name, face: x.face, u: x.cu, v: x.cv, hu: a, hv: b }; }),
    ...cutouts.map((c) => { const r = c.shape === 'circle' || c.shape === 'dshape' ? c.diameter / 2 + c.tolerance : 0; return { name: c.name, face: c.face, u: c.cu, v: c.cv, hu: r || c.width / 2 + c.tolerance, hv: r || c.height / 2 + c.tolerance }; }),
  ];
  for (const r of rects) {
    if (r.face !== f.face) continue;
    if (Math.abs(r.u - f.cu) < r.hu + hu + 0.5 && Math.abs(r.v - f.cv) < r.hv + hv + 0.5) out.push({ kind: 'overlap', message: `與「${r.name}」開孔重疊或間距 < 0.5 mm`, other: r.name });
  }
  return out;
}

export function featureFrame(f: PanelFeature, L: EnclosureLayout, wall: number, upperT: number, lowerT: number) {
  return faceFrame(f.face, L, wall, upperT, lowerT);
}

/** Default spot on a face: centre horizontally; on side walls, the middle of the taller band (above or below the cover split). */
export function defaultFacePosition(face: Face, L: EnclosureLayout, wall: number, upperT: number, lowerT: number, offsetIndex = 0): [number, number] {
  const fr = faceFrame(face, L, wall, upperT, lowerT);
  const side = face !== 'top' && face !== 'bottom';
  const off = offsetIndex ? (offsetIndex % 2 ? 1 : -1) * Math.ceil(offsetIndex / 2) * 12 : 0;
  const cu = (fr.uRange[0] + fr.uRange[1]) / 2 + off;
  let cv: number;
  if (side) {
    const up = [Math.max(L.splitZ, L.inner.minZ), L.inner.maxZ], lo = [L.inner.minZ, Math.min(L.splitZ, L.inner.maxZ)];
    const band = up[1] - up[0] >= lo[1] - lo[0] ? up : lo;
    cv = (band[0] + band[1]) / 2;
  } else cv = (fr.vRange[0] + fr.vRange[1]) / 2;
  return [Math.round(cu * 10) / 10, Math.round(cv * 10) / 10];
}
