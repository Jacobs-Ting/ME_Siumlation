import type { Cutout, Face, PartInstance, Vent } from '../models/types';
import type { EnclosureLayout } from './EnclosureEngine';
import type { CS, ManifoldAPI, MF } from './GeometryEngine';
import { roundedRect } from './GeometryEngine';
import { externalConfidence, isRoundConnector } from '../libraries/ConnectorLibrary';
import { SMA_THREAD_D, openingFaceFromRotation } from './ConnectorEngine';

export interface FaceFrame {
  face: Face;
  U: [number, number, number];
  V: [number, number, number];
  N: [number, number, number]; // outward
  plane: number;                // coordinate of outer surface along N axis
  thickness: number;
  uRange: [number, number];
  vRange: [number, number];
  uAxis: 'x' | 'y';
  vAxis: 'y' | 'z';
}

export const FACES: Face[] = ['front', 'rear', 'left', 'right', 'top', 'bottom'];

export function faceFrame(face: Face, L: EnclosureLayout, wall: number, upperT: number, lowerT: number): FaceFrame {
  const o = L.outer;
  switch (face) {
    case 'top': return { face, U: [1, 0, 0], V: [0, 1, 0], N: [0, 0, 1], plane: o.maxZ, thickness: upperT, uRange: [o.minX, o.maxX], vRange: [o.minY, o.maxY], uAxis: 'x', vAxis: 'y' };
    case 'bottom': return { face, U: [1, 0, 0], V: [0, 1, 0], N: [0, 0, -1], plane: o.minZ, thickness: lowerT, uRange: [o.minX, o.maxX], vRange: [o.minY, o.maxY], uAxis: 'x', vAxis: 'y' };
    case 'front': return { face, U: [1, 0, 0], V: [0, 0, 1], N: [0, -1, 0], plane: o.minY, thickness: wall, uRange: [o.minX, o.maxX], vRange: [o.minZ, o.maxZ], uAxis: 'x', vAxis: 'z' };
    case 'rear': return { face, U: [1, 0, 0], V: [0, 0, 1], N: [0, 1, 0], plane: o.maxY, thickness: wall, uRange: [o.minX, o.maxX], vRange: [o.minZ, o.maxZ], uAxis: 'x', vAxis: 'z' };
    case 'left': return { face, U: [0, 1, 0], V: [0, 0, 1], N: [-1, 0, 0], plane: o.minX, thickness: wall, uRange: [o.minY, o.maxY], vRange: [o.minZ, o.maxZ], uAxis: 'y', vAxis: 'z' };
    case 'right': return { face, U: [0, 1, 0], V: [0, 0, 1], N: [1, 0, 0], plane: o.maxX, thickness: wall, uRange: [o.minY, o.maxY], vRange: [o.minZ, o.maxZ], uAxis: 'y', vAxis: 'z' };
  }
}

/** Point on the outer face for face coordinates (cu, cv). */
export function facePoint(f: FaceFrame, cu: number, cv: number): [number, number, number] {
  const p: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < 3; i++) p[i] = f.U[i] * cu + f.V[i] * cv + Math.abs(f.N[i]) * f.plane;
  return p;
}

/** Orient a +Z extrusion (z∈[0,len]) so +Z points inward, starting `outside` mm outside the face. */
export function orient(m: MF, f: FaceFrame, cu: number, cv: number, outside: number): MF {
  const W: [number, number, number] = [-f.N[0], -f.N[1], -f.N[2]];
  const p = facePoint(f, cu, cv);
  const t = [p[0] + f.N[0] * outside, p[1] + f.N[1] * outside, p[2] + f.N[2] * outside];
  return m.transform([f.U[0], f.U[1], f.U[2], 0, f.V[0], f.V[1], f.V[2], 0, W[0], W[1], W[2], 0, t[0], t[1], t[2], 1]);
}

export function cutoutProfile(M: ManifoldAPI, c: Cutout): CS {
  const tol = Math.max(0, c.tolerance);
  const w = Math.max(0.1, c.width + 2 * tol), h = Math.max(0.1, c.height + 2 * tol);
  let cs: CS;
  switch (c.shape) {
    case 'circle': cs = M.CrossSection.circle(Math.max(0.05, c.diameter / 2 + tol), 64); break;
    case 'rect': cs = M.CrossSection.square([w, h], true); break;
    case 'roundrect': cs = roundedRect(M, 0, 0, w, h, Math.min(c.cornerRadius, Math.min(w, h) / 2 - 0.01)); break;
    case 'slot': cs = roundedRect(M, 0, 0, w, h, Math.min(w, h) / 2 - 0.001); break;
    case 'dshape': {
      const d = Math.max(0.1, c.diameter + 2 * tol);
      const flat = Math.min(Math.max(0.1, c.height + 2 * tol), d); // across-flat dimension
      cs = M.CrossSection.circle(d / 2, 64).intersect(M.CrossSection.square([d + 1, flat], false).translate([-(d + 1) / 2, -d / 2]));
      break;
    }
    case 'custom': {
      const pts = c.customPoints.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
      cs = pts.length >= 3 ? new M.CrossSection([pts]).offset(tol, 'Miter') : M.CrossSection.square([w, h], true);
      break;
    }
  }
  return c.rotation ? cs.rotate(c.rotation) : cs;
}

export function throughLength(depth: number, thickness: number): number {
  return depth > 0 ? depth : thickness + 0.6;
}

export function cutoutSolid(M: ManifoldAPI, c: Cutout, f: FaceFrame): MF {
  const len = throughLength(c.depth, f.thickness) + 0.5;
  return orient(cutoutProfile(M, c).extrude(len), f, c.cu, c.cv, 0.5);
}

export function cutoutArea(M: ManifoldAPI, c: Cutout): number {
  const cs = cutoutProfile(M, c);
  const a = cs.area();
  cs.delete();
  return a;
}

export function ventProfile(M: ManifoldAPI, v: Vent): CS {
  const holes: CS[] = [];
  const rows = Math.max(1, Math.min(60, Math.round(v.rows)));
  const cols = Math.max(1, Math.min(60, Math.round(v.cols)));
  const p = Math.max(v.pitch, v.holeSize + 0.4);
  const rowPitch = v.pattern === 'hex' ? p * Math.sqrt(3) / 2 : v.pattern === 'slot' ? Math.max(p, v.holeSize + 0.8) : p;
  const colPitch = v.pattern === 'slot' ? v.slotLength + Math.max(0.8, p - v.holeSize) : p;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let x = (c - (cols - 1) / 2) * colPitch;
      const y = (r - (rows - 1) / 2) * rowPitch;
      if (v.pattern === 'hex' && r % 2 === 1) x += colPitch / 2;
      let h: CS;
      switch (v.pattern) {
        case 'circle': h = M.CrossSection.circle(v.holeSize / 2, 24); break;
        case 'square': h = M.CrossSection.square([v.holeSize, v.holeSize], true); break;
        case 'hex': h = M.CrossSection.circle(v.holeSize / Math.sqrt(3), 6).rotate(30); break;
        case 'slot': h = roundedRect(M, 0, 0, v.slotLength, v.holeSize, v.holeSize / 2 - 0.001); break;
      }
      holes.push(h.translate([x, y]));
    }
  }
  let cs = M.CrossSection.union(holes);
  if (v.rotation) cs = cs.rotate(v.rotation);
  return cs;
}

export function ventSolid(M: ManifoldAPI, v: Vent, f: FaceFrame): { solid: MF; area: number; bounds: { min: [number, number]; max: [number, number] } } {
  const cs = ventProfile(M, v);
  const area = cs.area();
  const b = cs.bounds();
  const solid = orient(cs.extrude(f.thickness + 1.1), f, v.cu, v.cv, 0.5);
  return { solid, area, bounds: { min: [b.min[0] + v.cu, b.min[1] + v.cv], max: [b.max[0] + v.cu, b.max[1] + v.cv] } };
}

// ---------- Auto cutout suggestions ----------

export interface CutoutSuggestion {
  part: PartInstance;
  confidence: 'external' | 'uncertain';
  face: Face;
  edgeGap: number;
  cutout: Cutout;
  reason: string;
}

let k = 0;
export function newCutout(face: Face, cu: number, cv: number): Cutout {
  return { id: `cut-${Date.now().toString(36)}-${(k++).toString(36)}`, name: `開孔・${({ top: '頂面', bottom: '底面', front: '前面', rear: '後面', left: '左面', right: '右面' } as const)[face]}`, face, cu, cv, shape: 'roundrect', width: 6, height: 4, diameter: 6, rotation: 0, cornerRadius: 1, tolerance: 0.2, depth: 0, customPoints: [[-3, -2], [3, -2], [0, 3]], status: 'draft', linkedPlacementId: null, note: '', locked: false };
}

/** Recommend wall cutouts for connectors that look external and sit near the assembly edge. */
export function suggestCutouts(parts: PartInstance[], boardRect: { minX: number; maxX: number; minY: number; maxY: number }, edgeThreshold = 3): CutoutSuggestion[] {
  const out: CutoutSuggestion[] = [];
  for (const p of parts) {
    const conf = externalConfidence(p);
    if (conf === 'internal') continue;
    const gaps: [Face, number][] = [
      ['left', p.aabb.minX - boardRect.minX], ['right', boardRect.maxX - p.aabb.maxX],
      ['front', p.aabb.minY - boardRect.minY], ['rear', boardRect.maxY - p.aabb.maxY],
    ];
    gaps.sort((a, b) => a[1] - b[1]);
    // external connectors: STRATUM rotation = opening direction; uncertain ones: nearest edge
    const rf = conf === 'external' ? openingFaceFromRotation(p) : null;
    const [face, gap] = rf ? (gaps.find((g) => g[0] === rf) as [Face, number]) : gaps[0];
    if (gap > edgeThreshold) continue;
    const alongX = face === 'front' || face === 'rear';
    const uMin = alongX ? p.aabb.minX : p.aabb.minY, uMax = alongX ? p.aabb.maxX : p.aabb.maxY;
    const threaded = p.connector === 'SMA' || p.connector === 'RP-SMA';
    const cu = threaded ? (alongX ? p.cx : p.cy) : (uMin + uMax) / 2, cv = (p.z0 + p.z1) / 2;
    const w = uMax - uMin, h = p.z1 - p.z0;
    const c = newCutout(face, round(cu), round(cv));
    c.name = `開孔・${p.def.name}`;
    c.linkedPlacementId = p.placementId;
    c.status = 'draft';
    if (threaded) {
      // hole centred on the threaded barrel (SMA 1/4"-36 ≈ Ø6.35 — tentative, confirm with datasheet)
      c.shape = 'circle';
      c.diameter = SMA_THREAD_D;
    } else if (isRoundConnector(p.connector)) {
      c.shape = 'circle';
      // circle circumscribing the rectangular JSON envelope (+0.1 mm each side)
      c.diameter = Math.ceil(Math.hypot(w + 0.2, h + 0.2) * 20) / 20;
    } else {
      c.shape = 'roundrect';
      c.width = round(w);
      c.height = round(h);
      c.cornerRadius = Math.min(1, Math.min(w, h) / 4);
    }
    c.note = threaded ? '螺紋接頭開孔：以 SMA 標準螺紋 1/4"-36（Ø6.35）與封裝中心高度推算，接頭會伸出外殼（伸出長度可在連接器屬性中設定）。請對照 datasheet 確認螺紋規格、軸心高度與面板厚度限制後再標記為已確認。' : '僅依 JSON 封裝包絡推算。來源資料沒有對接面尺寸、外伸長度、開孔中心高度與螺牙資訊，請對照連接器 datasheet 後再確認。';
    out.push({ part: p, confidence: conf, face, edgeGap: round(gap), cutout: c, reason: `${p.connector ?? '連接器'}${rf ? `（依旋轉 ${p.src.rotation}° 判斷開口方向）` : ''}距離板邊 ${round(gap)} mm` });
  }
  return out;
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;
