// Product-type dialog: shown after a placement import (and from the 外殼 tab). Shows the detection
// result with its evidence, lets the user pick the type and tick what the template should generate.
import type { App } from '../app/App';
import type { PartInstance, ProductState, ProductType } from '../models/types';
import { button, checkField, h, numField, selectField, toast } from './dom';
import { detectProduct, PRODUCT_LABEL, type Detection } from '../engines/ProductDetector';
import { applyProduct, choicesFromDetection } from '../engines/ProductApply';
import { displayDims } from '../engines/ProductEngine';

const TYPES: ProductType[] = ['phone', 'watch', 'tws-bud', 'tws-case', 'box'];
const ASPECTS: [string, string][] = [['2.1667', '19.5:9'], ['2.2222', '20:9'], ['2.3333', '21:9'], ['2', '18:9'], ['1.7778', '16:9']];

let open: HTMLElement | null = null;

export function closeProductDialog() { open?.remove(); open = null; }

export function openProductDialog(app: App, reason: 'import' | 'manual' = 'manual') {
  if (!app.hasProject) return;
  closeProductDialog();
  const det = detectProduct(app.pcbs, app.state.sources[0]?.projectName ?? app.state.project.name);
  // start from the detection (new import) or from the current settings (re-open)
  let ch: ProductState = reason === 'import' || !app.state.product.confirmed ? choicesFromDetection(det, app.state.product) : structuredClone(app.state.product);
  if (reason === 'manual' && app.state.product.confirmed) ch.detected = { type: det.type, confidence: det.confidence };
  const overlay = h('div', { class: 'modal-overlay' });
  const card = h('div', { class: 'modal product-modal' });
  overlay.append(card);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeProductDialog(); });
  document.body.append(overlay);
  open = overlay;
  const render = () => { card.replaceChildren(content(app, det, ch, render, (c) => { ch = c; })); };
  render();
}

function partLabel(p: PartInstance) { return `${p.def.name}（${p.side === 'top' ? '正面' : '背面'}，${p.bodyL.toFixed(1)}×${p.bodyW.toFixed(1)}×${p.height.toFixed(1)}）`; }

function content(app: App, det: Detection, ch: ProductState, rerender: () => void, set: (c: ProductState) => void): HTMLElement {
  const U = (fn: (c: ProductState) => void) => { fn(ch); set(ch); rerender(); };
  const t = ch.type;
  const pct = (x: ProductType) => `${Math.round(det.probs[x] * 100)}%`;
  const ev = det.evidence[t];
  const apply = () => {
    const cur = app.state.product;
    if (ch.type === 'box' && cur.type === 'box') app.commit((s) => { s.product = { ...s.product, confirmed: true, detected: ch.detected }; });
    else app.commit((s) => applyProduct(s, app.pcbs, ch, det));
    closeProductDialog();
    toast(ch.type === 'box' ? '維持一般方盒外殼' : `已套用「${PRODUCT_LABEL[ch.type]}」樣板，可在「外殼」分頁微調`, 'ok', 5000);
  };
  return h('div', {},
    h('div', { class: 'modal-head' },
      h('h2', {}, '產品類型與機構樣板'),
      h('div', { class: 'det-line' }, '偵測結果：', h('b', {}, PRODUCT_LABEL[det.type]), `（信心 ${det.confidence}%）`, det.hint ? h('span', { class: 'muted' }, `　JSON productType："${det.hint}"`) : null)),
    h('div', { class: 'type-cards' }, ...TYPES.map((x) => h('button', { class: `type-card ${x === t ? 'on' : ''}`, onclick: () => U((c) => { c.type = x; }) },
      h('div', { class: 'tc-name' }, PRODUCT_LABEL[x]), h('div', { class: 'tc-pct' }, pct(x)), h('div', { class: 'tc-bar', style: `width:${Math.max(3, det.probs[x] * 100)}%` })))),
    h('details', { class: 'evidence', open: true }, h('summary', {}, `判斷依據（${PRODUCT_LABEL[t]}）`), ev.length ? h('ul', {}, ...ev.slice(0, 14).map((x) => h('li', { class: x.startsWith('-') ? 'neg' : '' }, x))) : h('p', { class: 'muted' }, '沒有相關線索')),
    h('div', { class: 'modal-body' }, t === 'phone' ? phoneOptions(det, ch, U) : t === 'watch' ? watchOptions(app, det, ch, U) : t === 'tws-bud' || t === 'tws-case' ? twsOptions(ch, U) :
      h('p', { class: 'note' }, '一般方盒：依 PCB 包絡自動產生上下蓋（現有功能）。之後仍可從「外殼」分頁重新開啟此視窗。')),
    h('div', { class: 'modal-foot' },
      h('span', { class: 'muted' }, '產生的是概念設計（早期 ID／ME 佈局），尺寸為典型值，可在「外殼」分頁修改。'),
      button('取消', closeProductDialog, { kind: 'ghost' }),
      t !== 'box' ? button('維持一般方盒', () => { U((c) => { c.type = 'box'; }); apply(); }, { kind: 'ghost' }) : null,
      button(t === 'box' ? '確定' : '套用樣板', apply, { kind: 'primary' })));
}

function phoneOptions(det: Detection, ch: ProductState, U: (fn: (c: ProductState) => void) => void) {
  const ph = ch.phone, f = ph.features;
  const cams = det.byRole.camera, contacts = [...new Map([...det.byRole.antennaContact, ...det.byRole.pogo].map((p) => [p.placementId, p])).values()];
  const pogo = det.byRole.pogo;
  const d = displayDims(ph.displayInch, ph.aspect);
  const feat = (k: keyof typeof f, label: string, hint: string) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: f[k], onchange: (e: Event) => U((c) => { c.phone.features[k] = (e.target as HTMLInputElement).checked; }) }), h('span', {}, label), h('span', { class: 'muted' }, hint));
  return h('div', { class: 'opt-grid' },
    h('div', {},
      h('div', { class: 'opt-title' }, '自動產生的機構'),
      h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: true, disabled: true }), h('span', {}, '中框＋前蓋玻璃＋背蓋'), h('span', { class: 'muted' }, '依螢幕與電路板決定外型')),
      feat('antennaBreaks', '天線斷點', ph.antennaContacts.length ? `依 ${ph.antennaContacts.length} 個饋點定位` : '未偵測到饋點（可手動加）'),
      feat('cameraBump', '後蓋相機凸台＋鏡頭孔', `後鏡頭 ×${cams.filter((c) => ph.cameraFacing[c.placementId] === 'rear').length}`),
      feat('frontCamera', '前鏡頭挖孔', `前鏡頭 ×${cams.filter((c) => ph.cameraFacing[c.placementId] === 'front').length}`),
      feat('receiverGrille', '聽筒網孔（前蓋玻璃）', det.byRole.receiver.length ? `聽筒 ×${det.byRole.receiver.length}` : '未偵測到聽筒'),
      feat('sideKeys', '側鍵（電源、音量）', '依機身比例放置'),
      feat('bottomPorts', '底部 USB-C、喇叭孔、麥克風孔', det.byRole.usb.length ? `USB ×${det.byRole.usb.length}` : '未偵測到 USB'),
      feat('simTray', 'SIM 卡托開孔＋退卡孔', det.byRole.sim.length ? `SIM ×${det.byRole.sim.length}` : '未偵測到 SIM 卡座'),
      feat('pogoExposed', 'Pogo pin 外露接點（背蓋開孔）', pogo.length ? `Pogo ×${pogo.length}` : '未偵測到 Pogo pin'),
      h('div', { class: 'opt-title' }, '中框與尺寸'),
      selectField('中框材質', ph.frameMaterial, [['aluminum', '鋁合金（金屬中框，需天線斷點）'], ['plastic', '塑膠（LDS／FPC 天線）']], (v) => U((c) => { c.phone.frameMaterial = v; c.phone.features.antennaBreaks = v === 'aluminum'; })),
      checkField('機身貼合 PCB＋電池（螢幕尺寸自動）', ph.displayAuto, (v) => U((c) => { c.phone.displayAuto = v; })),
      ph.displayAuto ? h('p', { class: 'note' }, '機身由電路板與電池決定，螢幕填滿前蓋玻璃；取消勾選可改用指定螢幕尺寸（例如 6.1 吋）決定機身。') : numField('螢幕尺寸', ph.displayInch, (v) => U((c) => { c.phone.displayInch = v; }), { unit: '吋', min: 3, max: 9, step: 0.1, hint: `可視區約 ${d.long.toFixed(1)} × ${d.short.toFixed(1)} mm` }),
      ph.displayAuto ? null : selectField('螢幕比例', ASPECTS.reduce((a, [k]) => (Math.abs(Number(k) - ph.aspect) < Math.abs(Number(a) - ph.aspect) ? k : a), ASPECTS[0][0]), ASPECTS, (v) => U((c) => { c.phone.aspect = Number(v); })),
      selectField('電池位置', ph.battery.place, [['auto', '自動判斷'], ['end', '電路板下方（遠離相機端）'], ['side', '電路板旁邊']], (v) => U((c) => { c.phone.battery.place = v; })),
      checkField('電池尺寸自動', ph.battery.auto, (v) => U((c) => { c.phone.battery.auto = v; })),
      ph.battery.auto ? h('p', { class: 'note' }, `預估電池：依板子與螢幕計算，厚度 ${ph.battery.h} mm`) : h('div', { class: 'row3' },
        numField('電池長', ph.battery.l, (v) => U((c) => { c.phone.battery.l = v; }), { unit: 'mm', min: 5 }),
        numField('寬', ph.battery.w, (v) => U((c) => { c.phone.battery.w = v; }), { unit: 'mm', min: 5 }),
        numField('厚', ph.battery.h, (v) => U((c) => { c.phone.battery.h = v; }), { unit: 'mm', min: 0.5, step: 0.1 }))),
    h('div', {},
      h('div', { class: 'opt-title' }, `相機模組（${cams.length}）`),
      cams.length ? h('div', {}, ...cams.map((p) => selectField(partLabel(p), ph.cameraFacing[p.placementId] ?? 'none', [['rear', '後鏡頭（背蓋凸台）'], ['front', '前鏡頭（螢幕挖孔）'], ['none', '不處理']], (v) => U((c) => { c.phone.cameraFacing[p.placementId] = v; }), { key: `cam-${p.placementId}` }))) : h('p', { class: 'muted' }, '未偵測到相機（名稱含 Camera／CAM／IMX／OV…）'),
      h('div', { class: 'opt-title' }, `天線饋點（彈片／Pogo，${contacts.length}）`),
      contacts.length ? h('div', {}, ...contacts.map((p) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: ph.antennaContacts.includes(p.placementId), onchange: (e: Event) => U((c) => { const on = (e.target as HTMLInputElement).checked; c.phone.antennaContacts = on ? [...new Set([...c.phone.antennaContacts, p.placementId])] : c.phone.antennaContacts.filter((x) => x !== p.placementId); if (on) c.phone.exposedPogo = c.phone.exposedPogo.filter((x) => x !== p.placementId); }) }), h('span', {}, partLabel(p)), h('span', { class: 'muted' }, det.byRole.pogo.includes(p) ? 'Pogo pin' : '彈片')))) : h('p', { class: 'muted' }, '未偵測到天線彈片或 Pogo pin（名稱含 Spring／Clip／彈片／Pogo…）'),
      pogo.length ? h('div', {}, h('div', { class: 'opt-title' }, '外露 Pogo 接點（背蓋開孔）'), ...pogo.map((p) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: ph.exposedPogo.includes(p.placementId), disabled: ph.antennaContacts.includes(p.placementId), onchange: (e: Event) => U((c) => { const on = (e.target as HTMLInputElement).checked; c.phone.exposedPogo = on ? [...new Set([...c.phone.exposedPogo, p.placementId])] : c.phone.exposedPogo.filter((x) => x !== p.placementId); }) }), h('span', {}, partLabel(p))))) : null,
      h('p', { class: 'note' }, '饋點會用來自動放置中框斷點（饋點兩側各一個，距離可在外殼分頁調整），DRC 會檢查彈片是否碰得到中框、饋點與斷點的距離與斷點寬度。')));
}

function watchOptions(app: App, det: Detection, ch: ProductState, U: (fn: (c: ProductState) => void) => void) {
  const w = ch.watch;
  const sensors = [...new Map([...det.byRole.ppg, ...(app.assembly?.parts.filter((p) => p.side === 'bottom') ?? [])].map((p) => [p.placementId, p])).values()];
  return h('div', { class: 'opt-grid' },
    h('div', {},
      h('div', { class: 'opt-title' }, '錶殼'),
      selectField('外型', w.shape, [['round', '圓形'], ['square', '方形（圓角）']], (v) => U((c) => { c.watch.shape = v; }), { hint: det.board.circle ? 'JSON 板子外型為圓形' : undefined }),
      numField('顯示窗尺寸', w.displaySize, (v) => U((c) => { c.watch.displaySize = v; }), { unit: 'mm', min: 0, step: 0.5, hint: '0 = 依內腔自動' }),
      checkField('錶耳', w.lugs, (v) => U((c) => { c.watch.lugs = v; })),
      w.lugs ? selectField('錶帶寬度', String(w.lugWidth), [['18', '18 mm'], ['20', '20 mm'], ['22', '22 mm'], ['24', '24 mm']], (v) => U((c) => { c.watch.lugWidth = Number(v); })) : null,
      checkField('錶冠（右側）', w.crown, (v) => U((c) => { c.watch.crown = v; }))),
    h('div', {},
      h('div', { class: 'opt-title' }, '背蓋感測器窗'),
      checkField('背蓋感測器窗', w.sensorWindow, (v) => U((c) => { c.watch.sensorWindow = v; })),
      w.sensorWindow ? selectField('對準元件', w.sensorPart ?? '', [['', '錶殼中心'], ...sensors.map((p) => [p.placementId, partLabel(p)] as [string, string])], (v) => U((c) => { c.watch.sensorPart = v || null; })) : null,
      w.sensorWindow ? numField('窗口直徑', w.sensorD, (v) => U((c) => { c.watch.sensorD = v; }), { unit: 'mm', min: 2, step: 0.5 }) : null,
      h('p', { class: 'note' }, det.byRole.ppg.length ? `偵測到心率感測器：${det.byRole.ppg.map((p) => p.def.name).join('、')}` : '未偵測到心率／血氧感測器，窗口預設放在中心。')));
}

function twsOptions(ch: ProductState, U: (fn: (c: ProductState) => void) => void) {
  const t = ch.tws;
  if (ch.type === 'tws-case') return h('div', {},
    h('p', { class: 'note' }, '充電盒：膠囊形外殼，上蓋為掀蓋（分割高度可調），轉軸為示意。耳機放置槽需依耳機外型另行設計。'),
    numField('上蓋分割位置', t.lidRatio, (v) => U((c) => { c.tws.lidRatio = v; }), { min: 0.3, max: 0.9, step: 0.02, hint: '佔總高度比例' }),
    checkField('顯示轉軸', t.hinge, (v) => U((c) => { c.tws.hinge = v; })));
  return h('div', {},
    h('p', { class: 'note warn' }, '耳機本體為概念外型（圓潤膠囊＋耳塞導管），未依人耳資料調整，不保證配戴舒適度與密合度。'),
    checkField('耳塞導管（出音孔）', t.nozzle, (v) => U((c) => { c.tws.nozzle = v; })),
    t.nozzle ? h('div', { class: 'row3' },
      numField('導管直徑', t.nozzleD, (v) => U((c) => { c.tws.nozzleD = v; }), { unit: 'mm', min: 2, step: 0.1 }),
      numField('長度', t.nozzleL, (v) => U((c) => { c.tws.nozzleL = v; }), { unit: 'mm', min: 1, step: 0.5 }),
      numField('傾角', t.nozzleTilt, (v) => U((c) => { c.tws.nozzleTilt = v; }), { unit: '°', min: 0, max: 70, step: 5 })) : null);
}

