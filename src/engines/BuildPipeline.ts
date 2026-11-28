// Runs the whole mechanical CSG build: PCB boards (with real drilled holes), lower/upper shells
// with lip, standoffs, bosses, cutouts and vents, and heatsinks. Pure geometry — no Three.js.
import type { MEProjectState, NormalizedPcb } from '../models/types';
import { buildAssemblyModel, computeLayout, type AssemblyModel, type EnclosureLayout } from './EnclosureEngine';
import { cylinderZ, prism, rectCS, report, safeDelete, type ManifoldAPI, type MF, type SolidReport } from './GeometryEngine';
import { bossSolids, standoffSolids } from './StandoffEngine';
import { cutoutSolid, faceFrame, ventSolid } from './CutoutEngine';
import { heatsinkSolid } from './HeatsinkEngine';
import { featureCutout } from './PanelFeatureEngine';
import { textSolid } from './TextEngine';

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
  errors: string[];
  ms: number;
}

export function disposeBuild(b: BuildResult | null) {
  if (!b) return;
  safeDelete(b.upper, b.lower, b.standoffsOnly, ...b.boards, ...b.heatsinks.values());
}

export function pcbEntries(state: MEProjectState, pcbs: NormalizedPcb[]) {
  return state.pcbAssemblies.filter((a) => pcbs[a.sourceIndex]).map((cfg) => ({ cfg, pcb: pcbs[cfg.sourceIndex] }));
}

export function computeAssemblyAndLayout(state: MEProjectState, pcbs: NormalizedPcb[]) {
  const assembly = buildAssemblyModel(pcbEntries(state, pcbs), state.heatsinks);
  const layout = computeLayout(assembly, state.enclosure);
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
      let s = prism(rectCS(M, b.rect.minX, b.rect.maxX, b.rect.minY, b.rect.maxY, 0), b.z0, b.z1);
      const holes = b.pcb.holes.map((h) => cylinderZ(M, h.cx + b.cfg.position[0], h.cy + b.cfg.position[1], h.holeDiameter / 2, b.z0 - 1, b.z1 + 1));
      if (holes.length) { const u = keep(M.Manifold.union(holes)); holes.forEach((h) => h.delete()); const r = s.subtract(u); s.delete(); s = r; }
      boards.push(s);
      reports[`pcb-${b.cfg.id}`] = report(s);
    } catch (err) { errors.push(`PCB ${b.cfg.name}: ${(err as Error).message}`); }
  }

  let upper: MF | null = null, lower: MF | null = null, standoffsOnly: MF | null = null;
  const heatsinks = new Map<string, MF>();
  try {
    const o = layout.outer, i = layout.inner;
    const outer = keep(prism(rectCS(M, o.minX, o.maxX, o.minY, o.maxY, layout.outerRadius), o.minZ, o.maxZ));
    const cavity = keep(prism(rectCS(M, i.minX, i.maxX, i.minY, i.maxY, layout.innerRadius), i.minZ, i.maxZ));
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
  return { assembly, layout, upper, lower, standoffsOnly, boards, heatsinks, reports, vents, errors, ms: performance.now() - t0 };
}
