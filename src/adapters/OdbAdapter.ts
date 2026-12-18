/**
 * ODB++ (Allegro / Mentor / Altium "ODB++ job") → STRATUM Version-3 placement object.
 *
 * Runs entirely in the browser. Only the few text files the mechanical import needs are extracted from the
 * archive (.zip / .tgz / .tar); copper, silkscreen, netlists are never read. The ODB++ data is treated as
 * untrusted text: no eval, sizes and counts are capped, unknown records are ignored.
 *
 * Output convention = ME Studio default (STRATUM): mm, origin = top-left of the board bbox, Y down,
 * placement (x, y) = top-left of the rotated footprint's axis-aligned box, rotation clockwise.
 */
import { gunzipSync, unzipSync } from 'fflate';
import { isSmallPassive } from '../core/PartOverrides';

export interface OdbResult {
  ok: boolean;
  raw?: Record<string, unknown>;
  errors: string[];
  warnings: string[];
  stats?: { step: string; parts: number; top: number; bottom: number; heightsFromOdb: number; heightsEstimated: number; holes: number; zones: number; units: string };
}

type Files = Map<string, Uint8Array>;
const MAX_FILE = 64 * 1024 * 1024;
const MAX_COMPONENTS = 20000;
const dec = new TextDecoder('utf-8', { fatal: false });

// ---------------------------------------------------------------- archive

export function isOdbArchiveName(name: string) { return /\.(zip|tgz|tar\.gz|tar)$/i.test(name); }

function untar(buf: Uint8Array, want: (p: string) => boolean): Files {
  const out: Files = new Map();
  let off = 0;
  while (off + 512 <= buf.length) {
    const hdr = buf.subarray(off, off + 512);
    if (hdr.every((b) => b === 0)) break;
    const field = (a: number, n: number) => { let s = ''; for (let i = a; i < a + n && hdr[i]; i++) s += String.fromCharCode(hdr[i]); return s; };
    let name = field(0, 100);
    const prefix = field(345, 155);
    if (prefix && field(257, 5) === 'ustar') name = `${prefix}/${name}`;
    const size = parseInt(field(124, 12).trim() || '0', 8) || 0;
    const type = String.fromCharCode(hdr[156] || 48);
    off += 512;
    if ((type === '0' || type === '\0') && size <= MAX_FILE && want(name)) out.set(name, buf.slice(off, off + size));
    off += Math.ceil(size / 512) * 512;
  }
  return out;
}

function readArchive(bytes: Uint8Array, fileName: string, want: (p: string) => boolean): Files {
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isGz = bytes[0] === 0x1f && bytes[1] === 0x8b;
  if (isZip) {
    const m = unzipSync(bytes, { filter: (f) => f.originalSize <= MAX_FILE && want(f.name) });
    return new Map(Object.entries(m));
  }
  if (isGz) return untar(gunzipSync(bytes), want);
  if (/\.tar$/i.test(fileName)) return untar(bytes, want);
  throw new Error('不是 .zip／.tgz／.tar 壓縮檔');
}

const norm = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '');

// ---------------------------------------------------------------- small helpers

const lines = (b: Uint8Array | undefined) => (b ? dec.decode(b).split(/\r?\n/) : []);
function unitsOf(ls: string[], fallback: number) {
  for (const l of ls.slice(0, 40)) { const m = /^\s*UNITS\s*=\s*(\w+)/i.exec(l); if (m) return /^mm$/i.test(m[1]) ? 1 : 25.4; }
  return fallback;
}
const num = (s: string | undefined) => { const v = Number(s); return Number.isFinite(v) ? v : NaN; };

/** "@0 .comp_height" lines → name→index; attribute part "1=0.0197,3=1;ID=…" → index→value */
function attrTable(ls: string[]) {
  const names = new Map<string, number>();
  const texts: string[] = [];
  for (const l of ls) {
    let m = /^@(\d+)\s+(\S+)/.exec(l); if (m) names.set(m[2].toLowerCase(), +m[1]);
    m = /^&(\d+)\s+(.*)$/.exec(l); if (m) texts[+m[1]] = m[2].trim();
  }
  return { names, texts };
}
function attrsOf(l: string): Map<number, string> {
  const out = new Map<number, string>();
  const i = l.indexOf(';'); if (i < 0) return out;
  const a = l.slice(i + 1).split(';')[0];
  for (const kv of a.split(',')) { const [k, v] = kv.split('='); if (/^\d+$/.test(k ?? '')) out.set(+k, v ?? ''); }
  return out;
}

// ---------------------------------------------------------------- matrix

interface MatrixLayer { name: string; type: string; context: string; row: number }
function parseMatrix(ls: string[]) {
  const steps: string[] = [];
  const layers: MatrixLayer[] = [];
  let block: Record<string, string> | null = null, kind = '';
  for (const raw of ls) {
    const l = raw.trim();
    const m = /^(STEP|LAYER)\s*\{/i.exec(l);
    if (m) { kind = m[1].toUpperCase(); block = {}; continue; }
    if (l === '}' && block) {
      if (kind === 'STEP' && block.NAME) steps.push(block.NAME.toLowerCase());
      if (kind === 'LAYER' && block.NAME) layers.push({ name: block.NAME.toLowerCase(), type: (block.TYPE ?? '').toUpperCase(), context: (block.CONTEXT ?? '').toUpperCase(), row: +(block.ROW ?? 0) });
      block = null; continue;
    }
    if (block) { const k = /^(\w+)\s*=\s*(.*)$/.exec(l); if (k) block[k[1].toUpperCase()] = k[2].trim(); }
  }
  return { steps, layers };
}

// ---------------------------------------------------------------- contours (profile, surfaces, CT outlines)

type Pt = [number, number];
interface Contour { pts: Pt[]; island: boolean; arcs: { r: number; sweep: number }[]; segs: [Pt, Pt][] }

function arcPts(s: Pt, e: Pt, c: Pt, cw: boolean, out: Pt[], arcs: Contour['arcs']) {
  const r = Math.hypot(s[0] - c[0], s[1] - c[1]);
  let a0 = Math.atan2(s[1] - c[1], s[0] - c[0]), a1 = Math.atan2(e[1] - c[1], e[0] - c[0]);
  let sweep = a1 - a0;
  if (cw) { if (sweep >= -1e-9) sweep -= 2 * Math.PI; } else if (sweep <= 1e-9) sweep += 2 * Math.PI;
  arcs.push({ r, sweep: Math.abs(sweep) });
  const n = Math.max(2, Math.min(64, Math.ceil(Math.abs(sweep) / (Math.PI / 24))));
  for (let i = 1; i <= n; i++) { const a = a0 + (sweep * i) / n; out.push([c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]); }
  void a1;
}

/** Parse OB/OS/OC/OE contour records (profile, surface features, package CT). Coordinates scaled by f. */
function parseContours(ls: string[], f: number): Contour[] {
  const out: Contour[] = [];
  let cur: Contour | null = null;
  for (const l of ls) {
    const t = l.trim().split(/\s+/);
    if (t[0] === 'OB') { cur = { pts: [[num(t[1]) * f, num(t[2]) * f]], island: (t[3] ?? 'I').toUpperCase() !== 'H', arcs: [], segs: [] }; }
    else if (cur && t[0] === 'OS') { const p: Pt = [num(t[1]) * f, num(t[2]) * f]; cur.segs.push([cur.pts[cur.pts.length - 1], p]); cur.pts.push(p); }
    else if (cur && t[0] === 'OC') {
      const s = cur.pts[cur.pts.length - 1];
      arcPts(s, [num(t[1]) * f, num(t[2]) * f], [num(t[3]) * f, num(t[4]) * f], (t[5] ?? 'Y').toUpperCase() === 'Y', cur.pts, cur.arcs);
    } else if (cur && t[0] === 'OE') {
      const ok = cur.pts.length >= 3 && cur.pts.every(([x, y]) => Number.isFinite(x) && Number.isFinite(y));
      if (ok) out.push(cur);
      cur = null;
    }
  }
  return out;
}
const bboxOf = (pts: Pt[]) => pts.reduce((b, [x, y]) => ({ minX: Math.min(b.minX, x), minY: Math.min(b.minY, y), maxX: Math.max(b.maxX, x), maxY: Math.max(b.maxY, y) }), { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
const area = (pts: Pt[]) => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);

// ---------------------------------------------------------------- eda/data packages

interface Pkg { name: string; box: [number, number, number, number]; outline: [number, number, number, number] | null; round: number | null; pins: Pt[] }
function parsePackages(ls: string[], f: number): Pkg[] {
  const pk: Pkg[] = [];
  let cur: Pkg | null = null, inPin = false, ct: string[] | null = null;
  for (const l of ls) {
    const t = l.split(';')[0].trim().split(/\s+/);
    if (t[0] === 'PKG') {
      cur = { name: t[1] ?? '', box: [num(t[3]) * f, num(t[4]) * f, num(t[5]) * f, num(t[6]) * f], outline: null, round: null, pins: [] };
      pk.push(cur); inPin = false; ct = null; continue;
    }
    if (!cur) continue;
    if (t[0] === 'PIN') { inPin = true; cur.pins.push([num(t[3]) * f, num(t[4]) * f]); continue; }
    if (t[0] === 'FGR' || t[0] === 'NET' || t[0] === 'SNT' || t[0] === 'LYR') { cur = null; continue; }
    if (inPin || cur.outline) { if (ct && t[0] !== 'CE') ct.push(l); continue; }
    if (t[0] === 'RC') { const x = num(t[1]) * f, y = num(t[2]) * f; cur.outline = [x, y, x + num(t[3]) * f, y + num(t[4]) * f]; }
    else if (t[0] === 'CR') { const x = num(t[1]) * f, y = num(t[2]) * f, r = num(t[3]) * f; cur.outline = [x - r, y - r, x + r, y + r]; cur.round = 2 * r; }
    else if (t[0] === 'SQ') { const x = num(t[1]) * f, y = num(t[2]) * f, s = num(t[3]) * f; cur.outline = [x - s, y - s, x + s, y + s]; }
    else if (t[0] === 'CT') ct = [];
    else if (t[0] === 'CE' && ct) {
      const cs = parseContours(ct, f); ct = null;
      if (cs.length) { const b = bboxOf(cs.flatMap((c) => c.pts)); cur.outline = [b.minX, b.minY, b.maxX, b.maxY]; }
    } else if (ct) ct.push(l);
  }
  return pk;
}

// ---------------------------------------------------------------- components

interface Cmp { pkg: number; x: number; y: number; rot: number; mirror: boolean; ref: string; part: string; value: string; hOdb: number | null; pins: Map<number, Pt> }
function parseComponents(ls: string[], f: number, warnings: string[]): Cmp[] {
  const { names } = attrTable(ls);
  const hIdx = names.get('.comp_height');
  const out: Cmp[] = [];
  let cur: Cmp | null = null;
  for (const l of ls) {
    if (l.startsWith('CMP ')) {
      if (out.length >= MAX_COMPONENTS) { warnings.push(`元件數超過 ${MAX_COMPONENTS}，其餘略過`); break; }
      const t = l.split(';')[0].trim().split(/\s+/);
      const a = attrsOf(l);
      const h = hIdx !== undefined && a.has(hIdx) ? num(a.get(hIdx)) * f : NaN;
      cur = { pkg: +t[1], x: num(t[2]) * f, y: num(t[3]) * f, rot: num(t[4]) || 0, mirror: (t[5] ?? 'N').toUpperCase() === 'M', ref: (t[6] ?? '').slice(0, 40), part: (t[7] && t[7] !== '???' ? t[7] : '').slice(0, 80), value: '', hOdb: Number.isFinite(h) && h > 0 ? h : null, pins: new Map() };
      if (!Number.isFinite(cur.x) || !Number.isFinite(cur.y)) { cur = null; continue; }
      out.push(cur);
    } else if (cur && l.startsWith('PRP ')) {
      const m = /^PRP\s+(\S+)\s+'([^']*)'/.exec(l);
      if (m && /^PART_NAME$/i.test(m[1])) cur.part = m[2].slice(0, 80);
      if (m && /^VALUE$/i.test(m[1])) cur.value = m[2].slice(0, 60);
    } else if (cur && l.startsWith('TOP ')) {
      const t = l.split(';')[0].trim().split(/\s+/);
      if (cur.pins.size < 4000) cur.pins.set(+t[1], [num(t[2]) * f, num(t[3]) * f]);
    }
  }
  return out;
}

/** Fit (rotation cw, mirror) so that package pins land on the board pin positions. */
function fitTransform(c: Cmp, p: Pkg | undefined, side: 'top' | 'bottom') {
  const cands: { rot: number; mir: boolean }[] = [];
  for (const r of [c.rot, -c.rot]) for (const m of [c.mirror, !c.mirror, side === 'bottom']) cands.push({ rot: r, mir: m });
  const apply = (q: Pt, rot: number, mir: boolean): Pt => {
    const x = mir ? -q[0] : q[0], y = q[1];
    const a = (rot * Math.PI) / 180, co = Math.cos(a), si = Math.sin(a);
    return [c.x + x * co + y * si, c.y - x * si + y * co]; // clockwise
  };
  let best = { rot: c.rot, mir: c.mirror || side === 'bottom', err: Infinity };
  const pairs = p ? [...c.pins].filter(([i]) => p.pins[i]).map(([i, w]) => [p.pins[i], w] as [Pt, Pt]) : [];
  if (pairs.length >= 1) {
    for (const k of cands) {
      let e = 0;
      for (const [q, w] of pairs) { const v = apply(q, k.rot, k.mir); e += (v[0] - w[0]) ** 2 + (v[1] - w[1]) ** 2; }
      if (e < best.err - 1e-12) best = { ...k, err: e };
    }
    best.err = Math.sqrt(best.err / pairs.length);
  }
  return { ...best, apply: (q: Pt) => apply(q, best.rot, best.mir), checked: pairs.length };
}

// ---------------------------------------------------------------- heuristics

const CHIP_H: Record<string, number> = { '01005': 0.15, '0201': 0.33, '0402': 0.55, '0603': 0.9, '0805': 1.25, '1206': 1.6, '1210': 1.6, '2010': 0.7, '2512': 0.7, '1005': 0.55, '1608': 0.9, '2012': 1.25, '3216': 1.6 };
/** Height when the ODB++ has no .comp_height (always flagged as estimated). */
export function estimateHeight(ref: string, pkg: string, part: string, L: number, W: number): number {
  const s = `${pkg} ${part}`.toUpperCase();
  const chip = /(?:^|[^0-9])(01005|0201|0402|0603|0805|1206|1210|2010|2512|1005|1608|2012|3216)(?![0-9])/.exec(s);
  if (chip && /^(R|C|L|FB|D|LED)\w*\d/i.test(ref)) return CHIP_H[chip[1]];
  if (/^(TP|FID|MK)/i.test(ref) || /TEST\s*POINT|FIDUCIAL|^TP[-_]/i.test(s)) return 0.05;
  if (/BGA|QFN|DFN|LGA|WLCSP|CSP/.test(s)) return Math.min(1.2, 0.6 + Math.min(L, W) * 0.02);
  if (/SOT|SOD|SC70|SC-70|SON/.test(s)) return 1.1;
  if (/SOP|SOIC|TSSOP|MSOP|QFP/.test(s)) return 1.6;
  return Math.min(2, Math.max(0.5, Math.min(L, W) * 0.3));
}

function typeOf(ref: string, text: string): { type: string; category: string } {
  const p = (/^[A-Za-z]+/.exec(ref)?.[0] ?? '').toUpperCase();
  const t = text.toUpperCase();
  if (/RJ-?45|USB|HDMI|SMA\b|U\.?FL|IPEX|B2B|BTB|FPC|ZIF|SIM|SD\s*CARD|DC\s*JACK|AUDIO\s*JACK/.test(t)) return { type: 'Connector', category: 'Connector' };
  if (/^(J|P|CN|CON|JP|X)$/.test(p) && !/XTAL|CRYSTAL|OSC/.test(t)) return { type: 'Connector', category: 'Connector' };
  if (/^(ANT|AE|E)$/.test(p) || /ANTENNA/.test(t)) return { type: 'Antenna', category: 'RF' };
  if (/^(SW|S|K|KEY|BTN)$/.test(p)) return { type: 'Switch', category: 'Mechanical' };
  if (/^(U|IC|Q|VR)$/.test(p)) return { type: 'IC', category: 'IC' };
  if (/^(Y|XTAL|OSC|X)$/.test(p)) return { type: 'Crystal', category: 'Passive' };
  if (/^(R|RN|RA)$/.test(p)) return { type: 'Resistor', category: 'Passive' };
  if (/^(C|CN|CD|CE|CT)$/.test(p)) return { type: 'Capacitor', category: 'Passive' };
  if (/^(L|FB|FLT|T)$/.test(p)) return { type: 'Inductor', category: 'Passive' };
  if (/^(D|LED|ZD|TVS)$/.test(p)) return { type: 'Diode', category: 'Passive' };
  if (/^F$/.test(p)) return { type: 'Fuse', category: 'Passive' };
  if (/^(BT|BAT)$/.test(p)) return { type: 'Battery', category: 'Power' };
  if (/^(TP|FID|MK|M)$/.test(p)) return { type: 'Marker', category: 'Mechanical' };
  return { type: 'Component', category: 'Other' };
}
const isHoleRef = (ref: string, pkg: string) => /^(H|MH|MTG|HOLE)\d/i.test(ref) || /^(HOLE|MTG|MOUNT|SCREW)/i.test(pkg);
function screwFor(d: number) { return d < 1.9 ? 'M1.6' : d < 2.45 ? 'M2' : d < 3.0 ? 'M2.5' : d < 3.9 ? 'M3' : d < 4.9 ? 'M4' : 'M5'; }

// ---------------------------------------------------------------- main

export function parseOdbArchive(bytes: Uint8Array, fileName: string): OdbResult {
  const errors: string[] = [], warnings: string[] = [];
  try {
    // pass 1: locate the job root (…/matrix/matrix)
    const first = readArchive(bytes, fileName, (p) => /(^|\/)(matrix\/matrix|misc\/info|misc\/attrlist)$/i.test(norm(p)));
    const mPath = [...first.keys()].find((k) => /(^|\/)matrix\/matrix$/i.test(norm(k)));
    if (!mPath) return { ok: false, errors: ['壓縮檔內找不到 ODB++ 的 matrix/matrix，這不是 ODB++ job'], warnings };
    const root = norm(mPath).replace(/matrix\/matrix$/i, '');
    const get = (fs: Files, rel: string) => { for (const [k, v] of fs) if (norm(k).toLowerCase() === (root + rel).toLowerCase()) return v; return undefined; };
    const info = lines(get(first, 'misc/info'));
    const jobUnit = unitsOf(info, 25.4);
    const jobName = (info.find((l) => /^JOB_NAME=/i.test(l))?.split('=')[1] ?? fileName.replace(/\.\w+$/, '')).trim().slice(0, 80);
    const srcApp = (info.find((l) => /^ODB_SOURCE=|^SAVE_APP=/i.test(l))?.split('=')[1] ?? '').trim().slice(0, 80);
    const matrix = parseMatrix(lines(get(first, 'matrix/matrix')));
    const compLayers = matrix.layers.filter((l) => l.type === 'COMPONENT');
    const drillLayers = matrix.layers.filter((l) => l.type === 'DRILL' && l.context === 'BOARD' && !/back|bd|sour/i.test(l.name));
    const heightLayers = matrix.layers.filter((l) => /^height[_-]?(top|bot)/i.test(l.name));
    if (!compLayers.length) warnings.push('matrix 沒有 COMPONENT 層，只匯入板框');

    // pass 2: the files of every step we might use
    const layerFiles = new Set([...compLayers.map((l) => `${l.name}/components`), ...drillLayers.flatMap((l) => [`${l.name}/features`, `${l.name}/tools`]), ...heightLayers.map((l) => `${l.name}/features`)]);
    const fs = readArchive(bytes, fileName, (p) => {
      const q = norm(p).toLowerCase();
      if (!q.startsWith(root.toLowerCase() + 'steps/')) return false;
      const rest = q.slice(root.length + 6).split('/');
      if (rest.length === 2) return ['profile', 'stephdr', 'attrlist'].includes(rest[1]);
      if (rest.length === 3) return rest[1] === 'eda' && rest[2] === 'data';
      if (rest.length === 4 && rest[1] === 'layers') return layerFiles.has(`${rest[2]}/${rest[3]}`);
      return false;
    });
    const stepNames = [...new Set([...fs.keys()].map((k) => norm(k).slice(root.length + 6).split('/')[0].toLowerCase()))];
    const withComps = stepNames.filter((s) => compLayers.some((l) => get(fs, `steps/${s}/layers/${l.name}/components`)));
    const pool = withComps.length ? withComps : stepNames.filter((s) => get(fs, `steps/${s}/profile`));
    if (!pool.length) return { ok: false, errors: ['ODB++ 裡沒有可用的 step（缺少 profile）'], warnings };
    const step = pool.find((s) => !/panel|pnl|array|arr/i.test(s)) ?? pool[0];
    if (pool.length > 1) warnings.push(`ODB++ 有多個 step（${pool.join('、')}），使用「${step}」`);
    const S = (rel: string) => get(fs, `steps/${step}/${rel}`);

    // board outline
    const profL = lines(S('profile'));
    const cont = parseContours(profL, unitsOf(profL, jobUnit));
    const islands = cont.filter((c) => c.island).sort((a, b) => area(b.pts) - area(a.pts));
    if (!islands.length) return { ok: false, errors: ['profile 沒有板框'], warnings };
    if (islands.length > 1) warnings.push(`profile 有 ${islands.length} 個外框區塊，使用最大的一塊`);
    const outer = islands[0];
    const bb = bboxOf(outer.pts);
    const W = bb.maxX - bb.minX, H = bb.maxY - bb.minY;
    const toSrc = (x: number, y: number): Pt => [x - bb.minX, bb.maxY - y];
    const board: Record<string, unknown> = { width: +W.toFixed(3), height: +H.toFixed(3), unit: 'mm' };
    const axisSegs = outer.segs.every(([a, b]) => Math.abs(a[0] - b[0]) < 1e-4 || Math.abs(a[1] - b[1]) < 1e-4);
    const quarter = outer.arcs.every((a) => Math.abs(a.sweep - Math.PI / 2) < 0.02);
    const r0 = outer.arcs[0]?.r ?? 0;
    const polyArea = area(outer.pts), rectArea = W * H;
    if (axisSegs && outer.arcs.length === 0 && Math.abs(polyArea - rectArea) < rectArea * 1e-4) board.shape = 'rect';
    else if (axisSegs && outer.arcs.length === 4 && quarter && outer.arcs.every((a) => Math.abs(a.r - r0) < 1e-3)) { board.shape = 'roundrect'; board.cornerRadius = +r0.toFixed(4); }
    else board.outline = { shape: 'polygon', points: outer.pts.slice(0, 2000).map(([x, y]) => toSrc(x, y).map((v) => +v.toFixed(4))) };

    // thickness
    const att = [...lines(get(first, 'misc/attrlist')), ...lines(S('attrlist'))];
    const tl = att.find((l) => /^\s*\.board_thickness\s*=/i.test(l));
    const tAtt = tl ? num(tl.split('=')[1]) * unitsOf(lines(get(first, 'misc/attrlist')), jobUnit) : NaN;
    if (Number.isFinite(tAtt) && tAtt > 0.1 && tAtt < 20) board.thickness = +tAtt.toFixed(3);
    else warnings.push('ODB++ 沒有 .board_thickness，板厚暫定 1.6 mm');

    // packages
    const edaL = lines(S('eda/data'));
    const pkgs = parsePackages(edaL, unitsOf(edaL, jobUnit));
    if (!pkgs.length) warnings.push('eda/data 沒有封裝資料，元件尺寸無法取得');

    // drill hits (for mounting-hole diameters)
    const hits: { x: number; y: number; d: number }[] = [];
    for (const dl of drillLayers) {
      const fl = lines(S(`layers/${dl.name}/features`));
      const fu = unitsOf(fl, jobUnit);
      const sym: number[] = [];
      for (const l of fl) {
        const m = /^\$(\d+)\s+r([\d.]+)/i.exec(l); if (m) { sym[+m[1]] = fu === 1 ? +m[2] / 1000 : (+m[2] / 1000) * 25.4; continue; }
        if (l.startsWith('P ')) { const t = l.split(';')[0].split(/\s+/); const d = sym[+t[3]]; if (d) hits.push({ x: num(t[1]) * fu, y: num(t[2]) * fu, d }); }
      }
    }

    // components
    const components: Record<string, unknown>[] = [], placements: Record<string, unknown>[] = [];
    let nTop = 0, nBot = 0, hOdb = 0, hEst = 0, hEstSmall = 0, nHoles = 0, badFit = 0;
    const usedIds = new Set<string>();
    const sides: { layer: MatrixLayer; side: 'top' | 'bottom' }[] = [];
    const ordered = [...compLayers].sort((a, b) => a.row - b.row);
    ordered.forEach((l, i) => sides.push({ layer: l, side: /bot|bottom|_-_|\b2\b/i.test(l.name) ? 'bottom' : /top|_\+_/i.test(l.name) ? 'top' : i === 0 ? 'top' : 'bottom' }));
    for (const { layer, side } of sides) {
      const cl = lines(S(`layers/${layer.name}/components`));
      if (!cl.length) continue;
      for (const c of parseComponents(cl, unitsOf(cl, jobUnit), warnings)) {
        const p = pkgs[c.pkg];
        if (!p) { warnings.push(`${c.ref}：找不到封裝 #${c.pkg}，已略過`); continue; }
        const box = p.outline ?? p.box;
        const L = box[2] - box[0], Wd = box[3] - box[1];
        if (!(L > 0.01 && Wd > 0.01)) { warnings.push(`${c.ref}：封裝 ${p.name} 沒有外形尺寸，已略過`); continue; }
        const fit = fitTransform(c, p, side);
        if (fit.checked && fit.err > 0.15) badFit++;
        const [wx, wy] = fit.apply([(box[0] + box[2]) / 2, (box[1] + box[3]) / 2]);
        const rot = ((fit.rot % 360) + 360) % 360;
        const a = (rot * Math.PI) / 180, co = Math.abs(Math.cos(a)), si = Math.abs(Math.sin(a));
        const bw = L * co + Wd * si, bh = L * si + Wd * co;
        const [sx, sy] = toSrc(wx, wy);
        let id = `odb-${side === 'top' ? 't' : 'b'}-${c.ref || 'X'}`;
        for (let k = 2; usedIds.has(id); k++) id = `odb-${side === 'top' ? 't' : 'b'}-${c.ref}-${k}`;
        usedIds.add(id);
        const name = c.part ? `${c.ref} ${c.part}` : c.ref;
        const base = { id, name, vendor: '', partNumber: c.part, icPackage: p.name.slice(0, 60), icWidth: +L.toFixed(4), icHeight: +Wd.toFixed(4), packageSpec: `${p.name}${c.value ? ` ${c.value}` : ''}`.slice(0, 160), refDes: c.ref };
        if (isHoleRef(c.ref, p.name)) {
          const near = hits.filter((q) => Math.hypot(q.x - wx, q.y - wy) < 0.6).sort((q1, q2) => q2.d - q1.d)[0];
          const nm = /D(\d{2,3})\b/i.exec(p.name);
          const hd = near?.d ?? (nm ? +nm[1] / 100 : null);
          if (hd && hd >= 1 && hd <= 8) {
            components.push({ ...base, type: 'Mounting Hole', category: 'Mechanical', icPackage: 'hole', icThickness: 0, holeDiameter: +hd.toFixed(3), padDiameter: +(p.round ?? Math.min(L, Wd)).toFixed(3), screwSize: screwFor(hd), heightSource: near ? 'odb-drill' : 'package-name' });
            placements.push({ id: `p-${id}`, componentId: id, x: +(sx - L / 2).toFixed(4), y: +(sy - Wd / 2).toFixed(4), width: +L.toFixed(4), height: +Wd.toFixed(4), rotation: 0, side });
            nHoles++;
            continue;
          }
        }
        const est = c.hOdb === null;
        const hgt = est ? estimateHeight(c.ref, p.name, c.part, L, Wd) : c.hOdb!;
        if (est) hEst++; else hOdb++;
        const tc = typeOf(c.ref, `${c.part} ${p.name} ${c.value}`);
        if (est && isSmallPassive(tc.type, L, Wd)) hEstSmall++;
        components.push({ ...base, ...tc, icThickness: +hgt.toFixed(4), heightSource: est ? 'estimated' : 'odb' });
        placements.push({ id: `p-${id}`, componentId: id, x: +(sx - bw / 2).toFixed(4), y: +(sy - bh / 2).toFixed(4), width: +L.toFixed(4), height: +Wd.toFixed(4), rotation: +rot.toFixed(3), side });
        if (side === 'top') nTop++; else nBot++;
      }
    }
    if (badFit) warnings.push(`${badFit} 個元件的 pin 位置與封裝對不上（> 0.15 mm），位置可能有偏差`);
    if (hEst) warnings.push(`${hEst} 個元件 ODB++ 沒有高度（.comp_height），已依封裝推估：其中 ${hEstSmall} 顆是小型 R／L／C／D（0603、0402 等，不影響機構，不逐顆提示）；其餘 ${hEst - hEstSmall} 顆標示「未驗證」，可在元件屬性修正`);

    // height-restriction areas → zones
    const zones: Record<string, unknown>[] = [];
    for (const hl of heightLayers) {
      const fl = lines(S(`layers/${hl.name}/features`));
      const fu = unitsOf(fl, jobUnit);
      const { names } = attrTable(fl);
      const mh = names.get('.drc_max_height');
      let attrsNow: Map<number, string> | null = null, buf: string[] = [];
      const flush = () => {
        if (!attrsNow) return;
        const cs = parseContours(buf, fu).filter((c) => c.island);
        const zh = mh !== undefined && attrsNow.has(mh) ? num(attrsNow.get(mh)) * fu : NaN;
        for (const c of cs) {
          const b = bboxOf(c.pts);
          const [x0, y0] = toSrc(b.minX, b.maxY);
          const rectish = Math.abs(area(c.pts) - (b.maxX - b.minX) * (b.maxY - b.minY)) < (b.maxX - b.minX) * (b.maxY - b.minY) * 0.02;
          zones.push({ id: `odb-${hl.name}-${zones.length + 1}`, name: `限高區${Number.isFinite(zh) ? ` ≤ ${zh.toFixed(2)} mm` : ''}${rectish ? '' : '（外框近似）'}`, type: 'Height Restriction', x: +x0.toFixed(4), y: +y0.toFixed(4), width: +(b.maxX - b.minX).toFixed(4), height: +(b.maxY - b.minY).toFixed(4), side: /bot/i.test(hl.name) ? 'bottom' : 'top', zHeight: Number.isFinite(zh) ? +zh.toFixed(3) : null });
        }
        attrsNow = null; buf = [];
      };
      for (const l of fl) {
        if (/^S\s/.test(l)) { flush(); attrsNow = attrsOf(l); continue; }
        if (/^SE\b/.test(l)) { flush(); continue; }
        if (attrsNow) buf.push(l);
      }
      flush();
    }

    // board cut-outs from profile holes
    for (const hc of cont.filter((c) => !c.island)) {
      const b = bboxOf(hc.pts);
      const [x0, y0] = toSrc(b.minX, b.maxY);
      const id = `odb-cut-${components.length}`;
      const rectish = Math.abs(area(hc.pts) - (b.maxX - b.minX) * (b.maxY - b.minY)) < (b.maxX - b.minX) * (b.maxY - b.minY) * 0.02;
      if (!rectish) warnings.push(`板內挖空（${(b.maxX - b.minX).toFixed(1)}×${(b.maxY - b.minY).toFixed(1)} mm）不是矩形，以外框矩形近似`);
      components.push({ id, name: '板內挖空（ODB++ profile）', type: 'Cutout', category: 'Mechanical', icWidth: +(b.maxX - b.minX).toFixed(4), icHeight: +(b.maxY - b.minY).toFixed(4), icThickness: 0.1, icPackage: 'Custom', packageSpec: '板內撈空（貫穿）' });
      placements.push({ id: `p-${id}`, componentId: id, x: +x0.toFixed(4), y: +y0.toFixed(4), width: +(b.maxX - b.minX).toFixed(4), height: +(b.maxY - b.minY).toFixed(4), rotation: 0, side: 'top' });
    }

    const raw = {
      project: { name: jobName, version: 3, sourceFormat: 'ODB++', sourceFile: fileName.slice(0, 120), sourceApp: srcApp, odbStep: step },
      board, components, placements, zones, thermal: {},
    };
    return { ok: true, raw, errors, warnings, stats: { step, parts: nTop + nBot, top: nTop, bottom: nBot, heightsFromOdb: hOdb, heightsEstimated: hEst, holes: nHoles, zones: zones.length, units: jobUnit === 1 ? 'mm' : 'inch' } };
  } catch (e) {
    return { ok: false, errors: [`ODB++ 解析失敗：${(e as Error).message}`], warnings };
  }
}
