import type { App } from '../app/App';
import type { MEProjectState } from '../models/types';
import { clear, h } from './dom';
import { PATTERN_ZH, PAD_ZH } from './i18n';
import { FEATURE_LABEL } from '../engines/PanelFeatureEngine';
import { MODE_LABEL } from '../engines/TextEngine';
import { deleteObject, displayName, isLocked, toggleLock } from './objectOps';

const collapsed = new Set<string>(['grp-top', 'grp-ko', 'grp-screws', 'grp-sources']);

interface Leaf { id: string; label: string; meta?: string; mech?: boolean; dim?: boolean; selectId?: string }
interface Group { key: string; label: string; children: (Leaf | Group)[] }

const isGroup = (x: Leaf | Group): x is Group => 'children' in x;

function leafIds(g: Group): string[] { return g.children.flatMap((c) => (isGroup(c) ? leafIds(c) : [c.selectId ?? c.id])); }

export function renderExplorer(app: App, el: HTMLElement) {
  clear(el);
  el.append(h('div', { class: 'panel-title' }, '專案總覽'));
  if (!app.hasProject) { el.append(h('p', { class: 'muted pad' }, '尚未載入專案。')); return; }
  const s = app.state;
  const A = app.assembly;
  const parts = A?.parts ?? [];
  const name = (id: string, fallback: string) => displayName(s, id, fallback);
  const tree: Group = {
    key: 'root', label: s.project.name, children: [
      { key: 'grp-pcb', label: 'PCB 組件', children: [
        ...s.pcbAssemblies.map((a) => ({ id: a.id, label: name(a.id, a.name), meta: app.pcbs[a.sourceIndex] ? `${app.pcbs[a.sourceIndex].board.width}×${app.pcbs[a.sourceIndex].board.height}` : '' })),
        { key: 'grp-top', label: `正面元件（${parts.filter((p) => p.side === 'top').length}）`, children: parts.filter((p) => p.side === 'top').map((p) => ({ id: p.placementId, label: name(p.placementId, p.def.name), meta: `${p.height}h` })) },
        { key: 'grp-bot', label: `背面元件（${parts.filter((p) => p.side === 'bottom').length}）`, children: parts.filter((p) => p.side === 'bottom').map((p) => ({ id: p.placementId, label: name(p.placementId, p.def.name), meta: `${p.height}h` })) },
        { key: 'grp-holes', label: `固定孔（${app.pcbs.reduce((n, p) => n + p.holes.length, 0)}）`, children: app.pcbs.flatMap((p) => p.holes).map((hl, i) => ({ id: `hole:${hl.id}`, label: `固定孔 ${i + 1}`, meta: `${hl.screwSize} Ø${hl.holeDiameter}` })) },
        { key: 'grp-ko', label: `淨空區（${app.keepOuts.length}）`, children: app.keepOuts.map((k) => ({ id: k.id, label: k.name, meta: k.tentativeZ ? '暫定Z' : '', mech: k.origin === 'custom' })) },
      ] },
      { key: 'grp-mech', label: '機構件', children: [
        { key: 'grp-so', label: `PCB 螺絲柱（${s.standoffs.length}）`, children: s.standoffs.map((x) => ({ id: x.id, label: x.name, meta: `${x.screw}`, mech: true })) },
        { key: 'grp-boss', label: `外殼組裝柱（${s.screwBosses.length}）`, children: s.screwBosses.map((x) => ({ id: x.id, label: x.name, meta: x.screw, mech: true })) },
        { key: 'grp-screws', label: '螺絲', children: app.pcbs.flatMap((p) => p.holes).map((hl, i) => ({ id: `screw-${hl.id}`, label: `螺絲 ${i + 1}`, meta: hl.screwSize })) },
        { key: 'grp-ribs', label: '補強肋', children: s.standoffs.filter((x) => x.ribs).map((x) => ({ id: `rib-${x.id}`, selectId: x.id, label: `${x.name} 補強肋`, meta: `${x.ribCount}×` })) },
      ] },
      { key: 'grp-enc', label: `外殼（${s.enclosure.mode === 'auto' ? '自動' : '手動'}）`, children: [
        ...(app.build?.phone ? [
          { id: 'upper', label: '前蓋玻璃' },
          { key: 'grp-frame', label: `中框（${app.build.phone.segments.length} 段，天線段 ${app.build.phone.segments.filter((x) => x.antenna).length}）`, children: app.build.phone.segments.map((sg, i) => ({ id: `frame-${i}`, label: sg.antenna ? `天線段・${sg.length.toFixed(0)} mm` : `中框段 ${i + 1}`, meta: sg.antenna ? `${(75000 / Math.max(1, sg.length)).toFixed(0)} MHz λ/4` : '接地' })) },
          { id: 'lower', label: '背蓋', meta: '含螺絲柱' },
          ...(app.layout?.product?.fpc || app.layout?.product?.subFpc ? [{ key: 'grp-fpc', label: 'FPC', children: [
            ...(app.layout?.product?.subFpc ? [{ id: 'fpc-sub', label: '主板－小板 FPC', meta: `${app.layout.product.subFpc.length.toFixed(0)} mm` }] : []),
            ...(app.layout?.product?.fpc ? [{ id: 'fpc-battery', label: '電池 FPC', meta: `${app.layout.product.fpc.length.toFixed(0)} mm` }] : []),
            ...(app.layout?.product?.battery ? [{ id: 'battery', label: '電池', meta: '示意' }] : []),
          ] }] : []),
        ] : [
          { id: 'upper', label: '上蓋' },
          { id: 'lower', label: '下蓋', meta: '含螺絲柱' },
          { id: 'walls', selectId: 'upper', label: '側壁', meta: '屬於上下蓋' },
        ]),
        { key: 'grp-cut', label: `連接器開孔（${s.cutouts.length}）`, children: s.cutouts.map((c) => ({ id: c.id, label: c.name, meta: c.status === 'draft' ? '草稿' : '已確認', mech: true })) },
        { key: 'grp-pf', label: `狀態燈／開關按鈕（${s.panelFeatures.length}）`, children: s.panelFeatures.map((x) => ({ id: x.id, label: x.name, meta: FEATURE_LABEL[x.kind], mech: true })) },
        { key: 'grp-ant', label: `天線（選配）（${s.antennas.length}）`, children: s.antennas.map((x) => ({ id: x.id, label: x.name, meta: `${x.angle}°`, mech: true })) },
        { key: 'grp-txt', label: `外殼文字（${s.texts.length}）`, children: s.texts.map((x) => ({ id: x.id, label: x.text.split('\n')[0].slice(0, 18) || x.name, meta: MODE_LABEL[x.mode].slice(0, 2), mech: true })) },
        { key: 'grp-vent', label: `散熱孔（${s.ventilation.length}）`, children: s.ventilation.map((v) => ({ id: v.id, label: v.name, meta: PATTERN_ZH[v.pattern] ?? v.pattern, mech: true })) },
      ] },
      { key: 'grp-th', label: '散熱', children: [
        { key: 'grp-heat', label: '熱源', children: (app.thermal?.rows ?? []).filter((r) => r.nominal !== null || r.peak !== null).map((r) => ({ id: `heat-${r.part.placementId}`, selectId: r.part.placementId, label: r.part.def.name, meta: `${r.nominal ?? '?'} W` })) },
        { key: 'grp-hs', label: `散熱器（${s.heatsinks.filter((x) => x.enabled).length}/${s.heatsinks.length}）`, children: s.heatsinks.map((x) => ({ id: x.id, label: x.name, meta: x.enabled ? '啟用' : '停用', mech: true, dim: !x.enabled })) },
        { key: 'grp-pad', label: `導熱墊（${s.thermalPads.length}）`, children: s.thermalPads.map((x) => ({ id: x.id, label: x.name, meta: PAD_ZH[x.type] ?? x.type, mech: true })) },
      ] },
    ],
  };
  el.append(h('div', { class: 'tree' }, renderGroup(app, tree, 0)));
}

function renderGroup(app: App, g: Group, depth: number): HTMLElement {
  const s = app.state;
  const ids = leafIds(g);
  const allHidden = ids.length > 0 && ids.every((id) => s.overrides.hidden.includes(id));
  const open = !collapsed.has(g.key);
  const head = h('div', { class: 'tree-row group', style: `padding-left:${depth * 12 + 4}px` },
    h('span', { class: 'twisty', onclick: () => { collapsed.has(g.key) ? collapsed.delete(g.key) : collapsed.add(g.key); app.renderAll(); } }, open ? '▾' : '▸'),
    ids.length ? h('span', { class: `eye ${allHidden ? 'off' : ''}`, title: '顯示／隱藏群組', onclick: () => setHidden(app, ids, !allHidden) }, allHidden ? '◌' : '●') : h('span', { class: 'eye' }, ''),
    h('span', { class: 'tree-label', onclick: () => { collapsed.has(g.key) ? collapsed.delete(g.key) : collapsed.add(g.key); app.renderAll(); } }, g.label));
  const box = h('div', { class: 'tree-group' }, head);
  if (open) for (const c of g.children) box.append(isGroup(c) ? renderGroup(app, c, depth + 1) : renderLeaf(app, c, depth + 1));
  return box;
}

function renderLeaf(app: App, l: Leaf, depth: number): HTMLElement {
  const s = app.state;
  const target = l.selectId ?? l.id;
  const hidden = s.overrides.hidden.includes(target);
  const locked = isLocked(s, target);
  return h('div', { class: `tree-row ${app.selected === target ? 'selected' : ''} ${l.dim ? 'dim' : ''}`, style: `padding-left:${depth * 12 + 16}px`, onclick: () => app.select(target), ondblclick: () => { app.select(target, { focus: true }); } },
    h('span', { class: `eye ${hidden ? 'off' : ''}`, title: hidden ? '顯示' : '隱藏', onclick: (e: Event) => { e.stopPropagation(); setHidden(app, [target], !hidden); } }, hidden ? '◌' : '●'),
    h('span', { class: `lock ${locked ? 'on' : ''}`, title: locked ? '已鎖定，點選以解鎖' : '未鎖定，點選以鎖定', onclick: (e: Event) => { e.stopPropagation(); toggleLock(app, target); } }, locked ? '🔒' : '🔓'),
    h('span', { class: 'tree-label', title: '點選：選取・雙擊：移至該物件' }, l.label),
    l.meta ? h('span', { class: 'tree-meta' }, l.meta) : null,
    h('span', { class: 'row-actions' },
      h('button', { class: 'mini', title: '重新命名', onclick: (e: Event) => { e.stopPropagation(); rename(app, target, l.label); } }, '✎'),
      l.mech ? h('button', { class: 'mini danger', title: '刪除', disabled: locked, onclick: (e: Event) => { e.stopPropagation(); deleteObject(app, target); } }, '✕') : null));
}

function setHidden(app: App, ids: string[], hide: boolean) {
  app.commit((s: MEProjectState) => {
    const set = new Set(s.overrides.hidden);
    for (const id of ids) hide ? set.add(id) : set.delete(id);
    s.overrides.hidden = [...set];
  }, { rebuild: 'none', history: false });
}

function rename(app: App, id: string, current: string) {
  const n = prompt('重新命名', current);
  if (n === null) return;
  const v = n.trim().slice(0, 120);
  app.commit((s) => {
    for (const coll of [s.standoffs, s.screwBosses, s.cutouts, s.ventilation, s.panelFeatures, s.texts, s.antennas, s.heatsinks, s.thermalPads, s.keepOutZones.custom, s.pcbAssemblies] as { id: string; name: string }[][]) {
      const o = coll.find((x) => x.id === id);
      if (o) { o.name = v || o.name; return; }
    }
    if (v) s.overrides.aliases[id] = v; else delete s.overrides.aliases[id];
  }, { rebuild: 'mech' });
}
