import type {
  Antenna, CollisionRules, Cutout, EnclosureText, ProductState, ProductType, SideFace4, Heatsink, PanelFeature, ImportedSource, MEProjectState, NormalizedPcb, PcbAssemblyConfig, ScrewBoss, Standoff, ThermalPad, Vent, ViewSettings, CustomKeepOut, Material,
} from '../models/types';
import { DEFAULT_CONVENTION, LEGACY_DEFAULT_CONVENTION } from '../adapters/CoordinateAdapter';
import { deepClone, deepFreeze, isObj, safeParseJson } from '../adapters/SchemaValidator';
import { normalizePlacement, sourceInfo } from '../adapters/PlacementAdapter';
import { applyPartOverrides, sanitizePartOverrides } from './PartOverrides';
import { DEFAULT_ENCLOSURE } from '../engines/EnclosureEngine';
import { defaultProduct } from '../engines/ProductEngine';
import { computeAssemblyAndLayout } from '../engines/BuildPipeline';
import { standoffsFromHoles } from '../engines/StandoffEngine';
import { defaultHeatsink } from '../engines/HeatsinkEngine';
import { newCutout, suggestCutouts } from '../engines/CutoutEngine';
import { categoryOfMaterial, cloneMaterials } from '../libraries/MaterialLibrary';

export const DEFAULT_VIEW: ViewSettings = {
  theme: 'dark', displayMode: 'transparent', thermalMode: 'nominal', explode: 0, sectionAxis: 'none', sectionPos: 0.5,
  showGrid: true, showAxes: true, showBBox: false, showKeepOuts: false, showAntennaSegments: true, camera: 'perspective',
};

export const DEFAULT_RULES: CollisionRules = {
  minComponentToStandoff: 0.5, minComponentToMech: 0.5, minStandoffWall: 0.8, minPrintableWall: 1.2, cutoutCoverTolerance: 0.1, checkSameSideComponentOverlap: true,
};

export function emptyState(name = '未命名'): MEProjectState {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    project: { name, createdAt: now, modifiedAt: now, notes: '' },
    sources: [],
    coordinateConvention: { ...DEFAULT_CONVENTION },
    pcbAssemblies: [],
    enclosure: deepClone(DEFAULT_ENCLOSURE),
    standoffs: [], screwBosses: [], cutouts: [], ventilation: [], panelFeatures: [], texts: [], antennas: [], product: defaultProduct(), connectorMating: {}, heatsinks: [], thermalPads: [],
    materials: cloneMaterials(),
    keepOutZones: { showComponentKeepOuts: true, tentativeZ: 3, custom: [] },
    viewSettings: { ...DEFAULT_VIEW },
    collisionRules: { ...DEFAULT_RULES },
    overrides: { aliases: {}, parts: {}, hidden: [], unlocked: [] },
    dismissedSuggestions: [],
  };
}

export function normalizeAll(state: MEProjectState): NormalizedPcb[] {
  return state.sources.map((s, i) => applyPartOverrides(prefixIds(normalizePlacement(s.raw, state.coordinateConvention), i), state.overrides.parts));
}

/** Sub-board sources get an id prefix so two JSON files can never collide (main board ids stay as they are). */
export function prefixIds(pcb: NormalizedPcb, sourceIndex: number): NormalizedPcb {
  if (!sourceIndex) return pcb;
  const p = `s${sourceIndex}:`;
  return { ...pcb, parts: pcb.parts.map((q) => ({ ...q, placementId: p + q.placementId })), boardCutouts: (pcb.boardCutouts ?? []).map((q) => ({ ...q, placementId: p + q.placementId })), holes: pcb.holes.map((h) => ({ ...h, id: p + h.id })), zones: pcb.zones.map((z) => ({ ...z, id: p + z.id })) };
}

export interface ImportOutcome { state: MEProjectState; pcbs: NormalizedPcb[]; errors: string[]; warnings: string[] }

/** Import a placement JSON into a NEW project (v1 UI: single board). The raw input is cloned and frozen. */
export function importPlacementText(text: string, fileName: string, base?: MEProjectState): ImportOutcome {
  const parsed = safeParseJson(text);
  if (!parsed.ok) return { state: base ?? emptyState(), pcbs: [], errors: [parsed.error], warnings: [] };
  return importPlacementObject(parsed.value, fileName, base);
}

export function importPlacementObject(rawIn: unknown, fileName: string, base?: MEProjectState): ImportOutcome {
  const raw = deepFreeze(deepClone(rawIn));
  const info = sourceInfo(raw);
  const state = emptyState(info.projectName);
  if (base) { state.enclosure = deepClone(base.enclosure); state.materials = deepClone(base.materials); state.viewSettings = deepClone(base.viewSettings); state.collisionRules = deepClone(base.collisionRules); state.coordinateConvention = deepClone(base.coordinateConvention); }
  const src: ImportedSource = { fileName, importedAt: new Date().toISOString(), raw, projectName: info.projectName, sourceVersion: info.version };
  // ODB++ is converted to exactly the default (STRATUM) convention, so it must not be read with a user-changed one
  if (isObj(raw) && isObj(raw.project) && raw.project.sourceFormat === 'ODB++') state.coordinateConvention = { ...DEFAULT_CONVENTION, confirmed: true };
  const pcb = normalizePlacement(raw, state.coordinateConvention);
  if (pcb.errors.length) return { state: base ?? emptyState(), pcbs: [], errors: pcb.errors, warnings: pcb.warnings };
  state.sources = [src];
  const cfg: PcbAssemblyConfig = { id: 'pcb-1', name: 'PCB 1', sourceIndex: 0, position: [0, 0, 0], rotation: [0, 0, 0], orientation: 'horizontal', boardColor: '#1f6b3a', visible: true };
  state.pcbAssemblies = [cfg];
  seedMechanical(state, [pcb]);
  return { state, pcbs: [pcb], errors: [], warnings: pcb.warnings };
}

/**
 * Add a second placement JSON as a sub-board (e.g. phone USB 小板). Mutates the state (call inside
 * app.commit). The raw JSON is embedded unchanged, like the main source.
 */
export function addSubBoardToState(state: MEProjectState, text: string, fileName: string, name = 'USB 小板'): { ok: boolean; errors: string[]; warnings: string[]; pcb?: NormalizedPcb } {
  const parsed = safeParseJson(text);
  if (!parsed.ok) return { ok: false, errors: [parsed.error], warnings: [] };
  const raw = deepFreeze(deepClone(parsed.value));
  const info = sourceInfo(raw);
  const pcb = normalizePlacement(raw, state.coordinateConvention);
  if (pcb.errors.length) return { ok: false, errors: pcb.errors, warnings: pcb.warnings };
  state.sources.push({ fileName, importedAt: new Date().toISOString(), raw, projectName: info.projectName, sourceVersion: info.version });
  let k = state.pcbAssemblies.length + 1;
  while (state.pcbAssemblies.some((a) => a.id === `pcb-${k}`)) k++;
  state.pcbAssemblies.push({ id: `pcb-${k}`, name, sourceIndex: state.sources.length - 1, position: [0, 0, 0], rotation: [0, 0, 0], orientation: 'horizontal', boardColor: '#2b6e4a', visible: true, role: 'sub', autoPlace: true });
  return { ok: true, errors: [], warnings: pcb.warnings, pcb: prefixIds(pcb, state.sources.length - 1) };
}

/** Auto-generate standoffs, disabled heatsink candidates and Draft cutouts for external connectors. */
export function seedMechanical(state: MEProjectState, pcbs: NormalizedPcb[]) {
  const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
  state.standoffs = pcbs.flatMap((p) => standoffsFromHoles(p.holes, layout.standoffHeight));
  state.heatsinks = assembly.parts
    .filter((p) => (p.def.powerW ?? 0) >= 2 || p.def.heatsinkThetaSa !== null)
    .map((p) => defaultHeatsink(p));
  const b = assembly.boards[0]?.rect ?? assembly.rect;
  state.cutouts = suggestCutouts(assembly.parts, b).filter((s) => s.confidence === 'external').map((s) => s.cutout);
}

// ---------- Save / Load ----------

export function serializeProject(state: MEProjectState, pcbs: NormalizedPcb[]): string {
  const s = { ...state, project: { ...state.project, modifiedAt: new Date().toISOString() } };
  const out = {
    schemaVersion: 1,
    format: 'me-studio-project',
    project: s.project,
    sourcePlacement: s.sources[0]?.raw ?? null,
    sources: s.sources,
    coordinateConvention: s.coordinateConvention,
    pcbAssemblies: s.pcbAssemblies.map((a) => ({ ...a, normalized: summarizePcb(pcbs[a.sourceIndex]) })),
    enclosure: s.enclosure,
    standoffs: s.standoffs,
    screwBosses: s.screwBosses,
    cutouts: s.cutouts,
    ventilation: s.ventilation,
    panelFeatures: s.panelFeatures,
    texts: s.texts,
    antennas: s.antennas,
    product: s.product,
    connectorMating: s.connectorMating,
    heatsinks: s.heatsinks,
    thermalPads: s.thermalPads,
    materials: s.materials,
    keepOutZones: s.keepOutZones,
    viewSettings: s.viewSettings,
    collisionRules: s.collisionRules,
    overrides: s.overrides,
    dismissedSuggestions: s.dismissedSuggestions,
  };
  return JSON.stringify(out, null, 1);
}

function summarizePcb(p: NormalizedPcb | undefined) {
  if (!p) return null;
  return {
    board: p.board,
    parts: p.parts.map((q) => ({ placementId: q.placementId, componentId: q.componentId, name: q.def.name, side: q.side, cx: q.cx, cy: q.cy, angleDeg: q.angleDeg, bodyL: q.bodyL, bodyW: q.bodyW, height: q.height, z0: q.z0, z1: q.z1 })),
    holes: p.holes.map((h) => ({ id: h.id, cx: h.cx, cy: h.cy, holeDiameter: h.holeDiameter, padDiameter: h.padDiameter, screwSize: h.screwSize })),
  };
}

/** Recursively keep only template keys with matching primitive types; numbers must be finite. */
export function sanitizeLike<T>(template: T, value: unknown): T {
  if (Array.isArray(template)) return (Array.isArray(value) ? value : template) as unknown as T; // handled by caller
  if (typeof template === 'number') return (typeof value === 'number' && Number.isFinite(value) ? value : template) as T;
  if (typeof template === 'string') return (typeof value === 'string' ? value.slice(0, 2000) : template) as T;
  if (typeof template === 'boolean') return (typeof value === 'boolean' ? value : template) as T;
  if (template === null) return (value ?? null) as T;
  if (isObj(template)) {
    const out: Record<string, unknown> = {};
    const v = isObj(value) ? value : {};
    for (const k of Object.keys(template)) {
      const tv = (template as Record<string, unknown>)[k];
      if (Array.isArray(tv)) out[k] = Array.isArray(v[k]) ? deepClone(v[k]) : deepClone(tv);
      else out[k] = sanitizeLike(tv, v[k]);
    }
    return out as T;
  }
  return template;
}

function sanitizeProduct(v: unknown): ProductState {
  const d = defaultProduct();
  if (!isObj(v)) return { ...d, confirmed: true }; // projects saved before product templates: keep the box, no dialog
  const p = sanitizeLike(d, v);
  const TYPES = ['box', 'phone', 'watch', 'tws-bud', 'tws-case'] as const;
  p.type = oneOf(p.type, TYPES, 'box');
  p.detected = isObj(v.detected) && typeof v.detected.confidence === 'number' ? { type: oneOf(v.detected.type as ProductType, TYPES, 'box'), confidence: Math.min(100, Math.max(0, v.detected.confidence)) } : null;
  const ph = p.phone, raw = isObj(v.phone) ? v.phone : {};
  ph.frameMaterial = oneOf(ph.frameMaterial, ['aluminum', 'plastic'] as const, 'aluminum');
  if (isObj(v.phone) && typeof v.phone.displayAuto !== 'boolean') ph.displayAuto = false; // older projects keep their display-driven size
  ph.back.material = oneOf(ph.back.material, ['glass', 'metal', 'plastic'] as const, 'glass');
  if (ph.back.color && !/^#[0-9a-fA-F]{6}$/.test(ph.back.color)) ph.back.color = '';
  ph.battery.place = oneOf(ph.battery.place, ['auto', 'end', 'side'] as const, 'auto');
  const cl = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
  ph.grille.holeD = cl(ph.grille.holeD, 0.2, 3); ph.grille.pitch = Math.max(cl(ph.grille.pitch, 0.4, 10), ph.grille.holeD + 0.2); ph.grille.count = Math.round(cl(ph.grille.count ?? 3, 1, 12));
  ph.displayInch = cl(ph.displayInch, 1, 12); ph.aspect = cl(ph.aspect, 1, 3); ph.bezel = cl(ph.bezel, 0, 10); ph.displayModuleT = cl(ph.displayModuleT, 0.2, 10);
  ph.battery.l = cl(ph.battery.l, 5, 200); ph.battery.w = cl(ph.battery.w, 5, 120); ph.battery.h = cl(ph.battery.h, 0.5, 20);
  ph.breakWidth = cl(ph.breakWidth, 0.1, 10); ph.breakOffset = cl(ph.breakOffset, 0, 80); ph.bumpH = cl(ph.bumpH, 0, 10); ph.bumpMargin = cl(ph.bumpMargin, 0, 20);
  const ids = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string').map((i) => i.slice(0, 200)).slice(0, 500) : []);
  ph.antennaContacts = ids(raw.antennaContacts); ph.exposedPogo = ids(raw.exposedPogo);
  ph.cameraFacing = {};
  if (isObj(raw.cameraFacing)) for (const [k, f] of Object.entries(raw.cameraFacing).slice(0, 200)) ph.cameraFacing[k.slice(0, 200)] = oneOf(f as 'front', ['front', 'rear', 'none'] as const, 'none');
  ph.breaks = sanitizeList({ id: '', face: 'front' as SideFace4, u: 0, width: 1.2, auto: true }, raw.breaks, ['id']).slice(0, 100).map((b) => ({ ...b, face: oneOf(b.face, ['front', 'rear', 'left', 'right'] as const, 'front'), width: cl(b.width, 0.1, 10) }));
  const w = p.watch;
  w.shape = oneOf(w.shape, ['round', 'square'] as const, 'round');
  w.displaySize = cl(w.displaySize, 0, 100); w.displayModuleT = cl(w.displayModuleT, 0.2, 10); w.lugWidth = cl(w.lugWidth, 8, 40); w.sensorD = cl(w.sensorD, 2, 40); w.bezelDrop = cl(w.bezelDrop, 0.2, 10);
  w.sensorPart = isObj(v.watch) && typeof v.watch.sensorPart === 'string' ? v.watch.sensorPart.slice(0, 200) : null;
  const t = p.tws;
  t.nozzleD = cl(t.nozzleD, 1, 15); t.nozzleL = cl(t.nozzleL, 0.5, 30); t.nozzleTilt = cl(t.nozzleTilt, 0, 80); t.lidRatio = cl(t.lidRatio, 0.2, 0.9);
  return p;
}

function sanitizeList<T>(tpl: T, v: unknown, required: (keyof T)[] = []): T[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isObj).map((x) => sanitizeLike(tpl, x)).filter((x) => required.every((k) => (x as Record<string, unknown>)[k as string] !== ''));
}

const TPL_STANDOFF: Standoff = { id: '', name: '', holeId: '', x: 0, y: 0, heightMode: 'auto', height: 10, od: 5, holeD: 0, screw: 'M2', fixing: 'self-tapping', engagement: 5, ribs: false, ribCount: 4, ribThickness: 1.2, ribLength: 2, locked: false };
const TPL_BOSS: ScrewBoss = { id: '', name: '', x: 0, y: 0, od: 6.5, screw: 'M2.5', fixing: 'self-tapping', locked: false };
const TPL_CUT: Cutout = { ...newCutout('front', 0, 0), id: '', linkedPlacementId: '' };
const TPL_VENT: Vent = { id: '', name: '', face: 'top', cu: 0, cv: 0, pattern: 'circle', holeSize: 3, slotLength: 10, pitch: 5, rows: 4, cols: 6, rotation: 0, edgeMargin: 3, locked: false };
const TPL_PF: PanelFeature = { id: '', name: '', kind: 'led', face: 'front', cu: 0, cv: 0, rotation: 0, size: 3, height: 3, clearance: 0.1, protrusion: 0.6, depth: 5, color: '#30d158', lit: true, label: '', actuates: '', locked: false };
const TPL_TXT: EnclosureText = { id: '', name: '', text: '', face: 'front', cu: 0, cv: 0, rotation: 0, size: 5, font: 'sans', bold: true, mode: 'engrave', depth: 0.4, color: '#ffffff', locked: false };
const TPL_ANT: Antenna = { id: '', name: '', placementId: '', preset: 'custom', plug: 'sma', engage: 5, nutD: 9, nutL: 9, hingeOffset: 18, hingeD: 9, bodyLength: 100, bodyD: 10, tipD: 8, angle: 90, swivel: 0, color: '#1c1d20', showSweep: true, locked: false };
const TPL_HS: Heatsink = { id: '', name: '', placementId: '', enabled: false, length: 10, width: 10, totalHeight: 10, baseThickness: 2, finThickness: 1, finCount: 4, finDirection: 'x', timThickness: 0, material: 'Aluminum', locked: false };
const TPL_PAD: ThermalPad = { id: '', name: '', placementId: '', type: 'ic-enclosure', thickness: 1, compression: 0.2, locked: false };
const TPL_MAT: Material = { name: '', density: 1, color: '#888888', metalness: 0, roughness: 0.5, transparency: 0, thermalConductivity: 0.2 };
const TPL_KO: CustomKeepOut = { id: '', name: '', kind: 'custom', rect: { minX: 0, maxX: 1, minY: 0, maxY: 1 }, z0: 0, z1: 1, locked: false };

export interface LoadOutcome { state: MEProjectState | null; errors: string[]; warnings: string[] }

export function loadProjectText(text: string): LoadOutcome {
  const parsed = safeParseJson(text);
  if (!parsed.ok) return { state: null, errors: [parsed.error], warnings: [] };
  const v = parsed.value;
  if (!isObj(v) || v.schemaVersion !== 1 || (!('sources' in v) && !('sourcePlacement' in v))) {
    return { state: null, errors: ['這不是 ME Studio 專案檔（.me.json, schemaVersion 1）。若要從 Placement 檔開始，請使用「匯入 Placement JSON」。'], warnings: [] };
  }
  const warnings: string[] = [];
  const st = emptyState();
  st.project = sanitizeLike(st.project, v.project);
  let sources: ImportedSource[] = [];
  if (Array.isArray(v.sources)) {
    sources = v.sources.filter(isObj).map((s) => ({ fileName: typeof s.fileName === 'string' ? s.fileName : 'source.json', importedAt: typeof s.importedAt === 'string' ? s.importedAt : '', raw: deepFreeze(deepClone(s.raw)), projectName: typeof s.projectName === 'string' ? s.projectName : '', sourceVersion: typeof s.sourceVersion === 'number' ? s.sourceVersion : null }));
  } else if (v.sourcePlacement) {
    const info = sourceInfo(v.sourcePlacement);
    sources = [{ fileName: 'source.json', importedAt: '', raw: deepFreeze(deepClone(v.sourcePlacement)), projectName: info.projectName, sourceVersion: info.version }];
  }
  st.sources = sources;
  st.coordinateConvention = sanitizeLike(st.coordinateConvention, v.coordinateConvention);
  const tplA: PcbAssemblyConfig = { id: 'pcb-1', name: 'PCB 1', sourceIndex: 0, position: [0, 0, 0], rotation: [0, 0, 0], orientation: 'horizontal', boardColor: '#1f6b3a', visible: true, role: 'main', autoPlace: false };
  st.pcbAssemblies = Array.isArray(v.pcbAssemblies) ? v.pcbAssemblies.filter(isObj).map((a) => {
    const c = sanitizeLike(tplA, a);
    c.position = vec3(a.position); c.rotation = vec3(a.rotation);
    c.role = oneOf(String(c.role), ['main', 'sub'] as const, 'main');
    return c;
  }).filter((a) => a.sourceIndex >= 0 && a.sourceIndex < sources.length) : [];
  if (!st.pcbAssemblies.length && sources.length) st.pcbAssemblies = [tplA];
  st.enclosure = sanitizeLike(st.enclosure, v.enclosure);
  st.standoffs = sanitizeList(TPL_STANDOFF, v.standoffs, ['id']).map((s) => ({ ...s, holeId: s.holeId || null, holeD: s.holeD || null }));
  st.screwBosses = sanitizeList(TPL_BOSS, v.screwBosses, ['id']);
  st.cutouts = sanitizeList(TPL_CUT, v.cutouts, ['id']).map((c) => ({ ...c, linkedPlacementId: c.linkedPlacementId || null }));
  st.ventilation = sanitizeList(TPL_VENT, v.ventilation, ['id']);
  st.panelFeatures = sanitizeList(TPL_PF, v.panelFeatures, ['id']).slice(0, 200);
  st.texts = sanitizeList(TPL_TXT, v.texts, ['id']).slice(0, 200).map((t) => ({ ...t, text: t.text.slice(0, 200) }));
  st.antennas = sanitizeList(TPL_ANT, v.antennas, ['id', 'placementId']).slice(0, 50);
  for (const a of st.antennas) {
    a.plug = oneOf(a.plug, ['sma', 'rp-sma'] as const, 'sma');
    if (!/^#[0-9a-fA-F]{6}$/.test(a.color)) a.color = '#1c1d20';
    const cl = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
    a.engage = cl(a.engage, 0, 15); a.nutD = cl(a.nutD, 2, 30); a.nutL = cl(a.nutL, 1, 40); a.hingeOffset = cl(a.hingeOffset, a.nutL, 80); a.hingeD = cl(a.hingeD, 2, 30);
    a.bodyLength = cl(a.bodyLength, 5, 600); a.bodyD = cl(a.bodyD, 2, 40); a.tipD = cl(a.tipD, 1, 40); a.angle = cl(a.angle, 0, 90); a.swivel = ((a.swivel % 360) + 360) % 360;
  }
  st.product = sanitizeProduct(v.product);
  st.connectorMating = {};
  if (isObj(v.connectorMating)) for (const [k, m] of Object.entries(v.connectorMating).slice(0, 500)) {
    if (!isObj(m)) continue;
    const num = (x: unknown, d: number, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
    st.connectorMating[k.slice(0, 200)] = {
      face: (['auto', 'front', 'rear', 'left', 'right'] as const).includes(m.face as 'auto') ? (m.face as 'auto') : 'auto',
      diameter: num(m.diameter, 6.35, 0.5, 50), protrusion: num(m.protrusion, 8, 0, 100),
      axisZ: typeof m.axisZ === 'number' && Number.isFinite(m.axisZ) ? Math.min(500, Math.max(-500, m.axisZ)) : null,
    };
  }
  st.heatsinks = sanitizeList(TPL_HS, v.heatsinks, ['id']);
  st.thermalPads = sanitizeList(TPL_PAD, v.thermalPads, ['id']);
  if (isObj(v.materials)) for (const [k, m] of Object.entries(v.materials)) st.materials[k] = sanitizeLike(TPL_MAT, m);
  st.keepOutZones = { ...sanitizeLike({ showComponentKeepOuts: true, tentativeZ: 3 }, v.keepOutZones), custom: sanitizeList(TPL_KO, isObj(v.keepOutZones) ? v.keepOutZones.custom : [], ['id']) };
  st.viewSettings = sanitizeLike(st.viewSettings, v.viewSettings);
  st.collisionRules = sanitizeLike(st.collisionRules, v.collisionRules);
  st.overrides = sanitizeLike(st.overrides, v.overrides);
  const vo = isObj(v.overrides) ? v.overrides : {};
  st.overrides.aliases = isObj(vo.aliases) ? Object.fromEntries(Object.entries(vo.aliases).filter((e): e is [string, string] => typeof e[1] === 'string').slice(0, 20000).map(([k, a]) => [k.slice(0, 200), a.slice(0, 200)])) : {};
  st.overrides.parts = sanitizePartOverrides(vo.parts);
  st.dismissedSuggestions = Array.isArray(v.dismissedSuggestions) ? v.dismissedSuggestions.filter((x): x is string => typeof x === 'string') : [];
  fixEnums(st, v);
  // migrate projects still on the old (unconfirmed) default convention to the STRATUM rule
  const cc = st.coordinateConvention;
  if (!cc.confirmed && (Object.keys(LEGACY_DEFAULT_CONVENTION) as (keyof typeof LEGACY_DEFAULT_CONVENTION)[]).every((k) => cc[k] === LEGACY_DEFAULT_CONVENTION[k])) {
    cc.anchor = 'bbox-corner';
    warnings.push('座標慣例已更新為 STRATUM 規則：x/y 為旋轉後外框的左上角。90°／270° 元件的位置已修正，請確認開孔與螺紋接頭（DRC 會提示需要重新對齊的項目）。');
  }
  if (!sources.length) warnings.push('專案中沒有來源 Placement 資料');
  return { state: st, errors: [], warnings };
}

function vec3(v: unknown): [number, number, number] {
  if (Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === 'number' && Number.isFinite(x))) return [v[0], v[1], v[2]];
  return [0, 0, 0];
}

/** Design-only snapshot used by undo/redo (sources are immutable and shared). */
export function designSnapshot(s: MEProjectState): string {
  const { sources: _s, viewSettings: _v, ...rest } = s;
  return JSON.stringify(rest);
}

export function applySnapshot(s: MEProjectState, snap: string): MEProjectState {
  const d = JSON.parse(snap);
  return { ...s, ...d, sources: s.sources, viewSettings: s.viewSettings };
}

const oneOf = <T extends string>(v: string, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);
const SCREW_OK = ['M1.6', 'M2', 'M2.5', 'M3', 'M4'] as const;
const FIX_OK = ['self-tapping', 'machine', 'heat-set', 'nut', 'through'] as const;
const FACE_OK = ['top', 'bottom', 'front', 'rear', 'left', 'right'] as const;

function fixEnums(st: MEProjectState, v0?: unknown) {
  for (const s of st.standoffs) { s.screw = oneOf(s.screw, SCREW_OK, 'M2'); s.fixing = oneOf(s.fixing, FIX_OK, 'self-tapping'); s.heightMode = oneOf(s.heightMode, ['auto', 'manual'] as const, 'auto'); }
  for (const b of st.screwBosses) { b.screw = oneOf(b.screw, SCREW_OK, 'M2.5'); b.fixing = oneOf(b.fixing, FIX_OK, 'self-tapping'); }
  for (const c of st.cutouts) { c.face = oneOf(c.face, FACE_OK, 'front'); c.shape = oneOf(c.shape, ['circle', 'rect', 'roundrect', 'slot', 'dshape', 'custom'] as const, 'rect'); c.status = oneOf(c.status, ['draft', 'confirmed'] as const, 'draft'); c.customPoints = Array.isArray(c.customPoints) ? c.customPoints.filter((p) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === 'number' && Number.isFinite(x))).slice(0, 500) as [number, number][] : []; }
  for (const v of st.ventilation) { v.face = oneOf(v.face, FACE_OK, 'top'); v.pattern = oneOf(v.pattern, ['circle', 'slot', 'hex', 'square'] as const, 'circle'); }
  for (const h of st.heatsinks) h.finDirection = oneOf(h.finDirection, ['x', 'y'] as const, 'x');
  const HEX = /^#[0-9a-fA-F]{6}$/;
  for (const f of st.panelFeatures) {
    f.kind = oneOf(f.kind, ['led', 'button-round', 'button-square', 'rocker'] as const, 'led');
    f.face = oneOf(f.face, FACE_OK, 'front');
    if (!HEX.test(f.color)) f.color = '#30d158';
    f.size = Math.min(100, Math.max(0.5, f.size)); f.height = Math.min(100, Math.max(0.5, f.height));
    f.clearance = Math.min(5, Math.max(0, f.clearance)); f.protrusion = Math.min(30, Math.max(0, f.protrusion)); f.depth = Math.min(100, Math.max(0, f.depth));
  }
  if (st.enclosure.color && !HEX.test(st.enclosure.color)) st.enclosure.color = '';
  for (const t of st.texts) {
    t.face = oneOf(t.face, FACE_OK, 'front');
    t.mode = oneOf(t.mode, ['engrave', 'emboss', 'print'] as const, 'engrave');
    t.font = oneOf(t.font, ['sans', 'serif', 'mono'] as const, 'sans');
    if (!HEX.test(t.color)) t.color = '#ffffff';
    t.size = Math.min(80, Math.max(0.5, t.size)); t.depth = Math.min(10, Math.max(0.05, t.depth));
  }
  st.enclosure.hairlineDir = oneOf(st.enclosure.hairlineDir, ['h', 'v'] as const, 'h');
  st.enclosure.hairlineStrength = Math.min(1, Math.max(0, st.enclosure.hairlineStrength));
  for (const t of st.thermalPads) t.type = oneOf(t.type, ['ic-enclosure', 'ic-heatsink', 'gap-filler', 'metal-block'] as const, 'ic-enclosure');
  st.enclosure.mode = oneOf(st.enclosure.mode, ['auto', 'manual'] as const, 'auto');
  if (!st.materials[st.enclosure.material]) st.enclosure.material = 'PETG';
  // older projects have no category: derive it from the material
  st.enclosure.materialCategory = oneOf(st.enclosure.materialCategory, ['metal', 'plastic', 'acrylic'] as const, categoryOfMaterial(st.enclosure.material));
  if (!isObj((v0 as Record<string, unknown>)?.enclosure) || !('materialCategory' in ((v0 as Record<string, unknown>).enclosure as object))) st.enclosure.materialCategory = categoryOfMaterial(st.enclosure.material);
  const c = st.coordinateConvention;
  c.originCorner = oneOf(c.originCorner, ['top-left', 'bottom-left'] as const, 'top-left');
  c.anchor = oneOf(c.anchor, ['bbox-corner', 'corner', 'center'] as const, 'bbox-corner');
  c.rotationDir = oneOf(c.rotationDir, ['cw', 'ccw'] as const, 'cw');
  c.rotationPivot = oneOf(c.rotationPivot, ['center', 'anchor'] as const, 'center');
  c.sizeSource = oneOf(c.sizeSource, ['component', 'placement'] as const, 'component');
  c.bottomMirror = oneOf(c.bottomMirror, ['none', 'mirror-x'] as const, 'none');
  const pos = (n: number, d: number, min = 0.01) => (Number.isFinite(n) && n >= min ? n : d);
  const e = st.enclosure;
  e.wall = pos(e.wall, 2, 0.4); e.upperT = pos(e.upperT, 2, 0.4); e.lowerT = pos(e.lowerT, 2, 0.4);
  for (const k of ['clearLeft', 'clearRight', 'clearFront', 'clearRear', 'clearTop', 'clearBottom', 'cornerRadius', 'assemblyGap', 'lipHeight'] as const) e[k] = pos(e[k], 0, 0);
  for (const s of st.standoffs) { s.od = pos(s.od, 5, 0.5); s.height = pos(s.height, 10, 0.1); s.engagement = pos(s.engagement, 5, 0.1); }
  for (const h of st.heatsinks) { h.length = pos(h.length, 10); h.width = pos(h.width, 10); h.totalHeight = pos(h.totalHeight, 10); h.baseThickness = pos(h.baseThickness, 2); h.finThickness = pos(h.finThickness, 1); h.finCount = Math.min(200, Math.max(0, Math.round(h.finCount))); h.timThickness = pos(h.timThickness, 0, 0); }
}
