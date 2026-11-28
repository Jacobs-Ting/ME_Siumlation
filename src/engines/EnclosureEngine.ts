import type { EnclosureParams, Heatsink, NormalizedPcb, PartInstance, PcbAssemblyConfig, Rect2 } from '../models/types';
import { unionRect } from '../adapters/CoordinateAdapter';
import { placeHeatsink, type HeatsinkPlacement } from './HeatsinkEngine';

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

export function buildAssemblyModel(entries: { cfg: PcbAssemblyConfig; pcb: NormalizedPcb }[], heatsinks: Heatsink[]): AssemblyModel {
  const boards: AssemblyModel['boards'] = [];
  const parts: PartInstance[] = [];
  let rect: Rect2 | null = null;
  let boardRect: Rect2 | null = null;
  let t = 0;
  for (const { cfg, pcb } of entries) {
    const [dx, dy, dz] = cfg.position;
    const r = { minX: dx, maxX: dx + pcb.board.width, minY: dy, maxY: dy + pcb.board.height };
    boards.push({ cfg, pcb, rect: r, z0: dz, z1: dz + pcb.board.thickness });
    t = Math.max(t, pcb.board.thickness);
    rect = unionRect(rect, r);
    boardRect = unionRect(boardRect, r);
    for (const p of pcb.parts) {
      const q = translatePart(p, dx, dy, dz);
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
  return { boards, parts, heatsinks: hsPlaced, boardThickness: t, topEnvelope: round(top), bottomEnvelope: round(bot), topEnvelopeSource: topSrc, bottomEnvelopeSource: botSrc, rect: R, rectExceedsBoard: exceeds };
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
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

export function computeLayout(a: AssemblyModel, p: EnclosureParams): EnclosureLayout {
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
