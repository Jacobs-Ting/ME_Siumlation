import type { App } from '../app/App';
import { badge, button, checkField, download, h, section, toast } from './dom';
import { toPlainMesh, type PlainMesh } from '../engines/GeometryEngine';
import { mergeMeshes, printOrient, toBinarySTL, validateMesh, type MeshValidation } from '../engines/ExportEngine';

const choice: Record<string, boolean> = { Upper_Cover: true, Lower_Cover: true, Mid_Frame: false, Back_Cover: false, PCB_Standoff: false, Heatsink: false, Mechanical_Assembly: false };
let orientForPrint = false;
let lastReport: { name: string; v: MeshValidation }[] = [];
let imgFormat: 'png' | 'jpg' | 'png-transparent' = 'png';

function meshes(app: App): Record<string, { mesh: PlainMesh; status: string; ok: boolean } | null> {
  const b = app.build;
  if (!b) return {};
  const hs = [...b.heatsinks.values()].map(toPlainMesh);
  const upper = b.upper ? toPlainMesh(b.upper) : null, lower = b.lower ? toPlainMesh(b.lower) : null;
  return {
    Upper_Cover: upper ? { mesh: orientForPrint ? printOrient(upper, true) : upper, status: b.upper!.status(), ok: b.reports.upper.ok } : null,
    Lower_Cover: lower ? { mesh: orientForPrint ? printOrient(lower, false) : lower, status: b.lower!.status(), ok: b.reports.lower.ok } : null,
    Mid_Frame: b.phone ? { mesh: toPlainMesh(b.phone.frame), status: b.phone.frame.status(), ok: b.reports.frame?.ok ?? false } : null,
    Back_Cover: b.phone ? { mesh: toPlainMesh(b.phone.back), status: b.phone.back.status(), ok: b.reports.back?.ok ?? false } : null,
    PCB_Standoff: b.standoffsOnly ? { mesh: toPlainMesh(b.standoffsOnly), status: b.standoffsOnly.status(), ok: b.reports.standoffs?.ok ?? false } : null,
    Heatsink: hs.length ? { mesh: mergeMeshes(hs), status: 'NoError', ok: true } : null,
    Mechanical_Assembly: upper && lower ? { mesh: mergeMeshes([upper, lower, ...hs]), status: 'NoError', ok: b.reports.upper.ok && b.reports.lower.ok } : null,
  };
}

export function exportTab(app: App): HTMLElement {
  const s = app.state;
  const e = s.enclosure;
  const minWall = { value: Math.min(e.wall, e.upperT, e.lowerT), min: s.collisionRules.minPrintableWall };
  const run = (doDownload: boolean) => {
    const all = meshes(app);
    lastReport = [];
    let n = 0;
    for (const [name, on] of Object.entries(choice)) {
      if (!on) continue;
      const m = all[name];
      if (!m) { toast(`${name}：沒有可匯出的幾何`, 'error'); continue; }
      const v = validateMesh(m.mesh, { kernelStatus: m.status, booleanOk: m.ok, minWallParam: name === 'Heatsink' ? undefined : minWall });
      lastReport.push({ name, v });
      if (doDownload) {
        if (!v.ok) { toast(`${name}.stl 未匯出：網格驗證失敗`, 'error', 6000); continue; }
        download(`${name}.stl`, toBinarySTL(m.mesh, name), 'model/stl');
        n++;
      }
    }
    if (doDownload && n) toast(`已匯出 ${n} 個 STL 檔（單位 mm；STL 格式本身不含單位資訊）`, 'ok', 6000);
    app.renderAll();
  };
  const kind = (st: string) => (st === 'PASS' ? 'pass' : st === 'FAIL' ? 'fail' : st === 'WARNING' ? 'warn' : 'nv') as 'pass';
  return h('div', {},
    section('STL 匯出',
      ...Object.keys(choice).map((k) => checkField(`${k}.stl`, choice[k], (v) => { choice[k] = v; app.renderAll(); }, { disabled: (k === 'Heatsink' && !s.heatsinks.some((x) => x.enabled)) || ((k === 'Mid_Frame' || k === 'Back_Cover') && !app.build?.phone) })),
      app.build?.phone ? h('p', { class: 'note' }, '手機樣板：Upper_Cover = 前蓋玻璃；Lower_Cover = 中框＋背蓋；Mid_Frame = 中框（被天線斷點切成數段，斷點處需另外以 NMT 塑膠填充）；Back_Cover = 背蓋（含相機凸台與螺絲柱）。') : null,
      checkField('調整為列印方向（上蓋翻轉，上下蓋皆貼齊 Z = 0）', orientForPrint, (v) => { orientForPrint = v; app.renderAll(); }),
      h('p', { class: 'note' }, '匯出的是 CSG 核心產生的組裝狀態幾何（非爆炸圖），爆炸圖與剖面圖不會影響匯出結果。單位為 mm；STL 不含單位資訊，請在切片軟體中設定為 mm。PCB_Standoff.stl 為單獨的螺絲柱，Lower_Cover 中已包含螺絲柱。'),
      h('div', { class: 'btn-row' }, button('驗證', () => run(false), { kind: 'ghost' }), button('驗證並匯出 STL', () => run(true), { kind: 'primary' })),
      ...lastReport.map((r) => h('details', { class: 'mesh-report', open: !r.v.ok },
        h('summary', {}, badge(r.v.ok ? '有效' : '無效', r.v.ok ? 'pass' : 'fail'), ` ${r.name}.stl／${r.v.triangles} 個三角面／${(r.v.volume / 1000).toFixed(2)} cm³`),
        h('table', { class: 'grid-table small' }, ...r.v.checks.map((c) => h('tr', {}, h('td', {}, badge(c.status, kind(c.status))), h('td', {}, c.name), h('td', { class: 'muted' }, c.detail))))))),
    section('圖片匯出',
      h('div', { class: 'btn-row' },
        ...(['png', 'jpg', 'png-transparent'] as const).map((f) => h('label', { class: 'radio' }, h('input', { type: 'radio', name: 'imgfmt', checked: imgFormat === f, onchange: () => { imgFormat = f; } }), f === 'png-transparent' ? 'PNG（透明背景）' : f.toUpperCase()))),
      h('div', { class: 'btn-row' },
        ...([['等角', 'iso'], ['俯視', 'top'], ['前視', 'front']] as const).map(([l, v]) => button(`${l}視圖`, () => app.sm.setView(v), { kind: 'ghost' })),
        button('儲存目前畫面', () => {
          const url = app.sm.screenshot(imgFormat === 'jpg' ? 'image/jpeg' : 'image/png', imgFormat === 'png-transparent');
          const a = h('a', { href: url, download: `${s.project.name}-${s.viewSettings.displayMode}${s.viewSettings.explode ? '-exploded' : ''}${s.viewSettings.sectionAxis !== 'none' ? '-section' : ''}.${imgFormat === 'jpg' ? 'jpg' : 'png'}` });
          a.click();
        }, { kind: 'primary' })),
      h('p', { class: 'note' }, '請先在 3D 視窗工具列切換爆炸圖／剖面／熱源／干涉視圖，圖片會擷取畫面上顯示的內容。')),
    section('專案檔',
      h('div', { class: 'btn-row' }, button('儲存專案（.me.json）', () => app.saveProject(false), { kind: 'primary' }), button('另存新檔…', () => app.saveProject(true), { kind: 'ghost' })),
      h('p', { class: 'note' }, 'ME 專案會原封不動內嵌原始 Placement JSON，並包含正規化後的 PCB 資料與所有機構設計。原始 Placement 檔案永遠不會被覆寫。')),
    section('尚未實作',
      h('div', { class: 'row' }, badge('尚未實作', 'nv'), h('span', {}, ' STEP 匯出：需要 B-Rep CAD 核心（例如 OpenCascade WASM）。本程式刻意不提供把 STL／網格改名成 .step 的做法。')),
      h('div', { class: 'row' }, badge('尚未實作', 'nv'), h('span', {}, ' PDF／PPTX 工程報告（第二階段）。')),
      h('div', { class: 'row' }, badge('尚未實作', 'nv'), h('span', {}, ' 多 PCB 組裝操作介面與 Placement 改版比對（資料結構已預留）。'))),
  );
}
