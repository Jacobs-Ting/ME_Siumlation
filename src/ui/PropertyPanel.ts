import type { App } from '../app/App';
import { clear, h } from './dom';
import { renderSelection } from './SelectionProps';
import { pcbTab, enclosureTab } from './TabsA';
import { standoffTab, cutoutTab, thermalTab } from './TabsB';
import { drcTab } from './TabDrc';
import { exportTab } from './TabExport';

export function renderRightPanel(app: App, el: HTMLElement) {
  clear(el);
  if (!app.hasProject) { el.append(h('div', { class: 'panel-title' }, '屬性'), h('p', { class: 'muted pad' }, '請先匯入 Placement JSON。')); return; }
  const sel = renderSelection(app);
  if (sel) el.append(h('div', { class: 'panel-title' }, '屬性'), sel);
  const titles = { pcb: 'PCB', enclosure: '外殼', standoff: '螺絲柱與組裝柱', cutout: '開孔與散熱孔', thermal: '散熱', drc: '機構干涉檢查（DRC）', export: '匯出' } as const;
  el.append(h('div', { class: 'panel-title' }, titles[app.tab]));
  const body = { pcb: pcbTab, enclosure: enclosureTab, standoff: standoffTab, cutout: cutoutTab, thermal: thermalTab, drc: drcTab, export: exportTab }[app.tab](app);
  el.append(body);
}
