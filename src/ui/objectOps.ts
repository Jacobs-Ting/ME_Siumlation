import type { App } from '../app/App';
import type { MEProjectState } from '../models/types';

type Lockable = { id: string; locked: boolean };

export function mechCollections(s: MEProjectState): Lockable[][] {
  return [s.standoffs, s.screwBosses, s.cutouts, s.ventilation, s.panelFeatures, s.texts, s.antennas, s.heatsinks, s.thermalPads, s.keepOutZones.custom];
}

export function findMech(s: MEProjectState, id: string): Lockable | undefined {
  for (const c of mechCollections(s)) { const o = c.find((x) => x.id === id); if (o) return o; }
  return undefined;
}

export function isElectronic(app: App, id: string) {
  return !!app.assembly?.parts.some((p) => p.placementId === id);
}

export function isLocked(s: MEProjectState, id: string): boolean {
  const m = findMech(s, id);
  if (m) return m.locked;
  return !s.overrides.unlocked.includes(id); // imported / derived objects locked by default
}

export function toggleLock(app: App, id: string) {
  app.commit((s) => {
    const m = findMech(s, id);
    if (m) { m.locked = !m.locked; return; }
    const set = new Set(s.overrides.unlocked);
    set.has(id) ? set.delete(id) : set.add(id);
    s.overrides.unlocked = [...set];
  }, { rebuild: 'none' });
}

export function deleteObject(app: App, id: string) {
  const s = app.state;
  const m = findMech(s, id);
  if (!m) return;
  if (m.locked) { alert('此物件已鎖定'); return; }
  app.commit((st) => {
    st.standoffs = st.standoffs.filter((x) => x.id !== id);
    st.screwBosses = st.screwBosses.filter((x) => x.id !== id);
    st.cutouts = st.cutouts.filter((x) => x.id !== id);
    st.ventilation = st.ventilation.filter((x) => x.id !== id);
    st.panelFeatures = st.panelFeatures.filter((x) => x.id !== id);
    st.texts = st.texts.filter((x) => x.id !== id);
    st.antennas = st.antennas.filter((x) => x.id !== id);
    st.heatsinks = st.heatsinks.filter((x) => x.id !== id);
    st.thermalPads = st.thermalPads.filter((x) => x.id !== id);
    st.keepOutZones.custom = st.keepOutZones.custom.filter((x) => x.id !== id);
  });
  if (app.selected === id) app.select(null);
}

export function displayName(s: MEProjectState, id: string, fallback: string) {
  return s.overrides.aliases[id] ?? fallback;
}
