// "產品樣板" section of the 外殼 tab: current template, re-open dialog, live template parameters.
import type { App } from '../app/App';
import type { PhoneParams, ProductState, SideFace4, WatchParams } from '../models/types';
import { badge, button, checkField, h, kv, numField, section, selectField } from './dom';
import { PRODUCT_LABEL } from '../engines/ProductDetector';
import { autoBreaks, openingsOf } from '../engines/ProductApply';
import { batteryDims, displayDims } from '../engines/ProductEngine';
import { BACK_COLORS, BACK_DEFAULT, BACK_LABEL } from '../engines/PhoneLook';
import { openProductDialog } from './ProductDialog';
import { importSubBoardFile } from './Toolbar';
import { FACE_ZH } from './i18n';

export function productSection(app: App): HTMLElement {
  const P = app.state.product, L = app.layout;
  const U = (fn: (p: ProductState) => void) => app.commit((s) => fn(s.product));
  const head = h('div', { class: 'btn-row' },
    h('span', {}, '目前：', h('b', {}, PRODUCT_LABEL[P.type])),
    P.detected ? badge(`偵測 ${PRODUCT_LABEL[P.detected.type]} ${P.detected.confidence}%`, 'info') : null,
    button('偵測／變更產品類型…', () => openProductDialog(app, 'manual'), { kind: 'primary' }));
  if (P.type === 'box') return section('產品樣板', head, h('p', { class: 'note' }, '一般方盒外殼。可改用手機、智慧手錶或 TWS 樣板：程式會依 JSON 的專案名稱、元件與板子外型判斷，並跳出視窗讓你勾選要產生的機構。'));
  const notes = L?.product?.notes ?? [];
  return section(`產品樣板：${PRODUCT_LABEL[P.type]}`, head,
    h('p', { class: 'note' }, '分割面高度與外型由樣板控制；壁厚、圓角、淨空仍可在下方修改。尺寸為典型值，請依實際零件修改。'),
    ...notes.map((n) => h('p', { class: 'note warn' }, n)),
    P.type === 'phone' ? phonePanel(app, P.phone, (fn) => U((p) => fn(p.phone))) : P.type === 'watch' ? watchPanel(app, P.watch, (fn) => U((p) => fn(p.watch))) : twsPanel(app));
}

function phonePanel(app: App, ph: PhoneParams, U: (fn: (p: PhoneParams) => void) => void) {
  const L = app.layout, A = app.assembly;
  const d = displayDims(ph.displayInch, ph.aspect);
  const bd = A ? batteryDims(A, ph) : null;
  const f = ph.features;
  const regen = () => { if (!A || !L) return; app.commit((s) => { const p = s.product.phone; p.breaks = [...p.breaks.filter((b) => !b.auto), ...autoBreaks(p, A, L, openingsOf(s))]; }); };
  const faces: [SideFace4, string][] = (['front', 'rear', 'left', 'right'] as SideFace4[]).map((x) => [x, FACE_ZH[x]]);
  return h('div', {},
    h('div', { class: 'mating-title' }, `電路板（主板${app.state.pcbAssemblies.filter((a) => a.role === 'sub').length ? ` ＋ 小板 ${app.state.pcbAssemblies.filter((a) => a.role === 'sub').length}` : ''}）`),
    h('div', { class: 'btn-row' }, button('＋ 加入 USB 小板（Placement JSON／ODB++）…', () => importSubBoardFile(app), { kind: 'ghost' })),
    L?.product?.subFpc ? kv([['主板－小板 FPC', `約 ${L.product.subFpc.length.toFixed(1)} mm（${L.product.subFpc.connector} → ${L.product.subFpc.mainConnector ?? '主板板邊'}）`]]) : null,
    h('div', { class: 'mating-title' }, '螢幕與前蓋'),
    checkField('機身貼合 PCB＋電池（螢幕尺寸自動）', ph.displayAuto, (v) => U((p) => { p.displayAuto = v; })),
    ph.displayAuto ? null : numField('螢幕尺寸', ph.displayInch, (v) => U((p) => { p.displayInch = v; }), { unit: '吋', min: 1, step: 0.1, hint: `可視區 ${d.long.toFixed(1)} × ${d.short.toFixed(1)} mm` }),
    ph.displayAuto ? null : numField('長寬比（長／短）', ph.aspect, (v) => U((p) => { p.aspect = v; }), { min: 1, max: 3, step: 0.01 }),
    numField('玻璃邊框（每邊）', ph.bezel, (v) => U((p) => { p.bezel = v; }), { unit: 'mm', min: 0, step: 0.1 }),
    numField('顯示模組厚度', ph.displayModuleT, (v) => U((p) => { p.displayModuleT = v; }), { unit: 'mm', min: 0.2, step: 0.1, hint: '面板＋觸控，位於前蓋玻璃下' }),
    checkField('前鏡頭挖孔', f.frontCamera, (v) => U((p) => { p.features.frontCamera = v; })),
    checkField('聽筒網孔（前蓋玻璃，對準聽筒）', f.receiverGrille, (v) => U((p) => { p.features.receiverGrille = v; })),
    f.receiverGrille ? h('div', {},
      numField('孔數（橫排）', ph.grille.count, (v) => U((p) => { p.grille.count = Math.round(v); }), { min: 1, max: 12, step: 1 }),
      numField('網孔直徑', ph.grille.holeD, (v) => U((p) => { p.grille.holeD = v; }), { unit: 'mm', min: 0.2, max: 3, step: 0.05 }),
      numField('孔距', ph.grille.pitch, (v) => U((p) => { p.grille.pitch = Math.max(v, p.grille.holeD + 0.2); }), { unit: 'mm', min: 0.4, step: 0.05, hint: '沿手機短邊橫向一排' }),) : null,
    h('div', { class: 'mating-title' }, '背蓋'),
    selectField('背蓋材質', ph.back.material, (Object.keys(BACK_LABEL) as (keyof typeof BACK_LABEL)[]).map((k) => [k, BACK_LABEL[k]] as [typeof k, string]), (v) => U((p) => { p.back.material = v; p.back.color = ''; })),
    (() => {
      const e = app.state.enclosure;
      const frameC = /^#[0-9a-fA-F]{6}$/.test(e.color) ? e.color : app.state.materials[e.material]?.color ?? '#888888';
      const cur = /^#[0-9a-fA-F]{6}$/.test(ph.back.color) ? ph.back.color : ph.back.material === 'metal' ? frameC : BACK_DEFAULT[ph.back.material];
      return h('div', {},
        h('div', { class: 'field' }, h('span', { class: 'field-label' }, '背蓋顏色'),
          h('span', { class: 'swatches' }, ...BACK_COLORS.map(([c, n]) => h('button', { class: `sw ${cur.toLowerCase() === c ? 'on' : ''}`, title: n, style: `background:${c}`, onclick: () => U((p) => { p.back.color = c; }) })),
            h('input', { type: 'color', value: cur, title: '自訂顏色', onchange: (ev: Event) => U((p) => { p.back.color = (ev.target as HTMLInputElement).value; }) }))),
        ph.back.color ? h('div', { class: 'btn-row' }, h('span', { class: 'muted' }, `目前：${BACK_COLORS.find(([c]) => c === ph.back.color.toLowerCase())?.[1] ?? ph.back.color}`), button(ph.back.material === 'metal' ? '改回與中框同色' : '恢復預設色', () => U((p) => { p.back.color = ''; }), { kind: 'ghost' })) : null,
        h('p', { class: 'note' }, `中框顏色在下方「材質與重量」設定；背蓋為${BACK_LABEL[ph.back.material]}，重量依此材質計算。`));
    })(),
    h('div', { class: 'mating-title' }, '電池'),
    checkField('顯示電池', ph.battery.enabled, (v) => U((p) => { p.battery.enabled = v; })),
    ph.battery.enabled ? selectField('電池位置', ph.battery.place, [['auto', '自動判斷'], ['end', '電路板下方（遠離相機端）'], ['side', '電路板旁邊']], (v) => U((p) => { p.battery.place = v; })) : null,
    ph.battery.enabled ? checkField('自動尺寸', ph.battery.auto, (v) => U((p) => { if (!v && bd) { p.battery.l = bd.l; p.battery.w = bd.w; } p.battery.auto = v; })) : null,
    ph.battery.enabled && !ph.battery.auto ? h('div', {}, numField('長', ph.battery.l, (v) => U((p) => { p.battery.l = v; }), { unit: 'mm', min: 5 }), numField('寬', ph.battery.w, (v) => U((p) => { p.battery.w = v; }), { unit: 'mm', min: 5 })) : null,
    ph.battery.enabled ? numField('厚度', ph.battery.h, (v) => U((p) => { p.battery.h = v; }), { unit: 'mm', min: 0.5, step: 0.1 }) : null,
    ph.battery.enabled && bd ? kv([['電池尺寸', `${bd.l} × ${bd.w} × ${bd.h} mm${ph.battery.auto ? '（自動）' : ''}`]]) : null,
    h('div', { class: 'mating-title' }, '相機凸台'),
    checkField('後蓋相機凸台＋鏡頭孔', f.cameraBump, (v) => U((p) => { p.features.cameraBump = v; })),
    f.cameraBump ? h('div', {}, numField('凸台高度', ph.bumpH, (v) => U((p) => { p.bumpH = v; }), { unit: 'mm', min: 0, step: 0.1 }), numField('凸台外擴', ph.bumpMargin, (v) => U((p) => { p.bumpMargin = v; }), { unit: 'mm', min: 0, step: 0.5 })) : null,
    h('div', { class: 'mating-title' }, `天線斷點（${ph.breaks.length}）`),
    checkField('中框天線斷點', f.antennaBreaks, (v) => U((p) => { p.features.antennaBreaks = v; })),
    f.antennaBreaks ? h('div', {},
      numField('預設斷點寬度', ph.breakWidth, (v) => U((p) => { p.breakWidth = v; }), { unit: 'mm', min: 0.2, step: 0.1, hint: '典型 1.0–1.5 mm（填 NMT 塑膠）' }),
      numField('饋點到斷點距離', ph.breakOffset, (v) => U((p) => { p.breakOffset = v; }), { unit: 'mm', min: 0, step: 0.5, hint: '自動斷點：饋點兩側各一個' }),
      h('div', { class: 'btn-row' },
        button('依饋點重新產生自動斷點', regen, { kind: 'ghost', disabled: !ph.antennaContacts.length }),
        button('＋ 手動斷點', () => U((p) => { const o = L?.outer; p.breaks.push({ id: `brk-m${Date.now().toString(36)}`, face: 'front', u: o ? Math.round((o.minX + o.maxX) / 2) : 0, width: p.breakWidth, auto: false }); }), { kind: 'ghost' })),
      ph.breaks.length ? h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '面'), h('th', {}, '位置'), h('th', {}, '寬度'), h('th', {}, '')),
        ...ph.breaks.map((b, i) => h('tr', {},
          h('td', {}, selectField('', b.face, faces, (v) => U((p) => { p.breaks[i].face = v; p.breaks[i].auto = false; }), { key: `brk-f-${b.id}` })),
          h('td', {}, numField('', b.u, (v) => U((p) => { p.breaks[i].u = v; p.breaks[i].auto = false; }), { step: 0.5, key: `brk-u-${b.id}` })),
          h('td', {}, numField('', b.width, (v) => U((p) => { p.breaks[i].width = v; p.breaks[i].auto = false; }), { step: 0.1, min: 0.1, key: `brk-w-${b.id}` })),
          h('td', {}, button('✕', () => U((p) => { p.breaks.splice(i, 1); }), { kind: 'ghost', title: '刪除' }))))) : h('p', { class: 'muted' }, '尚無斷點。'),
      h('p', { class: 'note' }, `位置沿該面水平軸（前／後面為 X，左／右面為 Y）。自動斷點會在重新產生時更新；手動修改過的會保留。饋點 ${ph.antennaContacts.length} 個。`)) : null,
    h('div', { class: 'mating-title' }, 'Pogo 外露接點'),
    checkField('背蓋開孔', f.pogoExposed, (v) => U((p) => { p.features.pogoExposed = v; })),
    h('p', { class: 'note' }, '側鍵、卡托、USB-C、喇叭與麥克風孔已產生為一般開孔／按鍵物件，可在「開孔」分頁個別調整或刪除。'));
}

function watchPanel(app: App, w: WatchParams, U: (fn: (p: WatchParams) => void) => void) {
  const parts = app.assembly?.parts.filter((p) => p.side === 'bottom') ?? [];
  return h('div', {},
    selectField('外型', w.shape, [['round', '圓形'], ['square', '方形（圓角）']], (v) => U((p) => { p.shape = v; })),
    numField('顯示窗尺寸', w.displaySize, (v) => U((p) => { p.displaySize = v; }), { unit: 'mm', min: 0, step: 0.5, hint: '0 = 依內腔自動' }),
    numField('顯示模組厚度', w.displayModuleT, (v) => U((p) => { p.displayModuleT = v; }), { unit: 'mm', min: 0.2, step: 0.1 }),
    numField('上蓋（錶圈）高度', w.bezelDrop, (v) => U((p) => { p.bezelDrop = v; }), { unit: 'mm', min: 0.2, step: 0.1, hint: '分割面在內腔頂部往下這個距離' }),
    checkField('錶耳', w.lugs, (v) => U((p) => { p.lugs = v; })),
    w.lugs ? numField('錶帶寬度', w.lugWidth, (v) => U((p) => { p.lugWidth = v; }), { unit: 'mm', min: 8, step: 1 }) : null,
    checkField('背蓋感測器窗', w.sensorWindow, (v) => U((p) => { p.sensorWindow = v; })),
    w.sensorWindow ? h('div', {},
      selectField('對準元件', w.sensorPart ?? '', [['', '錶殼中心'], ...parts.map((p) => [p.placementId, p.def.name] as [string, string])], (v) => U((p) => { p.sensorPart = v || null; })),
      numField('窗口直徑', w.sensorD, (v) => U((p) => { p.sensorD = v; }), { unit: 'mm', min: 2, step: 0.5 })) : null,
    h('p', { class: 'note' }, '錶冠已產生為面板按鈕（開孔分頁 → 狀態燈／開關按鈕），可拖曳調整。'));
}

function twsPanel(app: App) {
  const t = app.state.product.tws, type = app.state.product.type;
  const U = (fn: (p: typeof t) => void) => app.commit((s) => fn(s.product.tws));
  if (type === 'tws-case') return h('div', {},
    numField('上蓋分割位置', t.lidRatio, (v) => U((p) => { p.lidRatio = v; }), { min: 0.3, max: 0.9, step: 0.02, hint: '佔總高度比例' }),
    checkField('顯示轉軸', t.hinge, (v) => U((p) => { p.hinge = v; })));
  return h('div', {},
    checkField('耳塞導管', t.nozzle, (v) => U((p) => { p.nozzle = v; })),
    t.nozzle ? h('div', {},
      numField('導管直徑', t.nozzleD, (v) => U((p) => { p.nozzleD = v; }), { unit: 'mm', min: 2, step: 0.1 }),
      numField('導管長度', t.nozzleL, (v) => U((p) => { p.nozzleL = v; }), { unit: 'mm', min: 1, step: 0.5 }),
      numField('傾角', t.nozzleTilt, (v) => U((p) => { p.nozzleTilt = v; }), { unit: '°', min: 0, max: 70, step: 5 })) : null);
}
