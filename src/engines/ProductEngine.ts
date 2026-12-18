// Product templates. The generic enclosure is an axis-aligned rounded box; product templates
// reshape that box (phone: display-driven footprint + battery bay; watch: round / square case;
// TWS: pill-shaped bud or stadium case) and add template-only geometry (antenna breaks, camera bump,
// lens / display / sensor windows, lugs, ear nozzle). Everything is regenerated on every build from
// the product parameters, so edits stay live. Values marked "typical" are assumptions shown in the UI.
import type { EnclosureParams, PartInstance, PhoneParams, ProductState, ProductType, SideFace4, TwsParams, WatchParams } from '../models/types';
import type { AssemblyModel, Box3, EnclosureLayout } from './EnclosureEngine';
import { cylinderZ, prism, rectCS, type ManifoldAPI, type MF } from './GeometryEngine';
import { faceFrame, orient } from './CutoutEngine';

export const DEFAULT_PHONE: PhoneParams = {
  displayAuto: true, displayInch: 6.1, aspect: 19.5 / 9, bezel: 1.2, displayModuleT: 1.3, frameMaterial: 'aluminum',
  back: { material: 'glass', color: '' },
  battery: { enabled: true, auto: true, l: 60, w: 55, h: 4.5, place: 'auto' },
  features: { antennaBreaks: true, cameraBump: true, frontCamera: true, sideKeys: true, bottomPorts: true, simTray: true, pogoExposed: false, receiverGrille: true },
  grille: { holeD: 0.8, pitch: 1.6, count: 3 },
  breakWidth: 1.2, breakOffset: 8, bumpH: 1.6, bumpMargin: 2.5,
  cameraFacing: {}, antennaContacts: [], exposedPogo: [], breaks: [],
};
export const DEFAULT_WATCH: WatchParams = { shape: 'round', displaySize: 0, displayModuleT: 1.2, lugs: true, lugWidth: 22, sensorWindow: true, sensorD: 12, sensorPart: null, crown: true, bezelDrop: 1.2 };
export const DEFAULT_TWS: TwsParams = { nozzle: true, nozzleD: 5.2, nozzleL: 6, nozzleTilt: 30, lidRatio: 0.68, hinge: true };

export function defaultProduct(): ProductState {
  return { type: 'box', confirmed: false, detected: null, phone: structuredClone(DEFAULT_PHONE), watch: { ...DEFAULT_WATCH }, tws: { ...DEFAULT_TWS } };
}

/** Enclosure parameters a template starts from (material choices are set separately). */
export function templateEnclosure(type: ProductType, base: EnclosureParams, ph?: PhoneParams): Partial<EnclosureParams> {
  switch (type) {
    case 'phone': return { mode: 'auto', wall: ph?.frameMaterial === 'plastic' ? 1.5 : 1.2, upperT: 0.7, lowerT: 0.8, clearLeft: 0.6, clearRight: 0.6, clearFront: 0.6, clearRear: 0.6, clearTop: 0.3, clearBottom: 0.3, cornerRadius: 9, lipEnabled: false };
    case 'watch': return { mode: 'auto', wall: 1.6, upperT: 1.2, lowerT: 1.2, clearLeft: 0.6, clearRight: 0.6, clearFront: 0.6, clearRear: 0.6, clearTop: 0.4, clearBottom: 0.4, cornerRadius: 8, lipEnabled: true, lipHeight: 1.2 };
    case 'tws-bud': return { mode: 'auto', wall: 1.0, upperT: 1.0, lowerT: 1.0, clearLeft: 0.5, clearRight: 0.5, clearFront: 0.5, clearRear: 0.5, clearTop: 0.5, clearBottom: 0.5, cornerRadius: 0, lipEnabled: false };
    case 'tws-case': return { mode: 'auto', wall: 1.5, upperT: 1.5, lowerT: 1.5, clearLeft: 1, clearRight: 1, clearFront: 1, clearRear: 1, clearTop: 6, clearBottom: 1, cornerRadius: 0, lipEnabled: true, lipHeight: 1.5 };
    default: return { mode: base.mode, wall: 2, upperT: 2, lowerT: 2, clearLeft: 2, clearRight: 2, clearFront: 2, clearRear: 2, clearTop: 3, clearBottom: 4, cornerRadius: 3, lipEnabled: true, lipHeight: 2, splitZ: 0 };
  }
}

export function displayDims(inch: number, aspect: number) {
  const d = Math.max(0.5, inch) * 25.4;
  const short = d / Math.sqrt(1 + aspect * aspect);
  return { long: short * aspect, short };
}

export interface ProductLayoutInfo {
  type: ProductType;
  longAxis: 'x' | 'y';
  /** +1: product "top" (cameras / earpiece) towards +long axis */
  topSign: 1 | -1;
  battery: Box3 | null;
  /** battery FPC from the battery to the board's battery connector */
  fpc: { pts: [number, number, number][]; width: number; length: number; connector: string; connectorId: string } | null;
  /** phone: FPC between the main board and a sub-board (USB 小板) */
  subFpc?: FpcRoute | null;
  /** phone: display active area; watch: display window */
  display: (Box3 & { round: boolean }) | null;
  floor: number;
  center: [number, number];
  notes: string[];
}

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;
const box = (minX: number, maxX: number, minY: number, maxY: number, minZ: number, maxZ: number): Box3 => ({ minX: r6(minX), maxX: r6(maxX), minY: r6(minY), maxY: r6(maxY), minZ: r6(minZ), maxZ: r6(maxZ) });

const camParts = (a: AssemblyModel) => [...a.parts, ...(a.boardCutouts ?? []).filter((c) => !c.throughOf)];
export function rearCameras(a: AssemblyModel, ph: PhoneParams) { return camParts(a).filter((p) => ph.cameraFacing[p.placementId] === 'rear'); }
export function frontCameras(a: AssemblyModel, ph: PhoneParams) { return camParts(a).filter((p) => ph.cameraFacing[p.placementId] === 'front'); }

/** Bounding box of the main board(s) and their parts (sub-boards such as a USB 小板 excluded). */
export function mainRect(a: AssemblyModel) {
  const mains = a.boards.filter((b) => b.cfg.role !== 'sub');
  if (!mains.length || mains.length === a.boards.length) return a.rect;
  const inside = (p: PartInstance) => mains.some((b) => p.cx >= b.rect.minX && p.cx <= b.rect.maxX && p.cy >= b.rect.minY && p.cy <= b.rect.maxY);
  const rs = [...mains.map((b) => b.rect), ...a.parts.filter(inside).map((p) => p.aabb)];
  return { minX: Math.min(...rs.map((r) => r.minX)), maxX: Math.max(...rs.map((r) => r.maxX)), minY: Math.min(...rs.map((r) => r.minY)), maxY: Math.max(...rs.map((r) => r.maxY)) };
}
export function subBoards(a: AssemblyModel) { return a.boards.filter((b) => b.cfg.role === 'sub'); }
export const onBoard = (p: PartInstance, b: { rect: { minX: number; maxX: number; minY: number; maxY: number } }) => p.cx >= b.rect.minX && p.cx <= b.rect.maxX && p.cy >= b.rect.minY && p.cy <= b.rect.maxY;

export function phoneOrientation(a: AssemblyModel, ph: PhoneParams): { ax: 'x' | 'y'; top: 1 | -1 } {
  const R = mainRect(a), lx = R.maxX - R.minX, ly = R.maxY - R.minY;
  const ax: 'x' | 'y' = lx >= ly ? 'x' : 'y';
  const c = ax === 'x' ? (R.minX + R.maxX) / 2 : (R.minY + R.maxY) / 2;
  const coord = (p: PartInstance) => (ax === 'x' ? p.cx : p.cy);
  const cams = rearCameras(a, ph);
  if (cams.length) { const m = cams.reduce((s, p) => s + coord(p), 0) / cams.length; return { ax, top: m >= c ? 1 : -1 }; }
  const usb = a.parts.find((p) => p.connector === 'USB-C' || p.connector === 'Micro-USB');
  if (usb) return { ax, top: coord(usb) <= c ? 1 : -1 };
  return { ax, top: 1 };
}

export interface BatteryPlan { mode: 'end' | 'side'; side: 1 | -1; l: number; w: number; h: number; reason: string }

/**
 * Where the battery goes. "end": beyond the board end opposite the cameras (classic main board on top).
 * "side": next to the board, when that far board end already carries edge features (USB, antenna
 * contacts) — i.e. the board runs the full length of the phone.
 */
export function batteryPlan(a: AssemblyModel, ph: PhoneParams, axIn?: 'x' | 'y', topIn?: 1 | -1): BatteryPlan {
  const { ax, top } = axIn && topIn ? { ax: axIn, top: topIn } : phoneOrientation(a, ph);
  const R = mainRect(a);
  const [l0, l1, s0, s1] = ax === 'x' ? [R.minX, R.maxX, R.minY, R.maxY] : [R.minY, R.maxY, R.minX, R.maxX];
  const lc = (p: PartInstance) => (ax === 'x' ? [p.aabb.minX, p.aabb.maxX] : [p.aabb.minY, p.aabb.maxY]);
  const sc = (p: PartInstance) => (ax === 'x' ? [p.aabb.minY, p.aabb.maxY] : [p.aabb.minX, p.aabb.maxX]);
  const farEnd = top > 0 ? l0 : l1;
  const edgeIds = new Set(ph.antennaContacts);
  const atFarEnd = a.parts.filter((p) => (p.connector === 'USB-C' || p.connector === 'Micro-USB' || p.connector === 'USB-A' || edgeIds.has(p.placementId))
    && (top > 0 ? lc(p)[0] - farEnd < 8 : farEnd - lc(p)[1] < 8));
  const dd = displayDims(ph.displayInch, ph.aspect);
  const room = Math.round(dd.long - (l1 - l0) - 4);
  const mode: 'end' | 'side' = ph.battery.place === 'auto' ? (ph.displayAuto || room >= 25 ? 'end' : 'side') : ph.battery.place;
  // board side with fewer edge-hugging parts gets the battery
  const near = (sgn: 1 | -1) => a.parts.filter((p) => (sgn > 0 ? s1 - sc(p)[1] < 5 : sc(p)[0] - s0 < 5)).length;
  const side: 1 | -1 = near(1) < near(-1) ? 1 : -1;
  const d = displayDims(ph.displayInch, ph.aspect);
  const long = l1 - l0, short = s1 - s0;
  let l: number, w: number;
  if (ph.displayAuto) {
    // body follows the PCB: battery as wide as the board; length so the body keeps a phone-like
    // proportion (~2.1 : 1), never shorter than 30 mm
    l = Math.max(30, Math.round(2.1 * Math.max(short, 40) - long - 1.5));
    w = mode === 'end' ? Math.max(20, Math.round(short)) : Math.max(20, Math.round(short * 0.6));
  } else if (mode === 'end') {
    l = Math.max(25, Math.round(d.long - long - 4));
    w = Math.max(20, Math.min(Math.round(d.short - 6), Math.round(Math.max(short, d.short - 10))));
  } else {
    l = Math.max(30, Math.round(Math.min(long * 0.85, d.long - 12)));
    w = Math.max(20, Math.round(d.short + 2 * ph.bezel - 2 * 1.2 - 2 * 0.6 - short - 1.5));
  }
  if (!ph.battery.auto) { l = ph.battery.l; w = ph.battery.w; }
  const reason = ph.displayAuto ? `機身依 PCB＋電池決定；電池放在電路板${mode === 'end' ? '下方（遠離相機的一端）' : '旁邊'}` : mode === 'side' ? (ph.battery.place === 'auto' ? `螢幕下方只剩 ${room} mm，電池改放在板子旁邊` : '電池放在板子旁邊') : `電池放在電路板下方（遠離相機的一端${atFarEnd.length ? `；注意該端有 ${atFarEnd.map((p) => p.def.name).slice(0, 3).join('、')}，會被電池擋住` : ''}）`;
  return { mode, side, l, w, h: ph.battery.h, reason };
}

/**
 * Battery FPC: leaves the battery on the edge facing its connector, runs flat along the long axis
 * and lands on the connector (from below for a bottom-side connector). Polyline in world mm.
 */
export function batteryFpc(a: AssemblyModel, b: Box3, ax: 'x' | 'y') {
  const conns = a.parts.filter((p) => /BATT|電池|\bBAT\b/i.test(`${p.def.name} ${p.def.type} ${p.def.spec ?? ''}`) && p.height < 3);
  if (!conns.length) return null;
  const bc: [number, number] = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
  const c = conns.reduce((x, y) => (Math.hypot(y.cx - bc[0], y.cy - bc[1]) < Math.hypot(x.cx - bc[0], x.cy - bc[1]) ? y : x));
  const long = (x: number, y: number) => (ax === 'x' ? x : y);
  const clampS = (v: number, lo: number, hi: number) => Math.min(hi - 2, Math.max(lo + 2, v));
  const [sLo, sHi] = ax === 'x' ? [b.minY, b.maxY] : [b.minX, b.maxX];
  const [lLo, lHi] = ax === 'x' ? [b.minX, b.maxX] : [b.minY, b.maxY];
  const cl = long(c.cx, c.cy), cs = ax === 'x' ? c.cy : c.cx;
  const exitL = cl >= (lLo + lHi) / 2 ? lHi : lLo;          // battery edge facing the connector
  const exitS = clampS(cs, sLo, sHi);
  const zc = c.side === 'bottom' ? c.z0 - 0.15 : c.z1 + 0.15;   // land on the mating face
  const zb = b.maxZ - 0.4;
  const P = (l: number, s: number, z: number): [number, number, number] => (ax === 'x' ? [l, s, z] : [s, l, z]);
  const dirL = Math.sign(cl - exitL) || 1;
  const pts: [number, number, number][] = [P(exitL, exitS, zb), P(exitL + dirL * 2.5, exitS, zc), P(cl, exitS, zc), P(cl, cs, zc)];
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
  const width = Math.max(3, Math.min(12, Math.max(c.bodyL, c.bodyW) + 1));
  return { pts, width, length, connector: c.def.name, connectorId: c.placementId };
}

type V3t = [number, number, number];
export interface FpcRoute {
  pts: V3t[]; width: number; length: number; connector: string; connectorId: string; mainConnector: string | null; under: boolean; shortAxis: 'x' | 'y';
  /** sub-board FPC: tail width at the sub end / main end (sized to each connector) */
  tailW?: [number, number];
  /** long-axis position of the step (jog) between the two tails, and the short-axis centres of the tails */
  jog?: { l: number; s1: number; s2: number; subSide: 1 | -1 };
}

/** FPC tail width for a connector: pins × pitch + 1 mm when the spec says so (e.g. "0.5 mm 30P"), else ~85 % of its span. */
export function fpcTailWidth(c: PartInstance, span: number): number {
  const t = `${c.def.name} ${c.def.spec ?? ''} ${c.def.icPackage}`;
  const n = Number(/(\d{1,3})\s*[Pp](?![a-zA-Z])/.exec(t)?.[1] ?? c.def.icPinCount ?? NaN);
  const pitch = Number(/(0\.\d{1,3})\s*mm/.exec(t)?.[1] ?? NaN);
  const w = Number.isFinite(n) && Number.isFinite(pitch) && n > 1 ? n * pitch + 1 : span * 0.85;
  return Math.max(2.5, Math.min(w, span, 40));
}

const LINK_RX = /FPC|FFC|BTB|B2B|BOARD[\s-]?TO[\s-]?BOARD|主板|副板|小板|USB\s*版|USB\s*板/i;
const NOT_LINK_RX = /DISPLAY|LCD|OLED|螢幕|顯示|BATT|電池|CAM|相機|鏡頭/i;
const isLink = (p: PartInstance) => (p.connector === 'B2B' || LINK_RX.test(`${p.def.name} ${p.def.type} ${p.def.spec ?? ''}`)) && !NOT_LINK_RX.test(`${p.def.name} ${p.def.type} ${p.def.spec ?? ''}`)
  && p.connector !== 'USB-C' && p.connector !== 'Micro-USB' && p.connector !== 'USB-A';

/** The connectors the main-board ↔ sub-board FPC plugs into (and on which side of their boards they sit). */
export function subLinkConnectors(a: AssemblyModel, ax: 'x' | 'y') {
  const sb = subBoards(a)[0];
  const mains = a.boards.filter((b) => b.cfg.role !== 'sub');
  if (!sb || !mains.length) return null;
  const long = (x: number, y: number) => (ax === 'x' ? x : y);
  const mr = mainRect(a);
  const mc = long((mr.minX + mr.maxX) / 2, (mr.minY + mr.maxY) / 2);
  const txt = (p: PartInstance) => `${p.def.name} ${p.def.type} ${p.def.spec ?? ''}`;
  const subParts = a.parts.filter((p) => onBoard(p, sb) && isLink(p));
  const subC = subParts.sort((p, q) => (/主板|MAIN/i.test(txt(p)) ? 0 : 1) - (/主板|MAIN/i.test(txt(q)) ? 0 : 1) || Math.abs(long(p.cx, p.cy) - mc) - Math.abs(long(q.cx, q.cy) - mc))[0] ?? null;
  const sl = subC ? long(subC.cx, subC.cy) : long((sb.rect.minX + sb.rect.maxX) / 2, (sb.rect.minY + sb.rect.maxY) / 2);
  const mainParts = a.parts.filter((p) => mains.some((b) => onBoard(p, b)) && isLink(p));
  const pref = (p: PartInstance) => (/小板|副板|SUB|USB/i.test(txt(p)) ? 0 : 1);
  const mainC = mainParts.sort((p, q) => pref(p) - pref(q) || Math.abs(long(p.cx, p.cy) - sl) - Math.abs(long(q.cx, q.cy) - sl))[0] ?? null;
  const mainBoard = mainC ? mains.find((b) => onBoard(mainC, b))! : mains[0];
  return { sb, mainBoard, subC, mainC, under: !!subC && !!mainC && subC.side === 'bottom' && mainC.side === 'bottom' };
}

/**
 * FPC between the main board and the first sub-board, routed with right-angle moves only:
 * both connectors on the back side → under the battery (the battery is lifted to make room);
 * otherwise over the battery, wrapping around the board edge for a connector on the other side.
 */
export function subBoardFpc(a: AssemblyModel, ax: 'x' | 'y', battery: Box3 | null, floor: number): FpcRoute | null {
  const k = subLinkConnectors(a, ax);
  if (!k) return null;
  const { sb, mainBoard, subC, mainC, under } = k;
  const L = (p: V3t) => (ax === 'x' ? p[0] : p[1]);
  const S = (p: V3t) => (ax === 'x' ? p[1] : p[0]);
  const P = (l: number, sh: number, z: number): V3t => (ax === 'x' ? [l, sh, z] : [sh, l, z]);
  const zr = under ? floor + 0.25 : Math.max(battery ? battery.maxZ + 0.3 : -Infinity, sb.z1 + 1.2, mainBoard.z1 + 1.2);
  // endpoint on a connector (or on the board edge facing the other board when there is none)
  const end = (c: PartInstance | null, board: typeof sb, towards: number): { pts: V3t[] } => {
    const r = board.rect;
    const edgeL = towards > 0 ? (ax === 'x' ? r.maxX : r.maxY) : (ax === 'x' ? r.minX : r.minY);
    if (!c) { const sh = ax === 'x' ? (r.minY + r.maxY) / 2 : (r.minX + r.maxX) / 2; return { pts: [P(edgeL, sh, zr)] }; }
    const zc = c.side === 'bottom' ? c.z0 - 0.15 : c.z1 + 0.15;
    const cl = ax === 'x' ? c.cx : c.cy, cs = ax === 'x' ? c.cy : c.cx;
    const sameSide = under ? c.side === 'bottom' : c.side === 'top';
    if (sameSide) return { pts: [P(cl, cs, zc), P(cl, cs, zr)] };
    // wrap around the board edge that faces the other board
    const out = edgeL + towards * 1.0;
    return { pts: [P(cl, cs, zc), P(out, cs, zc), P(out, cs, zr)] };
  };
  const sbL = ax === 'x' ? (sb.rect.minX + sb.rect.maxX) / 2 : (sb.rect.minY + sb.rect.maxY) / 2;
  const mbL = ax === 'x' ? (mainBoard.rect.minX + mainBoard.rect.maxX) / 2 : (mainBoard.rect.minY + mainBoard.rect.maxY) / 2;
  const dir = Math.sign(mbL - sbL) || 1;
  const e1 = end(subC, sb, dir).pts;
  const e2 = end(mainC, mainBoard, -dir).pts.reverse();
  const a1 = e1[e1.length - 1], b1 = e2[0];
  // each tail runs straight onto its own connector; if they are offset sideways, the FPC steps over
  // half-way (under / over the battery), never right next to a connector
  const midL = (L(a1) + L(b1)) / 2;
  const mid: V3t[] = Math.abs(S(a1) - S(b1)) > 0.05 ? [P(midL, S(a1), zr), P(midL, S(b1), zr)] : [];
  const pts: V3t[] = [...e1, ...mid, ...e2].filter((p, i, arr) => i === 0 || Math.hypot(p[0] - arr[i - 1][0], p[1] - arr[i - 1][1], p[2] - arr[i - 1][2]) > 1e-6);
  let length = 0;
  for (let i = 1; i < pts.length; i++) length += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
  const span = (c: PartInstance) => (ax === 'x' ? c.aabb.maxY - c.aabb.minY : c.aabb.maxX - c.aabb.minX);
  const w1 = subC ? fpcTailWidth(subC, span(subC)) : mainC ? fpcTailWidth(mainC, span(mainC)) : 8;
  const w2 = mainC ? fpcTailWidth(mainC, span(mainC)) : w1;
  return { pts, width: Math.min(w1, w2), length, connector: subC?.def.name ?? `${sb.cfg.name} 板邊`, connectorId: subC?.placementId ?? sb.cfg.id, mainConnector: mainC?.def.name ?? null, under, shortAxis: ax === 'x' ? 'y' : 'x',
    tailW: [w1, w2], jog: { l: midL, s1: S(a1), s2: S(b1), subSide: L(a1) < midL ? -1 : 1 } };
}

/** Battery footprint (kept for the panels). */
export function batteryDims(a: AssemblyModel, ph: PhoneParams): { l: number; w: number; h: number } {
  const p = batteryPlan(a, ph);
  return { l: p.l, w: p.w, h: p.h };
}

/**
 * Product-specific layout. Returns null for the generic box (the caller keeps its own layout).
 * Keeps the EnclosureLayout contract (outer/inner boxes, split, radii) so cutouts, panel features,
 * text, DRC and export keep working unchanged.
 */
export function productLayout(a: AssemblyModel, p: EnclosureParams, prod: ProductState | undefined, base: EnclosureLayout): (EnclosureLayout & { product: ProductLayoutInfo }) | null {
  if (!prod || prod.type === 'box' || p.mode !== 'auto') return null;
  const t = a.boardThickness, R = a.rect;
  let floor = -(a.bottomEnvelope + p.clearBottom);
  const warnings = [...base.warnings.filter((w) => !w.startsWith('分割面'))];
  const cx0 = (R.minX + R.maxX) / 2, cy0 = (R.minY + R.maxY) / 2;
  const fin = (outer: Box3, inner: Box3, ro: number, ri: number, split: number, lip: boolean, info: ProductLayoutInfo) => {
    const L = r6(outer.maxX - outer.minX), W = r6(outer.maxY - outer.minY), H = r6(outer.maxZ - outer.minZ);
    let lipActive = lip && p.lipEnabled && p.wall >= 1.2 && split + p.lipHeight <= inner.maxZ - 0.2;
    if (lip && p.lipEnabled && !lipActive) { warnings.push('止口已停用：空間不足'); lipActive = false; }
    return { outer, inner, splitZ: r6(split), outerRadius: Math.max(0, ro), innerRadius: Math.max(0, ri), length: L, width: W, height: H, standoffHeight: r6(-inner.minZ), lipActive, warnings, product: info };
  };

  if (prod.type === 'phone') {
    const ph = prod.phone;
    const R = mainRect(a);
    const cx0 = (R.minX + R.maxX) / 2, cy0 = (R.minY + R.maxY) / 2;
    if (ph.features.cameraBump) {
      const rc = new Set(rearCameras(a, ph).map((q) => q.placementId));
      let bot = 0;
      for (const q of a.parts) if (q.side === 'bottom' && !rc.has(q.placementId)) bot = Math.max(bot, -q.z0);
      for (const h of a.heatsinks) bot = Math.max(bot, -h.z0);
      floor = -(bot + p.clearBottom);
    }
    const { ax, top } = phoneOrientation(a, ph);
    const d = displayDims(ph.displayInch, ph.aspect);
    let cont = { ...a.rect };
    let battery: Box3 | null = null;
    let batteryNote = '';
    let plan: BatteryPlan | null = null;
    if (ph.battery.enabled) {
      // the main ↔ sub-board FPC runs under the battery when both its connectors face the back cover
      const lift = subLinkConnectors(a, ax)?.under ? 0.4 : 0;
      const bd = batteryPlan(a, ph, ax, top);
      plan = bd;
      batteryNote = bd.reason;
      const gap = 1.5;
      if (bd.mode === 'end') {
        // sideways: flush with the board edge that carries keys / springs, overhang towards the free side
        const [s0, s1] = ax === 'x' ? [R.minY, R.maxY] : [R.minX, R.maxX];
        const [b0, b1] = bd.w <= s1 - s0 ? [(s0 + s1) / 2 - bd.w / 2, (s0 + s1) / 2 + bd.w / 2] : bd.side > 0 ? [s0, s0 + bd.w] : [s1 - bd.w, s1];
        if (ax === 'x') { const x0 = top > 0 ? R.minX - gap - bd.l : R.maxX + gap; battery = box(x0, x0 + bd.l, b0, b1, floor + lift, floor + lift + bd.h); }
        else { const y0 = top > 0 ? R.minY - gap - bd.l : R.maxY + gap; battery = box(b0, b1, y0, y0 + bd.l, floor + lift, floor + lift + bd.h); }
      } else if (ax === 'x') {
        const y0 = bd.side > 0 ? R.maxY + gap : R.minY - gap - bd.w;
        battery = box(cx0 - bd.l / 2, cx0 + bd.l / 2, y0, y0 + bd.w, floor + lift, floor + lift + bd.h);
      } else {
        const x0 = bd.side > 0 ? R.maxX + gap : R.minX - gap - bd.w;
        battery = box(x0, x0 + bd.w, cy0 - bd.l / 2, cy0 + bd.l / 2, floor + lift, floor + lift + bd.h);
      }
      cont = { minX: Math.min(cont.minX, battery.minX), maxX: Math.max(cont.maxX, battery.maxX), minY: Math.min(cont.minY, battery.minY), maxY: Math.max(cont.maxY, battery.maxY) };
    }
    let o = { minX: cont.minX - p.clearLeft - p.wall, maxX: cont.maxX + p.clearRight + p.wall, minY: cont.minY - p.clearFront - p.wall, maxY: cont.maxY + p.clearRear + p.wall };
    const gL = ph.displayAuto ? 0 : d.long + 2 * ph.bezel, gS = ph.displayAuto ? 0 : d.short + 2 * ph.bezel;
    let [gx, gy] = ax === 'x' ? [gL, gS] : [gS, gL];
    // extra size for the display goes symmetric, except when the board runs the full length (battery
    // beside it): then the USB / antenna end stays against the frame and the extra goes to the top,
    // and sideways the extra goes to the battery side so the keys / springs edge stays on the frame
    const grow = (lo: number, hi: number, need: number, dir: -1 | 0 | 1): [number, number] => {
      const e = need - (hi - lo);
      if (e <= 0) return [lo, hi];
      return dir === 0 ? [lo - e / 2, hi + e / 2] : dir > 0 ? [lo, hi + e] : [lo - e, hi];
    };
    const side = plan?.mode === 'side';
    const longDir: -1 | 0 | 1 = side ? top : plan ? (-top as -1 | 1) : 0, shortDir: -1 | 0 | 1 = plan ? plan.side : 0;
    [o.minX, o.maxX] = grow(o.minX, o.maxX, gx, ax === 'x' ? longDir : shortDir);
    [o.minY, o.maxY] = grow(o.minY, o.maxY, gy, ax === 'y' ? longDir : shortDir);
    const compTop = t + a.topEnvelope + p.clearTop;
    const panelBottom = Math.max(compTop, battery ? battery.maxZ + 0.2 : -Infinity);
    const innerTop = panelBottom + ph.displayModuleT;
    const inner = box(o.minX + p.wall, o.maxX - p.wall, o.minY + p.wall, o.maxY - p.wall, floor, innerTop);
    const outer = box(o.minX, o.maxX, o.minY, o.maxY, floor - p.lowerT, innerTop + p.upperT);
    const ccx = (outer.minX + outer.maxX) / 2, ccy = (outer.minY + outer.maxY) / 2;
    if (ph.displayAuto) { gx = outer.maxX - outer.minX; gy = outer.maxY - outer.minY; }
    const display = { ...box(ccx - gx / 2 + ph.bezel, ccx + gx / 2 - ph.bezel, ccy - gy / 2 + ph.bezel, ccy + gy / 2 - ph.bezel, panelBottom, innerTop), round: false };
    const ro = Math.min(p.cornerRadius, (outer.maxX - outer.minX) / 2 - 0.01, (outer.maxY - outer.minY) / 2 - 0.01);
    if (!ph.displayAuto && gL < (ax === 'x' ? R.maxX - R.minX : R.maxY - R.minY)) warnings.push('螢幕比主板短，機身長度由電路板決定');
    const dL = Math.max(gx, gy) - 2 * ph.bezel, dS = Math.min(gx, gy) - 2 * ph.bezel;
    const effInch = Math.hypot(dL, dS) / 25.4;
    if (ph.displayAuto) batteryNote = `螢幕依機身自動：可視區 ${dL.toFixed(1)} × ${dS.toFixed(1)} mm（約 ${effInch.toFixed(2)} 吋，長寬比 ${(dL / Math.max(1, dS)).toFixed(2)}）${batteryNote ? '；' + batteryNote : ''}`;
    const fpc = battery ? batteryFpc(a, battery, ax) : null;
    const subFpc = subBoardFpc(a, ax, battery, floor);
    if (battery && !fpc) batteryNote += '；未偵測到電池接頭（名稱含「電池」或 Battery），FPC 未繪出';
    return fin(outer, inner, ro, ro - p.wall, innerTop, false, { type: 'phone', longAxis: ax, topSign: top, battery, fpc, subFpc, display, floor, center: [ccx, ccy], notes: batteryNote ? [batteryNote] : [] });
  }

  if (prod.type === 'watch') {
    const w = prod.watch;
    const circ = a.boards.map((b) => (b.pcb.board.outline?.kind === 'circle' ? { cx: b.rect.minX + b.pcb.board.outline.cx, cy: b.rect.minY + b.pcb.board.outline.cy, r: b.pcb.board.outline.r } : null)).find(Boolean);
    const [cx, cy] = circ ? [circ.cx, circ.cy] : [cx0, cy0];
    const compTop = t + a.topEnvelope + p.clearTop;
    const innerTop = compTop + w.displayModuleT;
    let inner: Box3, outer: Box3, ro: number, ri: number;
    if (w.shape === 'round') {
      let rr = circ ? circ.r : 0;
      const pts: [number, number][] = [];
      for (const q of a.parts) pts.push([q.aabb.minX, q.aabb.minY], [q.aabb.maxX, q.aabb.minY], [q.aabb.minX, q.aabb.maxY], [q.aabb.maxX, q.aabb.maxY]);
      if (!circ) for (const b of a.boards) pts.push([b.rect.minX, b.rect.minY], [b.rect.maxX, b.rect.minY], [b.rect.minX, b.rect.maxY], [b.rect.maxX, b.rect.maxY]);
      for (const [x, y] of pts) rr = Math.max(rr, Math.hypot(x - cx, y - cy));
      const ir = rr + Math.max(p.clearLeft, p.clearRight, p.clearFront, p.clearRear);
      const or = ir + p.wall;
      inner = box(cx - ir, cx + ir, cy - ir, cy + ir, floor, innerTop);
      outer = box(cx - or, cx + or, cy - or, cy + or, floor - p.lowerT, innerTop + p.upperT);
      ro = or - 0.005; ri = ir - 0.005;
    } else {
      inner = box(R.minX - p.clearLeft, R.maxX + p.clearRight, R.minY - p.clearFront, R.maxY + p.clearRear, floor, innerTop);
      outer = box(inner.minX - p.wall, inner.maxX + p.wall, inner.minY - p.wall, inner.maxY + p.wall, floor - p.lowerT, innerTop + p.upperT);
      ro = Math.min(p.cornerRadius, (outer.maxX - outer.minX) / 2 - 0.01, (outer.maxY - outer.minY) / 2 - 0.01); ri = ro - p.wall;
    }
    const icx = (inner.minX + inner.maxX) / 2, icy = (inner.minY + inner.maxY) / 2;
    const auto = w.shape === 'round' ? (inner.maxX - inner.minX) - 1.5 : Math.min(inner.maxX - inner.minX, inner.maxY - inner.minY) - 1.5;
    const ds = w.displaySize > 0 ? w.displaySize : auto;
    const dw = w.shape === 'round' ? ds : Math.min(ds, inner.maxX - inner.minX - 1), dh = w.shape === 'round' ? ds : Math.min(ds * ((inner.maxY - inner.minY) / (inner.maxX - inner.minX)), inner.maxY - inner.minY - 1);
    const display = { ...box(icx - dw / 2, icx + dw / 2, icy - dh / 2, icy + dh / 2, compTop, innerTop), round: w.shape === 'round' };
    const split = Math.max(inner.minZ + 0.6, innerTop - w.bezelDrop);
    return fin(outer, inner, ro, ri, split, true, { type: 'watch', longAxis: 'y', topSign: 1, battery: null, fpc: null, display, floor, center: [icx, icy], notes: [] });
  }

  // TWS: bud (pill) or case (stadium)
  const inner = box(R.minX - p.clearLeft, R.maxX + p.clearRight, R.minY - p.clearFront, R.maxY + p.clearRear, floor, t + a.topEnvelope + p.clearTop);
  const outer = box(inner.minX - p.wall, inner.maxX + p.wall, inner.minY - p.wall, inner.maxY + p.wall, floor - p.lowerT, inner.maxZ + p.upperT);
  const L = outer.maxX - outer.minX, W = outer.maxY - outer.minY;
  const ax: 'x' | 'y' = L >= W ? 'x' : 'y';
  const ro = Math.min(L, W) / 2 - 0.01;
  if (prod.type === 'tws-bud') {
    const pts: [number, number, number][] = [];
    for (const q of a.parts) for (const x of [q.aabb.minX, q.aabb.maxX]) for (const y of [q.aabb.minY, q.aabb.maxY]) for (const z of [q.z0, q.z1]) pts.push([x, y, z]);
    for (const b of a.boards) for (const x of [b.rect.minX, b.rect.maxX]) for (const y of [b.rect.minY, b.rect.maxY]) for (const z of [b.z0, b.z1]) pts.push([x, y, z]);
    for (let it = 0; it < 40; it++) {
      const v = budViolation(outer, p.wall, pts) + 0.3;
      if (v <= 0) break;
      const g = Math.max(0.2, v * 0.8);
      outer.minX -= g; outer.maxX += g; outer.minY -= g; outer.maxY += g; outer.minZ -= g; outer.maxZ += g;
      inner.minX -= g; inner.maxX += g; inner.minY -= g; inner.maxY += g; inner.minZ -= g; inner.maxZ += g;
    }
    for (const k of Object.keys(outer) as (keyof Box3)[]) { outer[k] = r6(outer[k]); inner[k] = r6(inner[k]); }
    const ro2 = Math.min(outer.maxX - outer.minX, outer.maxY - outer.minY) / 2 - 0.01;
    const split = (inner.minZ + inner.maxZ) / 2;
    return fin(outer, inner, ro2, Math.max(0, ro2 - p.wall), split, false, { type: 'tws-bud', longAxis: ax, topSign: 1, battery: null, fpc: null, display: null, floor: inner.minZ, center: [(outer.minX + outer.maxX) / 2, (outer.minY + outer.maxY) / 2], notes: ['外型為概念造型：未依人耳資料調整，不保證配戴舒適度'] });
  }
  const H = outer.maxZ - outer.minZ;
  const split = Math.min(inner.maxZ - 0.6, Math.max(inner.minZ + 0.6, outer.minZ + prod.tws.lidRatio * H));
  return fin(outer, inner, ro, Math.max(0, ro - p.wall), split, true, { type: 'tws-case', longAxis: ax, topSign: 1, battery: null, fpc: null, display: null, floor, center: [(outer.minX + outer.maxX) / 2, (outer.minY + outer.maxY) / 2], notes: [] });
}

/** Largest distance (mm) by which a point lies outside the pill-shaped bud cavity (≤ 0 = all inside). */
export function budViolation(o: Box3, wall: number, pts: [number, number, number][]): number {
  const R = Math.max(1, Math.min(o.maxX - o.minX, o.maxY - o.minY, o.maxZ - o.minZ) / 2 - 0.01), ri = Math.max(0.5, R - wall);
  const c0 = [o.minX + R, o.minY + R, o.minZ + R], c1 = [o.maxX - R, o.maxY - R, o.maxZ - R];
  let w = -Infinity;
  for (const [x, y, z] of pts) w = Math.max(w, Math.hypot(Math.max(c0[0] - x, 0, x - c1[0]), Math.max(c0[1] - y, 0, y - c1[1]), Math.max(c0[2] - z, 0, z - c1[2])) - ri);
  return w;
}

// ---------------------------------------------------------------- geometry

/** Outer solid and cavity of the shell (pill-shaped hull for the TWS bud, rounded prisms otherwise). */
export function shellPair(M: ManifoldAPI, L: EnclosureLayout & { product?: ProductLayoutInfo }, wall: number): { outer: MF; cavity: MF } {
  const o = L.outer, i = L.inner;
  if (L.product?.type === 'tws-bud') {
    const R = Math.max(1, Math.min(o.maxX - o.minX, o.maxY - o.minY, o.maxZ - o.minZ) / 2 - 0.01);
    const c0 = [o.minX + R, o.minY + R, o.minZ + R], c1 = [o.maxX - R, o.maxY - R, o.maxZ - R];
    const corners: [number, number, number][] = [];
    for (const x of [c0[0], c1[0]]) for (const y of [c0[1], c1[1]]) for (const z of [c0[2], c1[2]]) corners.push([x, y, z]);
    const sph = (r: number) => corners.map((c) => M.Manifold.sphere(r, 48).translate(c));
    const so = sph(R), si = sph(Math.max(0.5, R - wall));
    const outer = M.Manifold.hull(so), cavity = M.Manifold.hull(si);
    [...so, ...si].forEach((s) => s.delete());
    return { outer, cavity };
  }
  return {
    outer: prism(rectCS(M, o.minX, o.maxX, o.minY, o.maxY, L.outerRadius), o.minZ, o.maxZ),
    cavity: prism(rectCS(M, i.minX, i.maxX, i.minY, i.maxY, L.innerRadius), i.minZ, i.maxZ),
  };
}

/** Align a +Z solid to direction `d`, base at `p`. */
function alignZ(m: MF, d: [number, number, number], p: [number, number, number]): MF {
  const n = Math.hypot(...d); const w: [number, number, number] = [d[0] / n, d[1] / n, d[2] / n];
  const ref: [number, number, number] = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let u: [number, number, number] = [ref[1] * w[2] - ref[2] * w[1], ref[2] * w[0] - ref[0] * w[2], ref[0] * w[1] - ref[1] * w[0]];
  const un = Math.hypot(...u); u = [u[0] / un, u[1] / un, u[2] / un];
  const v: [number, number, number] = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
  return m.transform([u[0], u[1], u[2], 0, v[0], v[1], v[2], 0, w[0], w[1], w[2], 0, p[0], p[1], p[2], 1]);
}

export interface BreakGeom { id: string; face: SideFace4; u: number; width: number; z0: number; z1: number }

export function breakGeoms(ph: PhoneParams, L: EnclosureLayout): BreakGeom[] {
  // overshoot the top so no coplanar skin is left (breaks only cut the lower part — see lowerCuts)
  return ph.breaks.map((b) => ({ id: b.id, face: b.face, u: b.u, width: b.width, z0: L.inner.minZ - 0.05, z1: L.splitZ + 0.5 }));
}

/** Earpiece (聽筒) grille: one horizontal row of holes (across the phone's short side), centred on each top-side receiver. */
export function receiverGrilles(a: AssemblyModel, ph: PhoneParams) {
  const out: { part: PartInstance; rect: { minX: number; maxX: number; minY: number; maxY: number }; holes: [number, number][] }[] = [];
  const { holeD, pitch } = ph.grille;
  const { ax } = phoneOrientation(a, ph);
  for (const p of a.parts) {
    if (p.side !== 'top' || !/RECEIVER|\bRCV\b|聽筒|受話|EARPIECE/i.test(`${p.def.name} ${p.def.type} ${p.def.spec ?? ''}`)) continue;
    // row runs perpendicular to the long (vertical) axis of the phone
    const n = Math.max(1, Math.round(ph.grille.count));
    const holes: [number, number][] = [];
    for (let k = 0; k < n; k++) {
      const t = (k - (n - 1) / 2) * pitch;
      holes.push(ax === 'x' ? [p.cx, p.cy + t] : [p.cx + t, p.cy]);
    }
    const r = holeD / 2;
    const rect = { minX: Math.min(...holes.map((h) => h[0])) - r, maxX: Math.max(...holes.map((h) => h[0])) + r, minY: Math.min(...holes.map((h) => h[1])) - r, maxY: Math.max(...holes.map((h) => h[1])) + r };
    out.push({ part: p, rect, holes });
  }
  return out;
}

export function lensDiameter(p: PartInstance) { return Math.min(20, Math.max(2, Math.min(p.bodyL, p.bodyW) * 0.7)); }
export function frontCamHoleD(p: PartInstance) { return Math.min(5, Math.max(2, Math.min(p.bodyL, p.bodyW) * 0.55)); }
export function bumpRect(a: AssemblyModel, ph: PhoneParams) {
  const cams = rearCameras(a, ph);
  if (!cams.length) return null;
  const m = ph.bumpMargin;
  return { minX: Math.min(...cams.map((c) => c.aabb.minX)) - m, maxX: Math.max(...cams.map((c) => c.aabb.maxX)) + m, minY: Math.min(...cams.map((c) => c.aabb.minY)) - m, maxY: Math.max(...cams.map((c) => c.aabb.maxY)) + m };
}

export function watchLugs(w: WatchParams, L: EnclosureLayout & { product?: ProductLayoutInfo }) {
  if (!w.lugs) return [];
  const o = L.outer, H = o.maxZ - o.minZ;
  const [cx, cy] = L.product?.center ?? [(o.minX + o.maxX) / 2, (o.minY + o.maxY) / 2];
  const lt = 2.4, len = 7, round = w.shape === 'round';
  const R = (o.maxX - o.minX) / 2;
  const z0 = o.minZ + 0.18 * H, z1 = o.minZ + Math.min(0.78 * H, L.splitZ - o.minZ - 0.05);
  const out: { x0: number; x1: number; y0: number; y1: number; z0: number; z1: number; s: 1 | -1; barY: number }[] = [];
  for (const s of [-1, 1] as const) for (const k of [-1, 1]) {
    const xc = cx + k * (w.lugWidth / 2 + lt / 2);
    const edge = s > 0 ? o.maxY : o.minY;
    const dx = Math.abs(xc - cx) + lt / 2;
    const start = round ? cy + s * (Math.sqrt(Math.max(0, R * R - dx * dx)) - 1.5) : edge - s * 1.5;
    const end = edge + s * len;
    out.push({ x0: xc - lt / 2, x1: xc + lt / 2, y0: Math.min(start, end), y1: Math.max(start, end), z0, z1, s, barY: edge + s * (len - 2.2) });
  }
  return out;
}

export function watchSensorXY(a: AssemblyModel, w: WatchParams, L: EnclosureLayout & { product?: ProductLayoutInfo }): [number, number] {
  const p = w.sensorPart ? a.parts.find((q) => q.placementId === w.sensorPart) : null;
  return p ? [p.cx, p.cy] : (L.product?.center ?? [(L.outer.minX + L.outer.maxX) / 2, (L.outer.minY + L.outer.maxY) / 2]);
}

export function nozzleFrame(t: TwsParams, L: EnclosureLayout & { product?: ProductLayoutInfo }): { base: [number, number, number]; dir: [number, number, number] } {
  const o = L.outer;
  const ax = L.product?.longAxis ?? 'x';
  const cx = (o.minX + o.maxX) / 2, cy = (o.minY + o.maxY) / 2;
  const off = 0.22 * (ax === 'x' ? o.maxX - o.minX : o.maxY - o.minY);
  const a = (t.nozzleTilt * Math.PI) / 180;
  const base: [number, number, number] = ax === 'x' ? [cx + off, cy, o.minZ + 1.5] : [cx, cy + off, o.minZ + 1.5];
  const dir: [number, number, number] = ax === 'x' ? [Math.sin(a), 0, -Math.cos(a)] : [0, Math.sin(a), -Math.cos(a)];
  return { base, dir };
}

/** Template geometry added to / cut from the shells. `adds` are split by the caller at the split plane. */
export function productSolids(M: ManifoldAPI, prod: ProductState, a: AssemblyModel, L: EnclosureLayout & { product?: ProductLayoutInfo }, e: EnclosureParams): { adds: MF[]; cuts: MF[]; lowerCuts: MF[]; errors: string[] } {
  const adds: MF[] = [], cuts: MF[] = [], lowerCuts: MF[] = [], errors: string[] = [];
  const info = L.product;
  if (!info) return { adds, cuts, lowerCuts, errors };
  const o = L.outer, i = L.inner;
  try {
    if (info.type === 'phone') {
      const ph = prod.phone;
      if (ph.features.antennaBreaks) for (const b of breakGeoms(ph, L)) {
        const fr = faceFrame(b.face, L, e.wall, e.upperT, e.lowerT);
        const cs = rectCS(M, -b.width / 2, b.width / 2, -(b.z1 - b.z0) / 2, (b.z1 - b.z0) / 2, 0);
        lowerCuts.push(orient(cs.extrude(e.wall + Math.max(1.5, L.outerRadius)), fr, b.u, (b.z0 + b.z1) / 2, 0.5));
        cs.delete();
      }
      if (ph.features.cameraBump) {
        const br = bumpRect(a, ph);
        if (br) {
          const cs = rectCS(M, br.minX, br.maxX, br.minY, br.maxY, Math.min(5, (br.maxX - br.minX) / 2 - 0.01, (br.maxY - br.minY) / 2 - 0.01));
          adds.push(prism(cs, o.minZ - ph.bumpH, o.minZ + 0.05)); cs.delete();
          for (const c of rearCameras(a, ph)) {
            cuts.push(cylinderZ(M, c.cx, c.cy, lensDiameter(c) / 2, o.minZ - ph.bumpH - 1, i.minZ + 0.3));
            // module pocket: the camera sinks through the back plate into the bump (0.6 mm skin left)
            const z0 = Math.max(o.minZ - ph.bumpH + 0.6, c.z0 - 0.1);
            if (z0 < i.minZ) { const pc = rectCS(M, c.aabb.minX - 0.2, c.aabb.maxX + 0.2, c.aabb.minY - 0.2, c.aabb.maxY + 0.2, 0.5); cuts.push(prism(pc, z0, i.minZ + 0.01)); pc.delete(); }
          }
        }
      }
      if (ph.features.frontCamera) for (const c of frontCameras(a, ph)) cuts.push(cylinderZ(M, c.cx, c.cy, frontCamHoleD(c) / 2, i.maxZ - 0.3, o.maxZ + 1));
      if (ph.features.receiverGrille) for (const g of receiverGrilles(a, ph)) {
        // mesh holes through the cover glass, right above the earpiece
        const cs = M.CrossSection.union(g.holes.map(([x, y]) => M.CrossSection.circle(ph.grille.holeD / 2, 20).translate([x, y])));
        cuts.push(prism(cs, L.splitZ - 0.05, o.maxZ + 1)); cs.delete();
      }
      if (ph.features.pogoExposed) for (const id of ph.exposedPogo) {
        const p = a.parts.find((q) => q.placementId === id);
        if (p) cuts.push(cylinderZ(M, p.cx, p.cy, Math.min(3, Math.max(0.5, Math.min(p.bodyL, p.bodyW) / 2 + 0.2)), o.minZ - 1, i.minZ + 0.3));
      }
    } else if (info.type === 'watch') {
      const w = prod.watch, d = info.display;
      if (d) {
        const cs = d.round ? M.CrossSection.circle((d.maxX - d.minX) / 2, 96).translate([(d.minX + d.maxX) / 2, (d.minY + d.maxY) / 2]) : rectCS(M, d.minX, d.maxX, d.minY, d.maxY, Math.min(4, e.cornerRadius - e.wall + 0.5));
        cuts.push(prism(cs, i.maxZ - 0.01, o.maxZ + 1)); cs.delete();
      }
      for (const g of watchLugs(w, L)) {
        let lug = prism(rectCS(M, g.x0, g.x1, g.y0, g.y1, 0), g.z0, g.z1);
        const bar = M.Manifold.cylinder(g.x1 - g.x0 + 2, 0.55, 0.55, 24).rotate([0, 90, 0]).translate([g.x0 - 1, g.barY, (g.z0 + g.z1) / 2]);
        const l2 = lug.subtract(bar); lug.delete(); bar.delete(); lug = l2;
        adds.push(lug);
      }
      if (w.sensorWindow) { const [sx, sy] = watchSensorXY(a, w, L); cuts.push(cylinderZ(M, sx, sy, w.sensorD / 2, o.minZ - 1, i.minZ + 0.3)); }
    } else if (info.type === 'tws-bud') {
      const t = prod.tws;
      if (t.nozzle) {
        const { base, dir } = nozzleFrame(t, L);
        const len = t.nozzleL + 2;
        adds.push(alignZ(M.Manifold.cylinder(len, t.nozzleD / 2, t.nozzleD / 2 * 0.92, 48), dir, base));
        const tip: [number, number, number] = [base[0] + dir[0] * (len - 1.6), base[1] + dir[1] * (len - 1.6), base[2] + dir[2] * (len - 1.6)];
        adds.push(alignZ(M.Manifold.cylinder(1.2, t.nozzleD / 2 + 0.6, t.nozzleD / 2 + 0.6, 48), dir, tip));
        const back: [number, number, number] = [base[0] - dir[0] * 3, base[1] - dir[1] * 3, base[2] - dir[2] * 3];
        cuts.push(alignZ(M.Manifold.cylinder(len + 4, Math.max(0.6, t.nozzleD / 2 - 0.8), Math.max(0.6, t.nozzleD / 2 - 0.8), 32), dir, back));
      }
    }
  } catch (err) { errors.push(`產品樣板：${(err as Error).message}`); }
  return { adds, cuts, lowerCuts, errors };
}
