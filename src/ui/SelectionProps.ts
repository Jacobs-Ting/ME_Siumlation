import type { App } from '../app/App';
import type { FixingMethod, ScrewBoss, ScrewSize, Standoff } from '../models/types';
import { badge, button, checkField, h, kv, numField, selectField, textField } from './dom';
import { deleteObject, findMech, isLocked, toggleLock } from './objectOps';
import { SCREW_SIZES, FIXING_LABELS, holeForFixing } from '../libraries/ScrewLibrary';
import { fmt } from '../core/UnitManager';
import { defaultHeatsink } from '../engines/HeatsinkEngine';
import { standoffZ } from '../engines/StandoffEngine';
import { externalConfidence } from '../libraries/ConnectorLibrary';
import { otherProps } from './SelectionProps2';
import { SIDE_ZH } from './i18n';
import { hasThreadedBarrel } from '../engines/ConnectorEngine';
import { antennaOnConnector } from './AntennaProps';
import { connectorMatingSection } from './ConnectorProps';

export const SCREW_OPTS = SCREW_SIZES.map((s) => [s, s] as [ScrewSize, string]);
export const FIX_OPTS = (Object.keys(FIXING_LABELS) as FixingMethod[]).map((f) => [f, FIXING_LABELS[f]] as [FixingMethod, string]);

export function upd<T extends { id: string }>(app: App, coll: (s: App['state']) => T[], id: string, fn: (o: T) => void) {
  app.commit((s) => { const o = coll(s).find((x) => x.id === id); if (o) fn(o); });
}

export type Head = (title: string, kind: string) => HTMLElement;

export function renderSelection(app: App): HTMLElement | null {
  const id = app.selected;
  if (!id) return null;
  const s = app.state;
  const locked = isLocked(s, id);
  const head: Head = (title, kind) => h('div', { class: 'sel-head' },
    h('div', {}, h('div', { class: 'sel-kind' }, kind), h('div', { class: 'sel-title' }, title)),
    h('div', { class: 'sel-actions' },
      h('button', { class: 'mini', title: locked ? '解鎖' : '鎖定', onclick: () => toggleLock(app, id) }, locked ? '\u{1F512}' : '\u{1F513}'),
      h('button', { class: 'mini', title: '移至此物件', onclick: () => app.focusIds([id]) }, '⌖'),
      findMech(s, id) ? h('button', { class: 'mini danger', title: '刪除', disabled: locked, onclick: () => deleteObject(app, id) }, '✕') : null,
      h('button', { class: 'mini', title: '取消選取', onclick: () => app.select(null) }, '×')));

  const part = app.assembly?.parts.find((p) => p.placementId === id);
  if (part) {
    const d = part.def;
    const hs = s.heatsinks.find((x) => x.placementId === id);
    return h('div', { class: 'selection' }, head(s.overrides.aliases[id] ?? d.name, '電子元件（匯入）'),
      h('p', { class: 'note' }, badge('來源已鎖定', 'lock'), ' 位置與尺寸來自 Placement JSON，本程式不會修改或自動移動。'),
      kv([
        ['Placement ID', h('code', {}, part.placementId)], ['元件 ID', h('code', {}, part.componentId)],
        ['類型／分類', `${d.type || '-'} / ${d.category || '-'}`], ['製造商／料號', `${d.vendor || '-'} / ${d.partNumber || '-'}`],
        ['封裝', `${d.icPackage || '-'}（${part.pkg} 簡化模型）${d.icPinCount ? `／${d.icPinCount} 腳` : ''}`],
        ['來源 x／y', `${part.src.x} / ${part.src.y}`], ['旋轉／面別', `${part.src.rotation}°／${SIDE_ZH(part.side)}`],
        ['本體 長×寬×高', `${part.bodyL} x ${part.bodyW} x ${part.height} mm`],
        ['世界座標中心', `(${fmt(part.cx)}, ${fmt(part.cy)}) mm`], ['旋轉後包絡', `X ${fmt(part.aabb.minX)}..${fmt(part.aabb.maxX)}, Y ${fmt(part.aabb.minY)}..${fmt(part.aabb.maxY)}`],
        ['Z 範圍', `${fmt(part.z0)} .. ${fmt(part.z1)} mm`],
        ['名目／峰值功耗', `${d.powerW ?? '未知'}／${d.powerMaxW ?? '未知'} W`],
        ['淨空（同面／對側／邊界）', `${d.keepOutSame ?? '-'} / ${d.keepOutOpposite ?? '-'} / ${d.keepOutMargin ?? '-'}`],
        ['JSON heatsinkHeightMm', d.heatsinkHeightMm !== null ? `${d.heatsinkHeightMm} mm（僅為參數，不代表已安裝散熱器）` : '-'],
        ['連接器角色', part.connector ? `${part.connector}／${({ external: '外部', uncertain: '不確定', internal: '內部' } as const)[externalConfidence(part)]}` : '-'],
      ]),
      hasThreadedBarrel(part) ? connectorMatingSection(app, part) : null,
      hasThreadedBarrel(part) ? antennaOnConnector(app, part) : null,
      part.warnings.length ? h('ul', { class: 'warn-list' }, ...part.warnings.map((w) => h('li', {}, w))) : null,
      h('div', { class: 'btn-row' },
        hs ? button(hs.enabled ? '編輯散熱器' : '啟用散熱器', () => { if (!hs.enabled) upd(app, (x) => x.heatsinks, hs.id, (o) => { o.enabled = true; }); app.select(hs.id); })
          : button('新增散熱器', () => { const n = defaultHeatsink(part); n.enabled = true; app.commit((st) => { st.heatsinks.push(n); }); app.select(n.id); }),
        button('新增導熱墊', () => { const id2 = `pad-${Date.now().toString(36)}`; app.commit((st) => { st.thermalPads.push({ id: id2, name: `導熱墊・${d.name}`, placementId: id, type: 'ic-enclosure', thickness: 1, compression: 0.25, locked: false }); }); app.select(id2); }, { kind: 'ghost' })),
    );
  }

  const so = s.standoffs.find((x) => x.id === id);
  if (so) {
    const L = app.layout;
    const z = L ? standoffZ(so, L) : null;
    const U = (fn: (o: Standoff) => void) => upd(app, (x) => x.standoffs, so.id, fn);
    return h('div', { class: 'selection' }, head(so.name, so.holeId ? 'PCB 螺絲柱（來自 PCB 固定孔）' : 'PCB 螺絲柱（使用者新增）'),
      textField('名稱', so.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
      numField('X', so.x, (v) => U((o) => { o.x = v; }), { unit: 'mm', disabled: locked || !!so.holeId, hint: so.holeId ? '已對齊 PCB 固定孔中心' : '' }),
      numField('Y', so.y, (v) => U((o) => { o.y = v; }), { unit: 'mm', disabled: locked || !!so.holeId }),
      selectField('高度模式', so.heightMode, [['auto', '自動（底板到 PCB 底面）'], ['manual', '手動']], (v) => U((o) => { o.heightMode = v; if (v === 'manual' && z) o.height = z.height; }), { disabled: locked }),
      numField('高度', z?.height ?? so.height, (v) => U((o) => { o.heightMode = 'manual'; o.height = v; }), { unit: 'mm', min: 0.5, disabled: locked || so.heightMode === 'auto' }),
      numField('外徑', so.od, (v) => U((o) => { o.od = v; }), { unit: 'mm', min: 1, disabled: locked }),
      selectField('螺絲規格', so.screw, SCREW_OPTS, (v) => U((o) => { o.screw = v; }), { disabled: locked }),
      selectField('固定方式', so.fixing, FIX_OPTS, (v) => U((o) => { o.fixing = v; }), { disabled: locked }),
      numField('內徑', so.holeD ?? holeForFixing(so.screw, so.fixing), (v) => U((o) => { o.holeD = v; }), { unit: 'mm', min: 0.5, disabled: locked, hint: '預設取自螺絲資料庫（典型值）' }),
      so.holeD !== null ? button('改用資料庫孔徑', () => U((o) => { o.holeD = null; }), { kind: 'ghost' }) : null,
      numField('螺絲咬合深度', so.engagement, (v) => U((o) => { o.engagement = v; }), { unit: 'mm', min: 0.5, disabled: locked || so.fixing === 'through' || so.fixing === 'nut' }),
      checkField('補強肋', so.ribs, (v) => U((o) => { o.ribs = v; }), { disabled: locked }),
      so.ribs ? h('div', { class: 'indent' },
        numField('肋片數量', so.ribCount, (v) => U((o) => { o.ribCount = Math.round(v); }), { min: 1, max: 8, step: 1, disabled: locked }),
        numField('肋片厚度', so.ribThickness, (v) => U((o) => { o.ribThickness = v; }), { unit: 'mm', min: 0.4, disabled: locked }),
        numField('肋片長度', so.ribLength, (v) => U((o) => { o.ribLength = v; }), { unit: 'mm', min: 0.2, disabled: locked })) : null,
      h('p', { class: 'note' }, '螺絲柱倒角／圓角：', badge('尚未實作', 'nv')),
    );
  }

  const bo = s.screwBosses.find((x) => x.id === id);
  if (bo) {
    const U = (fn: (o: ScrewBoss) => void) => upd<ScrewBoss>(app, (x) => x.screwBosses, bo.id, fn);
    return h('div', { class: 'selection' }, head(bo.name, '外殼組裝柱（上下蓋鎖合）'),
      h('p', { class: 'note' }, '用於鎖合上下蓋，與 PCB 螺絲柱分開管理。'),
      textField('名稱', bo.name, (v) => U((o) => { o.name = v; }), { disabled: locked }),
      numField('X', bo.x, (v) => U((o) => { o.x = v; }), { unit: 'mm', disabled: locked }),
      numField('Y', bo.y, (v) => U((o) => { o.y = v; }), { unit: 'mm', disabled: locked }),
      numField('外徑', bo.od, (v) => U((o) => { o.od = v; }), { unit: 'mm', min: 2, disabled: locked }),
      selectField('螺絲規格', bo.screw, SCREW_OPTS, (v) => U((o) => { o.screw = v; }), { disabled: locked }),
      selectField('下蓋孔型式', bo.fixing, FIX_OPTS.filter(([f]) => f !== 'through' && f !== 'nut'), (v) => U((o) => { o.fixing = v; }), { disabled: locked }));
  }
  return otherProps(app, id, head, locked);
}
