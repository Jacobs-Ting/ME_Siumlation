import type { App } from '../app/App';
import type { DrcStatus } from '../engines/CollisionEngine';
import { badge, button, checkField, h, numField, section } from './dom';
import { unverifiedItems } from '../app/Unverified';

let filter: DrcStatus | 'ISSUES' | 'ALL' = 'ISSUES';
const kind = (s: DrcStatus) => (s === 'PASS' ? 'pass' : s === 'FAIL' ? 'fail' : s === 'WARNING' ? 'warn' : 'nv');

export function drcTab(app: App): HTMLElement {
  const c = app.drcCounts();
  const s = app.state;
  const rows = app.drc.filter((r) => filter === 'ALL' || (filter === 'ISSUES' ? r.status !== 'PASS' : r.status === filter));
  const order: Record<DrcStatus, number> = { FAIL: 0, WARNING: 1, 'NOT VERIFIED': 2, PASS: 3 };
  rows.sort((a, b) => order[a.status] - order[b.status] || a.ruleId.localeCompare(b.ruleId));
  const R = (fn: (r: typeof s.collisionRules) => void) => app.commit((st) => fn(st.collisionRules), { rebuild: 'mech' });
  return h('div', {},
    h('div', { class: 'drc-summary' },
      ...(['FAIL', 'WARNING', 'NOT VERIFIED', 'PASS'] as DrcStatus[]).map((k) => h('button', { class: `drc-count ${kind(k)} ${filter === k ? 'on' : ''}`, onclick: () => { filter = filter === k ? 'ISSUES' : k; app.renderAll(); } }, h('b', {}, c[k]), h('span', {}, k)))),
    h('div', { class: 'btn-row' },
      button(filter === 'ALL' ? '只顯示問題' : '顯示全部檢查', () => { filter = filter === 'ALL' ? 'ISSUES' : 'ALL'; app.renderAll(); }, { kind: 'ghost' }),
      button('重新執行 DRC', () => app.doBuild(), { kind: 'ghost' }),
      button(s.viewSettings.displayMode === 'collision' ? '離開干涉視圖' : '干涉視圖', () => app.setView((v) => { v.displayMode = v.displayMode === 'collision' ? 'transparent' : 'collision'; })),
      app.flagged.size ? button('清除高亮', () => app.select(null), { kind: 'ghost' }) : null),
    h('p', { class: 'note' }, '第一層：AABB 初步篩選；第二層：旋轉方框／圓柱的精確分離計算（含 Z 區間）。單純 AABB 重疊不會被判為干涉；PCB 放在螺絲柱上、螺絲穿過合法通孔屬於設計意圖。每次修改後自動執行。'),
    h('div', { class: 'drc-list' }, ...(rows.length ? rows.map((r) => h('div', { class: `drc-item ${kind(r.status)}`, onclick: () => app.focusResult(r) },
      h('div', { class: 'drc-top' }, badge(r.status, kind(r.status)), h('span', { class: 'rule' }, `${r.ruleId} ${r.rule}`)),
      h('div', { class: 'drc-objs' }, r.objA, r.objB ? h('span', { class: 'muted' }, '  ↔  ') : null, r.objB),
      h('div', { class: 'drc-meta' }, r.type,
        r.interference !== null ? h('span', {}, `｜干涉 ${r.interference} mm`) : null,
        r.required !== null ? h('span', {}, `｜要求 ${r.required} mm`) : null,
        r.actual !== null ? h('span', {}, `｜實際 ${r.actual} mm`) : null),
      r.fix ? h('div', { class: 'drc-fix' }, '建議修正：', r.fix) : null,
      r.autoFix ? h('div', {}, button(`自動修正：${r.autoFix.label}`, () => app.applyFix(r), { kind: 'primary' })) : null,
    )) : [h('p', { class: 'muted pad' }, '此篩選條件下沒有項目。')])),
    section('未驗證的設計項目', h('ul', { class: 'warn-list' }, ...unverifiedItems(app).map((x) => h('li', {}, x)))),
    section('干涉規則',
      numField('元件與螺絲柱／肋片間距', s.collisionRules.minComponentToStandoff, (v) => R((r) => { r.minComponentToStandoff = v; }), { unit: 'mm', min: 0, step: 0.1, key: 'cr-1' }),
      numField('元件與機構件間距', s.collisionRules.minComponentToMech, (v) => R((r) => { r.minComponentToMech = v; }), { unit: 'mm', min: 0, step: 0.1, key: 'cr-2' }),
      numField('螺絲柱最小壁厚', s.collisionRules.minStandoffWall, (v) => R((r) => { r.minStandoffWall = v; }), { unit: 'mm', min: 0, step: 0.1, key: 'cr-3' }),
      numField('最小可列印壁厚', s.collisionRules.minPrintableWall, (v) => R((r) => { r.minPrintableWall = v; }), { unit: 'mm', min: 0, step: 0.1, key: 'cr-4' }),
      numField('開孔覆蓋餘裕', s.collisionRules.cutoutCoverTolerance, (v) => R((r) => { r.cutoutCoverTolerance = v; }), { unit: 'mm', min: 0, step: 0.05, key: 'cr-5' }),
      checkField('回報原始 Placement 中重疊的元件', s.collisionRules.checkSameSideComponentOverlap, (v) => R((r) => { r.checkSameSideComponentOverlap = v; }))),
    section('淨空區設定',
      checkField('依元件生成淨空區（keepOutSame／keepOutOpposite）', s.keepOutZones.showComponentKeepOuts, (v) => app.commit((st) => { st.keepOutZones.showComponentKeepOuts = v; })),
      numField('淨空區暫定 Z 高度', s.keepOutZones.tentativeZ, (v) => app.commit((st) => { st.keepOutZones.tentativeZ = v; }), { unit: 'mm', min: 0.1, key: 'ko-z', hint: '來源只有平面淨空資料時使用，會標示為暫定值' }),
      h('div', { class: 'btn-row' }, button('新增自訂淨空區', () => {
        const A = app.assembly; if (!A) return;
        const id = `ko-c-${Date.now().toString(36)}`;
        const cx = (A.rect.minX + A.rect.maxX) / 2, cy = (A.rect.minY + A.rect.maxY) / 2;
        app.commit((st) => { st.keepOutZones.custom.push({ id, name: '自訂淨空區', kind: 'general', rect: { minX: cx - 5, maxX: cx + 5, minY: cy - 5, maxY: cy + 5 }, z0: A.boardThickness, z1: A.boardThickness + 5, locked: false }); });
        app.setView((v) => { v.showKeepOuts = true; });
        app.select(id);
      }, { kind: 'ghost' })),
      h('p', { class: 'note' }, '顏色：黃＝一般淨空、橘＝散熱淨空、紫＝連接器對接、藍＝天線淨空、紅＝發生干涉。')),
  );
}
