import type { App } from '../app/App';
import type { Antenna, AntennaPlug, PartInstance } from '../models/types';
import { badge, button, checkField, h, kv, numField, selectField, textField } from './dom';
import { ANTENNA_COLORS, ANTENNA_PRESETS, antennaTotalLength, newAntenna } from '../engines/AntennaEngine';
import type { Head } from './SelectionProps';

const SWIVELS: [number, string][] = [[0, '向上'], [90, '側向 A'], [180, '向下'], [270, '側向 B']];

export function addAntenna(app: App, p: PartInstance) {
  const a = newAntenna(p, app.state.antennas.length + 1);
  app.commit((s) => { s.antennas.push(a); });
  app.select(a.id, { focus: true });
}

/** Small block inside the SMA connector properties. */
export function antennaOnConnector(app: App, p: PartInstance): HTMLElement {
  const list = app.state.antennas.filter((a) => a.placementId === p.placementId);
  return h('div', { class: 'mating' },
    h('div', { class: 'mating-title' }, '天線（選配）'),
    list.length ? h('div', {}, ...list.map((a) => h('div', { class: 'btn-row' }, h('span', {}, `${a.name}・${a.angle}°`), button('選取', () => app.select(a.id, { focus: true }), { kind: 'ghost' }))))
      : h('div', { class: 'btn-row' }, button('＋ 加裝可折式天線', () => addAntenna(app, p), { kind: 'primary' })),
    h('p', { class: 'note' }, '外購件示意：只畫出來並做干涉檢查（含 0–90° 折疊範圍），不匯出 STL、不計入外形尺寸。'));
}

export function antennaProps(app: App, a: Antenna, head: Head, locked: boolean): HTMLElement {
  const U = (fn: (o: Antenna) => void) => app.commit((s) => { const o = s.antennas.find((x) => x.id === a.id); if (o) fn(o); });
  const dim = (fn: (o: Antenna) => void) => U((o) => { fn(o); o.preset = 'custom'; });
  const part = app.assembly?.parts.find((p) => p.placementId === a.placementId);
  const drc = app.drc.filter((r) => r.ruleId === 'R20' && r.objectIds.includes(a.id));
  const cls = (s: string) => s === 'FAIL' ? 'fail' : s === 'PASS' ? 'pass' : s === 'NOT VERIFIED' ? 'info' : 'warn';
  return h('div', { class: 'selection' }, head(a.name, '可折式天線（選配外購件）'),
    h('p', { class: 'note warn' }, '尺寸為常見規格的典型值，不是特定廠牌 datasheet；請依實際採購的天線修改。'),
    textField('名稱', a.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
    kv([['鎖付接頭', part ? part.def.name : badge('找不到接頭', 'fail')], ['總長（螺帽起算）', `約 ${antennaTotalLength(a).toFixed(1)} mm`]]),
    selectField('規格預設', a.preset, [...ANTENNA_PRESETS.map((p) => [p.key, p.label] as [string, string]), ['custom', '自訂']], (v) => U((o) => { const p = ANTENNA_PRESETS.find((x) => x.key === v); o.preset = v; if (p) Object.assign(o, p.v); }), { disabled: locked }),
    selectField('天線接頭', a.plug, [['sma', 'SMA 公頭'], ['rp-sma', 'RP-SMA（反極性）']] as [AntennaPlug, string][], (v) => U((o) => { o.plug = v; }), { disabled: locked }),
    h('div', { class: 'mating-title' }, '折疊'),
    numField('折疊角度', a.angle, (v) => U((o) => { o.angle = Math.min(90, Math.max(0, v)); }), { unit: '°', min: 0, max: 90, step: 5, disabled: locked, hint: '0° = 沿接頭直出，90° = 完全折起' }),
    h('div', { class: 'btn-row' }, ...[0, 45, 90].map((ang) => button(`${ang}°`, () => U((o) => { o.angle = ang; }), { kind: a.angle === ang ? 'primary' : 'ghost', disabled: locked }))),
    numField('折疊方向', a.swivel, (v) => U((o) => { o.swivel = ((v % 360) + 360) % 360; }), { unit: '°', step: 15, disabled: locked, hint: '繞接頭軸旋轉：0° 向上折、180° 向下折' }),
    h('div', { class: 'btn-row' }, ...SWIVELS.map(([v, n]) => button(n, () => U((o) => { o.swivel = v; }), { kind: a.swivel === v ? 'primary' : 'ghost', disabled: locked }))),
    checkField('顯示折疊範圍（0／45／90° 與尖端軌跡）', a.showSweep, (v) => U((o) => { o.showSweep = v; })),
    h('div', { class: 'mating-title' }, '尺寸（可調）'),
    numField('天線本體長度', a.bodyLength, (v) => dim((o) => { o.bodyLength = v; }), { unit: 'mm', min: 5, step: 1, disabled: locked, hint: '關節中心到尖端' }),
    numField('本體根部直徑', a.bodyD, (v) => dim((o) => { o.bodyD = v; }), { unit: 'mm', min: 2, step: 0.5, disabled: locked }),
    numField('本體尖端直徑', a.tipD, (v) => dim((o) => { o.tipD = v; }), { unit: 'mm', min: 1, step: 0.5, disabled: locked }),
    numField('螺帽外徑', a.nutD, (v) => dim((o) => { o.nutD = v; }), { unit: 'mm', min: 2, step: 0.1, disabled: locked }),
    numField('螺帽長度', a.nutL, (v) => dim((o) => { o.nutL = v; o.hingeOffset = Math.max(o.hingeOffset, v); }), { unit: 'mm', min: 1, step: 0.5, disabled: locked }),
    numField('螺帽起點到關節中心', a.hingeOffset, (v) => dim((o) => { o.hingeOffset = Math.max(v, o.nutL); }), { unit: 'mm', min: 1, step: 0.5, disabled: locked }),
    numField('關節直徑', a.hingeD, (v) => dim((o) => { o.hingeD = v; }), { unit: 'mm', min: 2, step: 0.5, disabled: locked }),
    numField('螺紋旋入長度', a.engage, (v) => dim((o) => { o.engage = v; }), { unit: 'mm', min: 0, step: 0.5, disabled: locked, hint: '天線螺帽套進板端 SMA 螺紋的長度' }),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, '顏色'),
      h('span', { class: 'swatches' }, ...ANTENNA_COLORS.map(([c, n]) => h('button', { class: `sw ${a.color.toLowerCase() === c ? 'on' : ''}`, title: n, style: `background:${c}`, disabled: locked, onclick: () => U((o) => { o.color = c; }) })),
        h('input', { type: 'color', value: a.color, disabled: locked, onchange: (ev: Event) => U((o) => { o.color = (ev.target as HTMLInputElement).value; }) }))),
    h('div', { class: 'mating-title' }, '干涉檢查（R20）'),
    drc.length ? h('div', {}, ...drc.map((r) => h('div', { class: 'note' }, badge(r.status, cls(r.status)), ' ', r.type))) : h('p', { class: 'muted' }, '—'),
    h('p', { class: 'note' }, '檢查對象：外殼、桌面（外殼底面）、其他接頭與面板螺帽、狀態燈／按鈕、其他天線；目前角度與 0–90° 折疊範圍（每 5°）都會檢查。'));
}
