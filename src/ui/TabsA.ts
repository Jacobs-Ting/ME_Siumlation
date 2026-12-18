import type { App } from '../app/App';
import { productSection } from './ProductPanel';
import { importSubBoardFile } from './Toolbar';
import { overrideSummary } from '../core/PartOverrides';
import type { CoordinateConvention, EnclosureParams, Material } from '../models/types';
import { badge, button, checkField, h, kv, numField, section, selectField } from './dom';
import { fmt } from '../core/UnitManager';
import { CONVENTION_NOTE } from '../adapters/CoordinateAdapter';
import { weightTable } from '../engines/MaterialEngine';
import { BACK_LABEL, GLASS } from '../engines/PhoneLook';
import { MATERIAL_CATEGORIES, materialsForCategory } from '../libraries/MaterialLibrary';
import type { MaterialCategory } from '../models/types';

/** 元件修正總表：every user correction, including parts excluded from the model (restorable here). */
function correctionsSection(app: App): HTMLElement | null {
  const s = app.state;
  const ids = Object.keys(s.overrides.parts);
  if (!ids.length) return null;
  const all = new Map(app.pcbs.flatMap((p) => [...p.parts, ...(p.excludedParts ?? [])]).map((p) => [p.placementId, p]));
  const restore = (id: string) => app.commit((st) => { delete st.overrides.parts[id]; }, { rebuild: 'parts' });
  return section(`元件修正（${ids.length}）`,
    h('p', { class: 'note' }, '修正只存在專案檔，來源檔不變；重新匯入同一塊板（ODB++ 以位號對應）時會自動套回。'),
    h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '元件'), h('th', {}, '修正內容'), h('th', {}, '')),
      ...ids.map((id) => {
        const p = all.get(id), o = s.overrides.parts[id];
        const name = s.overrides.aliases[id] ?? p?.def.name ?? id;
        return h('tr', { class: `click ${app.selected === id ? 'sel' : ''}`, onclick: () => { if (p && !o.excluded) app.select(id, { focus: true }); } },
          h('td', {}, name, p ? null : h('span', { class: 'muted' }, '（來源已無此元件）')),
          h('td', {}, overrideSummary(o), o.note ? h('div', { class: 'muted' }, o.note) : null),
          h('td', {}, button('還原', (e?: Event) => { e?.stopPropagation(); restore(id); }, { kind: 'ghost' })));
      })));
}

export function pcbTab(app: App): HTMLElement {
  const s = app.state, src = s.sources[0], pcb = app.pcbs[0];
  const A = app.assembly;
  const parts = A?.parts ?? [];
  const top = parts.filter((p) => p.side === 'top'), bot = parts.filter((p) => p.side === 'bottom');
  const maxH = (arr: typeof parts) => (arr.length ? Math.max(...arr.map((p) => p.height)) : 0);
  const conv = s.coordinateConvention;
  const C = (fn: (c: CoordinateConvention) => void) => app.commit((st) => { fn(st.coordinateConvention); }, { rebuild: 'parts' });
  const list = (arr: typeof parts) => h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '名稱'), h('th', {}, '封裝'), h('th', {}, '長×寬×高'), h('th', {}, '旋轉')),
    ...[...arr].sort((a, b) => b.height - a.height).map((p) => h('tr', { class: `click ${app.selected === p.placementId ? 'sel' : ''}`, onclick: () => app.select(p.placementId, { focus: true }) }, h('td', {}, s.overrides.aliases[p.placementId] ?? p.def.name), h('td', {}, p.def.icPackage || p.pkg), h('td', {}, `${p.bodyL}x${p.bodyW}x${p.height}`), h('td', {}, `${p.src.rotation}`))));
  return h('div', {},
    section(`電路板（${s.pcbAssemblies.length}）`,
      h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '名稱'), h('th', {}, '角色'), h('th', {}, '尺寸'), h('th', {}, '來源')),
        ...s.pcbAssemblies.map((a) => { const p = app.pcbs[a.sourceIndex]; return h('tr', { class: `click ${app.selected === a.id ? 'sel' : ''}`, onclick: () => app.select(a.id, { focus: true }) }, h('td', {}, a.name), h('td', {}, a.role === 'sub' ? (a.autoPlace ? '小板（自動擺放）' : '小板') : '主板'), h('td', {}, p ? `${p.board.width}×${p.board.height}` : '—'), h('td', {}, s.sources[a.sourceIndex]?.fileName ?? '—')); })),
      h('div', { class: 'btn-row' }, button('＋ 加入小板（Placement JSON／ODB++）…', () => importSubBoardFile(app), { kind: 'primary', title: '例如手機的 USB 小板；原始 JSON 不會被修改' })),
      h('p', { class: 'note' }, s.product.type === 'phone' ? '手機樣板會把小板自動放在機身底端（電池下方），並轉向讓 USB 朝向底框，主板與小板之間以 FPC 連接。可在小板屬性改成手動擺放。' : '小板預設放在原點，請在小板屬性設定位置與旋轉。')),
    correctionsSection(app),
    section('來源資料',
      kv([['檔案', src.fileName], ['專案', src.projectName], ['來源版本', src.sourceVersion ?? '未知'], ['匯入時間', new Date(src.importedAt || Date.now()).toLocaleString('zh-TW')], ['原始 JSON', badge('唯讀，原封不動內嵌', 'lock')]])),
    section('PCB 摘要',
      kv([
        ['PCB 寬×高×厚', `${pcb.board.width} x ${pcb.board.height} x ${pcb.board.thickness} mm`],
        ['Placement 數量', pcb.parts.length + pcb.holes.length],
        ['電子元件數量', `${parts.length}（正面 ${top.length}／背面 ${bot.length}）`],
        ['固定孔', `${pcb.holes.length} 個／${[...new Set(pcb.holes.map((x) => x.screwSize))].join(', ') || '-'}／孔徑 ${[...new Set(pcb.holes.map((x) => x.holeDiameter))].join(', ')}／Pad ${[...new Set(pcb.holes.map((x) => x.padDiameter))].join(', ')} mm`],
        ['正面最高元件', `${maxH(top)} mm（${top.find((p) => p.height === maxH(top))?.def.name ?? '-'}）`],
        ['背面最高元件', `${maxH(bot)} mm（${bot.find((p) => p.height === maxH(bot))?.def.name ?? '-'}）`],
        ['組件 XY 包絡', A ? `X ${fmt(A.rect.minX)}..${fmt(A.rect.maxX)}, Y ${fmt(A.rect.minY)}..${fmt(A.rect.maxY)}${A.rectExceedsBoard ? '（超出 PCB 外框）' : ''}` : '-'],
        ['未擺放的元件', pcb.unplacedComponentIds.length ? `${pcb.unplacedComponentIds.length} 個（未加入 PCB）` : '0'],
      ]),
      h('p', { class: 'note' }, '螺絲孔屬於機構特徵，其 icThickness 不計入元件高度。封裝為簡化模型，但外形包絡與 JSON 一致。')),
    section('座標慣例',
      h('p', { class: 'note warn' }, conv.confirmed ? badge('使用者已確認', 'pass') : badge('尚未確認的假設', 'warn'), ' ', CONVENTION_NOTE),
      selectField('原點', conv.originCorner, [['top-left', '左上角，Y 向下（螢幕）'], ['bottom-left', '左下角，Y 向上（CAD）']], (v) => C((c) => { c.originCorner = v; c.confirmed = false; })),
      selectField('x／y 代表', conv.anchor, [['bbox-corner', '旋轉後外框左上角（STRATUM）'], ['corner', '未旋轉方框左上角'], ['center', '方框中心']], (v) => C((c) => { c.anchor = v; c.confirmed = false; })),
      selectField('旋轉方向', conv.rotationDir, [['cw', '順時針（俯視）'], ['ccw', '逆時針']], (v) => C((c) => { c.rotationDir = v; c.confirmed = false; })),
      conv.anchor === 'corner' ? selectField('旋轉中心', conv.rotationPivot, [['center', '方框中心'], ['anchor', '錨點角']], (v) => C((c) => { c.rotationPivot = v; c.confirmed = false; })) : null,
      selectField('本體尺寸來源', conv.sizeSource, [['component', 'components.icWidth／icHeight'], ['placement', 'placements.width／height']], (v) => C((c) => { c.sizeSource = v; c.confirmed = false; })),
      selectField('背面座標', conv.bottomMirror, [['none', '俯視座標（不鏡射）'], ['mirror-x', '仰視座標（X 鏡射）']], (v) => C((c) => { c.bottomMirror = v; c.confirmed = false; })),
      checkField('我已對照原始 Placement 工具確認此座標慣例', conv.confirmed, (v) => app.commit((st) => { st.coordinateConvention.confirmed = v; }, { rebuild: 'none' }))),
    app.importWarnings.length ? section(`匯入警告（${app.importWarnings.length}）`, h('ul', { class: 'warn-list' }, ...app.importWarnings.slice(0, 80).map((w) => h('li', {}, w)))) : null,
    section(`正面元件（${top.length}）`, list(top)),
    section(`背面元件（${bot.length}）`, list(bot)),
  );
}

export function enclosureTab(app: App): HTMLElement {
  const s = app.state, e = s.enclosure, L = app.layout, A = app.assembly;
  const E = (fn: (x: EnclosureParams) => void) => app.commit((st) => fn(st.enclosure));
  const n = (label: string, k: keyof EnclosureParams, o: { min?: number; max?: number; step?: number; hint?: string } = {}) => numField(label, e[k] as number, (v) => E((x) => { (x[k] as number) = v; }), { unit: 'mm', key: `enc-${k}`, ...o });
  const mat = s.materials[e.material];
  const b = app.build;
  const hsRows = A?.heatsinks.map((h2) => ({ label: h2.hs.name, volume: b?.reports[`hs-${h2.hs.id}`]?.volume ?? 0, material: s.materials[h2.hs.material] ?? s.materials.Aluminum })) ?? [];
  const ph = s.product.phone;
  const backMat = ph.back.material === 'glass' ? GLASS : ph.back.material === 'metal' ? mat : (s.materials.PC ?? mat);
  const encRows = mat && b ? (b.phone
    ? [{ label: '前蓋玻璃', volume: b.reports.upper?.volume ?? 0, material: GLASS }, { label: '中框', volume: b.reports.frame?.volume ?? 0, material: mat }, { label: `背蓋（${BACK_LABEL[ph.back.material]}，含螺絲柱）`, volume: b.reports.back?.volume ?? 0, material: backMat ?? mat }]
    : [{ label: '上蓋', volume: b.reports.upper?.volume ?? 0, material: mat }, { label: '下蓋（含螺絲柱與組裝柱）', volume: b.reports.lower?.volume ?? 0, material: mat }]) : [];
  const wEnc = weightTable(encRows), wMech = weightTable(hsRows);
  return h('div', {},
    productSection(app),
    section('設計模式',
      selectField('模式', e.mode, [['auto', 'Auto：依 PCB 包絡自動計算'], ['manual', 'Manual：固定長×寬×高']], (v) => E((x) => { if (v === 'manual' && L) { x.manualL = L.length; x.manualW = L.width; x.manualH = L.height; } x.mode = v; })),
      e.mode === 'manual' ? h('div', {},
        n('長度（X）', 'manualL', { min: 5 }), n('寬度（Y）', 'manualW', { min: 5 }), n('高度（Z）', 'manualH', { min: 3 }),
        h('p', { class: 'note' }, '手動模式不會縮小或移動電子元件；尺寸不足時會在 DRC 顯示為 FAIL。')) : null,
      L ? kv([
        ['外殼 長×寬×高', h('b', {}, `${fmt(L.length)} × ${fmt(L.width)} × ${fmt(L.height)} mm`)],
        ['內部空間', `${fmt(L.inner.maxX - L.inner.minX)} × ${fmt(L.inner.maxY - L.inner.minY)} × ${fmt(L.inner.maxZ - L.inner.minZ)} mm`],
        ['正面元件包絡高度', A ? `${fmt(A.topEnvelope)} mm（${A.topEnvelopeSource}）` : '-'],
        ['背面元件包絡高度', A ? `${fmt(A.bottomEnvelope)} mm（${A.bottomEnvelopeSource}）` : '-'],
        ['PCB 螺絲柱高度（自動）', `${fmt(L.standoffHeight)} mm`],
        ['分割面 Z', `${fmt(L.splitZ)} mm`],
      ]) : null,
      L?.warnings.length ? h('ul', { class: 'warn-list' }, ...L.warnings.map((w) => h('li', {}, w))) : null),
    section('壁厚與上下蓋',
      n('側壁厚度', 'wall', { min: 0.4, step: 0.1 }), n('上蓋厚度', 'upperT', { min: 0.4 }), n('下蓋厚度', 'lowerT', { min: 0.4 }),
      n('圓角半徑', 'cornerRadius', { min: 0 }), n('組裝公差', 'assemblyGap', { min: 0, step: 0.05 })),
    e.mode === 'auto' ? section('淨空（設計假設，可修改）',
      n('左側', 'clearLeft', { min: 0 }), n('右側', 'clearRight', { min: 0 }), n('前側', 'clearFront', { min: 0 }), n('後側', 'clearRear', { min: 0 }),
      n('上方', 'clearTop', { min: 0 }), n('下方', 'clearBottom', { min: 0, hint: '同時決定自動螺絲柱高度' })) :
      section('DRC 使用的淨空', n('上方', 'clearTop', { min: 0 }), n('下方（決定底板與螺絲柱高度）', 'clearBottom', { min: 0 })),
    section('分割面與接合',
      n('分割面 Z（相對 PCB 底面）', 'splitZ', { step: 0.5, hint: '上下蓋的分模面' }),
      h('div', { class: 'btn-row' }, button('設在 PCB 底面', () => E((x) => { x.splitZ = 0; }), { kind: 'ghost' }), button('設在 PCB 頂面', () => E((x) => { x.splitZ = A?.boardThickness ?? 1.6; }), { kind: 'ghost' })),
      checkField('止口接合（定位用凸緣與凹槽）', e.lipEnabled, (v) => E((x) => { x.lipEnabled = v; })),
      e.lipEnabled ? n('止口高度', 'lipHeight', { min: 0.5 }) : null,
      h('p', { class: 'note' }, '外殼壁面補強肋：', badge('尚未實作', 'nv'), '（螺絲柱補強肋可在個別螺絲柱設定）')),
    section('材質與重量',
      h('div', { class: 'cat-picker' }, ...MATERIAL_CATEGORIES.map((c) => h('button', {
        class: `cat-btn cat-${c.id} ${e.materialCategory === c.id ? 'on' : ''}`,
        onclick: () => E((x) => { if (x.materialCategory !== c.id) x.color = ''; x.materialCategory = c.id as MaterialCategory; if (!materialsForCategory(c.id, Object.keys(s.materials)).includes(x.material)) x.material = c.defaultMaterial; }),
      }, h('span', { class: 'cat-swatch' }), c.label))),
      selectField('材質', e.material, materialsForCategory(e.materialCategory, Object.keys(s.materials)).map((k) => [k, MAT_ZH[k] ?? k] as [string, string]), (v) => E((x) => { x.material = v; }), { key: 'enc-material' }),
      h('p', { class: 'note' }, MATERIAL_CATEGORIES.find((c) => c.id === e.materialCategory)?.note ?? ''),
      b?.phone ? h('p', { class: 'note' }, '手機樣板：此處顏色套用在「中框」；前蓋為玻璃；背蓋材質與顏色請到上方「產品樣板 → 背蓋」設定。') : null,
      e.materialCategory !== 'acrylic' ? finishEditor(app) : h('p', { class: 'note' }, '透明壓克力使用材質本身的顏色與透明度（可在「編輯 Acrylic 材質參數」調整）。'),
      mat ? kv([['密度', `${mat.density} g/cm³`], ['熱傳導係數', `${mat.thermalConductivity} W/mK`], ['透明度', mat.transparency > 0 ? `${Math.round(mat.transparency * 100)}%` : '不透明']]) : null,
      mat ? materialEditor(app, e.material, mat) : null,
      b ? h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '零件'), h('th', {}, '體積 cm³'), h('th', {}, '材質'), h('th', {}, '重量 g')),
        ...[...wEnc.rows, ...wMech.rows].map((r) => h('tr', {}, h('td', {}, r.label), h('td', {}, fmt(r.volume / 1000, 3)), h('td', {}, r.material), h('td', {}, fmt(r.grams, 1)))),
        h('tr', { class: 'total' }, h('td', {}, '外殼總重'), h('td', {}, ''), h('td', {}, ''), h('td', {}, fmt(wEnc.total, 1))),
        h('tr', { class: 'total' }, h('td', {}, '機構件重量（散熱器）'), h('td', {}, ''), h('td', {}, ''), h('td', {}, fmt(wMech.total, 1)))) : null,
      h('p', { class: 'note' }, '重量 = CSG 實體體積 × 密度（已扣除孔、開孔與散熱孔，並加上螺絲柱與組裝柱），以 100% 填充率估算。JSON 中沒有電子元件重量，因此無法得知完整產品重量。')),
  );
}

function materialEditor(app: App, key: string, m: Material) {
  const M = (fn: (x: Material) => void) => app.commit((st) => { const x = st.materials[key]; if (x) fn(x); });
  return h('details', { class: 'mat-edit' }, h('summary', {}, `編輯 ${key} 材質參數`),
    numField('密度', m.density, (v) => M((x) => { x.density = v; }), { unit: 'g/cm3', min: 0.01, step: 0.01, key: `mat-d-${key}` }),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, '顏色'), h('span', { class: 'field-input' }, h('input', { type: 'color', value: m.color, onchange: (ev: Event) => M((x) => { x.color = (ev.target as HTMLInputElement).value; }) }))),
    numField('金屬度', m.metalness, (v) => M((x) => { x.metalness = v; }), { min: 0, max: 1, step: 0.05, key: `mat-m-${key}` }),
    numField('粗糙度', m.roughness, (v) => M((x) => { x.roughness = v; }), { min: 0, max: 1, step: 0.05, key: `mat-r-${key}` }),
    numField('透明度', m.transparency, (v) => M((x) => { x.transparency = v; }), { min: 0, max: 1, step: 0.05, key: `mat-t-${key}` }),
    numField('熱傳導係數', m.thermalConductivity, (v) => M((x) => { x.thermalConductivity = v; }), { unit: 'W/mK', min: 0, step: 0.01, key: `mat-k-${key}` }));
}

export const MAT_ZH: Record<string, string> = {
  Aluminum: '鋁合金（Aluminum）', Steel: '鋼（Steel）', PETG: 'PETG', ABS: 'ABS', PLA: 'PLA', PC: 'PC 聚碳酸酯', Nylon: '尼龍（Nylon）',
  Acrylic: '壓克力 PMMA（Acrylic）', Custom: '自訂材質（Custom）',
};

const METAL_COLORS: [string, string][] = [['#c9ccd1', '銀'], ['#8a8f96', '鈦灰'], ['#4d5157', '太空灰'], ['#26282c', '黑'], ['#c8a86a', '香檳金'], ['#d4a59a', '玫瑰金'], ['#3f6e9c', '藍'], ['#8c3b3b', '酒紅']];
const PLASTIC_COLORS: [string, string][] = [['#222428', '黑'], ['#eeeeea', '白'], ['#7d828a', '灰'], ['#5d7f99', '霧藍'], ['#2f6db5', '藍'], ['#c0392b', '紅'], ['#2e8b57', '綠'], ['#e5b800', '黃'], ['#e07b28', '橘']];

function finishEditor(app: App): HTMLElement {
  const e = app.state.enclosure;
  const mat = app.state.materials[e.material];
  const metal = e.materialCategory === 'metal';
  const cur = /^#[0-9a-fA-F]{6}$/.test(e.color) ? e.color : mat?.color ?? '#888888';
  const E = (fn: (x: EnclosureParams) => void) => app.commit((st) => fn(st.enclosure));
  const palette = metal ? METAL_COLORS : PLASTIC_COLORS;
  return h('div', { class: 'finish' },
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, metal ? '金屬外殼顏色' : '塑膠外殼顏色'),
      h('span', { class: 'swatches' }, ...palette.map(([c, n]) => h('button', { class: `sw ${cur.toLowerCase() === c ? 'on' : ''}`, title: n, style: `background:${c}`, onclick: () => E((x) => { x.color = c; }) })),
        h('input', { type: 'color', value: cur, title: '自訂顏色', onchange: (ev: Event) => E((x) => { x.color = (ev.target as HTMLInputElement).value; }) }))),
    e.color ? h('div', { class: 'btn-row' }, h('span', { class: 'muted' }, `目前：${palette.find(([c]) => c === e.color.toLowerCase())?.[1] ?? e.color}`), button('恢復材質預設色', () => E((x) => { x.color = ''; }), { kind: 'ghost' })) : null,
    metal ? h('div', {},
      checkField('髮絲紋（拉絲）表面處理', e.hairline, (v) => E((x) => { x.hairline = v; })),
      e.hairline ? h('div', { class: 'indent' },
        selectField('紋路方向', e.hairlineDir, [['h', '水平'], ['v', '垂直']], (v) => E((x) => { x.hairlineDir = v; }), { key: 'hl-dir' }),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, `紋路強度 ${Math.round(e.hairlineStrength * 100)}%`),
          h('span', { class: 'field-input' }, h('input', { type: 'range', min: '0', max: '1', step: '0.1', value: String(e.hairlineStrength), class: 'vrange', onchange: (ev: Event) => E((x) => { x.hairlineStrength = Number((ev.target as HTMLInputElement).value); }) })))) : null,
      h('p', { class: 'note' }, '顏色與髮絲紋為外觀設定（如陽極處理、拉絲加工），會存入專案但不影響重量與 STL 幾何。')) :
      h('p', { class: 'note' }, '顏色為外觀設定，會存入專案但不影響重量與 STL 幾何（STL 不含顏色）。'));
}
