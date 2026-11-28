import type { App } from '../app/App';
import type { Face, PanelFeature, PanelFeatureKind } from '../models/types';
import { badge, button, checkField, h, kv, numField, selectField, textField } from './dom';
import { FEATURE_LABEL, LED_COLORS, defaultFacePosition, isRound, placementIssues } from '../engines/PanelFeatureEngine';
import { faceFrame } from '../engines/CutoutEngine';
import { FACE_OPTS } from './SelectionProps2';
import type { Head } from './SelectionProps';

const BUTTON_COLORS: [string, string][] = [['#2b2f36', '黑'], ['#8d939b', '灰'], ['#e9e9e4', '白'], ['#c0392b', '紅'], ['#2e8b57', '綠'], ['#2f6db5', '藍'], ['#c9ccd1', '金屬銀']];
let step = 1;

export function featureProps(app: App, f: PanelFeature, head: Head, locked: boolean): HTMLElement {
  const U = (fn: (o: PanelFeature) => void) => app.commit((s) => { const o = s.panelFeatures.find((x) => x.id === f.id); if (o) fn(o); });
  const L = app.layout;
  const e = app.state.enclosure;
  const ax = f.face === 'top' || f.face === 'bottom' ? ['X', 'Y'] : f.face === 'left' || f.face === 'right' ? ['Y', 'Z'] : ['X', 'Z'];
  const issues = L ? placementIssues(f, app.state.panelFeatures, app.state.cutouts, L, e.wall, e.upperT, e.lowerT) : [];
  const inner = app.drc.filter((r) => r.ruleId === 'R17' && r.status !== 'PASS' && r.objectIds.includes(f.id));
  const nudge = (du: number, dv: number) => () => U((o) => { o.cu = Math.round((o.cu + du * step) * 100) / 100; o.cv = Math.round((o.cv + dv * step) * 100) / 100; });
  const palette = f.kind === 'led' ? LED_COLORS : BUTTON_COLORS;
  const round = isRound(f);
  return h('div', { class: 'selection' }, head(f.name, `${FEATURE_LABEL[f.kind]}（面板元件）`),
    h('p', { class: 'note' }, '可在 3D 中直接拖曳（按住 Shift 以 1 mm 吸附），或用下方按鈕微調位置。'),
    textField('名稱', f.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
    selectField('類型', f.kind, (Object.keys(FEATURE_LABEL) as PanelFeatureKind[]).map((k) => [k, FEATURE_LABEL[k]] as [PanelFeatureKind, string]), (v) => U((o) => { o.kind = v; if (v === 'led') { o.size = 3; o.height = 3; o.protrusion = 0.6; o.depth = 5; o.clearance = 0.1; o.lit = true; if (!LED_COLORS.some(([c]) => c === o.color)) o.color = '#30d158'; } else if (v === 'rocker') { o.size = 13; o.height = 9; o.protrusion = 3; o.depth = 12; o.clearance = 0.2; } else { o.size = 8; o.height = 8; o.protrusion = 1.5; o.depth = 7; o.clearance = 0.3; } }), { disabled: locked }),
    selectField('所在面', f.face, FACE_OPTS, (v: Face) => U((o) => {
      o.face = v;
      if (L) [o.cu, o.cv] = defaultFacePosition(v, L, e.wall, e.upperT, e.lowerT);
    }), { disabled: locked }),
    numField(`位置 ${ax[0]}`, f.cu, (v) => U((o) => { o.cu = v; }), { unit: 'mm', step: 0.1, disabled: locked }),
    numField(`位置 ${ax[1]}`, f.cv, (v) => U((o) => { o.cv = v; }), { unit: 'mm', step: 0.1, disabled: locked }),
    h('div', { class: 'nudge' },
      h('div', { class: 'nudge-pad' },
        h('span', {}), button('▲', nudge(0, 1), { disabled: locked, title: `${ax[1]} +` }), h('span', {}),
        button('◀', nudge(-1, 0), { disabled: locked, title: `${ax[0]} −` }), h('span', { class: 'nudge-c' }, `${step} mm`), button('▶', nudge(1, 0), { disabled: locked, title: `${ax[0]} +` }),
        h('span', {}), button('▼', nudge(0, -1), { disabled: locked, title: `${ax[1]} −` }), h('span', {})),
      h('div', { class: 'nudge-side' },
        selectField('微調步距', String(step) as '0.1' | '0.5' | '1' | '5', [['0.1', '0.1 mm'], ['0.5', '0.5 mm'], ['1', '1 mm'], ['5', '5 mm']], (v) => { step = Number(v); app.renderAll(); }, { key: 'nudge-step' }),
        button('水平置中', () => { if (!L) return; const fr = faceFrame(f.face, L, e.wall, e.upperT, e.lowerT); U((o) => { o.cu = Math.round(((fr.uRange[0] + fr.uRange[1]) / 2) * 100) / 100; }); }, { kind: 'ghost', disabled: locked }),
        button('旋轉 90°', () => U((o) => { o.rotation = (o.rotation + 90) % 360; }), { kind: 'ghost', disabled: locked || round }))),
    round ? numField('直徑', f.size, (v) => U((o) => { o.size = v; }), { unit: 'mm', min: 0.5, step: 0.1, disabled: locked })
      : h('div', {}, numField('寬度', f.size, (v) => U((o) => { o.size = v; }), { unit: 'mm', min: 0.5, step: 0.1, disabled: locked }), numField('高度', f.height, (v) => U((o) => { o.height = v; }), { unit: 'mm', min: 0.5, step: 0.1, disabled: locked })),
    numField('開孔間隙（單邊）', f.clearance, (v) => U((o) => { o.clearance = v; }), { unit: 'mm', min: 0, step: 0.05, disabled: locked }),
    numField('凸出面板高度', f.protrusion, (v) => U((o) => { o.protrusion = v; }), { unit: 'mm', min: 0, step: 0.1, disabled: locked }),
    numField('背後本體深度', f.depth, (v) => U((o) => { o.depth = v; }), { unit: 'mm', min: 0, step: 0.5, disabled: locked, hint: '開關本體／導光柱伸入外殼內的深度，用於干涉檢查' }),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, f.kind === 'led' ? '燈色' : '按鍵顏色'),
      h('span', { class: 'swatches' }, ...palette.map(([c, n]) => h('button', { class: `sw ${f.color.toLowerCase() === c ? 'on' : ''}`, title: n, style: `background:${c}`, disabled: locked, onclick: () => U((o) => { o.color = c; }) })),
        h('input', { type: 'color', value: f.color, disabled: locked, onchange: (ev: Event) => U((o) => { o.color = (ev.target as HTMLInputElement).value; }) }))),
    f.kind === 'led' ? checkField('顯示為點亮狀態', f.lit, (v) => U((o) => { o.lit = v; }), { disabled: locked }) : null,
    textField('標示文字（如 POWER、LINK）', f.label, (v) => U((o) => { o.label = v.slice(0, 40); }), { disabled: locked }),
    kv([
      ['開孔尺寸', round ? `Ø${(f.size + 2 * f.clearance).toFixed(2)} mm` : `${(f.size + 2 * f.clearance).toFixed(2)} × ${(f.height + 2 * f.clearance).toFixed(2)} mm`],
      ['面板位置', issues.length ? h('span', {}, ...issues.map((i) => h('div', {}, badge('WARNING', 'warn'), ' ', i.message))) : badge('PASS', 'pass')],
      ['背後本體干涉', inner.length ? h('span', {}, ...inner.map((r) => h('div', {}, badge(r.status, r.status === 'FAIL' ? 'fail' : 'warn'), ` 與 ${r.objB}（${r.actual} mm）`))) : badge('PASS', 'pass')],
    ]));
}
