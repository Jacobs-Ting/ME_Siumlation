import type { KeepOutKind, KeepOutSettings, MountingHole, PartInstance, SourceZone } from '../models/types';
import { SCREWS } from '../libraries/ScrewLibrary';
import type { ScrewSize } from '../models/types';

export type KOShape =
  | { kind: 'obb'; cx: number; cy: number; l: number; w: number; angleDeg: number }
  | { kind: 'cyl'; cx: number; cy: number; r: number };

export interface KeepOutVolume {
  id: string;
  name: string;
  kind: KeepOutKind;
  origin: 'component-same' | 'component-opposite' | 'source-zone' | 'custom' | 'screw';
  ownerId: string | null;
  shape: KOShape;
  z0: number;
  z1: number;
  tentativeZ: boolean;
  note: string;
}

function marginOf(v: number | boolean | null, fallback: number | null): number | null {
  if (v === true) return fallback ?? 0;
  if (typeof v === 'number' && v > 0) return v;
  return null;
}

export function buildKeepOuts(parts: PartInstance[], holes: MountingHole[], zones: SourceZone[], s: KeepOutSettings, t: number): KeepOutVolume[] {
  const out: KeepOutVolume[] = [];
  for (const p of parts) {
    const same = marginOf(p.def.keepOutSame, p.def.keepOutMargin);
    const opp = marginOf(p.def.keepOutOpposite, p.def.keepOutMargin);
    const kind: KeepOutKind = p.def.category.toLowerCase() === 'rf' ? 'antenna' : 'general';
    if (same !== null) {
      const z0 = p.side === 'top' ? t : p.z0 - s.tentativeZ;
      const z1 = p.side === 'top' ? p.z1 + s.tentativeZ : 0;
      out.push({ id: `ko-s-${p.placementId}`, name: `同面淨空・${p.def.name}`, kind, origin: 'component-same', ownerId: p.placementId, shape: { kind: 'obb', cx: p.cx, cy: p.cy, l: p.bodyL + 2 * same, w: p.bodyW + 2 * same, angleDeg: p.angleDeg }, z0, z1, tentativeZ: true, note: `邊界 ${same} mm（取自 keepOutSame／keepOutMargin，欄位解讀為假設）；Z 方向延伸超出元件 ${s.tentativeZ} mm，為暫定值` });
    }
    if (opp !== null) {
      const z0 = p.side === 'top' ? -s.tentativeZ : t;
      const z1 = p.side === 'top' ? 0 : t + s.tentativeZ;
      out.push({ id: `ko-o-${p.placementId}`, name: `對側淨空・${p.def.name}`, kind, origin: 'component-opposite', ownerId: p.placementId, shape: { kind: 'obb', cx: p.cx, cy: p.cy, l: p.bodyL + 2 * opp, w: p.bodyW + 2 * opp, angleDeg: p.angleDeg }, z0, z1, tentativeZ: true, note: `對側，Z 高度暫定 ${s.tentativeZ} mm` });
    }
  }
  for (const z of zones) {
    const h = z.zHeight ?? s.tentativeZ;
    const tent = z.zHeight === null;
    const sides: ('top' | 'bottom')[] = z.side === 'both' ? ['top', 'bottom'] : [z.side];
    for (const sd of sides) {
      out.push({ id: `ko-z-${z.id}-${sd}`, name: `${z.name}（${sd === 'top' ? '正面' : '背面'}）`, kind: z.kind, origin: 'source-zone', ownerId: null, shape: { kind: 'obb', cx: (z.rect.minX + z.rect.maxX) / 2, cy: (z.rect.minY + z.rect.maxY) / 2, l: z.rect.maxX - z.rect.minX, w: z.rect.maxY - z.rect.minY, angleDeg: 0 }, z0: sd === 'top' ? t : -h, z1: sd === 'top' ? t + h : 0, tentativeZ: tent, note: tent ? `來源區域沒有 Z 高度，暫定 ${h} mm` : '' });
    }
  }
  for (const hl of holes) {
    const lib = SCREWS[hl.screwSize as ScrewSize] ?? SCREWS.M2;
    out.push({ id: `ko-scr-${hl.id}`, name: `螺絲頭淨空・${hl.name}`, kind: 'screw', origin: 'screw', ownerId: hl.id, shape: { kind: 'cyl', cx: hl.cx, cy: hl.cy, r: lib.headD / 2 + 0.5 }, z0: t, z1: t + lib.headH + 0.5, tentativeZ: false, note: `${hl.screwSize} 圓頭螺絲包絡（典型值）+ 0.5 mm 工具間隙` });
  }
  for (const c of s.custom) {
    out.push({ id: c.id, name: c.name, kind: c.kind, origin: 'custom', ownerId: null, shape: { kind: 'obb', cx: (c.rect.minX + c.rect.maxX) / 2, cy: (c.rect.minY + c.rect.maxY) / 2, l: c.rect.maxX - c.rect.minX, w: c.rect.maxY - c.rect.minY, angleDeg: 0 }, z0: c.z0, z1: c.z1, tentativeZ: false, note: '使用者自訂' });
  }
  return out;
}

export const KO_COLORS: Record<KeepOutKind, string> = {
  general: '#f5d142', thermal: '#ff9933', connector: '#b46cff', antenna: '#4aa8ff', screw: '#f5d142', custom: '#f5d142',
};
