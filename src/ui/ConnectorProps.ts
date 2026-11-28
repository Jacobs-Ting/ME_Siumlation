import type { App } from '../app/App';
import type { PartInstance } from '../models/types';
import { badge, button, h, kv, numField, selectField } from './dom';
import { alignedCutoutValues, autoFace, barrelCoverage, computeBarrel, matingFor, type ConnectorMating, type SideFace } from '../engines/ConnectorEngine';
import { newCutout } from '../engines/CutoutEngine';
import { FACE_ZH } from './i18n';

/** Mating / protrusion settings for a threaded RF connector (SMA). */
export function connectorMatingSection(app: App, p: PartInstance): HTMLElement | null {
  const L = app.layout, A = app.assembly;
  if (!L || !A) return null;
  const m = matingFor(app.state, p.placementId);
  const b = computeBarrel(p, m, A.boards[0]?.rect ?? A.rect, L);
  const af = autoFace(p, A.boards[0]?.rect ?? A.rect);
  const M = (fn: (x: ConnectorMating) => void) => app.commit((s) => { const cur = { ...matingFor(s, p.placementId) }; fn(cur); s.connectorMating[p.placementId] = cur; });
  const cut = app.state.cutouts.find((c) => c.linkedPlacementId === p.placementId);
  const cov = cut ? barrelCoverage(cut, b, app.state.collisionRules.cutoutCoverTolerance) : -Infinity;
  const align = () => {
    const v = alignedCutoutValues(b);
    app.commit((s) => {
      let c = s.cutouts.find((x) => x.linkedPlacementId === p.placementId);
      if (c?.locked) return;
      if (!c) { c = newCutout(v.face, v.cu, v.cv); c.name = `開孔・${p.def.name}`; c.linkedPlacementId = p.placementId; c.tolerance = 0.2; s.cutouts.push(c); }
      Object.assign(c, v, { rotation: 0 });
    });
  };
  return h('div', { class: 'mating' },
    h('div', { class: 'mating-title' }, '螺紋接頭穿出外殼'),
    h('p', { class: 'note warn' }, '來源 JSON 只有封裝外形。螺紋外徑預設為 SMA 標準 1/4"-36（Ø6.35）、伸出長度與軸心高度皆為暫定值，請依 datasheet 修改。'),
    selectField('接頭朝向', m.face, [['auto', `自動（${af.source === 'rotation' ? `依旋轉 ${p.src.rotation}°` : '最近板邊'}：${FACE_ZH[af.face]}）`], ['front', '前面'], ['rear', '後面'], ['left', '左面'], ['right', '右面']] as ['auto' | SideFace, string][], (v) => M((x) => { x.face = v; }), { key: 'mate-face' }),
    numField('螺紋外徑', m.diameter, (v) => M((x) => { x.diameter = v; }), { unit: 'mm', min: 0.5, step: 0.05, key: 'mate-d' }),
    numField('伸出外殼長度', m.protrusion, (v) => M((x) => { x.protrusion = v; }), { unit: 'mm', min: 0, step: 0.5, key: 'mate-p', hint: '從外殼外表面量起' }),
    numField('軸心高度 Z', m.axisZ ?? b.z, (v) => M((x) => { x.axisZ = v; }), { unit: 'mm', step: 0.1, key: 'mate-z', hint: '預設為封裝外形的中心高度' }),
    m.axisZ !== null ? button('軸心高度改回自動', () => M((x) => { x.axisZ = null; }), { kind: 'ghost' }) : null,
    kv([
      ['接頭總長（封裝邊緣起）', `${b.length.toFixed(2)} mm`],
      ['穿過外殼內部距離', `${Math.abs(b.wall - b.from).toFixed(2)} mm`],
      ['開孔', cut ? (cov >= 0 ? badge(cut.status === 'draft' ? '已包覆（草稿）' : '已包覆', cut.status === 'draft' ? 'draft' : 'pass') : badge('未對齊／孔徑不足', 'fail')) : badge('尚無開孔', 'fail')],
    ]),
    h('div', { class: 'btn-row' }, button(cut ? '讓開孔對齊此接頭' : '建立對齊此接頭的開孔', align, { kind: 'primary', disabled: !!cut?.locked })));
}
