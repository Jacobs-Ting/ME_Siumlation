// Applies a product choice to the project: template enclosure parameters, material, and the
// generated objects (side keys, SIM tray, bottom ports, crown, auto antenna breaks). Generated
// objects carry the "prod-" id prefix so re-applying replaces them instead of piling up.
import type { Face, MEProjectState, NormalizedPcb, PhoneParams, ProductState, ProductType, SideFace4, Vent } from '../models/types';
import { computeAssemblyAndLayout } from './BuildPipeline';
import type { AssemblyModel, EnclosureLayout } from './EnclosureEngine';
import { newCutout } from './CutoutEngine';
import { newPanelFeature } from './PanelFeatureEngine';
import { rearCameras, templateEnclosure } from './ProductEngine';
import type { Detection } from './ProductDetector';

export const GEN = 'prod-';
let n = 0;
const gid = (k: string) => `${GEN}${k}-${Date.now().toString(36)}-${(n++).toString(36)}`;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Defaults for the dialog from a detection result. */
export function choicesFromDetection(det: Detection, cur: ProductState): ProductState {
  const p: ProductState = structuredClone(cur);
  p.type = det.type;
  p.detected = { type: det.type, confidence: det.confidence };
  const ph = p.phone;
  ph.cameraFacing = {};
  // cameras on the bottom side look out of the back; top-side cameras face the display side (front camera)
  for (const c of det.byRole.camera) {
    const t = `${c.def.name} ${c.def.spec ?? ''}`;
    ph.cameraFacing[c.placementId] = /後|REAR|BACK|MAIN|主鏡|廣角|WIDE|TELE/i.test(t) && !/前|FRONT|SELFIE/i.test(t) ? 'rear' : /前|FRONT|SELFIE|自拍/i.test(t) ? 'front' : c.side === 'bottom' ? 'rear' : 'front';
  }
  // with several cameras on one side and none on the other, the biggest top-side one is usually rear (through-board modules)
  const facing = Object.values(ph.cameraFacing);
  if (facing.length >= 2 && facing.every((f) => f === 'front') && !det.byRole.camera.some((c) => /前|FRONT|SELFIE/i.test(c.def.name))) {
    const sorted = [...det.byRole.camera].sort((a, b) => b.bodyL * b.bodyW - a.bodyL * a.bodyW);
    sorted.slice(0, -1).forEach((c) => { ph.cameraFacing[c.placementId] = 'rear'; });
  }
  ph.antennaContacts = [...det.byRole.antennaContact, ...det.byRole.pogo.filter((q) => /ANT/i.test(q.def.name))].map((q) => q.placementId);
  ph.exposedPogo = det.byRole.pogo.filter((q) => !ph.antennaContacts.includes(q.placementId)).map((q) => q.placementId);
  ph.features = {
    antennaBreaks: ph.frameMaterial === 'aluminum',
    cameraBump: det.byRole.camera.length > 0,
    frontCamera: det.byRole.camera.length > 0,
    receiverGrille: det.byRole.receiver.length > 0,
    sideKeys: true,
    bottomPorts: true,
    simTray: det.byRole.sim.length > 0,
    pogoExposed: ph.exposedPogo.length > 0,
  };
  const ppg = det.byRole.ppg[0];
  p.watch.sensorPart = ppg ? ppg.placementId : null;
  p.watch.sensorWindow = !!ppg;
  p.watch.shape = det.board.circle || det.board.long - det.board.short < 3 ? 'round' : 'square';
  p.watch.crown = true;
  return p;
}

function nearestSide(a: { minX: number; maxX: number; minY: number; maxY: number }, L: EnclosureLayout): [SideFace4, number] {
  const i = L.inner;
  const g: [SideFace4, number][] = [['left', a.minX - i.minX], ['right', i.maxX - a.maxX], ['front', a.minY - i.minY], ['rear', i.maxY - a.maxY]];
  return g.reduce((x, y) => (y[1] < x[1] ? y : x));
}
const along = (f: Face, x: number, y: number) => (f === 'front' || f === 'rear' ? x : y);

export interface Opening { face: Face; u: number; hw: number }
export function openingsOf(s: Pick<MEProjectState, 'cutouts' | 'panelFeatures'>): Opening[] {
  return [...s.cutouts.map((x) => ({ face: x.face, u: x.cu, hw: (x.shape === 'circle' ? x.diameter / 2 : x.width / 2) + x.tolerance })),
    ...s.panelFeatures.map((f) => ({ face: f.face, u: f.cu, hw: f.size / 2 + f.clearance }))];
}

/**
 * Two breaks per feed (one each side, `breakOffset` away). A break is moved further from its feed
 * until it clears openings (keys, SIM tray, ports) and other feeds by ≥ 1.5 mm; breaks that would
 * have to sit on the corner radius or within 2 mm of a feed are dropped (the DRC then reports it).
 */
export function autoBreaks(ph: PhoneParams, A: AssemblyModel, L: EnclosureLayout, openings: Opening[] = []): PhoneParams['breaks'] {
  const out: PhoneParams['breaks'] = [];
  const feeds = ph.antennaContacts.map((id) => A.parts.find((q) => q.placementId === id)).filter((p): p is NonNullable<typeof p> => !!p)
    .map((p) => { const [face] = nearestSide(p.aabb, L); return { p, face, u: along(face, p.cx, p.cy) }; });
  const w = ph.breakWidth;
  // contacts on the same face closer than 10 mm are one antenna (feed + ground spring): one break pair around the group
  const groups: { face: SideFace4; lo: number; hi: number }[] = [];
  for (const f of [...feeds].sort((x, y) => x.u - y.u)) {
    const g = groups.find((q) => q.face === f.face && f.u - q.hi < 10);
    if (g) g.hi = Math.max(g.hi, f.u); else groups.push({ face: f.face, lo: f.u, hi: f.u });
  }
  for (const g of groups) {
    const o = L.outer;
    const [u0, u1] = g.face === 'front' || g.face === 'rear' ? [o.minX, o.maxX] : [o.minY, o.maxY];
    const lo = u0 + L.outerRadius + w, hi = u1 - L.outerRadius - w;
    for (const s of [-1, 1]) {
      let bu = s < 0 ? g.lo - ph.breakOffset : g.hi + ph.breakOffset;
      const clear = (x: number) => openings.every((q) => q.face !== g.face || Math.abs(q.u - x) >= q.hw + w / 2 + 1.5)
        && feeds.every((f) => f.face !== g.face || Math.abs(f.u - x) >= 2 + w / 2);
      for (let k = 0; k < 30 && !clear(bu); k++) bu += s * 1;
      if (bu < lo || bu > hi || !clear(bu)) continue;
      if (out.some((b) => b.face === g.face && Math.abs(b.u - bu) < 3)) continue;
      out.push({ id: `brk-${(n++).toString(36)}`, face: g.face, u: r1(bu), width: w, auto: true });
    }
  }
  return out;
}

export function phoneFaces(L: EnclosureLayout): { keys: SideFace4; bottom: SideFace4; top: SideFace4 } {
  const P = L.product!;
  if (P.longAxis === 'x') return { keys: 'rear', bottom: P.topSign > 0 ? 'left' : 'right', top: P.topSign > 0 ? 'right' : 'left' };
  return { keys: 'right', bottom: P.topSign > 0 ? 'front' : 'rear', top: P.topSign > 0 ? 'rear' : 'front' };
}

/** Apply the dialog result. Mutates `s` (call inside app.commit). */
export function applyProduct(s: MEProjectState, pcbs: NormalizedPcb[], choice: ProductState, det: Detection | null) {
  const type: ProductType = choice.type;
  s.cutouts = s.cutouts.filter((c) => !c.id.startsWith(GEN));
  s.ventilation = s.ventilation.filter((v) => !v.id.startsWith(GEN));
  s.panelFeatures = s.panelFeatures.filter((f) => !f.id.startsWith(GEN));
  s.product = { ...structuredClone(choice), confirmed: true };
  Object.assign(s.enclosure, templateEnclosure(type, s.enclosure, choice.phone));
  if (type === 'phone') {
    const metal = choice.phone.frameMaterial === 'aluminum';
    Object.assign(s.enclosure, { materialCategory: metal ? 'metal' : 'plastic', material: metal ? 'Aluminum' : 'PC', hairline: false });
  } else if (type === 'tws-bud' || type === 'tws-case') {
    Object.assign(s.enclosure, { materialCategory: 'plastic', material: 'PC' });
  }
  if (type === 'box') return;
  const { assembly: A, layout: L } = computeAssemblyAndLayout(s, pcbs);
  if (!L.product) return;
  const band = (L.inner.minZ + L.splitZ) / 2;

  if (type === 'phone') {
    const ph = s.product.phone;
    const F = phoneFaces(L);
    const o = L.outer;
    const longLo = L.product.longAxis === 'x' ? o.minX : o.minY, longHi = L.product.longAxis === 'x' ? o.maxX : o.maxY;
    const len = longHi - longLo, T = L.product.topSign > 0 ? longHi : longLo, sg = L.product.topSign;
    const shortC = L.product.longAxis === 'x' ? (o.minY + o.maxY) / 2 : (o.minX + o.maxX) / 2;
    const shortLen = L.product.longAxis === 'x' ? o.maxY - o.minY : o.maxX - o.minX;
    const keyH = Math.max(1.6, Math.min(2.6, (L.splitZ - L.outer.minZ) * 0.45));
    // keys sit in the frame band above the PCB (key caps press a switch on a side FPC)
    const boardTop = Math.max(...A.boards.map((b) => b.z1));
    const keyV = Math.min(L.splitZ - keyH / 2 - 0.4, Math.max(band, boardTop + keyH / 2 + 0.5));
    // camera bump tall enough for the deepest rear module (0.6 mm skin under it)
    const cams = rearCameras(A, ph);
    if (ph.features.cameraBump && cams.length) ph.bumpH = Math.max(1.2, Math.ceil((L.outer.minZ - Math.min(...cams.map((c) => c.z0)) + 0.6) * 10) / 10);
    if (ph.features.sideKeys) {
      // side-key switches already on the board (tact switches hugging a long edge) → one key cap each
      const switches = (det?.byRole.key ?? []).map((k) => A.parts.find((q) => q.placementId === k.placementId)).filter((q): q is NonNullable<typeof q> => !!q)
        .filter((q) => nearestSide(q.aabb, L)[1] < 3);
      if (switches.length) {
        const sorted = [...switches].sort((a, b) => sg * (along(nearestSide(b.aabb, L)[0], b.cx, b.cy) - along(nearestSide(a.aabb, L)[0], a.cx, a.cy)));
        const uOf = (q: typeof sorted[number]) => along(nearestSide(q.aabb, L)[0], q.cx, q.cy);
        sorted.forEach((q, k) => {
          const [face] = nearestSide(q.aabb, L);
          const ext0 = face === 'front' || face === 'rear' ? q.aabb.maxX - q.aabb.minX : q.aabb.maxY - q.aabb.minY;
          const gapTo = Math.min(Infinity, ...sorted.filter((x) => x !== q && nearestSide(x.aabb, L)[0] === face).map((x) => Math.abs(uOf(x) - uOf(q))));
          const ext = Math.min(ext0 + 3, gapTo - 0.3 - 1.2) - 3;
          const f = newPanelFeature('button-square', face, r1(along(face, q.cx, q.cy)), r1((q.z0 + q.z1) / 2));
          Object.assign(f, { id: gid('key'), name: sorted.length === 3 ? ['音量＋', '音量－', '電源鍵'][k] : `側鍵 ${k + 1}`, size: Math.max(4, Math.min(12, ext + 3)), height: Math.max(0.8, Math.min(keyH, q.z1 - q.z0 - 0.1)), protrusion: 0.6, depth: 0.3, clearance: 0.15, color: metalKey(s), actuates: q.placementId, label: `對準 ${q.def.name}` });
          s.panelFeatures.push(f);
        });
      } else {
        const mk = (name: string, u: number, w: number) => {
          const f = newPanelFeature('button-square', F.keys, r1(u), r1(keyV));
          Object.assign(f, { id: gid('key'), name, size: w, height: keyH, protrusion: 0.6, depth: 0.8, clearance: 0.15, color: metalKey(s) });
          s.panelFeatures.push(f);
        };
        mk('電源鍵', T - sg * 0.36 * len, 10);
        mk('音量鍵', T - sg * 0.2 * len, 20);
      }
    }
    if (ph.features.simTray) for (const sim of det?.byRole.sim ?? A.parts.filter((p) => /SIM/i.test(p.def.name + p.def.type))) {
      const p = A.parts.find((q) => q.placementId === sim.placementId);
      if (!p) continue;
      const [face] = nearestSide(p.aabb, L);
      const u = along(face, p.cx, p.cy);
      const c = newCutout(face, r1(u), r1(band));
      Object.assign(c, { id: gid('sim'), name: `卡托開孔・${p.def.name}`, shape: 'roundrect', width: 15.2, height: 1.5, cornerRadius: 0.7, tolerance: 0.1, note: '典型 Nano SIM 卡托尺寸，請依卡座 datasheet 確認' });
      const pin = newCutout(face, r1(u - 9.5), r1(band));
      Object.assign(pin, { id: gid('simpin'), name: '退卡孔', shape: 'circle', diameter: 0.9, tolerance: 0.05 });
      s.cutouts.push(c, pin);
    }
    if (ph.features.bottomPorts) {
      for (const p of A.parts.filter((q) => q.connector === 'USB-C' || q.connector === 'Micro-USB')) {
        s.cutouts = s.cutouts.filter((c) => c.linkedPlacementId !== p.placementId);
        const c = newCutout(F.bottom, r1(along(F.bottom, p.cx, p.cy)), r1((p.z0 + p.z1) / 2));
        Object.assign(c, { id: gid('usb'), name: `開孔・${p.def.name}`, shape: 'roundrect', width: p.connector === 'USB-C' ? 9.0 : 7.8, height: p.connector === 'USB-C' ? 3.3 : 2.9, cornerRadius: 1.4, tolerance: 0.15, linkedPlacementId: p.placementId });
        s.cutouts.push(c);
      }
      const spk: Vent = { id: gid('spk'), name: '喇叭出音孔', face: F.bottom, cu: r1(shortC + 0.16 * shortLen), cv: r1(band), pattern: 'circle', holeSize: 1.1, slotLength: 4, pitch: 2, rows: 1, cols: 6, rotation: 0, edgeMargin: 0.5, locked: false };
      s.ventilation.push(spk);
      const mic = newCutout(F.bottom, r1(shortC - 0.16 * shortLen), r1(band));
      Object.assign(mic, { id: gid('mic'), name: '麥克風孔（底）', shape: 'circle', diameter: 1.0, tolerance: 0.05 });
      const mic2 = newCutout(F.top, r1(shortC + 0.15 * shortLen), r1(band));
      Object.assign(mic2, { id: gid('mic2'), name: '麥克風孔（頂，降噪）', shape: 'circle', diameter: 0.8, tolerance: 0.05 });
      s.cutouts.push(mic, mic2);
    }
    ph.breaks = [...ph.breaks.filter((b) => !b.auto), ...(ph.features.antennaBreaks ? autoBreaks(ph, A, L, openingsOf(s)) : [])];
  }
  if (type === 'watch' && s.product.watch.crown) {
    // line the crown up with a side-key switch near the right edge when there is one
    const key = (det?.byRole.key ?? []).map((k) => A.parts.find((q) => q.placementId === k.placementId)).filter((q): q is NonNullable<typeof q> => !!q)
      .sort((a, b) => b.aabb.maxX - a.aabb.maxX)[0];
    const boardTop = Math.max(...A.boards.map((b) => b.z1));
    const cu = key ? key.cy : L.product.center[1];
    const cv = key ? (key.z0 + key.z1) / 2 : Math.min(L.splitZ - 3, Math.max(band, boardTop + 3));
    const f = newPanelFeature('button-round', 'right', r1(cu), r1(cv));
    Object.assign(f, { id: gid('crown'), name: '錶冠', size: 5.5, height: 5.5, protrusion: 2.8, depth: 0.5, clearance: 0.15, color: '#b9bec6', label: key ? `對準 ${key.def.name}` : '', actuates: key?.placementId ?? '' });
    s.panelFeatures.push(f);
  }
  if (type === 'tws-case' && (det?.byRole.led.length ?? 0) > 0) {
    const f = newPanelFeature('led', 'front', r1(L.product.center[0]), r1((L.outer.minZ + L.splitZ) / 2));
    f.id = gid('led'); f.name = '充電指示燈';
    s.panelFeatures.push(f);
  }
}

function metalKey(s: MEProjectState) { return s.enclosure.materialCategory === 'metal' ? '#b9bec6' : '#2b2f36'; }
