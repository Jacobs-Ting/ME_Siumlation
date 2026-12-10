import * as THREE from 'three';
import type { MEProjectState, NormalizedPcb } from '../models/types';
import { HistoryManager } from '../core/HistoryManager';
import { addSubBoardToState, applySnapshot, designSnapshot, emptyState, importPlacementText, loadProjectText, normalizeAll, seedMechanical, serializeProject } from '../core/ProjectManager';
import { kvGet, kvSet, type AutosaveRecord } from '../core/Persistence';
import { computeAssemblyAndLayout, disposeBuild, runBuild, type BuildResult } from '../engines/BuildPipeline';
import type { AssemblyModel, EnclosureLayout } from '../engines/EnclosureEngine';
import { geometry, type ManifoldAPI } from '../engines/GeometryEngine';
import { buildKeepOuts, type KeepOutVolume } from '../engines/KeepOutEngine';
import { runDrc, drcSummary, applyAutoFix, type DrcResult } from '../engines/CollisionEngine';
import { thermalSummary, type ThermalSummary } from '../engines/ThermalEngine';
import { SceneManager } from '../viewer/SceneManager';
import { SceneContent } from '../viewer/SceneContent';
import { SelectionManager, type Pick } from '../viewer/SelectionManager';
import { MeasurementTool } from '../viewer/MeasurementTool';
import { newCutout } from '../engines/CutoutEngine';
import type { Face, PanelFeatureKind } from '../models/types';
import { faceFrame, facePoint, type FaceFrame } from '../engines/CutoutEngine';
import { openProductDialog } from '../ui/ProductDialog';
import { detectProduct } from '../engines/ProductDetector';
import { applyProduct, choicesFromDetection } from '../engines/ProductApply';
import { standoffsFromHoles } from '../engines/StandoffEngine';
import { FEATURE_LABEL, newPanelFeature } from '../engines/PanelFeatureEngine';
import { newText } from '../engines/TextEngine';
import { download, preserveFocus, toast } from '../ui/dom';
import { FACE_ZH } from '../ui/i18n';
import { renderToolbar, renderViewBar } from '../ui/Toolbar';
import { renderExplorer } from '../ui/ProjectExplorer';
import { renderRightPanel } from '../ui/PropertyPanel';
import { renderStatus } from '../ui/StatusBar';
import { renderWelcome } from '../ui/Welcome';

export type TabName = 'pcb' | 'enclosure' | 'standoff' | 'cutout' | 'thermal' | 'drc' | 'export';
export type Tool = 'select' | 'measure' | 'add-cutout' | 'add-feature' | 'add-text';

export class App {
  state: MEProjectState = emptyState();
  pcbs: NormalizedPcb[] = [];
  build: BuildResult | null = null;
  assembly: AssemblyModel | null = null;
  layout: EnclosureLayout | null = null;
  drc: DrcResult[] = [];
  keepOuts: KeepOutVolume[] = [];
  thermal: ThermalSummary | null = null;
  importWarnings: string[] = [];
  buildErrors: string[] = [];
  selected: string | null = null;
  hover: string | null = null;
  hoverPoint: THREE.Vector3 | null = null;
  flagged = new Set<string>();
  tab: TabName = 'pcb';
  tool: Tool = 'select';
  pendingFeature: PanelFeatureKind = 'led';
  private drag: { id: string; fr: FaceFrame; start: [number, number]; grab: THREE.Vector3; obj: THREE.Object3D; cu: number; cv: number } | null = null;
  history = new HistoryManager();
  statusMsg = '';
  lastSavedAt: string | null = null;
  autosaveRecord: AutosaveRecord | null = null;
  readonly sm: SceneManager;
  readonly content: SceneContent;
  readonly sel: SelectionManager;
  readonly measure: MeasurementTool;
  private buildTimer: number | undefined;
  private autosaveTimer: number | undefined;
  private building = false;

  constructor(readonly els: { toolbar: HTMLElement; tabs: HTMLElement; explorer: HTMLElement; right: HTMLElement; status: HTMLElement; viewport: HTMLElement; viewbar: HTMLElement; tooltip: HTMLElement; welcome: HTMLElement }, readonly M: ManifoldAPI = geometry()) {
    this.sm = new SceneManager(els.viewport);
    this.content = new SceneContent(this.sm);
    this.sel = new SelectionManager(this.sm);
    this.measure = new MeasurementTool(this.sm);
    this.sel.onClick = (p, e) => this.onViewportClick(p, e);
    this.sm.onViewChange = () => { const v = this.state.viewSettings; if (v.sectionAxis !== 'none') this.sm.setSection(v.sectionAxis, v.sectionPos, this.content.sectionBox()); };
    this.sm.controls.addEventListener('end', () => this.sm.onViewChange?.());
    this.installDrag();
    this.sel.onHover = (p, e) => this.onViewportHover(p, e);
    window.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('beforeunload', (e) => { if (this.history.canUndo && !this.lastSavedAt) e.preventDefault(); });
    this.applyTheme();
  }

  get hasProject() { return this.state.sources.length > 0; }

  // ---------- project lifecycle ----------
  async start() {
    try {
      const rec = await kvGet<AutosaveRecord>('autosave');
      if (rec && typeof rec.text === 'string') this.autosaveRecord = rec;
    } catch { /* IndexedDB unavailable (private mode) */ }
    this.renderAll();
  }

  loadPlacement(text: string, fileName: string, extra?: { note: string; warnings: string[] }) {
    const r = importPlacementText(text, fileName, this.hasProject ? this.state : undefined);
    if (r.errors.length) { toast(`匯入失敗：${r.errors.slice(0, 3).join('；')}`, 'error', 8000); return false; }
    this.replaceState(r.state, r.pcbs);
    this.importWarnings = [...(extra?.warnings ?? []), ...r.warnings];
    const nw = this.importWarnings.length;
    toast(extra?.note ? `已匯入 ${fileName}｜${extra.note}${nw ? `，${nw} 則警告` : ''}` : `已匯入 ${fileName}：${r.pcbs[0].parts.length} 個元件、${r.pcbs[0].holes.length} 個固定孔${nw ? `，${nw} 則警告` : ''}`, 'ok', extra?.note ? 8000 : undefined);
    if (!this.state.product.confirmed) setTimeout(() => openProductDialog(this, 'import'), 50);
    return true;
  }

  /** Import another placement JSON as a sub-board (phone USB 小板). */
  addSubBoard(text: string, fileName: string) {
    if (!this.hasProject) { toast('請先匯入主板 Placement JSON', 'error'); return false; }
    let r: ReturnType<typeof addSubBoardToState> = { ok: false, errors: [], warnings: [] };
    this.commit((s) => {
      r = addSubBoardToState(s, text, fileName);
      if (r.ok && s.product.type !== 'box' && s.product.confirmed) {
        const pcbs = normalizeAll(s);
        const det = detectProduct(pcbs, s.sources[0]?.projectName ?? s.project.name);
        const ch = structuredClone(s.product);
        const fresh = choicesFromDetection(det, s.product);
        // keep the user's choices, add what the sub-board brings (antenna springs, pogo, cameras)
        const added = new Set(pcbs[pcbs.length - 1]?.parts.map((p) => p.placementId) ?? []);
        ch.phone.antennaContacts = [...new Set([...ch.phone.antennaContacts, ...fresh.phone.antennaContacts.filter((id) => added.has(id))])];
        ch.phone.exposedPogo = [...new Set([...ch.phone.exposedPogo, ...fresh.phone.exposedPogo.filter((id) => added.has(id))])];
        for (const [k, v] of Object.entries(fresh.phone.cameraFacing)) if (!(k in ch.phone.cameraFacing)) ch.phone.cameraFacing[k] = v;
        applyProduct(s, pcbs, ch, det);
      }
    }, { rebuild: 'parts' });
    if (!r.ok) { toast(`小板匯入失敗：${r.errors.slice(0, 3).join('；')}`, 'error', 8000); return false; }
    toast(`已加入小板 ${fileName}：${r.pcb?.parts.length ?? 0} 個元件${this.state.product.type === 'phone' ? '，已自動放在電池下方的機身底端' : '，請在 PCB 屬性設定位置'}`, 'ok', 6000);
    return true;
  }

  /** Sub-board mounting holes: keep their standoffs on the holes when the board is moved / auto-placed. */
  private syncSubStandoffs(): boolean {
    const A = this.assembly, L = this.layout;
    if (!A || !L) return false;
    let changed = false;
    for (const b of A.boards.filter((x) => x.cfg.role === 'sub')) for (const hole of b.pcb.holes) {
      const so = this.state.standoffs.find((x) => x.holeId === hole.id);
      if (!so) { this.state.standoffs.push(...standoffsFromHoles([hole], L.standoffHeight).map((x) => ({ ...x, name: `${b.cfg.name} 螺絲柱` }))); changed = true; }
      else if (!so.locked && (Math.abs(so.x - hole.cx) > 1e-3 || Math.abs(so.y - hole.cy) > 1e-3)) { so.x = hole.cx; so.y = hole.cy; changed = true; }
    }
    return changed;
  }

  openProject(text: string) {
    const r = loadProjectText(text);
    if (!r.state) { toast(r.errors.join('; '), 'error', 8000); return false; }
    const pcbs = normalizeAll(r.state);
    this.replaceState(r.state, pcbs);
    this.importWarnings = [...r.warnings, ...pcbs.flatMap((p) => p.warnings)];
    toast(`已開啟專案「${r.state.project.name}」`, 'ok');
    return true;
  }

  newProject() {
    if (this.hasProject && !confirm('要建立新的空白專案嗎？未儲存的變更只會保留在自動存檔中。')) return;
    this.replaceState(emptyState(), []);
  }

  resetProject() {
    if (!this.hasProject || !confirm('要將所有機構設計（外殼參數、螺絲柱、開孔、散熱器…）重設為自動生成的預設值嗎？原始 Placement 會保留，此操作可以復原。')) return;
    this.commit((s) => {
      const fresh = emptyState(s.project.name);
      Object.assign(s, { ...fresh, project: s.project, sources: s.sources, pcbAssemblies: s.pcbAssemblies, coordinateConvention: s.coordinateConvention, viewSettings: s.viewSettings });
      seedMechanical(s, this.pcbs);
    });
  }

  duplicateProject() {
    if (!this.hasProject) return;
    this.commit((s) => { s.project = { ...s.project, name: `${s.project.name}（副本）`, createdAt: new Date().toISOString() }; }, { rebuild: 'none' });
    this.saveProject(true);
    toast('目前編輯的是副本', 'ok');
  }

  private replaceState(s: MEProjectState, pcbs: NormalizedPcb[]) {
    this.state = s;
    this.pcbs = pcbs;
    this.history.clear();
    this.selected = null;
    this.flagged.clear();
    this.lastSavedAt = null;
    this.applyTheme();
    this.content.setParts(this.allParts());
    this.doBuild();
    requestAnimationFrame(() => this.sm.setView('iso'));
  }

  allParts() { return computeAssemblyAndLayout(this.state, this.pcbs).assembly.parts; }

  // ---------- commits / history ----------
  commit(fn: (s: MEProjectState) => void, opts: { rebuild?: 'mech' | 'parts' | 'none'; history?: boolean } = {}) {
    const before = designSnapshot(this.state);
    fn(this.state);
    const after = designSnapshot(this.state);
    if (before === after && opts.rebuild !== 'parts') { this.renderAll(); return; }
    if (opts.history !== false) this.history.push(before);
    this.state.project.modifiedAt = new Date().toISOString();
    this.lastSavedAt = null;
    if (opts.rebuild === 'parts') { this.pcbs = normalizeAll(this.state); this.content.setParts(this.allParts()); this.scheduleBuild(0); }
    else if (opts.rebuild !== 'none') this.scheduleBuild();
    else { this.refreshDisplay(); this.renderAll(); }
    this.scheduleAutosave();
  }

  /** commit view-only settings (not part of undo history) */
  setView(fn: (v: MEProjectState['viewSettings']) => void) {
    fn(this.state.viewSettings);
    this.applyTheme();
    this.applyViewState();
    this.renderAll();
    this.scheduleAutosave();
  }

  undo() { const s = this.history.undo(designSnapshot(this.state)); if (s) this.restore(s, 'Undo'); }
  redo() { const s = this.history.redo(designSnapshot(this.state)); if (s) this.restore(s, 'Redo'); }
  private restore(snap: string, label: string) {
    const prevConv = JSON.stringify(this.state.coordinateConvention);
    this.state = applySnapshot(this.state, snap);
    if (JSON.stringify(this.state.coordinateConvention) !== prevConv) { this.pcbs = normalizeAll(this.state); this.content.setParts(this.allParts()); }
    this.statusMsg = label === 'Undo' ? '已復原' : '已重做';
    this.scheduleBuild(0);
    this.scheduleAutosave();
  }

  // ---------- build ----------
  scheduleBuild(delay = 120) {
    clearTimeout(this.buildTimer);
    this.buildTimer = window.setTimeout(() => this.doBuild(), delay);
  }

  doBuild() {
    if (this.building) { this.scheduleBuild(50); return; }
    if (!this.hasProject) {
      disposeBuild(this.build); this.build = null; this.assembly = null; this.layout = null; this.drc = []; this.thermal = null;
      this.content.setParts([]);
      this.renderAll();
      return;
    }
    this.building = true;
    try {
      const b = runBuild(this.M, this.state, this.pcbs);
      if (!b.upper || !b.lower) {
        disposeBuild(b);
        this.buildErrors = b.errors;
        toast(`幾何更新失敗，已保留上一個有效模型。${b.errors[0] ?? ''}`, 'error', 7000);
      } else {
        disposeBuild(this.build);
        this.build = b;
        this.buildErrors = b.errors;
        this.assembly = b.assembly;
        this.layout = b.layout;
        const firstPcb = this.pcbs[0];
        this.keepOuts = this.state.keepOutZones.showComponentKeepOuts || this.state.keepOutZones.custom.length || (firstPcb?.zones.length ?? 0)
          ? buildKeepOuts(b.assembly.parts, b.assembly.boards.flatMap((x) => x.pcb.holes), b.assembly.boards.flatMap((x) => x.pcb.zones), this.state.keepOutZones, b.assembly.boardThickness).filter((k) => this.state.keepOutZones.showComponentKeepOuts || (k.origin !== 'component-same' && k.origin !== 'component-opposite'))
          : [];
        if (this.syncSubStandoffs()) { this.scheduleBuild(0); }
        this.content.setBuild(b, this.state, this.keepOuts);
        const mat = this.state.materials[this.state.enclosure.material];
        if (mat) {
          const e = this.state.enclosure;
          const custom = e.materialCategory !== 'acrylic' && /^#[0-9a-fA-F]{6}$/.test(e.color);
          this.content.setEnclosureMaterial(custom ? e.color : mat.color, mat.metalness, mat.roughness, e.materialCategory === 'acrylic' ? mat.transparency : 0, { hairline: e.materialCategory === 'metal' && e.hairline, vertical: e.hairlineDir === 'v', strength: e.hairlineStrength });
        }
        this.drc = runDrc({ state: this.state, assembly: b.assembly, layout: b.layout, keepOuts: this.keepOuts, build: b });
        this.thermal = thermalSummary(b.assembly.parts);
        if (b.errors.length) toast(b.errors.slice(0, 2).join('；'), 'error', 6000);
      }
    } catch (err) {
      console.error(err);
      toast(`幾何運算錯誤，已保留上一個有效模型：${(err as Error).message}`, 'error', 7000);
    } finally {
      this.building = false;
    }
    this.applyViewState();
    this.renderAll();
  }

  // ---------- display ----------
  applyTheme() {
    const dark = this.state.viewSettings.theme === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    this.sm.setTheme(dark);
  }

  applyViewState() {
    const v = this.state.viewSettings;
    this.sm.grid.visible = v.showGrid;
    this.sm.axes.visible = v.showAxes;
    if (this.layout) this.sm.grid.position.z = this.layout.outer.minZ - 0.02;
    this.sm.setProjection(v.camera);
    this.content.setExplode(v.explode);
    this.refreshDisplay();
    this.sm.setSection(v.sectionAxis, v.sectionPos, this.content.sectionBox());
    if (v.showBBox) {
      const b = this.sm.visibleBox();
      this.sm.bboxHelper.box.copy(b);
      this.sm.bboxHelper.visible = true;
    } else this.sm.bboxHelper.visible = false;
    this.sm.invalidate();
  }

  refreshDisplay() {
    const status = new Map<string, 'FAIL' | 'WARNING'>();
    for (const r of this.drc) {
      if (r.status !== 'FAIL' && r.status !== 'WARNING') continue;
      for (const id of r.objectIds) if (status.get(id) !== 'FAIL') status.set(id, r.status);
    }
    this.content.applyDisplay(this.state.viewSettings, { hidden: new Set(this.state.overrides.hidden), thermal: this.thermal, status, selected: this.selected, hover: this.hover, flagged: this.flagged, encVisible: this.state.enclosure.visible });
  }

  select(id: string | null, opts: { focus?: boolean } = {}) {
    this.selected = id;
    this.flagged.clear();
    this.refreshDisplay();
    if (id && opts.focus) this.focusIds([id]);
    this.renderAll();
  }

  focusIds(ids: string[]) {
    const box = new THREE.Box3();
    for (const id of ids) for (const o of this.content.entries.get(id)?.objects ?? []) box.expandByObject(o);
    if (!box.isEmpty()) { box.expandByScalar(4); this.sm.fitBox(box); }
  }

  focusResult(r: DrcResult) {
    this.flagged = new Set(r.objectIds);
    this.selected = null;
    if (r.focus) {
      const f = r.focus;
      const box = new THREE.Box3(new THREE.Vector3(f.minX, f.minY, f.minZ), new THREE.Vector3(f.maxX, f.maxY, f.maxZ)).expandByScalar(6);
      this.sm.fitBox(box);
    } else this.focusIds(r.objectIds);
    if (r.objectIds.some((id) => this.state.overrides.hidden.includes(id))) this.commit((s) => { s.overrides.hidden = s.overrides.hidden.filter((x) => !r.objectIds.includes(x)); }, { rebuild: 'none', history: false });
    this.refreshDisplay();
    this.renderAll();
  }

  applyFix(r: DrcResult) {
    if (!r.autoFix) return;
    const before = designSnapshot(this.state);
    const next = applyAutoFix(this.state, r.autoFix);
    this.history.push(before);
    this.state = { ...next, viewSettings: this.state.viewSettings };
    this.flagged.clear();
    toast(`已套用自動修正：${r.autoFix.label}（Ctrl+Z 可復原）`, 'ok');
    this.scheduleBuild(0);
    this.scheduleAutosave();
  }

  setTool(t: Tool) {
    this.tool = this.tool === t ? 'select' : t;
    this.measure.toggle(this.tool === 'measure');
    this.statusMsg = this.tool === 'measure' ? '量測：請點選第一點' : this.tool === 'add-cutout' ? '新增開孔：請點選外殼表面' : this.tool === 'add-feature' ? `放置${FEATURE_LABEL[this.pendingFeature]}：請點選外殼表面` : this.tool === 'add-text' ? '放置文字：請點選外殼表面' : '';
    this.els.viewport.classList.toggle('tool-active', this.tool !== 'select');
    this.renderAll();
  }

  // ---------- viewport events ----------
  private onViewportClick(p: Pick | null, _e: PointerEvent) {
    if (this.tool === 'measure') {
      if (p) this.statusMsg = this.measure.click(p.point);
      this.renderAll();
      return;
    }
    if (this.tool === 'add-cutout' || this.tool === 'add-feature' || this.tool === 'add-text') {
      if (!p || !this.layout || (p.id !== 'upper' && p.id !== 'lower') || !p.normal) { this.statusMsg = '請直接點選外殼表面'; this.renderAll(); return; }
      const n = p.normal;
      const ax = Math.abs(n.x) > Math.abs(n.y) && Math.abs(n.x) > Math.abs(n.z) ? 'x' : Math.abs(n.y) > Math.abs(n.z) ? 'y' : 'z';
      const face: Face = ax === 'x' ? (n.x > 0 ? 'right' : 'left') : ax === 'y' ? (n.y > 0 ? 'rear' : 'front') : (n.z > 0 ? 'top' : 'bottom');
      const explode = face === 'top' || (face !== 'bottom' && p.id === 'upper') ? this.state.viewSettings.explode : 0;
      const pt = p.point.clone();
      pt.z -= explode;
      const cu = face === 'left' || face === 'right' ? pt.y : pt.x;
      const cv = face === 'top' || face === 'bottom' ? pt.y : pt.z;
      if (this.tool === 'add-text') {
        const t = newText(face, Math.round(cu * 10) / 10, Math.round(cv * 10) / 10, this.state.texts.length + 1);
        t.text = this.state.project.name.slice(0, 24) || 'ME Studio';
        this.commit((s) => { s.texts.push(t); });
        this.selected = t.id;
        this.tab = 'cutout';
        this.setTool('select');
        toast(`已在${FACE_ZH[face]}加入文字，可在屬性面板修改內容，或直接拖曳調整位置`, 'ok');
        return;
      }
      if (this.tool === 'add-feature') {
        const kind = this.pendingFeature;
        const f = newPanelFeature(kind, face, Math.round(cu * 10) / 10, Math.round(cv * 10) / 10, this.state.panelFeatures.filter((x) => x.kind === kind).length + 1);
        this.commit((s) => { s.panelFeatures.push(f); });
        this.selected = f.id;
        this.tab = 'cutout';
        this.setTool('select');
        toast(`已在${FACE_ZH[face]}放置${FEATURE_LABEL[kind]}，可直接拖曳調整位置`, 'ok');
        return;
      }
      const c = newCutout(face, Math.round(cu * 100) / 100, Math.round(cv * 100) / 100);
      this.commit((s) => { s.cutouts.push(c); });
      this.selected = c.id;
      this.tab = 'cutout';
      this.setTool('select');
      toast(`已在${FACE_ZH[face]}新增開孔（草稿），請在屬性面板中編輯`, 'ok');
      return;
    }
    this.select(p?.id ?? null);
  }

  private onViewportHover(p: Pick | null, e: PointerEvent) {
    const id = p?.id ?? null;
    this.hoverPoint = p?.point ?? null;
    const tip = this.els.tooltip;
    const entry = id ? this.content.entries.get(id) : null;
    if (entry && this.tool === 'select') {
      tip.textContent = entry.info;
      tip.style.display = 'block';
      const r = this.els.viewport.getBoundingClientRect();
      tip.style.left = `${Math.min(e.clientX - r.left + 14, r.width - 320)}px`;
      tip.style.top = `${e.clientY - r.top + 14}px`;
    } else tip.style.display = 'none';
    if (id !== this.hover) { this.hover = id; this.refreshDisplay(); }
    renderStatus(this);
  }

  private onKey(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); }
    else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); this.redo(); }
    else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); this.saveProject(e.shiftKey); }
    else if (e.key === 'Escape') { this.setTool('select'); this.measure.clear(); this.select(null); }
    else if (e.key === 'f') this.sm.fitAll();
  }

  // ---------- drag LEDs / buttons on their face ----------
  private installDrag() {
    const el = this.sm.renderer.domElement;
    const ray = new THREE.Raycaster();
    const ndc = (e: PointerEvent) => { const r = el.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); };
    const planeHit = (e: PointerEvent, fr: FaceFrame, lift: number) => {
      ray.setFromCamera(ndc(e), this.sm.camera);
      const n = new THREE.Vector3(...fr.N);
      const pt = new THREE.Vector3(...facePoint(fr, 0, 0)); pt.z += lift;
      return ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, pt), new THREE.Vector3());
    };
    // capture phase on the container so this runs before OrbitControls
    this.els.viewport.addEventListener('pointerdown', (e) => {
      if (this.tool !== 'select' || e.button !== 0 || !this.selected || !this.layout) return;
      const f = this.state.panelFeatures.find((x) => x.id === this.selected) ?? this.state.texts.find((x) => x.id === this.selected);
      if (!f || f.locked) return;
      const p = this.sel.pick(e);
      if (p?.id !== f.id) return;
      const ent = this.content.entries.get(f.id);
      if (!ent) return;
      const fr = faceFrame(f.face, this.layout, this.state.enclosure.wall, this.state.enclosure.upperT, this.state.enclosure.lowerT);
      const lift = ent.objects[0].parent === this.content.upperGroup ? this.state.viewSettings.explode : 0;
      const hit = planeHit(e, fr, lift);
      if (!hit) return;
      this.sm.controls.enabled = false;
      this.drag = { id: f.id, fr, start: [f.cu, f.cv], grab: hit, obj: ent.objects[0], cu: f.cu, cv: f.cv };
      (this.drag as unknown as { lift: number }).lift = lift;
      el.setPointerCapture(e.pointerId);
      e.stopPropagation();
    }, { capture: true });
    el.addEventListener('pointermove', (e) => {
      const d = this.drag;
      if (!d) return;
      const hit = planeHit(e, d.fr, (d as unknown as { lift: number }).lift);
      if (!hit) return;
      const delta = hit.clone().sub(d.grab);
      const U = new THREE.Vector3(...d.fr.U), V = new THREE.Vector3(...d.fr.V);
      const step = e.shiftKey ? 1 : 0.1;
      d.cu = Math.round((d.start[0] + delta.dot(U)) / step) * step;
      d.cv = Math.round((d.start[1] + delta.dot(V)) / step) * step;
      d.obj.position.copy(new THREE.Vector3(...facePoint(d.fr, d.cu, d.cv)));
      this.statusMsg = `拖曳中：${FACE_ZH[d.fr.face]} (${d.cu.toFixed(1)}, ${d.cv.toFixed(1)}) mm${e.shiftKey ? '・1 mm 吸附' : '・按住 Shift 以 1 mm 吸附'}`;
      this.sm.invalidate();
      renderStatus(this);
    });
    const end = () => {
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      this.sm.controls.enabled = true;
      const r = (v: number) => Math.round(v * 100) / 100;
      if (r(d.cu) !== r(d.start[0]) || r(d.cv) !== r(d.start[1])) this.commit((s) => { const f = s.panelFeatures.find((x) => x.id === d.id) ?? s.texts.find((x) => x.id === d.id); if (f) { f.cu = r(d.cu); f.cv = r(d.cv); } });
      this.statusMsg = '';
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  // ---------- persistence ----------
  scheduleAutosave() {
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = window.setTimeout(async () => {
      if (!this.hasProject) return;
      try { await kvSet('autosave', { savedAt: new Date().toISOString(), name: this.state.project.name, text: serializeProject(this.state, this.pcbs) } satisfies AutosaveRecord); } catch { /* ignore */ }
    }, 1500);
  }

  restoreAutosave() {
    if (this.autosaveRecord) this.openProject(this.autosaveRecord.text);
    this.autosaveRecord = null;
  }

  async saveProject(saveAs = false) {
    if (!this.hasProject) return;
    let name = `${this.state.project.name.replace(/[\\/:*?"<>|]+/g, '_') || 'project'}.me.json`;
    if (saveAs) {
      const n = prompt('另存專案為', name);
      if (!n) return;
      name = n.endsWith('.me.json') ? n : `${n.replace(/\.json$/, '')}.me.json`;
    }
    download(name, serializeProject(this.state, this.pcbs), 'application/json');
    this.lastSavedAt = new Date().toISOString();
    toast(`已儲存 ${name}（原始 Placement JSON 原封不動內嵌其中）`, 'ok');
    this.renderAll();
  }

  // ---------- rendering ----------
  renderAll() {
    renderToolbar(this, this.els.toolbar, this.els.tabs);
    renderViewBar(this, this.els.viewbar);
    preserveFocus(this.els.explorer, () => renderExplorer(this, this.els.explorer));
    preserveFocus(this.els.right, () => renderRightPanel(this, this.els.right));
    renderStatus(this);
    renderWelcome(this, this.els.welcome);
  }

  drcCounts() { return drcSummary(this.drc); }
}
