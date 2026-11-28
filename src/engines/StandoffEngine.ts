import type { MountingHole, ScrewBoss, ScrewSize, Standoff } from '../models/types';
import { SCREWS, holeForFixing } from '../libraries/ScrewLibrary';
import type { EnclosureLayout } from './EnclosureEngine';
import { cylinderZ, type ManifoldAPI, type MF } from './GeometryEngine';

let n = 0;
const nid = (p: string) => `${p}-${Date.now().toString(36)}-${(n++).toString(36)}`;

export function standoffsFromHoles(holes: MountingHole[], autoHeight: number): Standoff[] {
  return holes.map((h, i) => {
    const screw = h.screwSize as ScrewSize;
    const lib = SCREWS[screw];
    // Default OD = pad diameter (stay on the PCB pad ring); fall back to library value.
    const od = h.padDiameter > lib.selfTapPilot + 1.6 ? h.padDiameter : lib.defaultOD;
    return {
      id: `so-${h.id}`,
      name: `螺絲柱 ${i + 1}`,
      holeId: h.id,
      x: round(h.cx), y: round(h.cy),
      heightMode: 'auto', height: autoHeight,
      od, holeD: null, screw, fixing: 'self-tapping',
      engagement: Math.min(6, autoHeight), ribs: false, ribCount: 4, ribThickness: 1.2, ribLength: 2, locked: false,
    };
  });
}

export function newStandoff(x: number, y: number, autoHeight: number): Standoff {
  return { id: nid('so'), name: '螺絲柱（手動）', holeId: null, x, y, heightMode: 'auto', height: autoHeight, od: 5, holeD: null, screw: 'M2', fixing: 'self-tapping', engagement: Math.min(6, autoHeight), ribs: false, ribCount: 4, ribThickness: 1.2, ribLength: 2, locked: false };
}

export function newBoss(x: number, y: number): ScrewBoss {
  return { id: nid('boss'), name: '組裝柱', x, y, od: 6.5, screw: 'M2.5', fixing: 'self-tapping', locked: false };
}

export function cornerBosses(layout: EnclosureLayout, od: number): ScrewBoss[] {
  const i = layout.inner;
  const off = od / 2 + 0.2;
  const pts: [number, number][] = [[i.minX + off, i.minY + off], [i.maxX - off, i.minY + off], [i.maxX - off, i.maxY - off], [i.minX + off, i.maxY - off]];
  return pts.map(([x, y], k) => ({ ...newBoss(round(x), round(y)), od, name: `組裝柱 ${k + 1}` }));
}

export function standoffHoleD(s: Standoff): number {
  return s.holeD ?? holeForFixing(s.screw, s.fixing);
}

export function standoffZ(s: Standoff, layout: EnclosureLayout): { z0: number; z1: number; height: number } {
  const height = s.heightMode === 'auto' ? layout.standoffHeight : s.height;
  return { z0: layout.inner.minZ, z1: layout.inner.minZ + height, height };
}

/** Positive solid (cylinder + ribs) and negative (holes) of a PCB standoff, in world frame. */
export function standoffSolids(M: ManifoldAPI, s: Standoff, layout: EnclosureLayout): { add: MF; sub: MF } {
  const { z0, z1, height } = standoffZ(s, layout);
  const parts: MF[] = [cylinderZ(M, s.x, s.y, s.od / 2, z0 - 0.05, z1)];
  if (s.ribs && s.ribCount > 0) {
    const rh = Math.max(0.5, height * 0.6);
    const len = s.od / 2 + s.ribLength;
    for (let k = 0; k < s.ribCount; k++) {
      const ang = (360 / s.ribCount) * k + 45;
      parts.push(M.Manifold.cube([len, s.ribThickness, rh]).translate([0, -s.ribThickness / 2, 0]).rotate([0, 0, ang]).translate([s.x, s.y, z0 - 0.05]));
    }
  }
  const add = M.Manifold.union(parts);
  const hd = standoffHoleD(s);
  const lib = SCREWS[s.screw];
  const subs: MF[] = [];
  if (s.fixing === 'through' || s.fixing === 'nut') {
    subs.push(cylinderZ(M, s.x, s.y, hd / 2, layout.outer.minZ - 1, z1 + 1));
    if (s.fixing === 'nut') {
      const r = lib.nutAF / Math.sqrt(3) + 0.15; // circumradius + clearance
      subs.push(M.Manifold.cylinder(lib.nutH + 0.3 + 1, r, r, 6).translate([s.x, s.y, layout.outer.minZ - 1]));
    }
  } else {
    const depth = Math.min(Math.max(s.engagement, 0.5), height);
    subs.push(cylinderZ(M, s.x, s.y, hd / 2, z1 - depth, z1 + 1));
  }
  return { add, sub: M.Manifold.union(subs) };
}

/** Enclosure assembly boss pair: lower boss (pilot) + upper boss (clearance + counterbore). */
export function bossSolids(M: ManifoldAPI, b: ScrewBoss, layout: EnclosureLayout, gap: number) {
  const lib = SCREWS[b.screw];
  const split = layout.splitZ;
  const lowerAdd = cylinderZ(M, b.x, b.y, b.od / 2, layout.inner.minZ - 0.05, split - gap);
  const pilot = holeForFixing(b.screw, b.fixing === 'through' || b.fixing === 'nut' ? 'self-tapping' : b.fixing);
  const lowerSub = cylinderZ(M, b.x, b.y, pilot / 2, Math.max(layout.inner.minZ + 0.6, split - gap - 8), split + 1);
  const upperAdd = cylinderZ(M, b.x, b.y, b.od / 2, split + gap, layout.inner.maxZ + 0.05);
  const upperSub = M.Manifold.union([
    cylinderZ(M, b.x, b.y, lib.clearance / 2, split, layout.outer.maxZ + 1),
    cylinderZ(M, b.x, b.y, (lib.headD + 0.4) / 2, layout.outer.maxZ - Math.min(lib.headH + 0.2, layout.outer.maxZ - layout.inner.maxZ - 0.4), layout.outer.maxZ + 1),
  ]);
  return { lowerAdd, lowerSub, upperAdd, upperSub };
}

const round = (v: number) => Math.round(v * 1e4) / 1e4;
