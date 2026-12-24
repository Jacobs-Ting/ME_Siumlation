import type {
  BoardOutline, ComponentDef, CoordinateConvention, NormalizedBoard, KeepOutKind, MountingHole, NormalizedPcb, PartInstance, Side, SourcePlacement, SourceZone,
} from '../models/types';
import { coord, dim, isObj, parseBoolOrNum, parseNum, str, validatePlacementRoot } from './SchemaValidator';
import { placeInWorld, rotatedAabb } from './CoordinateAdapter';
import { classifyPackage, isMountingHole } from '../libraries/PackageLibrary';
import { classifyConnector } from '../libraries/ConnectorLibrary';
import { normalizeScrewSize } from '../libraries/ScrewLibrary';
import { isSmallPassive } from '../core/PartOverrides';

export function parseSide(v: unknown): Side | null {
  const s = str(v).trim().toLowerCase();
  if (['top', 't', 'front', 'component'].includes(s)) return 'top';
  if (['bottom', 'b', 'bot', 'back', 'solder'].includes(s)) return 'bottom';
  return null;
}

export function parseComponent(c: Record<string, unknown>, problems: string[]): ComponentDef | null {
  const id = str(c.id);
  if (!id) { problems.push('缺少 id 的元件已略過'); return null; }
  const p: string[] = [];
  const name = str(c.name, id);
  const def: ComponentDef = {
    id,
    name,
    type: str(c.type),
    category: str(c.category),
    vendor: str(c.vendor),
    partNumber: str(c.partNumber),
    icWidth: dim(c.icWidth, `${name}.icWidth`, p),
    icHeight: dim(c.icHeight, `${name}.icHeight`, p),
    icThickness: dim(c.icThickness, `${name}.icThickness`, p, { allowZero: true }),
    icPackage: str(c.icPackage),
    icPinCount: parseNum(c.icPinCount),
    keepOutSame: parseBoolOrNum(c.keepOutSame),
    keepOutOpposite: parseBoolOrNum(c.keepOutOpposite),
    keepOutMargin: dim(c.keepOutMargin, `${name}.keepOutMargin`, p, { allowZero: true }),
    powerW: nonNeg(c.powerW, `${name}.powerW`, p),
    powerMaxW: nonNeg(c.powerMaxW, `${name}.powerMaxW`, p),
    heatsinkHeightMm: dim(c.heatsinkHeightMm, `${name}.heatsinkHeightMm`, p, { allowZero: true }),
    heatsinkThetaSa: nonNeg(c.heatsinkThetaSa, `${name}.heatsinkThetaSa`, p),
    heatsinkThetaCs: nonNeg(c.heatsinkThetaCs, `${name}.heatsinkThetaCs`, p),
    screwSize: str(c.screwSize) || null,
    spec: `${str(c.packageSpec)} ${str(c.connectorVariant)}`.trim().slice(0, 200),
    cutoutRadius: parseNum(c.cutoutRadius),
    cutoutGap: gapField(c),
    heightEstimated: str(c.heightSource) === 'estimated',
    refDes: str(c.refDes).slice(0, 40) || undefined,
    holeDiameter: dim(c.holeDiameter, `${name}.holeDiameter`, p),
    padDiameter: dim(c.padDiameter, `${name}.padDiameter`, p),
  };
  problems.push(...p);
  return def;
}

function nonNeg(v: unknown, label: string, problems: string[]): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = parseNum(v);
  if (n === null || n < 0) { problems.push(`${label}：無效（${JSON.stringify(v).slice(0, 30)}），視為未知`); return null; }
  return n;
}

/**
 * Optional board outline (STRATUM extension). Accepted forms (board units, origin top-left, y down):
 *   board.shape: "circle" | "round" | "rect" | "roundrect" (+ board.cornerRadius)
 *     "round" = rounded rectangle when a corner radius is given or the board is not square, else a circle
 *   board.outline: { shape: "circle", diameter? , cx?, cy? } | { shape: "roundrect", radius }
 *                | { shape: "polygon", points: [[x,y], ...] }
 */
export function parseOutline(b: Record<string, unknown>, W: number, H: number, scale: number, warnings: string[]): BoardOutline | null {
  const o = isObj(b.outline) ? b.outline : null;
  const shape = str(o?.shape ?? o?.kind ?? b.shape).trim().toLowerCase();
  if (!shape) return null;
  if (shape === 'rect' || shape === 'rectangle') { const r0 = parseNum(o?.radius ?? b.cornerRadius); return r0 && r0 > 0 ? { kind: 'roundrect', r: Math.min(r0 * scale, W / 2, H / 2) } : { kind: 'rect' }; }
  const rIn = parseNum(o?.radius ?? o?.cornerRadius ?? b.cornerRadius);
  // "round" is ambiguous: with a corner radius, or on a non-square board, it means a rounded rectangle
  const roundIsCircle = shape === 'round' && (rIn === null || rIn <= 0) && Math.abs(W - H) < 1e-6;
  if (shape === 'circle' || shape === 'disc' || shape === 'ellipse-circle' || roundIsCircle) {
    const d = parseNum(o?.diameter);
    const r = d && d > 0 ? Math.min((d * scale) / 2, W / 2, H / 2) : Math.min(W, H) / 2;
    const cx = parseNum(o?.cx), cy = parseNum(o?.cy);
    if (Math.abs(W - H) > 1e-6 && !(d && d > 0)) warnings.push(`板子外型為圓形，但寬高不同（${W}×${H}），以內切圓 Ø${(2 * r).toFixed(1)} 處理`);
    return { kind: 'circle', cx: cx !== null ? cx * scale : W / 2, cy: cy !== null ? H - cy * scale : H / 2, r };
  }
  if (shape === 'round' || shape === 'roundrect' || shape === 'rounded' || shape === 'roundedrect' || shape === 'rounded-rect' || shape === 'rounded_rect') {
    return { kind: 'roundrect', r: Math.max(0, Math.min((rIn ?? 2) * scale, W / 2, H / 2)) };
  }
  if (shape === 'polygon' && Array.isArray(o?.points)) {
    const pts = (o!.points as unknown[]).filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2 && p.every((x) => typeof x === 'number' && Number.isFinite(x))).slice(0, 2000)
      .map(([x, y]) => [x * scale, H - y * scale] as [number, number]);
    const clean = normalizePolygon(pts);
    if (clean.length >= 3) return { kind: 'polygon', pts: clean };
    warnings.push('board.outline 多邊形點數不足，改用矩形');
    return null;
  }
  warnings.push(`不支援的板子外型 "${shape}"，改用矩形`);
  return null;
}

/** STRATUM "Cutout" components are through-board cut-outs (e.g. a camera module sinking through the PCB). */
/** STRATUM field name for the module-to-hole gap is not fixed; accept any *cutout/hole/through* + *gap/clearance* key. */
function gapField(c: Record<string, unknown>): number | null {
  for (const [k, v] of Object.entries(c)) {
    if (/(cut-?out|hole|through|module|pocket|撈空|孔).*(gap|clear|間隙)|(gap|clear|間隙).*(cut-?out|hole|through|撈空|孔)/i.test(k)) {
      const n = parseNum(v); if (n !== null && n >= 0 && n < 10) return n;
    }
  }
  return null;
}

/** A real module mounted through a board opening (e.g. 後鏡頭模組（穿板，自動撈空）): keep the part AND cut the board. */
export function isThroughBoardModule(d: ComponentDef) {
  if (/^\s*(board\s*)?cut-?out\s*$/i.test(d.type)) return false;
  return /穿板|through[\s-]?board|自動[撈挖]空/i.test(`${d.name} ${d.type} ${d.spec ?? ''}`);
}

/**
 * Board outline polygons must be counter-clockwise for the geometry kernel (a clockwise loop is read as a hole and
 * the board vanishes). Allegro / ODB++ often write the profile clockwise, so normalise the winding here, and drop
 * consecutive duplicate points (ODB++ arcs can leave sub-micron segments).
 */
export function normalizePolygon(pts: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-4) out.push(p); }
  while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-4) out.pop();
  let a = 0;
  for (let i = 0; i < out.length; i++) { const p = out[i], q = out[(i + 1) % out.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a < 0 ? out.reverse() : out;
}

export function isBoardCutout(d: ComponentDef) {
  if (isThroughBoardModule(d)) return false;
  return /^\s*(board\s*)?cut-?out\s*$/i.test(d.type) || /撈空|挖空|board\s*cut-?out/i.test(`${d.type} ${d.spec ?? ''}`);
}

function zoneKind(s: string): KeepOutKind {
  const t = s.toLowerCase();
  if (/antenna|rf/.test(t)) return 'antenna';
  if (/therm|heat/.test(t)) return 'thermal';
  if (/connector|mating/.test(t)) return 'connector';
  if (/screw|mount/.test(t)) return 'screw';
  return 'general';
}

/**
 * Normalize a Version-3 placement JSON into world-frame PCB data.
 * Never throws on bad content: problems are reported in errors/warnings.
 * Never mutates the input.
 */
export function normalizePlacement(raw: unknown, conv: CoordinateConvention): NormalizedPcb {
  const root = validatePlacementRoot(raw);
  const errors = [...root.errors];
  const warnings = [...root.warnings];
  const empty: NormalizedPcb = { board: { width: 0, height: 0, thickness: 0, unit: 'mm' }, parts: [], holes: [], zones: [], unplacedComponentIds: [], warnings, errors };
  if (!isObj(raw) || errors.length) return empty;

  const b = raw.board as Record<string, unknown>;
  const unit = str(b.unit, 'mm').toLowerCase();
  const scale = unit === 'mm' || unit === '' ? 1 : unit === 'mil' ? 0.0254 : unit === 'inch' || unit === 'in' ? 25.4 : unit === 'cm' ? 10 : NaN;
  if (Number.isNaN(scale)) { errors.push(`不支援的板子單位 "${unit}"`); return empty; }
  if (scale !== 1) warnings.push(`板子單位 "${unit}" 已換算為 mm（×${scale}）`);
  const bw = dim(b.width, 'board.width', errors);
  const bh = dim(b.height, 'board.height', errors);
  let bt = dim(b.thickness, 'board.thickness', warnings);
  if (bt === null) { bt = 1.6; warnings.push('缺少 board.thickness，暫定為 1.6 mm'); }
  if (bw === null || bh === null) return empty;
  const board: NormalizedBoard = { width: bw * scale, height: bh * scale, thickness: bt * scale, unit: 'mm' as const };
  board.outline = parseOutline(b, board.width, board.height, scale, warnings);
  const proj = isObj(raw.project) ? raw.project : {};
  const hint = str(raw.productType ?? proj.productType ?? b.productType).trim();
  board.productHint = hint ? hint.slice(0, 40) : null;

  const defs = new Map<string, ComponentDef>();
  for (const c of raw.components as unknown[]) {
    if (!isObj(c)) { warnings.push('非物件格式的元件項目已略過'); continue; }
    const d = parseComponent(c, warnings);
    if (!d) continue;
    if (defs.has(d.id)) warnings.push(`元件 id 重複：${d.id}，保留第一個`);
    else defs.set(d.id, scaleDef(d, scale));
  }

  const parts: PartInstance[] = [];
  const boardCutouts: PartInstance[] = [];
  const holes: MountingHole[] = [];
  const placedIds = new Set<string>();
  const seenPlacement = new Set<string>();
  (raw.placements as unknown[]).forEach((pl, i) => {
    if (!isObj(pl)) { warnings.push(`placements[${i}] 不是物件，已略過`); return; }
    const pid = str(pl.id) || `placement-${i}`;
    if (seenPlacement.has(pid)) { warnings.push(`placement id 重複：${pid}，已略過`); return; }
    seenPlacement.add(pid);
    const cid = str(pl.componentId);
    const def = defs.get(cid);
    if (!def) { warnings.push(`Placement ${pid}：找不到 componentId "${cid}"，已略過`); return; }
    const pr: string[] = [];
    const x = coord(pl.x, `${def.name}.x`, pr);
    const y = coord(pl.y, `${def.name}.y`, pr);
    if (x === null || y === null) { warnings.push(...pr, `Placement ${pid}（${def.name}）已略過`); return; }
    let side = parseSide(pl.side);
    if (!side) { side = 'top'; warnings.push(`${def.name}（${pid}）：無法辨識 side "${str(pl.side)}"，假設為正面`); }
    const rotation = parseNum(pl.rotation) ?? 0;
    const pw = dim(pl.width, `${def.name}.placement.width`, pr);
    const ph = dim(pl.height, `${def.name}.placement.height`, pr);
    warnings.push(...pr);
    const src: SourcePlacement = { id: pid, componentId: cid, x: x * scale, y: y * scale, width: pw === null ? null : pw * scale, height: ph === null ? null : ph * scale, rotation, side };
    placedIds.add(cid);

    if (isMountingHole(def)) {
      const pad = def.padDiameter ?? src.width ?? 0;
      const hd = def.holeDiameter;
      const hw: string[] = [];
      if (!hd) hw.push('缺少 holeDiameter');
      const boxW = src.width ?? pad, boxH = src.height ?? pad;
      const f = placeInWorld(src.x, src.y, rotation, boxW, boxH, side, board.width, board.height, conv);
      const ss = normalizeScrewSize(def.screwSize);
      if (!ss) hw.push(`無法辨識 screwSize "${def.screwSize ?? ''}"，假設為 M2`);
      holes.push({ id: pid, componentId: cid, name: def.name, cx: f.cx, cy: f.cy, holeDiameter: hd ?? 2.2, padDiameter: pad || (hd ?? 2.2) * 2, screwSize: ss ?? 'M2', src, warnings: hw });
      return;
    }

    const pw2: string[] = [];
    let L = conv.sizeSource === 'component' ? def.icWidth : src.width;
    let W = conv.sizeSource === 'component' ? def.icHeight : src.height;
    if (L === null || W === null) {
      L = L ?? def.icWidth ?? src.width;
      W = W ?? def.icHeight ?? src.height;
      pw2.push('尺寸取自備用來源');
    }
    if (!L || !W) { warnings.push(`${def.name}（${pid}）：沒有可用的尺寸，已略過`); return; }
    if (src.width && src.height && def.icWidth && def.icHeight) {
      const same = near(src.width, def.icWidth) && near(src.height, def.icHeight);
      const swapped = near(src.width, def.icHeight) && near(src.height, def.icWidth);
      if (!same && !swapped) pw2.push(`placement 尺寸 ${src.width}×${src.height} 與封裝尺寸 ${def.icWidth}×${def.icHeight} 不一致`);
    }
    let h = def.icThickness;
    if (h === null) { h = 1; pw2.push('缺少 icThickness，暫定為 1 mm'); }
    else if (def.heightEstimated && !isSmallPassive(def.type, def.icWidth ?? 9, def.icHeight ?? 9)) pw2.push(`高度 ${h.toFixed(2)} mm 為依封裝推估（來源未提供），未驗證`);
    const boxW = src.width ?? L, boxH = src.height ?? W;
    const f = placeInWorld(src.x, src.y, rotation, boxW, boxH, side, board.width, board.height, conv);
    const pkg = classifyPackage(def);
    const connector = pkg === 'Connector' || pkg === 'SMA'
      ? classifyConnector(`${def.type} ${def.name} ${def.icPackage} ${def.partNumber} ${def.spec ?? ''}`, true)
      : null;
    const z0 = side === 'top' ? board.thickness : -h;
    const z1 = side === 'top' ? board.thickness + h : 0;
    const aabb = rotatedAabb(f.cx, f.cy, L, W, f.angleDeg);
    if (aabb.minX < -1e-6 || aabb.minY < -1e-6 || aabb.maxX > board.width + 1e-6 || aabb.maxY > board.height + 1e-6) {
      pw2.push('超出 PCB 外框');
    }
    const inst: PartInstance = { placementId: pid, componentId: cid, def, pkg, side, src, cx: f.cx, cy: f.cy, bodyL: L, bodyW: W, angleDeg: f.angleDeg, height: h, z0, z1, aabb, connector, warnings: pw2 };
    if (isBoardCutout(def)) { boardCutouts.push({ ...inst, z0: 0, z1: board.thickness, height: board.thickness }); return; }
    if (isThroughBoardModule(def)) {
      // module passes through the board: total height h measured across the board, (h − t) sticks out on its mounting side
      const t = board.thickness, out = Math.max(h - t, 0);
      inst.z0 = side === 'top' ? 0 : -out; inst.z1 = side === 'top' ? t + out : t;
      const gap = def.cutoutGap ?? 0.3;
      if (def.cutoutGap == null) pw2.push('穿板模組：JSON 未提供孔邊間隙，假設 0.3 mm');
      pw2.push(`穿板安裝：板子挖孔 ${(L + 2 * gap).toFixed(2)} × ${(W + 2 * gap).toFixed(2)} mm，模組凸出${side === 'top' ? '正' : '背'}面 ${out.toFixed(2)} mm`);
      const cdef = { ...def, name: `${def.name}（穿板撈空）`, type: 'Cutout' };
      boardCutouts.push({ ...inst, placementId: `${pid}:cut`, def: cdef, throughOf: pid, bodyL: L + 2 * gap, bodyW: W + 2 * gap, z0: 0, z1: t, height: t,
        aabb: rotatedAabb(f.cx, f.cy, L + 2 * gap, W + 2 * gap, f.angleDeg), warnings: [] });
    }
    parts.push(inst);
  });

  const unplacedComponentIds = [...defs.keys()].filter((id) => !placedIds.has(id));

  const zones: SourceZone[] = [];
  if (Array.isArray(raw.zones)) {
    (raw.zones as unknown[]).forEach((z, i) => {
      if (!isObj(z)) return;
      const zp: string[] = [];
      const zx = parseNum(z.x), zy = parseNum(z.y);
      const zw = dim(z.width ?? z.w, `zones[${i}].width`, zp), zh = dim(z.height ?? z.h, `zones[${i}].height`, zp);
      if (zx === null || zy === null || zw === null || zh === null) {
        warnings.push(`zones[${i}] 沒有矩形 x/y/width/height，保留於來源但不使用`);
        return;
      }
      const a = placeInWorld(zx * scale, zy * scale, 0, zw * scale, zh * scale, 'top', board.width, board.height, conv);
      const r = rotatedAabb(a.cx, a.cy, zw * scale, zh * scale, 0);
      const label = `${str(z.type)} ${str(z.name)} ${str(z.kind)}`;
      zones.push({ id: str(z.id) || `zone-${i}`, name: str(z.name, `區域 ${i + 1}`), kind: zoneKind(label), rect: r, side: (parseSide(z.side) ?? 'both'), zHeight: parseNum(z.zHeight ?? z.heightZ ?? z.zMax) });
    });
  }

  return { board, parts, holes, boardCutouts, zones, unplacedComponentIds, warnings, errors };
}

function near(a: number, b: number) { return Math.abs(a - b) < 0.01; }

function scaleDef(d: ComponentDef, s: number): ComponentDef {
  if (s === 1) return d;
  const k = (v: number | null) => (v === null ? null : v * s);
  return { ...d, icWidth: k(d.icWidth), icHeight: k(d.icHeight), icThickness: k(d.icThickness), holeDiameter: k(d.holeDiameter), padDiameter: k(d.padDiameter), heatsinkHeightMm: k(d.heatsinkHeightMm), keepOutMargin: k(d.keepOutMargin) };
}

export function sourceInfo(raw: unknown): { projectName: string; version: number | null } {
  if (!isObj(raw)) return { projectName: '未命名', version: null };
  const p = isObj(raw.project) ? raw.project : {};
  return { projectName: str(p.name, '未命名'), version: parseNum(p.version ?? raw.version) };
}
