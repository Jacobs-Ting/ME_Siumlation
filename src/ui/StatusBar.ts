import type { App } from '../app/App';
import { clear, h } from './dom';
import { fmt } from '../core/UnitManager';
import { CATEGORY_LABEL } from '../libraries/MaterialLibrary';

export function renderStatus(app: App) {
  const el = app.els.status;
  clear(el);
  const L = app.layout;
  const c = app.drcCounts();
  const p = app.hoverPoint;
  const sel = app.selected ? app.content.entries.get(app.selected) : null;
  const items: (HTMLElement | null)[] = [
    h('span', { class: 'st' }, p ? `X ${fmt(p.x)}  Y ${fmt(p.y)}  Z ${fmt(p.z - (app.hover === 'upper' ? app.state.viewSettings.explode : 0))} mm` : 'X —  Y —  Z —'),
    h('span', { class: 'st' }, L ? `外殼 ${fmt(L.length)} × ${fmt(L.width)} × ${fmt(L.height)} mm（${app.state.enclosure.mode === 'auto' ? '自動' : '手動'}・${CATEGORY_LABEL[app.state.enclosure.materialCategory]}）` : '尚無外殼'),
    h('span', { class: 'st' }, app.hasProject ? h('span', {}, 'DRC ', h('b', { class: c.FAIL ? 'c-fail' : 'c-pass' }, `${c.FAIL} FAIL`), ' · ', h('b', { class: c.WARNING ? 'c-warn' : '' }, `${c.WARNING} WARN`), ' · ', h('b', { class: 'c-nv' }, `${c['NOT VERIFIED']} NOT VERIFIED`), ' · ', `${c.PASS} PASS`) : ''),
    sel ? h('span', { class: 'st' }, `已選取：${sel.label}`) : null,
    app.hasProject && !app.state.coordinateConvention.confirmed ? h('span', { class: 'st warn' }, '⚠ 座標慣例尚未確認') : null,
    app.build ? h('span', { class: 'st muted' }, `CSG ${app.build.ms.toFixed(0)} ms`) : null,
    h('span', { class: 'st grow' }, app.statusMsg),
    h('span', { class: 'st muted' }, '單位：mm・全部於本機處理'),
  ];
  for (const i of items) if (i) el.append(i);
}
