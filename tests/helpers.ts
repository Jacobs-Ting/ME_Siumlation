import { readFileSync } from 'node:fs';
import { importPlacementText } from '../src/core/ProjectManager';

export const SAMPLE_PATH = new URL('../examples/placement-v3-sample.json', import.meta.url);
export const sampleText = () => readFileSync(SAMPLE_PATH, 'utf8');
export function loadSample() {
  const r = importPlacementText(sampleText(), 'placement-v3-sample.json');
  if (r.errors.length) throw new Error(r.errors.join('\n'));
  return r;
}
export const byName = <T extends { def: { name: string } }>(parts: T[], n: string): T[] => parts.filter((p) => p.def.name === n);
