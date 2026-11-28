import type { App } from '../app/App';
import type { Face, FixingMethod, ScrewSize, Vent } from '../models/types';
import { badge, button, checkField, h, section, selectField } from './dom';
import { fmt } from '../core/UnitManager';
import { SCREWS, SCREW_SIZES } from '../libraries/ScrewLibrary';
import { cornerBosses, newBoss, newStandoff, standoffZ, standoffsFromHoles } from '../engines/StandoffEngine';
import { FACES, faceFrame, newCutout, suggestCutouts } from '../engines/CutoutEngine';
import { defaultHeatsink } from '../engines/HeatsinkEngine';
import { FIX_OPTS, SCREW_OPTS } from './SelectionProps';
import { FACE_ZH, FIX_ZH, PATTERN_ZH, SHAPE_ZH } from './i18n';
import { FEATURE_LABEL, defaultFacePosition, newPanelFeature } from '../engines/PanelFeatureEngine';
import type { PanelFeatureKind } from '../models/types';
import { MODE_LABEL, newText } from '../engines/TextEngine';
import { hasThreadedBarrel } from '../engines/ConnectorEngine';
import { addAntenna } from './AntennaProps';

let addFace: Face = 'front';
let ventFace: Face = 'top';
let textFace: Face = 'top';
let featFace: Face = 'front';

export function standoffTab(app: App): HTMLElement {
  const s = app.state, L = app.layout, pcb = app.pcbs[0];
  const sel = (id: string) => app.selected === id ? 'sel' : '';
  return h('div', {},
    section(`PCB 螺絲柱（${s.standoffs.length}）`,
      h('p', { class: 'note' }, '依 PCB 固定孔自動生成（type「Screw Hole」／category「Mechanical」／package「Hole」）。高度 = 背面元件包絡 + 下方淨空，並與下蓋合併為一體。'),
      h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '名稱'), h('th', {}, '螺絲'), h('th', {}, '外徑'), h('th', {}, '高度'), h('th', {}, '固定方式')),
        ...s.standoffs.map((x) => h('tr', { class: `click ${sel(x.id)}`, onclick: () => app.select(x.id, { focus: true }) }, h('td', {}, x.name, x.locked ? ' \u{1F512}' : ''), h('td', {}, x.screw), h('td', {}, fmt(x.od)), h('td', {}, L ? fmt(standoffZ(x, L).height) : '-'), h('td', {}, FIX_ZH[x.fixing] ?? x.fixing)))),
      h('div', { class: 'btn-row' },
        button('依 PCB 固定孔重新生成', () => { if (!L) return; app.commit((st) => { const manual = st.standoffs.filter((x) => !x.holeId || x.locked); const auto = standoffsFromHoles(pcb.holes, L.standoffHeight).filter((n) => !manual.some((m) => m.holeId === n.holeId)); st.standoffs = [...manual, ...auto]; }); }),
        button('新增螺絲柱', () => { if (!L) return; const n = newStandoff(Math.round((L.inner.minX + L.inner.maxX) / 2), Math.round((L.inner.minY + L.inner.maxY) / 2), L.standoffHeight); app.commit((st) => { st.standoffs.push(n); }); app.select(n.id); }, { kind: 'ghost' })),
      h('div', { class: 'bulk' }, h('span', { class: 'muted' }, '套用至所有未鎖定的螺絲柱：'),
        selectField('螺絲規格', (s.standoffs[0]?.screw ?? 'M2') as ScrewSize, SCREW_OPTS, (v) => app.commit((st) => { st.standoffs.filter((x) => !x.locked).forEach((x) => { x.screw = v; x.holeD = null; }); }), { key: 'bulk-screw' }),
        selectField('固定方式', (s.standoffs[0]?.fixing ?? 'self-tapping') as FixingMethod, FIX_OPTS, (v) => app.commit((st) => { st.standoffs.filter((x) => !x.locked).forEach((x) => { x.fixing = v; x.holeD = null; }); }), { key: 'bulk-fix' }),
        checkField('補強肋', s.standoffs.some((x) => x.ribs), (v) => app.commit((st) => { st.standoffs.filter((x) => !x.locked).forEach((x) => { x.ribs = v; }); })))),
    section(`外殼組裝柱（${s.screwBosses.length}）`,
      h('p', { class: 'note' }, '用於上下蓋鎖合，與 PCB 螺絲柱分開管理（預設不共用）。下蓋柱為導孔，上蓋柱為穿孔並含螺絲頭沉頭孔。'),
      h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '名稱'), h('th', {}, 'X'), h('th', {}, 'Y'), h('th', {}, '外徑'), h('th', {}, '螺絲')),
        ...s.screwBosses.map((x) => h('tr', { class: `click ${sel(x.id)}`, onclick: () => app.select(x.id, { focus: true }) }, h('td', {}, x.name), h('td', {}, fmt(x.x)), h('td', {}, fmt(x.y)), h('td', {}, fmt(x.od)), h('td', {}, x.screw)))),
      h('div', { class: 'btn-row' },
        button('新增四角組裝柱', () => { if (L) app.commit((st) => { st.screwBosses.push(...cornerBosses(L, 6.5)); }); }),
        button('新增組裝柱', () => { if (!L) return; const b = newBoss(Math.round(L.inner.minX + 5), Math.round(L.inner.minY + 5)); app.commit((st) => { st.screwBosses.push(b); }); app.select(b.id); }, { kind: 'ghost' })),
      h('p', { class: 'note' }, '在淨空較小的自動外殼中，四角組裝柱通常會與 PCB 干涉；請查看 DRC 分頁，必要時加大淨空。')),
    section('螺絲資料庫（典型值，請向供應商確認）',
      h('table', { class: 'grid-table small' }, h('tr', {}, h('th', {}, '規格'), h('th', {}, '穿孔'), h('th', {}, '自攻'), h('th', {}, '攻牙'), h('th', {}, '銅螺母'), h('th', {}, '螺絲頭')),
        ...SCREW_SIZES.map((k) => { const x = SCREWS[k]; return h('tr', {}, h('td', {}, k), h('td', {}, x.clearance), h('td', {}, x.selfTapPilot), h('td', {}, x.tapDrill), h('td', {}, x.insertHole), h('td', {}, `${x.headD}x${x.headH}`)); }))),
  );
}

export function cutoutTab(app: App): HTMLElement {
  const s = app.state, A = app.assembly, L = app.layout;
  const board = A?.boards[0]?.rect ?? A?.rect;
  const sugg = A && board ? suggestCutouts(A.parts, board).filter((x) => !s.cutouts.some((c) => c.linkedPlacementId === x.part.placementId) && !s.dismissedSuggestions.includes(x.part.placementId)) : [];
  const faceCenter = (f: Face): [number, number] => { if (!L) return [0, 0]; const fr = faceFrame(f, L, s.enclosure.wall, s.enclosure.upperT, s.enclosure.lowerT); return [(fr.uRange[0] + fr.uRange[1]) / 2, (fr.vRange[0] + fr.vRange[1]) / 2]; };
  const fopts = FACES.map((f) => [f, FACE_ZH[f]] as [Face, string]);
  return h('div', {},
    section(`開孔（${s.cutouts.length}）`,
      h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '名稱'), h('th', {}, '所在面'), h('th', {}, '形狀'), h('th', {}, '狀態')),
        ...s.cutouts.map((c) => h('tr', { class: `click ${app.selected === c.id ? 'sel' : ''}`, onclick: () => app.select(c.id, { focus: true }) }, h('td', {}, c.name), h('td', {}, FACE_ZH[c.face]), h('td', {}, SHAPE_ZH[c.shape] ?? c.shape), h('td', {}, c.status === 'draft' ? badge('草稿', 'draft') : badge('已確認', 'pass'))))),
      h('div', { class: 'btn-row' },
        selectField('所在面', addFace, fopts, (v) => { addFace = v; }, { key: 'add-face' }),
        button('新增開孔', () => { const [u, v] = faceCenter(addFace); const c = newCutout(addFace, Math.round(u * 10) / 10, Math.round(v * 10) / 10); app.commit((st) => { st.cutouts.push(c); }); app.select(c.id); }),
        button(app.tool === 'add-cutout' ? '取消點選' : '在 3D 表面點選', () => app.setTool('add-cutout'), { kind: 'ghost' })),
      h('p', { class: 'note' }, '每個開孔都是真實的 CSG 布林相減。自動推薦的開孔會維持草稿狀態，直到你對照連接器 datasheet 確認。')),
    section(`自動開孔建議（${sugg.length}）`,
      sugg.length ? h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '連接器'), h('th', {}, '角色'), h('th', {}, '所在面'), h('th', {}, '')),
        ...sugg.map((x) => h('tr', {}, h('td', { title: x.reason }, x.part.def.name), h('td', {}, x.confidence === 'external' ? badge('外部', 'info') : badge('不確定', 'warn')), h('td', {}, `${FACE_ZH[x.face]}（${x.edgeGap} mm）`),
          h('td', {}, button('採用', () => app.commit((st) => { st.cutouts.push(x.cutout); }), { kind: 'primary' }), button('忽略', () => app.commit((st) => { st.dismissedSuggestions.push(x.part.placementId); }), { kind: 'ghost' }))))) : h('p', { class: 'muted' }, '目前沒有待處理的建議。'),
      h('p', { class: 'note' }, '可辨識：SMA／RP-SMA／USB-C／USB-A／Micro-USB／RJ45／HDMI／DC Jack／D-Sub。一般「Connector」只列為「不確定」；B2B／FPC／排針視為內部連接器，不建議開孔。'),
      s.dismissedSuggestions.length ? button(`還原 ${s.dismissedSuggestions.length} 個已忽略的建議`, () => app.commit((st) => { st.dismissedSuggestions = []; }), { kind: 'ghost' }) : null),
    section(`狀態燈／開關按鈕（${s.panelFeatures.length}）`,
      s.panelFeatures.length ? h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '名稱'), h('th', {}, '類型'), h('th', {}, '所在面'), h('th', {}, '位置')),
        ...s.panelFeatures.map((f) => { const bad = app.drc.some((r) => r.status !== 'PASS' && (r.ruleId === 'R17' || r.ruleId === 'R18') && r.objectIds.includes(f.id)); return h('tr', { class: `click ${app.selected === f.id ? 'sel' : ''}`, onclick: () => app.select(f.id, { focus: true }) }, h('td', {}, h('span', { class: 'dot', style: `background:${f.color}` }), f.name), h('td', {}, FEATURE_LABEL[f.kind]), h('td', {}, FACE_ZH[f.face]), h('td', {}, bad ? badge('需調整', 'warn') : badge('OK', 'pass'))); })) : h('p', { class: 'muted' }, '尚未加入狀態燈或按鈕。'),
      h('div', { class: 'btn-row' }, selectField('所在面', featFace, fopts, (v) => { featFace = v; }, { key: 'feat-face' })),
      h('div', { class: 'feat-add' }, ...(Object.keys(FEATURE_LABEL) as PanelFeatureKind[]).map((k) => button(`＋ ${FEATURE_LABEL[k]}`, () => {
        if (!L) return;
        const [cu, cv] = defaultFacePosition(featFace, L, s.enclosure.wall, s.enclosure.upperT, s.enclosure.lowerT, s.panelFeatures.filter((x) => x.face === featFace).length);
        const f = newPanelFeature(k, featFace, cu, cv, s.panelFeatures.filter((x) => x.kind === k).length + 1);
        app.commit((st) => { st.panelFeatures.push(f); });
        app.select(f.id);
      }, { kind: 'ghost' }))),
      h('div', { class: 'btn-row' },
        selectField('點選放置', app.pendingFeature, (Object.keys(FEATURE_LABEL) as PanelFeatureKind[]).map((k) => [k, FEATURE_LABEL[k]] as [PanelFeatureKind, string]), (v) => { app.pendingFeature = v; }, { key: 'feat-pick' }),
        button(app.tool === 'add-feature' ? '取消點選' : '在 3D 表面點選放置', () => app.setTool('add-feature'))),
      h('p', { class: 'note' }, '開孔為真實 CSG 布林相減；燈罩與按鍵帽為外購件的示意模型（不匯出 STL）。選取後可直接在 3D 中拖曳移動（按住 Shift 以 1 mm 吸附），或在屬性面板微調。背後本體深度會納入 DRC 干涉檢查。')),
    ...(() => {
      const smas = (app.assembly?.parts ?? []).filter(hasThreadedBarrel);
      if (!smas.length && !s.antennas.length) return [];
      return [section(`天線（選配）（${s.antennas.length}）`,
        s.antennas.length ? h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '名稱'), h('th', {}, '接頭'), h('th', {}, '角度'), h('th', {}, '檢查')),
          ...s.antennas.map((a) => { const r = app.drc.filter((x) => x.ruleId === 'R20' && x.objectIds.includes(a.id)); const st = r.some((x) => x.status === 'FAIL') ? badge('FAIL', 'fail') : r.some((x) => x.status !== 'PASS') ? badge('需調整', 'warn') : badge('OK', 'pass'); return h('tr', { class: `click ${app.selected === a.id ? 'sel' : ''}`, onclick: () => app.select(a.id, { focus: true }) }, h('td', {}, a.name), h('td', {}, smas.find((p) => p.placementId === a.placementId)?.def.name ?? '—'), h('td', {}, `${a.angle}°`), h('td', {}, st)); })) : h('p', { class: 'muted' }, '尚未加裝天線。'),
        h('div', { class: 'feat-add' }, ...smas.map((p) => button(`＋ 天線 → ${p.def.name}`, () => addAntenna(app, p), { kind: 'ghost' }))),
        h('p', { class: 'note' }, '可折式天線為選配外購件：畫出外觀並檢查目前角度與 0–90° 折疊範圍的干涉，不匯出 STL、不計入外形尺寸。'))];
    })(),
    section(`外殼文字（${s.texts.length}）`,
      s.texts.length ? h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '文字'), h('th', {}, '加工'), h('th', {}, '所在面'), h('th', {}, '檢查')),
        ...s.texts.map((t) => { const w = app.drc.filter((r) => r.ruleId === 'R19' && r.status !== 'PASS' && r.objectIds.includes(t.id)); return h('tr', { class: `click ${app.selected === t.id ? 'sel' : ''}`, onclick: () => app.select(t.id, { focus: true }) }, h('td', {}, t.text.split('\n')[0].slice(0, 16) || '（空白）'), h('td', {}, MODE_LABEL[t.mode].slice(0, 2)), h('td', {}, FACE_ZH[t.face]), h('td', {}, w.some((r) => r.status === 'FAIL') ? badge('FAIL', 'fail') : w.length ? badge('需調整', 'warn') : badge('OK', 'pass'))); })) : h('p', { class: 'muted' }, '尚未加入文字。'),
      h('div', { class: 'btn-row' }, selectField('所在面', textFace, fopts, (v) => { textFace = v; }, { key: 'txt-face' }),
        button('＋ 新增文字', () => {
          if (!L) return;
          const e = s.enclosure;
          const fr = faceFrame(textFace, L, e.wall, e.upperT, e.lowerT);
          const [cu, cv] = textFace === 'top' || textFace === 'bottom' ? [(fr.uRange[0] + fr.uRange[1]) / 2, (fr.vRange[0] + fr.vRange[1]) / 2] : defaultFacePosition(textFace, L, e.wall, e.upperT, e.lowerT);
          const t = newText(textFace, Math.round(cu * 10) / 10, Math.round(cv * 10) / 10, s.texts.length + 1);
          t.text = s.project.name.slice(0, 24) || 'ME Studio';
          if (textFace !== 'top' && textFace !== 'bottom') t.size = 4;
          app.commit((st) => { st.texts.push(t); });
          app.select(t.id);
        }, { kind: 'primary' }),
        button(app.tool === 'add-text' ? '取消點選' : '在 3D 表面點選放置', () => app.setTool('add-text'), { kind: 'ghost' })),
      h('p', { class: 'note' }, '凹刻、凸字為真實 CSG，會匯出到 STL；印刷／雷雕只顯示外觀（含顏色），不改變幾何。支援中文、英文與多行文字。')),
    section(`散熱孔（${s.ventilation.length}）`,
      h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '名稱'), h('th', {}, '所在面'), h('th', {}, '孔型'), h('th', {}, '面積 mm²')),
        ...s.ventilation.map((v) => h('tr', { class: `click ${app.selected === v.id ? 'sel' : ''}`, onclick: () => app.select(v.id, { focus: true }) }, h('td', {}, v.name), h('td', {}, FACE_ZH[v.face]), h('td', {}, `${PATTERN_ZH[v.pattern] ?? v.pattern} ${v.rows}×${v.cols}`), h('td', {}, fmt(app.build?.vents.get(v.id)?.area ?? NaN, 1))))),
      h('div', { class: 'btn-row' },
        selectField('所在面', ventFace, fopts, (v) => { ventFace = v; }, { key: 'vent-face' }),
        button('新增散熱孔', () => {
          const [u, v] = faceCenter(ventFace);
          const side = ventFace !== 'top' && ventFace !== 'bottom';
          const nv: Vent = { id: `vent-${Date.now().toString(36)}`, name: `散熱孔・${FACE_ZH[ventFace]}`, face: ventFace, cu: Math.round(u * 10) / 10, cv: side && L ? Math.round(((L.splitZ + L.inner.maxZ) / 2) * 10) / 10 : Math.round(v * 10) / 10, pattern: side ? 'slot' : 'hex', holeSize: side ? 1.6 : 3, slotLength: 10, pitch: side ? 3.2 : 4.5, rows: side ? 1 : 5, cols: side ? 6 : 8, rotation: side ? 90 : 0, edgeMargin: 3, locked: false };
          app.commit((st) => { st.ventilation.push(nv); });
          app.select(nv.id);
        }))),
  );
}

export function thermalTab(app: App): HTMLElement {
  const s = app.state, t = app.thermal;
  const selPart = app.assembly?.parts.find((p) => p.placementId === app.selected);
  return h('div', {},
    h('p', { class: 'note warn' }, '僅供熱源視覺化與機構空間評估，不執行 CFD／FEA 分析；電氣功耗不等於實際熱耗散，顏色也不代表溫度場。'),
    section('功耗摘要',
      h('div', { class: 'btn-row' },
        button(s.viewSettings.displayMode === 'thermal' ? '離開熱源視圖' : '顯示熱源視圖', () => app.setView((v) => { v.displayMode = v.displayMode === 'thermal' ? 'transparent' : 'thermal'; })),
        selectField('模式', s.viewSettings.thermalMode, [['nominal', '名目功耗'], ['peak', '峰值功耗']], (v) => app.setView((x) => { x.thermalMode = v; }), { key: 'th-mode' })),
      t ? h('table', { class: 'kv' },
        h('tr', {}, h('th', {}, '已知名目功耗總和'), h('td', {}, h('b', {}, `${fmt(t.knownNominalSum)} W`), `（${t.rows.length - t.unknownNominal.length} 個元件）`)),
        h('tr', {}, h('th', {}, '已知峰值功耗總和'), h('td', {}, `${fmt(t.knownPeakSum)} W（${t.rows.length - t.unknownPeak.length} 個元件）`)),
        h('tr', {}, h('th', {}, '功耗未知'), h('td', {}, `${t.unknownNominal.length} 個元件（標示為未知，不視為 0 W）`))) : null),
    t ? section('功耗排行',
      h('table', { class: 'grid-table' }, h('tr', {}, h('th', {}, '#'), h('th', {}, '元件'), h('th', {}, '名目 W'), h('th', {}, '峰值 W'), h('th', {}, 'θsa／θcs')),
        ...t.rows.map((r, i) => h('tr', { class: `click ${app.selected === r.part.placementId ? 'sel' : ''}`, onclick: () => app.select(r.part.placementId, { focus: true }) },
          h('td', {}, r.nominal !== null ? i + 1 : ''), h('td', {}, r.part.def.name), h('td', {}, r.nominal ?? h('span', { class: 'unknown' }, '未知')), h('td', {}, r.peak ?? h('span', { class: 'unknown' }, '未知')),
          h('td', {}, `${r.part.def.heatsinkThetaSa ?? '-'} / ${r.part.def.heatsinkThetaCs ?? '-'}`))))) : null,
    section(`散熱器（已啟用 ${s.heatsinks.filter((x) => x.enabled).length} 個）`,
      h('p', { class: 'note' }, 'JSON 中的 heatsinkHeightMm 可能只是預設值，因此散熱器不會自動啟用。'),
      ...s.heatsinks.map((hs) => h('div', { class: `row ${app.selected === hs.id ? 'sel' : ''}` },
        checkField('', hs.enabled, (v) => app.commit((st) => { const o = st.heatsinks.find((x) => x.id === hs.id); if (o) o.enabled = v; })),
        h('span', { class: 'click grow', onclick: () => app.select(hs.id) }, hs.name), h('span', { class: 'muted' }, `${hs.length}x${hs.width}x${hs.totalHeight}`))),
      h('div', { class: 'btn-row' }, button(selPart ? `為 ${selPart.def.name} 新增散熱器` : '請先選取元件以新增散熱器', () => { if (!selPart) return; const n = defaultHeatsink(selPart); n.enabled = true; app.commit((st) => { st.heatsinks.push(n); }); app.select(n.id); }, { disabled: !selPart }))),
    section(`導熱墊（${s.thermalPads.length}）`,
      ...s.thermalPads.map((p) => { const r = app.drc.find((x) => x.ruleId === 'R13' && x.objectIds.includes(p.id)); return h('div', { class: `row click ${app.selected === p.id ? 'sel' : ''}`, onclick: () => app.select(p.id) }, h('span', { class: 'grow' }, p.name), h('span', { class: 'muted' }, `${p.thickness} mm`), r ? badge(r.status, r.status === 'PASS' ? 'pass' : r.status === 'FAIL' ? 'fail' : r.status === 'WARNING' ? 'warn' : 'nv') : null); }),
      h('div', { class: 'btn-row' }, button(selPart ? `在 ${selPart.def.name} 新增導熱墊` : '請先選取元件以新增導熱墊', () => { if (!selPart) return; const id = `pad-${Date.now().toString(36)}`; app.commit((st) => { st.thermalPads.push({ id, name: `導熱墊・${selPart.def.name}`, placementId: selPart.placementId, type: 'ic-enclosure', thickness: 1, compression: 0.25, locked: false }); }); app.select(id); }, { disabled: !selPart }))),
  );
}
