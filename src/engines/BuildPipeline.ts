// Runs the whole mechanical CSG build: PCB boards (with real drilled holes), lower/upper shells
// with lip, standoffs, bosses, cutouts and vents, and heatsinks. Pure geometry — no Three.js.
import type { MEProjectState, NormalizedPcb, PcbAssemblyConfig } from '../models/types';
import { openingFaceFromRotation } from './ConnectorEngine';
import { buildAssemblyModel, computeLayout, placedPcb, type AssemblyModel, type EnclosureLayout } from './EnclosureEngine';
import { cylinderZ, prism, rectCS, report, safeDelete, type ManifoldAPI, type MF, type SolidReport } from './GeometryEngine';
import { bossSolids, standoffSolids } from './StandoffEngine';
import { cutoutSolid, faceFrame, ventSolid } from './CutoutEngine';
import { heatsinkSolid } from './HeatsinkEngine';
import { featureCutout } from './PanelFeatureEngine';
import { textSolid } from './TextEngine';
import { productSolids, shellPair } from './ProductEngine';
import type { AssemblyModel as AM } from './EnclosureEngine';

/**
 * Phone: the side-wall ring above the back plate is the mid-frame; the antenna breaks cut it into
 * separate pieces. A piece that an antenna feed contact touches is an antenna segment.
 */
function splitPhone(M: ManifoldAPI, lower: MF, L: ReturnType<typeof computeLayout>, A: AM, state: MEProjectState, keep: <T extends MF>(m: T) => T): PhoneSplit {
  const o = L.outer, i = L.inner;
  const ring = keep(prism(rectCS(M, o.minX - 1, o.maxX + 1, o.minY - 1, o.maxY + 1, L.outerRadius + 1), i.minZ, L.splitZ + 1)
    .subtract(keep(prism(rectCS(M, i.minX, i.maxX, i.minY, i.maxY, L.innerRadius), i.minZ - 1, L.splitZ + 2))));
  const frame = lower.intersect(ring);
  const back = lower.subtract(ring);
  const ph = state.product.phone;
  const H = Math.max(0.1, L.splitZ - i.minZ), wall = state.enclosure.wall;
  // feed contact → point on the inner wall it presses against
  const feeds = ph.antennaContacts.map((id) => A.parts.find((p) => p.placementId === id)).filter((p): p is NonNullable<typeof p> => !!p).map((p) => {
    const g: [string, number][] = [['left', p.aabb.minX - i.minX], ['right', i.maxX - p.aabb.maxX], ['front', p.aabb.minY - i.minY], ['rear', i.maxY - p.aabb.maxY]];
    const f = g.reduce((x, y) => (y[1] < x[1] ? y : x))[0];
    const pt: [number, number] = f === 'left' ? [i.minX - wall / 2, p.cy] : f === 'right' ? [i.maxX + wall / 2, p.cy] : f === 'front' ? [p.cx, i.minY - wall / 2] : [p.cx, i.maxY + wall / 2];
    return { id: p.placementId, pt };
  });
  const segments: FrameSegment[] = frame.decompose().filter((s) => s.volume() > 0.5).map((solid) => {
    const bb = solid.boundingBox();
    // a feed belongs to the piece that actually contains its contact point on the frame wall
    const zMid = (i.minZ + L.splitZ) / 2;
    const fs = feeds.filter((f) => {
      if (f.pt[0] < bb.min[0] - 1 || f.pt[0] > bb.max[0] + 1 || f.pt[1] < bb.min[1] - 1 || f.pt[1] > bb.max[1] + 1) return false;
      const probe = M.Manifold.cube([0.6, 0.6, Math.min(2, H * 0.6)], true).translate([f.pt[0], f.pt[1], zMid]);
      const hit = solid.intersect(probe); const v = hit.volume(); hit.delete(); probe.delete();
      return v > 1e-4;
    }).map((f) => f.id);
    return { solid, feeds: fs, antenna: fs.length > 0, length: solid.volume() / (wall * H), center: [(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2] as [number, number, number] };
  });
  return { frame, back, segments };
}

/** Board outline cross-section in world XY (rectangle unless the source JSON gives an outline). */
export function boardCS(M: ManifoldAPI, b: AM['boards'][number]) {
  const ol = b.pcb.board.outline;
  const { minX, maxX, minY, maxY } = b.rect;
  if (ol?.kind === 'circle') return M.CrossSection.circle(ol.r, 128).translate([minX + ol.cx, minY + ol.cy]);
  if (ol?.kind === 'roundrect') return rectCS(M, minX, maxX, minY, maxY, ol.r);
  // NonZero: a polygon is filled whichever way it winds (older projects may hold a clockwise outline)
  if (ol?.kind === 'polygon') return new M.CrossSection([ol.pts.map(([x, y]) => [x + minX, y + minY] as [number, number])], 'NonZero');
  return rectCS(M, minX, maxX, minY, maxY, 0);
}

export interface VentInfo { area: number; withinMargin: boolean; message: string }

export interface BuildResult {
  assembly: AssemblyModel;
  layout: EnclosureLayout;
  upper: MF | null;
  lower: MF | null;
  standoffsOnly: MF | null;
  boards: MF[];
  heatsinks: Map<string, MF>;
  reports: Record<string, SolidReport>;
  vents: Map<string, VentInfo>;
  /** phone: the lower part split into mid-frame (cut into segments by the antenna breaks) and back cover */
  phone: PhoneSplit | null;
  errors: string[];
  ms: number;
}

export interface FrameSegment { solid: MF; feeds: string[]; length: number; center: [number, number, number]; antenna: boolean }
export interface PhoneSplit { frame: MF; back: MF; segments: FrameSegment[] }

export function disposeBuild(b: BuildResult | null) {
  if (!b) return;
  if (b.phone) safeDelete(b.phone.frame, b.phone.back, ...b.phone.segments.map((s) => s.solid));
  safeDelete(b.upper, b.lower, b.standoffsOnly, ...b.boards, ...b.heatsinks.values());
}

export function pcbEntries(state: MEProjectState, pcbs: NormalizedPcb[]) {
  const base = state.pcbAssemblies.filter((a) => pcbs[a.sourceIndex]).map((cfg) => ({ cfg, pcb: pcbs[cfg.sourceIndex] }));
  return placeSubBoards(state, base);
}

/**
 * Phone template: a sub-board (USB 小板) with autoPlace goes to the bottom end, beyond the battery,
 * turned so its USB connector faces the bottom frame, centred under the main board.
 */
export function placeSubBoards(state: MEProjectState, base: { cfg: PcbAssemblyConfig; pcb: NormalizedPcb }[]) {
  const subs = base.filter((e) => e.cfg.role === 'sub' && e.cfg.autoPlace);
  if (state.product.type !== 'phone' || !subs.length) return base;
  const main = base.filter((e) => e.cfg.role !== 'sub');
  if (!main.length) return base;
  const A0 = buildAssemblyModel(main, state.heatsinks);
  const L0 = computeLayout(A0, state.enclosure, state.product);
  const P = L0.product;
  if (!P) return base;
  const ax = P.longAxis, top = P.topSign;
  const lo = (r: { minX: number; minY: number }) => (ax === 'x' ? r.minX : r.minY);
  const hi = (r: { maxX: number; maxY: number }) => (ax === 'x' ? r.maxX : r.maxY);
  const content = P.battery ? { minX: Math.min(A0.rect.minX, P.battery.minX), maxX: Math.max(A0.rect.maxX, P.battery.maxX), minY: Math.min(A0.rect.minY, P.battery.minY), maxY: Math.max(A0.rect.maxY, P.battery.maxY) } : A0.rect;
  const bottomFace = ax === 'x' ? (top > 0 ? 'left' : 'right') : (top > 0 ? 'front' : 'rear');
  const shortC = ax === 'x' ? (A0.rect.minY + A0.rect.maxY) / 2 : (A0.rect.minX + A0.rect.maxX) / 2;
  let edge = top > 0 ? lo(content) : hi(content);
  const placed = new Map<string, PcbAssemblyConfig>();
  for (const e of subs) {
    // pick the 90° turn that puts the USB at the board edge facing the bottom frame
    let best = { rot: 0, score: Infinity };
    for (const rot of [0, 90, 180, 270]) {
      const t = placedPcb(e.pcb, { ...e.cfg, position: [0, 0, 0], rotation: [0, 0, rot] });
      const usb = t.pcb.parts.find((q) => q.connector === 'USB-C' || q.connector === 'Micro-USB' || q.connector === 'USB-A');
      const wLong = hi(t.rect) - lo(t.rect), wShort = ax === 'x' ? t.rect.maxY - t.rect.minY : t.rect.maxX - t.rect.minX;
      let score = wLong > wShort ? 5 : 0; // prefer the board's long side across the phone
      if (usb) {
        const gap = top > 0 ? lo(usb.aabb) - lo(t.rect) : hi(t.rect) - hi(usb.aabb);
        const face = openingFaceFromRotation(usb);
        score += gap + (face && face !== bottomFace ? 50 : 0);
      }
      if (score < best.score) best = { rot, score };
    }
    const t = placedPcb(e.pcb, { ...e.cfg, position: [0, 0, 0], rotation: [0, 0, best.rot] });
    const wl = hi(t.rect) - lo(t.rect), ws = ax === 'x' ? t.rect.maxY - t.rect.minY : t.rect.maxX - t.rect.minX;
    const gap = 1.5;
    const l0 = top > 0 ? edge - gap - wl : edge + gap;
    edge = top > 0 ? l0 : l0 + wl;
    const z = main[0].cfg.position[2];
    const pos: [number, number, number] = ax === 'x' ? [l0, shortC - ws / 2, z] : [shortC - ws / 2, l0, z];
    placed.set(e.cfg.id, { ...e.cfg, position: pos, rotation: [0, 0, best.rot] });
  }
  return base.map((e) => (placed.has(e.cfg.id) ? { cfg: placed.get(e.cfg.id)!, pcb: e.pcb } : e));
}

export function computeAssemblyAndLayout(state: MEProjectState, pcbs: NormalizedPcb[]) {
  const assembly = buildAssemblyModel(pcbEntries(state, pcbs), state.heatsinks);
  const layout = computeLayout(assembly, state.enclosure, state.product);
  return { assembly, layout };
}

export function runBuild(M: ManifoldAPI, state: MEProjectState, pcbs: NormalizedPcb[]): BuildResult {
  const t0 = performance.now();
  const errors: string[] = [];
  const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
  const e = state.enclosure;
  const reports: Record<string, SolidReport> = {};
  const vents = new Map<string, VentInfo>();
  const trash: MF[] = [];
  const keep = <T extends MF>(m: T) => { trash.push(m); return m; };

  // --- PCB boards with real through holes
  const boards: MF[] = [];
  for (const b of assembly.boards) {
    try {
      let s = prism(boardCS(M, b), b.z0, b.z1);
      for (const c of assembly.boardCutouts.filter((q) => q.aabb.minX < b.rect.maxX && q.aabb.maxX > b.rect.minX && q.aabb.minY < b.rect.maxY && q.aabb.maxY > b.rect.minY)) {
        const r = Math.max(0, Math.min(c.def.cutoutRadius ?? 0.5, (c.aabb.maxX - c.aabb.minX) / 2 - 0.01, (c.aabb.maxY - c.aabb.minY) / 2 - 0.01));
        const cut = prism(rectCS(M, c.aabb.minX, c.aabb.maxX, c.aabb.minY, c.aabb.maxY, r), b.z0 - 1, b.z1 + 1);
        const r2 = s.subtract(cut); s.delete(); cut.delete(); s = r2;
      }
      const holes = b.pcb.holes.map((h) => cylinderZ(M, h.cx, h.cy, h.holeDiameter / 2, b.z0 - 1, b.z1 + 1));
      if (holes.length) { const u = keep(M.Manifold.union(holes)); holes.forEach((h) => h.delete()); const r = s.subtract(u); s.delete(); s = r; }
      boards.push(s);
      reports[`pcb-${b.cfg.id}`] = report(s);
    } catch (err) { errors.push(`PCB ${b.cfg.name}: ${(err as Error).message}`); }
  }

  let upper: MF | null = null, lower: MF | null = null, standoffsOnly: MF | null = null;
  let phone: PhoneSplit | null = null;
  const heatsinks = new Map<string, MF>();
  try {
    const o = layout.outer, i = layout.inner;
    void o;
    const sp = shellPair(M, layout, e.wall);
    const outer = keep(sp.outer), cavity = keep(sp.cavity);
    const shell = keep(outer.subtract(cavity));
    const big = 1e4;
    const below = keep(M.Manifold.cube([big, big, big], true).translate([0, 0, layout.splitZ - big / 2]));
    const above = keep(M.Manifold.cube([big, big, big], true).translate([0, 0, layout.splitZ + big / 2]));
    const lowerAdd: MF[] = [keep(shell.intersect(below))];
    const upperBase = keep(shell.intersect(above));
    const lowerSub: MF[] = [];
    const upperAdd: MF[] = [upperBase];
    const upperSub: MF[] = [];
    if (layout.lipActive) {
      const half = e.wall / 2;
      const innerCS = rectCS(M, i.minX, i.maxX, i.minY, i.maxY, layout.innerRadius);
      const tongueCS = rectCS(M, i.minX - half, i.maxX + half, i.minY - half, i.maxY + half, layout.innerRadius + half).subtract(innerCS);
      lowerAdd.push(keep(prism(tongueCS, layout.splitZ - 0.01, layout.splitZ + e.lipHeight)));
      const g = e.assemblyGap;
      const grooveCS = rectCS(M, i.minX - half - g, i.maxX + half + g, i.minY - half - g, i.maxY + half + g, layout.innerRadius + half + g).subtract(innerCS);
      upperSub.push(keep(prism(grooveCS, layout.splitZ - 0.01, layout.splitZ + e.lipHeight + g)));
      safeDelete(innerCS, tongueCS, grooveCS);
    }
    const soAdds: MF[] = [];
    const soSubs: MF[] = [];
    for (const s of state.standoffs) {
      const r = standoffSolids(M, s, layout);
      soAdds.push(keep(r.add)); soSubs.push(keep(r.sub));
    }
    lowerAdd.push(...soAdds); lowerSub.push(...soSubs);
    if (soAdds.length) {
      const a = keep(M.Manifold.union(soAdds));
      const s = keep(M.Manifold.union(soSubs));
      standoffsOnly = a.subtract(s);
      reports.standoffs = report(standoffsOnly);
    }
    for (const b of state.screwBosses) {
      const r = bossSolids(M, b, layout, e.assemblyGap);
      lowerAdd.push(keep(r.lowerAdd)); lowerSub.push(keep(r.lowerSub));
      upperAdd.push(keep(r.upperAdd)); upperSub.push(keep(r.upperSub));
    }
    const cuts: MF[] = [];
    for (const c of state.cutouts) {
      try { cuts.push(keep(cutoutSolid(M, c, faceFrame(c.face, layout, e.wall, e.upperT, e.lowerT)))); }
      catch (err) { errors.push(`開孔 ${c.name}：${(err as Error).message}`); }
    }
    for (const f of state.panelFeatures) {
      try { cuts.push(keep(cutoutSolid(M, featureCutout(f), faceFrame(f.face, layout, e.wall, e.upperT, e.lowerT)))); }
      catch (err) { errors.push(`${f.name}：${(err as Error).message}`); }
    }
    // enclosure text: engrave = cut; emboss = added to whichever cover(s) it lies on
    for (const t of state.texts) {
      try {
        const r = textSolid(M, t, faceFrame(t.face, layout, e.wall, e.upperT, e.lowerT));
        if (!r) continue;
        keep(r.solid);
        if (r.kind === 'cut') cuts.push(r.solid);
        else { lowerAdd.push(keep(r.solid.intersect(below))); upperAdd.push(keep(r.solid.intersect(above))); }
      } catch (err) { errors.push(`文字「${t.text.slice(0, 12)}」：${(err as Error).message}`); }
    }
    // product template geometry (antenna breaks, camera bump, windows, lugs, nozzle)
    {
      const r = productSolids(M, state.product, assembly, layout, e);
      errors.push(...r.errors);
      for (const a of r.adds) { keep(a); lowerAdd.push(keep(a.intersect(below))); upperAdd.push(keep(a.intersect(above))); }
      for (const c of r.cuts) cuts.push(keep(c));
      for (const c of r.lowerCuts) lowerSub.push(keep(c));
    }
    for (const v of state.ventilation) {
      try {
        const f = faceFrame(v.face, layout, e.wall, e.upperT, e.lowerT);
        const r = ventSolid(M, v, f);
        cuts.push(keep(r.solid));
        const uPad = v.edgeMargin + layout.outerRadius;
        const vPad = v.edgeMargin + (f.vAxis === 'y' ? layout.outerRadius : 0);
        const ok = r.bounds.min[0] >= f.uRange[0] + uPad && r.bounds.max[0] <= f.uRange[1] - uPad && r.bounds.min[1] >= f.vRange[0] + vPad && r.bounds.max[1] <= f.vRange[1] - vPad;
        vents.set(v.id, { area: r.area, withinMargin: ok, message: ok ? '在邊緣留邊範圍內' : '孔陣列超出邊緣留邊' });
      } catch (err) { errors.push(`散熱孔 ${v.name}：${(err as Error).message}`); }
    }
    const la = keep(M.Manifold.union(lowerAdd));
    const ua = keep(M.Manifold.union(upperAdd));
    const ls = keep(M.Manifold.union([...lowerSub, ...cuts]));
    const us = keep(M.Manifold.union([...upperSub, ...cuts]));
    lower = la.subtract(ls);
    upper = ua.subtract(us);
    reports.lower = report(lower);
    reports.upper = report(upper);
    if (!reports.lower.ok) errors.push(`下蓋 CSG 狀態：${reports.lower.status}`);
    if (!reports.upper.ok) errors.push(`上蓋 CSG 狀態：${reports.upper.status}`);
    if (layout.product?.type === 'phone') {
      try { phone = splitPhone(M, lower, layout, assembly, state, keep); reports.frame = report(phone.frame); reports.back = report(phone.back); }
      catch (err) { errors.push(`中框／背蓋分割失敗：${(err as Error).message}`); }
    }
  } catch (err) {
    errors.push(`外殼生成失敗：${(err as Error).message}`);
    safeDelete(upper, lower, standoffsOnly);
    upper = lower = standoffsOnly = null;
  }
  for (const h of assembly.heatsinks) {
    try {
      const s = heatsinkSolid(M, h);
      heatsinks.set(h.hs.id, s);
      reports[`hs-${h.hs.id}`] = report(s);
    } catch (err) { errors.push(`散熱器 ${h.hs.name}：${(err as Error).message}`); }
  }
  safeDelete(...trash);
  return { assembly, layout, upper, lower, standoffsOnly, boards, heatsinks, reports, vents, phone, errors, ms: performance.now() - t0 };
}
