import type { App } from '../app/App';
import type { EnclosureText, Face, TextFont, TextMode } from '../models/types';
import { badge, button, checkField, h, kv, numField, selectField, textField } from './dom';
import { FONT_LABEL, MODE_LABEL, hasTextRasterizer, textHalf } from '../engines/TextEngine';
import { defaultFacePosition } from '../engines/PanelFeatureEngine';
import { faceFrame } from '../engines/CutoutEngine';
import { FACE_OPTS } from './SelectionProps2';
import type { Head } from './SelectionProps';

const PRINT_COLORS: [string, string][] = [['#ffffff', '白'], ['#111111', '黑'], ['#8d939b', '灰'], ['#c9a227', '金'], ['#c0392b', '紅'], ['#2f6db5', '藍']];
let step = 1;

export function textProps(app: App, t: EnclosureText, head: Head, locked: boolean): HTMLElement {
  const U = (fn: (o: EnclosureText) => void) => app.commit((s) => { const o = s.texts.find((x) => x.id === t.id); if (o) fn(o); });
  const L = app.layout;
  const e = app.state.enclosure;
  const ax = t.face === 'top' || t.face === 'bottom' ? ['X', 'Y'] : t.face === 'left' || t.face === 'right' ? ['Y', 'Z'] : ['X', 'Z'];
  const fr = L ? faceFrame(t.face, L, e.wall, e.upperT, e.lowerT) : null;
  const drc = app.drc.filter((r) => r.ruleId === 'R19' && r.objectIds.includes(t.id) && r.status !== 'PASS');
  const half = textHalf(t);
  const nudge = (du: number, dv: number) => () => U((o) => { o.cu = Math.round((o.cu + du * step) * 100) / 100; o.cv = Math.round((o.cv + dv * step) * 100) / 100; });
  const cls = (s: string) => s === 'FAIL' ? 'fail' : s === 'NOT VERIFIED' ? 'info' : 'warn';
  return h('div', { class: 'selection' }, head(t.name, `外殼文字・${MODE_LABEL[t.mode]}`),
    h('p', { class: 'note' }, '可在 3D 中直接拖曳（按住 Shift 以 1 mm 吸附）。按 Enter 換行可輸入多行文字。'),
    textField('文字內容', t.text, (v) => U((o) => { o.text = v.slice(0, 200); }), { disabled: locked, multiline: true, key: 'txt-body' }),
    textField('名稱', t.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
    selectField('加工方式', t.mode, (Object.keys(MODE_LABEL) as TextMode[]).map((k) => [k, MODE_LABEL[k]] as [TextMode, string]), (v) => U((o) => { o.mode = v; if (v === 'emboss' && o.depth < 0.3) o.depth = 0.6; }), { disabled: locked }),
    t.mode !== 'print' ? numField(t.mode === 'engrave' ? '雕刻深度' : '凸出高度', t.depth, (v) => U((o) => { o.depth = v; }), { unit: 'mm', min: 0.05, max: 10, step: 0.05, disabled: locked, hint: t.mode === 'engrave' && fr ? `此面壁厚 ${fr.thickness} mm；建議 0.3–0.6 mm` : '建議 0.4–1.0 mm' }) : null,
    selectField('字型', t.font, (Object.keys(FONT_LABEL) as TextFont[]).map((k) => [k, FONT_LABEL[k]] as [TextFont, string]), (v) => U((o) => { o.font = v; }), { disabled: locked }),
    checkField('粗體', t.bold, (v) => U((o) => { o.bold = v; }), { disabled: locked }),
    numField('字級（字高）', t.size, (v) => U((o) => { o.size = v; }), { unit: 'mm', min: 0.5, max: 80, step: 0.5, disabled: locked }),
    numField('旋轉', t.rotation, (v) => U((o) => { o.rotation = ((v % 360) + 360) % 360; }), { unit: '°', step: 15, disabled: locked }),
    selectField('所在面', t.face, FACE_OPTS, (v: Face) => U((o) => { o.face = v; if (L) [o.cu, o.cv] = defaultFacePosition(v, L, e.wall, e.upperT, e.lowerT); }), { disabled: locked }),
    numField(`位置 ${ax[0]}`, t.cu, (v) => U((o) => { o.cu = v; }), { unit: 'mm', step: 0.1, disabled: locked }),
    numField(`位置 ${ax[1]}`, t.cv, (v) => U((o) => { o.cv = v; }), { unit: 'mm', step: 0.1, disabled: locked }),
    h('div', { class: 'nudge' },
      h('div', { class: 'nudge-pad' },
        h('span', {}), button('▲', nudge(0, 1), { disabled: locked }), h('span', {}),
        button('◀', nudge(-1, 0), { disabled: locked }), h('span', { class: 'nudge-c' }, `${step} mm`), button('▶', nudge(1, 0), { disabled: locked }),
        h('span', {}), button('▼', nudge(0, -1), { disabled: locked }), h('span', {})),
      h('div', { class: 'nudge-side' },
        selectField('微調步距', String(step) as '0.1' | '0.5' | '1' | '5', [['0.1', '0.1 mm'], ['0.5', '0.5 mm'], ['1', '1 mm'], ['5', '5 mm']], (v) => { step = Number(v); app.renderAll(); }, { key: 'txt-step' }),
        button('水平置中', () => { if (fr) U((o) => { o.cu = Math.round(((fr.uRange[0] + fr.uRange[1]) / 2) * 100) / 100; }); }, { kind: 'ghost', disabled: locked }),
        button('垂直置中', () => { if (fr) U((o) => { o.cv = Math.round(((fr.vRange[0] + fr.vRange[1]) / 2) * 100) / 100; }); }, { kind: 'ghost', disabled: locked }),
        button('旋轉 90°', () => U((o) => { o.rotation = (o.rotation + 90) % 360; }), { kind: 'ghost', disabled: locked }))),
    t.mode === 'print' ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, '印刷顏色'),
      h('span', { class: 'swatches' }, ...PRINT_COLORS.map(([c, n]) => h('button', { class: `sw ${t.color.toLowerCase() === c ? 'on' : ''}`, title: n, style: `background:${c}`, disabled: locked, onclick: () => U((o) => { o.color = c; }) })),
        h('input', { type: 'color', value: t.color, disabled: locked, onchange: (ev: Event) => U((o) => { o.color = (ev.target as HTMLInputElement).value; }) }))) : null,
    kv([
      ['文字外框', half ? `${(2 * half[0]).toFixed(1)} × ${(2 * half[1]).toFixed(1)} mm` : hasTextRasterizer() ? '—' : '無字型繪製功能'],
      ['STL 匯出', t.mode === 'print' ? '不含（僅外觀；印刷／雷雕屬後加工）' : `含（真實 CSG ${t.mode === 'engrave' ? '布林相減' : '布林聯集'}）`],
      ['DRC', drc.length ? h('span', {}, ...drc.map((r) => h('div', {}, badge(r.status, cls(r.status)), ' ', r.type))) : badge('PASS', 'pass')],
    ]),
    h('p', { class: 'note' }, '字形使用你電腦上已安裝的字型繪製後描出輪廓（約 0.1 mm 精度），換一台電腦字型可能不同。凹刻／凸字建議字級 ≥ 3 mm、筆畫 ≥ 0.5 mm 才能清楚列印。'));
}
