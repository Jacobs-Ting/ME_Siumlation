import type { App, TabName } from '../app/App';
import type { DisplayMode } from '../models/types';
import { button, clear, h, pickFile, toast } from './dom';
import { isOdbArchiveName, parseOdbArchive } from '../adapters/OdbAdapter';

const TABS: [TabName, string][] = [['pcb', 'PCB'], ['enclosure', '外殼'], ['standoff', '螺絲柱'], ['cutout', '開孔'], ['thermal', '散熱'], ['drc', 'DRC 檢查'], ['export', '匯出']];

export const PLACEMENT_ACCEPT = '.json,application/json,.zip,.tgz,.gz,.tar';

/**
 * Read a placement source: STRATUM JSON as text, or an ODB++ job archive (.zip/.tgz/.tar) converted in the
 * browser to the same placement format. Returns null (after a toast) when unusable.
 */
export async function readPlacementSource(f: File): Promise<{ text: string; note: string; warnings: string[] } | null> {
  if (isOdbArchiveName(f.name)) {
    if (f.size > 400 * 1024 * 1024) { toast('ODB++ 壓縮檔超過 400 MB', 'error'); return null; }
    toast(`正在解析 ODB++：${f.name}…`, 'info', 2500);
    await new Promise((r) => setTimeout(r, 30));
    const r = parseOdbArchive(new Uint8Array(await f.arrayBuffer()), f.name);
    if (!r.ok || !r.raw) { toast(`ODB++ 匯入失敗：${r.errors.slice(0, 3).join('；')}`, 'error', 8000); return null; }
    const s = r.stats!;
    return { text: JSON.stringify(r.raw), warnings: r.warnings, note: `ODB++（step「${s.step}」）：正面 ${s.top}、背面 ${s.bottom} 顆，鎖孔 ${s.holes}，高度來自 ODB++ ${s.heightsFromOdb} 顆、推估 ${s.heightsEstimated} 顆` };
  }
  if (f.size > 50 * 1024 * 1024) { toast('檔案過大', 'error'); return null; }
  return { text: await f.text(), note: '', warnings: [] };
}

export async function importPlacementFile(app: App) {
  const f = await pickFile(PLACEMENT_ACCEPT);
  if (!f) return;
  const r = await readPlacementSource(f);
  if (r) app.loadPlacement(r.text, f.name, r);
}

export async function importSubBoardFile(app: App) {
  const f = await pickFile(PLACEMENT_ACCEPT);
  if (!f) return;
  const r = await readPlacementSource(f);
  if (r) app.addSubBoard(r.text, f.name);
}

export async function openProjectFile(app: App) {
  const f = await pickFile('.json,.me.json,application/json');
  if (!f) return;
  app.openProject(await f.text());
}

export function renderToolbar(app: App, bar: HTMLElement, tabs: HTMLElement) {
  clear(bar);
  const has = app.hasProject;
  bar.append(
    h('div', { class: 'brand' }, h('span', { class: 'logo' }, 'ME'), h('span', {}, 'ME Studio'), h('span', { class: 'sub' }, 'PCB 機構外殼設計工具')),
    h('div', { class: 'proj' }, has ? h('input', { class: 'proj-name', value: app.state.project.name, title: '專案名稱', onchange: (e: Event) => app.commit((s) => { s.project.name = (e.target as HTMLInputElement).value.slice(0, 120) || '未命名'; }, { rebuild: 'none' }) }) : h('span', { class: 'muted' }, '尚未開啟專案'),
      has ? h('span', { class: `save-state ${app.lastSavedAt ? 'saved' : ''}` }, app.lastSavedAt ? '已儲存' : '未儲存・自動存檔中') : null),
    h('div', { class: 'actions' },
      button('新建', () => app.newProject(), { kind: 'ghost' }),
      button('開啟', () => openProjectFile(app), { kind: 'ghost', title: '開啟 ME Studio 專案（.me.json）' }),
      button('匯入 Placement／ODB++', () => importPlacementFile(app), { kind: 'primary', title: '匯入 STRATUM Placement（Version 3）JSON，或 Allegro 等匯出的 ODB++ 壓縮檔（.zip／.tgz）；只在瀏覽器內解析，原始檔案不會被修改' }),
      button('儲存', () => app.saveProject(false), { disabled: !has, title: 'Ctrl+S' }),
      button('另存新檔', () => app.saveProject(true), { disabled: !has, kind: 'ghost' }),
      button('複製專案', () => app.duplicateProject(), { disabled: !has, kind: 'ghost' }),
      button('重設', () => app.resetProject(), { disabled: !has, kind: 'ghost', title: '將機構設計重設為自動生成的預設值' }),
      h('span', { class: 'sep' }),
      button('↶ 復原', () => app.undo(), { disabled: !app.history.canUndo, kind: 'ghost', title: 'Ctrl+Z' }),
      button('↷ 重做', () => app.redo(), { disabled: !app.history.canRedo, kind: 'ghost', title: 'Ctrl+Shift+Z' }),
      button(app.state.viewSettings.theme === 'dark' ? '☀ 淺色' : '☾ 深色', () => app.setView((v) => { v.theme = v.theme === 'dark' ? 'light' : 'dark'; }), { kind: 'ghost' }),
    ),
  );
  clear(tabs);
  const c = app.drcCounts();
  for (const [id, label] of TABS) {
    const extra = id === 'drc' && has ? h('span', { class: 'tab-badges' }, c.FAIL ? h('i', { class: 'b-fail' }, c.FAIL) : null, c.WARNING ? h('i', { class: 'b-warn' }, c.WARNING) : null, c['NOT VERIFIED'] ? h('i', { class: 'b-nv' }, c['NOT VERIFIED']) : null) : null;
    tabs.append(h('button', { class: `tab ${app.tab === id ? 'active' : ''}`, disabled: !has, onclick: () => { app.tab = id; app.renderAll(); } }, label, extra));
  }
}

const MODES: [DisplayMode, string][] = [['solid', '實體'], ['wireframe', '線框'], ['transparent', '透明'], ['pcb-only', '僅 PCB'], ['enclosure-only', '僅外殼'], ['thermal', '熱源視圖'], ['collision', '干涉視圖']];

export function renderViewBar(app: App, bar: HTMLElement) {
  clear(bar);
  if (!app.hasProject) return;
  const v = app.state.viewSettings;
  const vb = (label: string, view: Parameters<App['sm']['setView']>[0]) => h('button', { class: 'vbtn', title: `${label}視圖`, onclick: () => app.sm.setView(view) }, label);
  const toggle = (label: string, on: boolean, fn: () => void, title = '') => h('button', { class: `vbtn ${on ? 'on' : ''}`, onclick: fn, title }, label);
  bar.append(
    h('div', { class: 'vgroup' }, vb('上', 'top'), vb('下', 'bottom'), vb('前', 'front'), vb('後', 'rear'), vb('左', 'left'), vb('右', 'right'), vb('等角', 'iso'),
      h('button', { class: 'vbtn', onclick: () => app.sm.fitAll(), title: '全部顯示（F）' }, '全覽'),
      h('button', { class: 'vbtn', onclick: () => { app.setView((x) => { x.explode = 0; x.sectionAxis = 'none'; }); app.sm.setView('iso'); }, title: '重設視角' }, '重設'),
      toggle(v.camera === 'perspective' ? '透視' : '正交', false, () => app.setView((x) => { x.camera = x.camera === 'perspective' ? 'orthographic' : 'perspective'; }), '切換透視／正交投影')),
    h('div', { class: 'vgroup' },
      h('select', { class: 'vsel', onchange: (e: Event) => app.setView((x) => { x.displayMode = (e.target as HTMLSelectElement).value as DisplayMode; }) }, ...MODES.map(([m, l]) => h('option', { value: m, selected: m === v.displayMode }, l))),
      v.displayMode === 'thermal' ? h('select', { class: 'vsel', onchange: (e: Event) => app.setView((x) => { x.thermalMode = (e.target as HTMLSelectElement).value as 'nominal' | 'peak'; }) }, h('option', { value: 'nominal', selected: v.thermalMode === 'nominal' }, '名目功耗'), h('option', { value: 'peak', selected: v.thermalMode === 'peak' }, '峰值功耗')) : null),
    h('div', { class: 'vgroup' }, h('span', { class: 'vlabel' }, '爆炸圖'),
      h('input', { type: 'range', min: '0', max: '60', step: '0.5', value: String(v.explode), class: 'vrange', title: '爆炸圖（僅顯示用）', oninput: (e: Event) => { v.explode = Number((e.target as HTMLInputElement).value); app.content.setExplode(v.explode); }, onchange: () => app.setView(() => {}) }),
      v.explode > 0 ? h('button', { class: 'vbtn', onclick: () => app.setView((x) => { x.explode = 0; }) }, '組裝還原') : null),
    h('div', { class: 'vgroup' }, h('span', { class: 'vlabel' }, '剖面'),
      h('select', { class: 'vsel', onchange: (e: Event) => app.setView((x) => { x.sectionAxis = (e.target as HTMLSelectElement).value as 'none'; }) }, ...(['none', 'x', 'y', 'z'] as const).map((a) => h('option', { value: a, selected: a === v.sectionAxis }, a === 'none' ? '關' : `${a.toUpperCase()} 軸`))),
      v.sectionAxis !== 'none' ? h('input', { type: 'range', min: '0', max: '1', step: '0.005', value: String(v.sectionPos), class: 'vrange', oninput: (e: Event) => { v.sectionPos = Number((e.target as HTMLInputElement).value); app.sm.setSection(v.sectionAxis, v.sectionPos, app.content.sectionBox()); } }) : null),
    h('div', { class: 'vgroup' },
      toggle('格線', v.showGrid, () => app.setView((x) => { x.showGrid = !x.showGrid; })),
      toggle('座標軸', v.showAxes, () => app.setView((x) => { x.showAxes = !x.showAxes; })),
      toggle('包圍盒', v.showBBox, () => app.setView((x) => { x.showBBox = !x.showBBox; }), '可見物件的包圍盒'),
      toggle('淨空區', v.showKeepOuts, () => app.setView((x) => { x.showKeepOuts = !x.showKeepOuts; })),
      app.build?.phone ? toggle('天線段', v.showAntennaSegments !== false, () => app.setView((x) => { x.showAntennaSegments = x.showAntennaSegments === false; }), '中框天線段的金色標示與 ANT 標籤（不影響幾何與 STL）') : null,
      toggle('📏 量測', app.tool === 'measure', () => app.setTool('measure'), '兩點距離量測（Esc 離開）'),
      toggle('＋ 開孔', app.tool === 'add-cutout', () => app.setTool('add-cutout'), '點選外殼表面以新增開孔'),
      h('button', { class: 'vbtn', onclick: () => { const u = app.sm.screenshot('image/png', false); const a = h('a', { href: u, download: `${app.state.project.name}-view.png` }); a.click(); }, title: '截圖（PNG）' }, '📷')),
  );
}
