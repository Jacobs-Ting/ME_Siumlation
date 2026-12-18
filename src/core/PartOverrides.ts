/**
 * User corrections of imported parts (ODB++ / STRATUM). The source data is never changed: corrections live in
 * the project (state.overrides.parts) and are applied every time the parts are normalized.
 * Keys are placement ids, which for ODB++ come from the reference designator, so corrections survive a re-import.
 */
import type { NormalizedPcb, PartInstance, PartOverride } from '../models/types';
import { rotatedAabb } from '../adapters/CoordinateAdapter';
import { isObj } from '../adapters/SchemaValidator';

export const OVERRIDE_FIELDS: { key: keyof PartOverride; label: string; unit: string }[] = [
  { key: 'height', label: '高度', unit: 'mm' },
  { key: 'bodyL', label: '長', unit: 'mm' },
  { key: 'bodyW', label: '寬', unit: 'mm' },
  { key: 'dx', label: 'X 偏移', unit: 'mm' },
  { key: 'dy', label: 'Y 偏移', unit: 'mm' },
  { key: 'rotation', label: '旋轉角', unit: '°' },
];

const fin = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);

/** Untrusted project JSON → clean overrides map. */
export function sanitizePartOverrides(v: unknown): Record<string, PartOverride> {
  const out: Record<string, PartOverride> = {};
  if (!isObj(v)) return out;
  for (const [id, o] of Object.entries(v).slice(0, 20000)) {
    if (!isObj(o) || id.length > 200) continue;
    const r: PartOverride = {
      height: fin(o.height, 0, 200), bodyL: fin(o.bodyL, 0.01, 1000), bodyW: fin(o.bodyW, 0.01, 1000),
      dx: fin(o.dx, -1000, 1000), dy: fin(o.dy, -1000, 1000), rotation: fin(o.rotation, -360, 360),
      excluded: o.excluded === true ? true : undefined,
      note: typeof o.note === 'string' && o.note ? o.note.slice(0, 300) : undefined,
      at: typeof o.at === 'string' ? o.at.slice(0, 40) : undefined,
    };
    for (const k of Object.keys(r) as (keyof PartOverride)[]) if (r[k] === undefined) delete r[k];
    if (hasEffect(r) || r.note) out[id] = r;
  }
  return out;
}

export function hasEffect(o: PartOverride | undefined) {
  return !!o && (o.excluded || OVERRIDE_FIELDS.some((f) => o[f.key] !== undefined));
}

const f2 = (v: number) => +v.toFixed(3);

/** Apply corrections to one normalized PCB (ids already prefixed). Returns a new object; input untouched. */
export function applyPartOverrides(pcb: NormalizedPcb, ov: Record<string, PartOverride> | undefined): NormalizedPcb {
  if (!ov || !Object.keys(ov).length) return pcb;
  const parts: PartInstance[] = [];
  const excluded: PartInstance[] = [...(pcb.excludedParts ?? [])];
  for (const p0 of pcb.parts) {
    const o = ov[p0.placementId];
    if (!o || !hasEffect(o)) { parts.push(p0); continue; }
    const orig = { height: p0.height, bodyL: p0.bodyL, bodyW: p0.bodyW, cx: p0.cx, cy: p0.cy, rotation: p0.src.rotation };
    const p: PartInstance = { ...p0, def: { ...p0.def }, warnings: [...p0.warnings], orig, edited: [] };
    const log: string[] = [];
    if (o.height !== undefined) {
      p.height = o.height;
      if (p.side === 'top') p.z1 = p.z0 + o.height; else p.z0 = p.z1 - o.height;
      p.def.heightEstimated = false;
      p.warnings = p.warnings.filter((w) => !/高度.*推估|缺少 icThickness/.test(w));
      log.push(`高度 ${f2(orig.height)} → ${f2(o.height)} mm`); p.edited!.push('height');
    }
    if (o.bodyL !== undefined) { p.bodyL = o.bodyL; log.push(`長 ${f2(orig.bodyL)} → ${f2(o.bodyL)} mm`); p.edited!.push('bodyL'); }
    if (o.bodyW !== undefined) { p.bodyW = o.bodyW; log.push(`寬 ${f2(orig.bodyW)} → ${f2(o.bodyW)} mm`); p.edited!.push('bodyW'); }
    if (o.dx) { p.cx += o.dx; log.push(`X 偏移 ${o.dx > 0 ? '+' : ''}${f2(o.dx)} mm`); p.edited!.push('dx'); }
    if (o.dy) { p.cy += o.dy; log.push(`Y 偏移 ${o.dy > 0 ? '+' : ''}${f2(o.dy)} mm`); p.edited!.push('dy'); }
    if (o.rotation !== undefined && Math.abs(o.rotation - orig.rotation) > 1e-9) {
      // source rotation is clockwise (STRATUM / ODB++ convention), world angle is counter-clockwise
      p.angleDeg = p0.angleDeg - (o.rotation - orig.rotation);
      log.push(`旋轉 ${f2(orig.rotation)}° → ${f2(o.rotation)}°`); p.edited!.push('rotation');
    }
    p.aabb = rotatedAabb(p.cx, p.cy, p.bodyL, p.bodyW, p.angleDeg);
    if (log.length) p.warnings.push(`使用者修正：${log.join('，')}${o.note ? `（${o.note}）` : ''}`);
    if (o.excluded) { p.edited!.push('excluded'); excluded.push(p); continue; }
    parts.push(p);
  }
  return { ...pcb, parts, excludedParts: excluded };
}

/** Short human summary of a correction, for the corrections table. */
export function overrideSummary(o: PartOverride): string {
  const s: string[] = [];
  if (o.excluded) s.push('排除於機構計算');
  for (const f of OVERRIDE_FIELDS) if (o[f.key] !== undefined) s.push(`${f.label} ${f2(o[f.key] as number)}${f.unit === '°' ? '°' : ` ${f.unit}`}`);
  return s.join('、') || '（僅備註）';
}

/** Small chip R/L/C/D whose estimated height does not matter mechanically (power inductors stay flagged). */
export function isSmallPassive(type: string, L: number, W: number) {
  return /^(Resistor|Capacitor|Inductor|Diode)$/i.test(type) && Math.max(L, W) <= 3.5 && Math.min(L, W) <= 2.0;
}
