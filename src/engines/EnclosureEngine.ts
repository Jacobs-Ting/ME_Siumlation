import type { ProductState, EnclosureParams, Heatsink, NormalizedPcb, PartInstance, PcbAssemblyConfig, Rect2 } from '../models/types';
import { unionRect } from '../adapters/CoordinateAdapter';
import { placeHeatsink, type HeatsinkPlacement } from './HeatsinkEngine';
import { productLayout, type ProductLayoutInfo } from './ProductEngine';

export const DEFAULT_ENCLOSURE: EnclosureParams = {
  mode: 'auto',
  wall: 2,
  upperT: 2,
  lowerT: 2,
  clearLeft: 2,
  clearRight: 2,
  clearFront: 2,
  clearRear: 2,
  clearTop: 3,
  clearBottom: 4,
  cornerRadius: 3,
  assemblyGap: 0.3,
  splitZ: 0,
  lipEnabled: true,
  lipHeight: 2,
  manualL: 88,
  manualW: 88,
  manualH: 24,
  materialCategory: 'plastic',
  material: 'PETG',
  color: '',
  hairline: false,
  hairlineDir: 'h',
  hairlineStrength: 0.6,
  visible: { upper: true, lower: true },
};

export interface Box3 { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }

/** World-frame model of all PCB assemblies (v1 UI: one board; data path supports many). */
export interface AssemblyModel {
  boards: { cfg: PcbAssemblyConfig; pcb: NormalizedPcb; rect: Rect2; z0: number; z1: number }[];
  parts: PartInstance[];
  /** through-board cut-outs (not parts) */
  boardCutouts: PartInstance[];
  heatsinks: HeatsinkPlacement[];
  boardThickness: number;
  topEnvelope: number;     // above PCB top face
  bottomEnvelope: number;  // below PCB bottom face
  topEnvelopeSource: string;
  bottomEnvelopeSource: string;
  rect: Rect2;             // XY assembly bounding box
  rectExceedsBoard: boolean;
}

export function translatePart(p: PartInstance, dx: number, dy: number, dz: number): PartInstance {
  if (!dx && !dy && !dz) return p;
  return { ...p, cx: p.cx + dx, cy: p.cy + dy, z0: p.z0 + dz, z1: p.z1 + dz, aabb: { minX: p.aabb.minX + dx, maxX: p.aabb.maxX + dx, minY: p.aabb.minY + dy, maxY: p.aabb.maxY + dy } };
}

/**
 * A PCB as placed in the assembly: rotated about Z by a multiple of 90° (cfg.rotation[2], CCW in the
 * world top view) and moved so the rotated board's lower-left corner sits at cfg.position. Every
 * coordinate in the result (parts, holes, cut-outs, zones) is world; the outline stays relative to
 * the board's own lower-left corner, as before.
 */
export function placedPcb(pcb: NormalizedPcb, cfg: PcbAssemblyConfig): { pcb: NormalizedPcb; rect: Rect2 } {
  const [dx, dy, dz] = cfg.position;
  const rot = (((Math.round((cfg.rotation?.[2] ?? 0) / 90) * 90) % 360) + 360) % 360;
  const W = pcb.board.width, H = pcb.board.height;
  const rp = (x: number, y: number): [number, number] => (rot === 0 ? [x, y] : rot === 90 ? [-y, x] : rot === 180 ? [-x, -y] : [y, -x]);
  const cs = [[0, 0], [W, 0], [0, H], [W, H]].map(([x, y]) => rp(x, y));
  const mx = Math.min(...cs.map((c) => c[0])), my = Math.min(...cs.map((c) => c[1]));
  const T = (x: number, y: number): [number, number] => { const [a, b] = rp(x, y); return [a - mx + dx, b - my + dy]; };
  const L = (x: number, y: number): [number, number] => { const [a, b] = rp(x, y); return [a - mx, b - my]; };
  const R = (r: Rect2): Rect2 => { const a = T(r.minX, r.minY), b = T(r.maxX, r.maxY); return { minX: Math.min(a[0], b[0]), maxX: Math.max(a[0], b[0]), minY: Math.min(a[1], b[1]), maxY: Math.max(a[1], b[1]) }; };
  const P = (p: PartInstance): PartInstance => {
    if (!rot && !dx && !dy && !dz) return p;
    const [cx, cy] = T(p.cx, p.cy);
    return { ...p, cx, cy, aabb: R(p.aabb), angleDeg: p.angleDeg + rot, z0: p.z0 + dz, z1: p.z1 + dz,
      // STRATUM rotation is clockwise in the top view; a CCW board turn lowers it
      src: rot ? { ...p.src, rotation: (((p.src.rotation - rot) % 360) + 360) % 360 } : p.src };
  };
  const ol = pcb.board.outline;
  const outline = !ol || !rot ? ol : ol.kind === 'circle' ? (() => { const [cx, cy] = L(ol.cx, ol.cy); return { ...ol, cx, cy }; })() : ol.kind === 'polygon' ? { kind: 'polygon' as const, pts: ol.pts.map(([x, y]) => L(x, y)) } : ol;
  const W2 = rot % 180 ? H : W, H2 = rot % 180 ? W : H;
  return {
    rect: { minX: dx, maxX: dx + W2, minY: dy, maxY: dy + H2 },
    pcb: {
      ...pcb,
      board: { ...pcb.board, width: W2, height: H2, outline },
      parts: pcb.parts.map(P),
      boardCutouts: (pcb.boardCutouts ?? []).map(P),
      holes: pcb.holes.map((h) => { const [cx, cy] = T(h.cx, h.cy); return { ...h, cx, cy }; }),
      zones: pcb.zones.map((z) => ({ ...z, rect: R(z.rect) })),
    },
  };
}

export function buildAssemblyModel(entries: { cfg: PcbAssemblyConfig; pcb: NormalizedPcb }[], heatsinks: Heatsink[]): AssemblyModel {
  const boards: AssemblyModel['boards'] = [];
  const parts: PartInstance[] = [];
  const boardCutouts: PartInstance[] = [];
  let rect: Rect2 | null = null;
  let boardRect: Rect2 | null = null;
  let t = 0;
  for (const { cfg, pcb: raw } of entries) {
    const { pcb, rect: r } = placedPcb(raw, cfg);
    const dz = cfg.position[2];
    boards.push({ cfg, pcb, rect: r, z0: dz, z1: dz + pcb.board.thickness });
    t = Math.max(t, pcb.board.thickness);
    rect = unionRect(rect, r);
    boardRect = unionRect(boardRect, r);
    boardCutouts.push(...(pcb.boardCutouts ?? []));
    for (const q of pcb.parts) {
      parts.push(q);
      rect = unionRect(rect, q.aabb);
    }
  }
  const hsPlaced: HeatsinkPlacement[] = [];
  for (const hs of heatsinks) {
    if (!hs.enabled) continue;
    const part = parts.find((p) => p.placementId === hs.placementId);
    if (!part) continue;
    const hp = placeHeatsink(hs, part);
    hsPlaced.push(hp);
    rect = unionRect(rect, hp.aabb);
  }
  let top = 0, bot = 0, topSrc = '—', botSrc = '—';
  for (const p of parts) {
    const up = p.z1 - t;
    const down = -p.z0;
    if (p.side === 'top' && up > top + 1e-9) { top = up; topSrc = p.def.name; }
    if (p.side === 'bottom' && down > bot + 1e-9) { bot = down; botSrc = p.def.name; }
  }
  for (const h of hsPlaced) {
    if (h.z1 - t > top + 1e-9) { top = h.z1 - t; topSrc = h.hs.name; }
    if (-h.z0 > bot + 1e-9) { bot = -h.z0; botSrc = h.hs.name; }
  }
  const R = rect ?? { minX: 0, maxX: 0, minY: 0, maxY: 0 };
  const B = boardRect ?? R;
  const exceeds = R.minX < B.minX - 1e-6 || R.maxX > B.maxX + 1e-6 || R.minY < B.minY - 1e-6 || R.maxY > B.maxY + 1e-6;
  return { boards, parts, boardCutouts, heatsinks: hsPlaced, boardThickness: t, topEnvelope: round(top), bottomEnvelope: round(bot), topEnvelopeSource: topSrc, bottomEnvelopeSource: botSrc, rect: R, rectExceedsBoard: exceeds };
}

export interface EnclosureLayout {
  outer: Box3;
  inner: Box3;
  splitZ: number;
  outerRadius: number;
  innerRadius: number;
  length: number;
  width: number;
  height: number;
  /** distance from lower inner floor to PCB bottom = auto standoff height */
  standoffHeight: number;
  lipActive: boolean;
  warnings: string[];
  /** set when a product template (phone / watch / TWS) shapes the enclosure */
  product?: ProductLayoutInfo;
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

export function computeLayout(a: AssemblyModel, p: EnclosureParams, product?: ProductState): EnclosureLayout {
  const base = computeBoxLayout(a, p);
  return productLayout(a, p, product, base) ?? base;
}

function computeBoxLayout(a: AssemblyModel, p: EnclosureParams): EnclosureLayout {
  const warnings: string[] = [];
  const t = a.boardThickness;
  const innerBottom = -(a.bottomEnvelope + p.clearBottom);
  let outer: Box3, inner: Box3;
  if (p.mode === 'auto') {
    inner = {
      minX: a.rect.minX - p.clearLeft, maxX: a.rect.maxX + p.clearRight,
      minY: a.rect.minY - p.clearFront, maxY: a.rect.maxY + p.clearRear,
      minZ: innerBottom, maxZ: t + a.topEnvelope + p.clearTop,
    };
    outer = { minX: inner.minX - p.wall, maxX: inner.maxX + p.wall, minY: inner.minY - p.wall, maxY: inner.maxY + p.wall, minZ: inner.minZ - p.lowerT, maxZ: inner.maxZ + p.upperT };
  } else {
    const cx = (a.rect.minX + a.rect.maxX) / 2, cy = (a.rect.minY + a.rect.maxY) / 2;
    const minZ = innerBottom - p.lowerT;
    outer = { minX: cx - p.manualL / 2, maxX: cx + p.manualL / 2, minY: cy - p.manualW / 2, maxY: cy + p.manualW / 2, minZ, maxZ: minZ + p.manualH };
    inner = { minX: outer.minX + p.wall, maxX: outer.maxX - p.wall, minY: outer.minY + p.wall, maxY: outer.maxY - p.wall, minZ: innerBottom, maxZ: outer.maxZ - p.upperT };
    if (inner.maxZ <= inner.minZ || inner.maxX <= inner.minX || inner.maxY <= inner.minY) warnings.push('手動尺寸過小，沒有內部空間');
  }
  for (const k of Object.keys(outer) as (keyof Box3)[]) { outer[k] = round(outer[k]); inner[k] = round(inner[k]); }
  const L = round(outer.maxX - outer.minX), W = round(outer.maxY - outer.minY), H = round(outer.maxZ - outer.minZ);
  const ro = Math.max(0, Math.min(p.cornerRadius, L / 2 - 0.01, W / 2 - 0.01));
  const ri = Math.max(0, ro - p.wall);
  let splitZ = p.splitZ;
  const lo = inner.minZ + 0.5, hi = inner.maxZ - 0.5;
  if (splitZ < lo || splitZ > hi) { splitZ = Math.min(Math.max(splitZ, lo), hi); warnings.push(`分割面已限制在 Z=${splitZ.toFixed(2)} mm`); }
  let lipActive = p.lipEnabled;
  if (lipActive && p.wall < 1.6) { lipActive = false; warnings.push('止口已停用：側壁厚度 < 1.6 mm'); }
  if (lipActive && splitZ + p.lipHeight > inner.maxZ - 0.2) { lipActive = false; warnings.push('止口已停用：分割面上方高度不足'); }
  return { outer, inner, splitZ, outerRadius: ro, innerRadius: ri, length: L, width: W, height: H, standoffHeight: round(-innerBottom), lipActive, warnings };
}
