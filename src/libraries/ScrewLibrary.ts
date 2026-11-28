import type { FixingMethod, ScrewSize } from '../models/types';

/**
 * Typical metric fastener values for FDM / injection-moulded parts.
 * These are generic design starting points, NOT vendor datasheet values —
 * verify against the actual screw / heat-set insert you buy.
 */
export interface ScrewSpec {
  size: ScrewSize;
  nominal: number;
  clearance: number;   // through/clearance hole
  selfTapPilot: number; // plastic self-tapping pilot
  tapDrill: number;     // machine screw tapped hole
  insertHole: number;   // brass heat-set insert hole
  headD: number;
  headH: number;
  nutAF: number;        // hex nut across flats
  nutH: number;
  defaultOD: number;    // standoff / boss outer diameter
}

export const SCREWS: Record<ScrewSize, ScrewSpec> = {
  'M1.6': { size: 'M1.6', nominal: 1.6, clearance: 1.8, selfTapPilot: 1.3, tapDrill: 1.25, insertHole: 2.2, headD: 3.0, headH: 1.0, nutAF: 3.2, nutH: 1.3, defaultOD: 4.0 },
  M2: { size: 'M2', nominal: 2.0, clearance: 2.4, selfTapPilot: 1.6, tapDrill: 1.6, insertHole: 3.2, headD: 3.8, headH: 1.3, nutAF: 4.0, nutH: 1.6, defaultOD: 5.0 },
  'M2.5': { size: 'M2.5', nominal: 2.5, clearance: 2.9, selfTapPilot: 2.0, tapDrill: 2.05, insertHole: 3.6, headD: 4.5, headH: 1.5, nutAF: 5.0, nutH: 2.0, defaultOD: 5.5 },
  M3: { size: 'M3', nominal: 3.0, clearance: 3.4, selfTapPilot: 2.5, tapDrill: 2.5, insertHole: 4.0, headD: 5.5, headH: 2.0, nutAF: 5.5, nutH: 2.4, defaultOD: 6.5 },
  M4: { size: 'M4', nominal: 4.0, clearance: 4.5, selfTapPilot: 3.3, tapDrill: 3.3, insertHole: 5.6, headD: 7.0, headH: 2.6, nutAF: 7.0, nutH: 3.2, defaultOD: 8.5 },
};

export const SCREW_SIZES: ScrewSize[] = ['M1.6', 'M2', 'M2.5', 'M3', 'M4'];

export function normalizeScrewSize(s: string | null | undefined): ScrewSize | null {
  if (!s) return null;
  const m = String(s).toUpperCase().replace(/\s/g, '').match(/M(1\.6|2\.5|2|3|4)\b/);
  return m ? (`M${m[1]}` as ScrewSize) : null;
}

/** Hole diameter inside a standoff / boss for a given fixing method. */
export function holeForFixing(size: ScrewSize, fixing: FixingMethod): number {
  const s = SCREWS[size];
  switch (fixing) {
    case 'self-tapping': return s.selfTapPilot;
    case 'machine': return s.tapDrill;
    case 'heat-set': return s.insertHole;
    case 'nut':
    case 'through': return s.clearance;
  }
}

export const FIXING_LABELS: Record<FixingMethod, string> = {
  'self-tapping': '自攻螺絲',
  machine: '機械牙螺絲（攻牙）',
  'heat-set': '熱熔銅螺母',
  nut: '螺帽（六角槽）',
  through: '貫穿孔',
};
