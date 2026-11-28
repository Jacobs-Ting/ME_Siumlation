import type { PartInstance } from '../models/types';

export interface PowerRow { part: PartInstance; nominal: number | null; peak: number | null }

export interface ThermalSummary {
  rows: PowerRow[];          // sorted by known nominal power desc, unknown last
  knownNominalSum: number;
  knownPeakSum: number;
  unknownNominal: PartInstance[];
  unknownPeak: PartInstance[];
  maxNominal: number;
  maxPeak: number;
}

/** Electrical power summary. Electrical power ≠ dissipated heat; this is a visualization aid only. */
export function thermalSummary(parts: PartInstance[]): ThermalSummary {
  const rows = parts.map((p) => ({ part: p, nominal: p.def.powerW, peak: p.def.powerMaxW }));
  rows.sort((a, b) => (b.nominal ?? -1) - (a.nominal ?? -1));
  const known = rows.filter((r) => r.nominal !== null);
  const knownPk = rows.filter((r) => r.peak !== null);
  return {
    rows,
    knownNominalSum: round(known.reduce((s, r) => s + (r.nominal as number), 0)),
    knownPeakSum: round(knownPk.reduce((s, r) => s + (r.peak as number), 0)),
    unknownNominal: rows.filter((r) => r.nominal === null).map((r) => r.part),
    unknownPeak: rows.filter((r) => r.peak === null).map((r) => r.part),
    maxNominal: Math.max(0, ...known.map((r) => r.nominal as number)),
    maxPeak: Math.max(0, ...knownPk.map((r) => r.peak as number)),
  };
}

/** 0..1 → blue→cyan→yellow→red */
export function heatColor(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, t));
  const stops: [number, number, number, number][] = [[0, 0.15, 0.3, 0.9], [0.35, 0.1, 0.8, 0.9], [0.65, 1, 0.85, 0.1], [1, 1, 0.15, 0.1]];
  for (let i = 1; i < stops.length; i++) {
    if (x <= stops[i][0]) {
      const a = stops[i - 1], b = stops[i];
      const k = (x - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k];
    }
  }
  return [1, 0.15, 0.1];
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;
