import type { Material } from '../models/types';

/** grams from mm³ and g/cm³ */
export function weightGrams(volumeMm3: number, m: Material): number {
  return (volumeMm3 / 1000) * m.density;
}

export interface WeightRow { label: string; volume: number; material: string; grams: number }

export function weightTable(items: { label: string; volume: number; material: Material }[]): { rows: WeightRow[]; total: number } {
  const rows = items.map((i) => ({ label: i.label, volume: i.volume, material: i.material.name, grams: weightGrams(i.volume, i.material) }));
  return { rows, total: rows.reduce((s, r) => s + r.grams, 0) };
}
