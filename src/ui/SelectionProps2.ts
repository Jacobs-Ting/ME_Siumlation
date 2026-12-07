import type { App } from '../app/App';
import type { CustomKeepOut, PcbAssemblyConfig, Cutout, CutoutShape, Face, Heatsink, ThermalPad, ThermalPadType, Vent, VentPattern } from '../models/types';
import { badge, button, checkField, h, kv, numField, selectField, textField } from './dom';
import { fmt } from '../core/UnitManager';
import { FACES } from '../engines/CutoutEngine';
import { upd, type Head } from './SelectionProps';
import { FACE_ZH, SIDE_ZH } from './i18n';
import { CATEGORY_LABEL } from '../libraries/MaterialLibrary';
import { featureProps } from './FeatureProps';
import { textProps } from './TextProps';
import { antennaProps } from './AntennaProps';

export const FACE_OPTS = FACES.map((f) => [f, FACE_ZH[f]] as [Face, string]);

const st = (s: string) => badge(s, s === 'PASS' ? 'pass' : s === 'FAIL' ? 'fail' : s === 'WARNING' ? 'warn' : 'nv');

function faceAxes(f: Face) { return f === 'top' || f === 'bottom' ? ['X', 'Y'] : f === 'left' || f === 'right' ? ['Y', 'Z'] : ['X', 'Z']; }

function subBoardControls(app: App, id: string): HTMLElement {
  const B = (fn: (b: PcbAssemblyConfig) => void) => app.commit((x) => { const b = x.pcbAssemblies.find((q) => q.id === id); if (b) fn(b); });
  const cfg = app.state.pcbAssemblies.find((q) => q.id === id)!;
  const placed = app.assembly?.boards.find((b) => b.cfg.id === id);
  const eff = placed?.cfg ?? cfg;
  const phone = app.state.product.type === 'phone';
  return h('div', { class: 'mating' },
    h('div', { class: 'mating-title' }, '小板擺放'),
    phone ? checkField('自動擺放（機身底端、USB 朝底框）', !!cfg.autoPlace, (v) => B((b) => { if (!v) { b.position = [...eff.position] as typeof b.position; b.rotation = [...eff.rotation] as typeof b.rotation; } b.autoPlace = v; })) : null,
    numField('位置 X（板子左下角）', +eff.position[0].toFixed(2), (v) => B((b) => { b.position[0] = v; }), { unit: 'mm', step: 0.5, disabled: phone && !!cfg.autoPlace, key: `sb-x-${id}` }),
    numField('位置 Y（板子左下角）', +eff.position[1].toFixed(2), (v) => B((b) => { b.position[1] = v; }), { unit: 'mm', step: 0.5, disabled: phone && !!cfg.autoPlace, key: `sb-y-${id}` }),
    numField('高度 Z（板底）', +eff.position[2].toFixed(2), (v) => B((b) => { b.position[2] = v; }), { unit: 'mm', step: 0.1, disabled: phone && !!cfg.autoPlace, key: `sb-z-${id}` }),
    selectField('旋轉（俯視逆時針）', String(((Math.round((eff.rotation[2] ?? 0) / 90) * 90) % 360 + 360) % 360), [['0', '0°'], ['90', '90°'], ['180', '180°'], ['270', '270°']], (v) => B((b) => { b.rotation = [0, 0, Number(v)]; }), { disabled: phone && !!cfg.autoPlace, key: `sb-r-${id}` }),
    h('div', { class: 'btn-row' }, button('移除此小板', () => {
      if (!confirm(`移除「${cfg.name}」？（可復原）`)) return;
      const holeIds = new Set(app.pcbs[cfg.sourceIndex]?.holes.map((x) => x.id) ?? []);
      app.commit((x) => { x.pcbAssemblies = x.pcbAssemblies.filter((q) => q.id !== id); x.standoffs = x.standoffs.filter((s) => !s.holeId || !holeIds.has(s.holeId)); });
      app.select(null);
    }, { kind: 'danger' })));
}

export function otherProps(app: App, id: string, head: Head, locked: boolean): HTMLElement | null {
  const s = app.state;
  const cut = s.cutouts.find((x) => x.id === id);
  if (cut) return cutoutProps(app, cut, head, locked);

  const pf = s.panelFeatures.find((x) => x.id === id);
  if (pf) return featureProps(app, pf, head, locked);

  const an = s.antennas.find((x) => x.id === id);
  if (an) return antennaProps(app, an, head, locked);

  const tx = s.texts.find((x) => x.id === id);
  if (tx) return textProps(app, tx, head, locked);

  const vent = s.ventilation.find((x) => x.id === id);
  if (vent) {
    const U = (fn: (o: Vent) => void) => upd<Vent>(app, (x) => x.ventilation, vent.id, fn);
    const info = app.build?.vents.get(vent.id);
    const ax = faceAxes(vent.face);
    return h('div', { class: 'selection' }, head(vent.name, '散熱孔陣列（CSG 布林相減）'),
      textField('名稱', vent.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
      selectField('所在面', vent.face, FACE_OPTS, (v) => U((o) => { o.face = v; }), { disabled: locked }),
      numField(`中心 ${ax[0]}`, vent.cu, (v) => U((o) => { o.cu = v; }), { unit: 'mm', disabled: locked }),
      numField(`中心 ${ax[1]}`, vent.cv, (v) => U((o) => { o.cv = v; }), { unit: 'mm', disabled: locked }),
      selectField('孔型', vent.pattern, [['circle', '圓孔陣列'], ['slot', '長條孔'], ['hex', '蜂巢孔'], ['square', '方孔']] as [VentPattern, string][], (v) => U((o) => { o.pattern = v; }), { disabled: locked }),
      numField('孔徑', vent.holeSize, (v) => U((o) => { o.holeSize = v; }), { unit: 'mm', min: 0.5, disabled: locked }),
      vent.pattern === 'slot' ? numField('長孔長度', vent.slotLength, (v) => U((o) => { o.slotLength = v; }), { unit: 'mm', min: 1, disabled: locked }) : null,
      numField('間距', vent.pitch, (v) => U((o) => { o.pitch = v; }), { unit: 'mm', min: 0.8, disabled: locked }),
      numField('列數', vent.rows, (v) => U((o) => { o.rows = Math.round(v); }), { min: 1, max: 60, step: 1, disabled: locked }),
      numField('行數', vent.cols, (v) => U((o) => { o.cols = Math.round(v); }), { min: 1, max: 60, step: 1, disabled: locked }),
      numField('陣列旋轉', vent.rotation, (v) => U((o) => { o.rotation = v; }), { unit: '°', step: 5, disabled: locked }),
      numField('邊緣留邊', vent.edgeMargin, (v) => U((o) => { o.edgeMargin = v; }), { unit: 'mm', min: 0, disabled: locked }),
      kv([['開孔面積', info ? `${info.area.toFixed(1)} mm²` : '-'], ['邊緣留邊', info ? (info.withinMargin ? badge('符合', 'pass') : badge('不足', 'warn')) : '-']]));
  }

  const hs = s.heatsinks.find((x) => x.id === id);
  if (hs) {
    const U = (fn: (o: Heatsink) => void) => upd(app, (x) => x.heatsinks, hs.id, fn);
    const p = app.assembly?.parts.find((q) => q.placementId === hs.placementId);
    return h('div', { class: 'selection' }, head(hs.name, `${p?.def.name ?? '?'} 的散熱器`),
      checkField('啟用散熱器', hs.enabled, (v) => U((o) => { o.enabled = v; }), { disabled: locked, hint: '只有啟用的散熱器會納入包絡尺寸、DRC 與匯出' }),
      textField('名稱', hs.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
      numField('長度', hs.length, (v) => U((o) => { o.length = v; }), { unit: 'mm', min: 0.5, disabled: locked }),
      numField('寬度', hs.width, (v) => U((o) => { o.width = v; }), { unit: 'mm', min: 0.5, disabled: locked }),
      numField('總高度', hs.totalHeight, (v) => U((o) => { o.totalHeight = v; }), { unit: 'mm', min: 0.3, disabled: locked }),
      numField('底座厚度', hs.baseThickness, (v) => U((o) => { o.baseThickness = Math.min(v, o.totalHeight); }), { unit: 'mm', min: 0.2, disabled: locked }),
      kv([['鰭片高度', `${fmt(Math.max(0, hs.totalHeight - hs.baseThickness))} mm`]]),
      numField('鰭片厚度', hs.finThickness, (v) => U((o) => { o.finThickness = v; }), { unit: 'mm', min: 0.2, disabled: locked }),
      numField('鰭片數量', hs.finCount, (v) => U((o) => { o.finCount = Math.round(v); }), { min: 0, max: 200, step: 1, disabled: locked }),
      selectField('鰭片方向', hs.finDirection, [['x', '沿元件 X 方向'], ['y', '沿元件 Y 方向']], (v) => U((o) => { o.finDirection = v; }), { disabled: locked }),
      numField('導熱介面厚度', hs.timThickness, (v) => U((o) => { o.timThickness = v; }), { unit: 'mm', min: 0, step: 0.05, disabled: locked }),
      selectField('材質', hs.material, Object.keys(s.materials).map((k) => [k, k] as [string, string]), (v) => U((o) => { o.material = v; }), { disabled: locked }),
      h('p', { class: 'note' }, '僅為空間評估用的簡化參數化模型，不計算溫度。'));
  }

  const pad = s.thermalPads.find((x) => x.id === id);
  if (pad) {
    const U = (fn: (o: ThermalPad) => void) => upd<ThermalPad>(app, (x) => x.thermalPads, pad.id, fn);
    const r = app.drc.find((x) => x.ruleId === 'R13' && x.objectIds.includes(pad.id));
    return h('div', { class: 'selection' }, head(pad.name, '導熱墊／導熱介面'),
      textField('名稱', pad.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
      selectField('類型', pad.type, [['ic-enclosure', 'IC 至外殼導熱墊'], ['ic-heatsink', 'IC 至散熱器導熱墊'], ['gap-filler', '導熱填隙材'], ['metal-block', '金屬導熱塊']] as [ThermalPadType, string][], (v) => U((o) => { o.type = v; }), { disabled: locked }),
      numField('未壓縮厚度', pad.thickness, (v) => U((o) => { o.thickness = v; }), { unit: 'mm', min: 0.05, step: 0.05, disabled: locked }),
      numField('壓縮率', pad.compression * 100, (v) => U((o) => { o.compression = Math.min(0.8, Math.max(0, v / 100)); }), { unit: '%', min: 0, max: 80, step: 5, disabled: locked }),
      kv([['可用間隙', r && r.actual !== null ? `${r.actual} mm` : '-'], ['壓縮後厚度', `${fmt(pad.thickness * (1 - pad.compression))} mm`], ['壓縮檢查', r ? st(r.status) : '-']]));
  }

  const ko = s.keepOutZones.custom.find((x) => x.id === id);
  if (ko) {
    const U = (fn: (o: CustomKeepOut) => void) => app.commit((x) => { const o = x.keepOutZones.custom.find((k) => k.id === id); if (o) fn(o); });
    return h('div', { class: 'selection' }, head(ko.name, '自訂淨空區'),
      textField('名稱', ko.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
      selectField('種類', ko.kind, [['general', '一般淨空（黃）'], ['thermal', '散熱淨空（橘）'], ['connector', '連接器對接（紫）'], ['antenna', '天線淨空（藍）'], ['screw', '螺絲組裝'], ['custom', '自訂']], (v) => U((o) => { o.kind = v; }), { disabled: locked }),
      numField('X 最小', ko.rect.minX, (v) => U((o) => { o.rect.minX = v; }), { unit: 'mm', disabled: locked }),
      numField('X 最大', ko.rect.maxX, (v) => U((o) => { o.rect.maxX = Math.max(v, o.rect.minX + 0.1); }), { unit: 'mm', disabled: locked }),
      numField('Y 最小', ko.rect.minY, (v) => U((o) => { o.rect.minY = v; }), { unit: 'mm', disabled: locked }),
      numField('Y 最大', ko.rect.maxY, (v) => U((o) => { o.rect.maxY = Math.max(v, o.rect.minY + 0.1); }), { unit: 'mm', disabled: locked }),
      numField('Z 最小', ko.z0, (v) => U((o) => { o.z0 = v; }), { unit: 'mm', disabled: locked }),
      numField('Z 最大', ko.z1, (v) => U((o) => { o.z1 = Math.max(v, o.z0 + 0.05); }), { unit: 'mm', disabled: locked }));
  }

  if (id === 'upper' || id === 'lower') {
    const L = app.layout;
    const rep = app.build?.reports[id];
    return h('div', { class: 'selection' }, head(id === 'upper' ? '上蓋' : '下蓋', '外殼殼體（CSG 實體）'),
      kv([['材質', `${CATEGORY_LABEL[s.enclosure.materialCategory]}・${s.enclosure.material}`], ['外部尺寸', L ? `${fmt(L.length)} x ${fmt(L.width)} x ${fmt(L.height)} mm` : '-'], ['分割面 Z', L ? `${fmt(L.splitZ)} mm` : '-'], ['實體體積', rep ? `${fmt(rep.volume / 1000, 3)} cm³` : '-'], ['三角面數／虧格', rep ? `${rep.triangles} / ${rep.genus}` : '-'], ['幾何核心狀態', rep ? (rep.ok ? badge(rep.status, 'pass') : badge(rep.status, 'fail')) : '-']]),
      checkField('顯示', s.enclosure.visible[id], (v) => app.commit((x) => { x.enclosure.visible[id] = v; }, { rebuild: 'none', history: false })),
      button('開啟外殼參數', () => { app.tab = 'enclosure'; app.renderAll(); }, { kind: 'ghost' }));
  }

  const board = s.pcbAssemblies.find((a) => a.id === id);
  if (board) {
    const pcb = app.pcbs[board.sourceIndex];
    return h('div', { class: 'selection' }, head(s.overrides.aliases[id] ?? board.name, 'PCB'),
      kv([['尺寸', `${pcb.board.width} × ${pcb.board.height} × ${pcb.board.thickness} mm`], ['固定孔', `${pcb.holes.length} 個（真實貫穿孔）`], ['組件位置', board.position.join(', ')]]),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, '板材顏色'), h('span', { class: 'field-input' }, h('input', { type: 'color', value: board.boardColor, onchange: (e: Event) => app.commit((x) => { const b = x.pcbAssemblies.find((q) => q.id === id); if (b) b.boardColor = (e.target as HTMLInputElement).value; }) }))),
      board.role === 'sub' ? subBoardControls(app, board.id) : null);
  }
  const e = app.content.entries.get(id);
  const KIND: Record<string, string> = { hole: 'PCB 固定孔', screw: '螺絲', keepout: '淨空區', part: '元件', board: 'PCB' };
  if (e) return h('div', { class: 'selection' }, head(e.label, KIND[e.kind] ?? e.kind), h('p', { class: 'note' }, e.info));
  return null;
}

function cutoutProps(app: App, cut: Cutout, head: Head, locked: boolean) {
  const U = (fn: (o: Cutout) => void) => upd(app, (x) => x.cutouts, cut.id, fn);
  const ax = faceAxes(cut.face);
  const linked = app.assembly?.parts.find((p) => p.placementId === cut.linkedPlacementId);
  const r = app.drc.find((x) => x.ruleId === 'R08' && x.objectIds.includes(cut.id));
  const round = cut.shape === 'circle' || cut.shape === 'dshape';
  return h('div', { class: 'selection' }, head(cut.name, '外殼開孔（CSG 布林相減）'),
    h('div', { class: 'btn-row' }, cut.status === 'draft' ? badge('草稿・尚未完成機構驗證', 'draft') : badge('使用者已確認', 'pass'),
      cut.status === 'draft'
        ? button('標記為已確認', () => { if (confirm('確認此開孔已對照連接器 datasheet／對接插頭檢查過了嗎？')) U((o) => { o.status = 'confirmed'; }); }, { disabled: locked })
        : button('改回草稿', () => U((o) => { o.status = 'draft'; }), { kind: 'ghost', disabled: locked })),
    linked ? h('p', { class: 'note' }, `對應連接器：${linked.def.name}（${linked.connector ?? '連接器'}）`) : null,
    textField('名稱', cut.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
    selectField('所在面', cut.face, FACE_OPTS, (v) => U((o) => { o.face = v; }), { disabled: locked }),
    numField(`中心 ${ax[0]}`, cut.cu, (v) => U((o) => { o.cu = v; }), { unit: 'mm', disabled: locked }),
    numField(`中心 ${ax[1]}`, cut.cv, (v) => U((o) => { o.cv = v; }), { unit: 'mm', disabled: locked }),
    selectField('形狀', cut.shape, [['circle', '圓形'], ['rect', '矩形'], ['roundrect', '圓角矩形'], ['slot', '長槽'], ['dshape', 'D 形'], ['custom', '自訂多邊形']] as [CutoutShape, string][], (v) => U((o) => { o.shape = v; }), { disabled: locked }),
    round ? numField('直徑', cut.diameter, (v) => U((o) => { o.diameter = v; }), { unit: 'mm', min: 0.2, disabled: locked }) : null,
    !round && cut.shape !== 'custom' ? numField('寬度', cut.width, (v) => U((o) => { o.width = v; }), { unit: 'mm', min: 0.2, disabled: locked }) : null,
    cut.shape !== 'circle' && cut.shape !== 'custom' ? numField(cut.shape === 'dshape' ? '平邊間距' : '高度', cut.height, (v) => U((o) => { o.height = v; }), { unit: 'mm', min: 0.2, disabled: locked }) : null,
    cut.shape === 'roundrect' ? numField('圓角半徑', cut.cornerRadius, (v) => U((o) => { o.cornerRadius = v; }), { unit: 'mm', min: 0, disabled: locked }) : null,
    cut.shape === 'custom' ? textField('頂點（u,v; u,v; …）', cut.customPoints.map((p) => p.join(',')).join('; '), (v) => U((o) => { o.customPoints = v.split(';').map((t) => t.split(',').map(Number) as [number, number]).filter((p) => p.length === 2 && p.every(Number.isFinite)).slice(0, 200); }), { disabled: locked, multiline: true }) : null,
    numField('旋轉', cut.rotation, (v) => U((o) => { o.rotation = v; }), { unit: '°', step: 5, disabled: locked }),
    numField('公差（單邊）', cut.tolerance, (v) => U((o) => { o.tolerance = v; }), { unit: 'mm', min: 0, step: 0.05, disabled: locked }),
    numField('穿牆深度', cut.depth, (v) => U((o) => { o.depth = v; }), { unit: 'mm', min: 0, disabled: locked, hint: '0 = 完全貫穿壁面；> 0 = 由外側加工的盲孔深度' }),
    textField('備註／Datasheet 參考', cut.note, (v) => U((o) => { o.note = v; }), { disabled: locked, multiline: true }),
    r ? kv([['連接器覆蓋檢查', st(r.status)], ['餘裕', r.actual !== null ? `${r.actual} mm` : '-'], ['說明', r.type]]) : null);
}
