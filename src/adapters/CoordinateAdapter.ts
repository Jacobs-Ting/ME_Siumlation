import type { CoordinateConvention, Rect2, Side } from '../models/types';

export const DEFAULT_CONVENTION: CoordinateConvention = {
  originCorner: 'top-left',
  anchor: 'bbox-corner',
  rotationDir: 'cw',
  rotationPivot: 'center',
  sizeSource: 'component',
  bottomMirror: 'none',
  confirmed: false,
};

export const CONVENTION_NOTE =
  '預設慣例（依 STRATUM 實際顯示比對推得）：來源原點 = 板子左上角、Y 向下；' +
  'placement x/y = 旋轉後外框的左上角（90°／270° 時長寬互換）；順時針旋轉；' +
  '背面元件與正面共用俯視 XY 座標（不鏡射）。';

/** The pre-2026-11-28 default, used to migrate projects that never changed it. */
export const LEGACY_DEFAULT_CONVENTION = { originCorner: 'top-left', anchor: 'corner', rotationDir: 'cw', rotationPivot: 'center', sizeSource: 'component', bottomMirror: 'none' } as const;

export interface PlacedFrame { cx: number; cy: number; angleDeg: number }

function rot(px: number, py: number, deg: number): [number, number] {
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return [px * c - py * s, px * s + py * c];
}

/**
 * Convert a source placement into a world-frame center + CCW rotation.
 * boxW/boxH: the source box size the anchor refers to (usually placement width/height).
 */
export function placeInWorld(
  x: number, y: number, rotation: number, boxW: number, boxH: number, side: Side,
  boardW: number, boardH: number, conv: CoordinateConvention,
): PlacedFrame {
  const toWorld = (sx: number, sy: number): [number, number] => [sx, conv.originCorner === 'top-left' ? boardH - sy : sy];
  // source-frame unrotated center
  let scx: number, scy: number;
  if (conv.anchor === 'bbox-corner') {
    // STRATUM: (x, y) is the top-left of the axis-aligned box of the rotated footprint
    const a = (rotation * Math.PI) / 180;
    const c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const bw = boxW * c + boxH * s, bh = boxW * s + boxH * c;
    scx = x + bw / 2; scy = y + bh / 2;
  } else if (conv.anchor === 'corner') { scx = x + boxW / 2; scy = y + boxH / 2; }
  else { scx = x; scy = y; }
  let [cx, cy] = toWorld(scx, scy);
  const angleDeg = conv.rotationDir === 'cw' ? -rotation : rotation;
  if (conv.rotationPivot === 'anchor' && conv.anchor === 'corner' && rotation % 360 !== 0) {
    const [px, py] = toWorld(x, y);
    const [dx, dy] = rot(cx - px, cy - py, angleDeg);
    cx = px + dx;
    cy = py + dy;
  }
  let a = angleDeg;
  if (side === 'bottom' && conv.bottomMirror === 'mirror-x') {
    cx = boardW - cx;
    a = -a;
  }
  return { cx, cy, angleDeg: normAngle(a) };
}

export function normAngle(a: number): number {
  let r = a % 360;
  if (r < 0) r += 360;
  return Math.abs(r - 360) < 1e-9 ? 0 : r;
}

export function rectCorners(cx: number, cy: number, l: number, w: number, angleDeg: number): [number, number][] {
  const hl = l / 2, hw = w / 2;
  const pts: [number, number][] = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]];
  return pts.map(([px, py]) => {
    const [rx, ry] = rot(px, py, angleDeg);
    return [cx + rx, cy + ry];
  });
}

export function rotatedAabb(cx: number, cy: number, l: number, w: number, angleDeg: number): Rect2 {
  const c = rectCorners(cx, cy, l, w, angleDeg);
  const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return { minX: r(Math.min(...xs)), maxX: r(Math.max(...xs)), minY: r(Math.min(...ys)), maxY: r(Math.max(...ys)) };
}

export function unionRect(a: Rect2 | null, b: Rect2): Rect2 {
  if (!a) return { ...b };
  return { minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY) };
}
