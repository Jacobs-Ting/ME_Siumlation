import type { App } from '../app/App';
import { button, clear, h, toast } from './dom';
import { importPlacementFile, openProjectFile } from './Toolbar';
import sampleText from '../../examples/placement-v3-sample.json?raw';
import phoneText from '../../examples/placement-v3-phone-sample.json?raw';
import watchText from '../../examples/placement-v3-watch-sample.json?raw';
import twsText from '../../examples/placement-v3-tws-sample.json?raw';

export function renderWelcome(app: App, el: HTMLElement) {
  clear(el);
  el.style.display = app.hasProject ? 'none' : 'flex';
  if (app.hasProject) return;
  const rec = app.autosaveRecord;
  el.append(h('div', { class: 'welcome-card' },
    h('h1', {}, 'ME Studio'),
    h('p', { class: 'lead' }, '讓電子電路板自動生成適合自己的機構外殼。'),
    h('p', { class: 'muted' }, '匯入 3D Placement JSON（Version 3），即可重建 PCB、自動生成上下外殼、PCB 螺絲柱與連接器開孔，執行機構干涉檢查並匯出 STL。所有運算都在此瀏覽器本機完成，不會上傳任何資料。'),
    h('div', { class: 'welcome-actions' },
      button('匯入 Placement JSON／ODB++…', () => importPlacementFile(app), { kind: 'primary' }),
      button('開啟 ME 專案…', () => openProjectFile(app)),
      button('載入合成範例', async () => {
        try { app.loadPlacement(sampleText, 'placement-v3-sample.json'); }
        catch (e) { toast(`無法載入範例：${(e as Error).message}`, 'error'); }
      }, { kind: 'ghost', title: '去識別化的範例資料，可重現驗收測試數值' }),
    ),
    h('div', { class: 'welcome-actions' },
      h('span', { class: 'muted' }, '產品樣板範例（合成資料）：'),
      button('手機', () => app.loadPlacement(phoneText, 'placement-v3-phone-sample.json'), { kind: 'ghost' }),
      button('智慧手錶', () => app.loadPlacement(watchText, 'placement-v3-watch-sample.json'), { kind: 'ghost' }),
      button('TWS 耳機', () => app.loadPlacement(twsText, 'placement-v3-tws-sample.json'), { kind: 'ghost' })),
    rec ? h('div', { class: 'autosave' }, `發現自動存檔的專案：「${rec.name}」（${new Date(rec.savedAt).toLocaleString('zh-TW')}） `, button('還原', () => app.restoreAutosave(), { kind: 'primary' })) : null,
    h('div', { class: 'drop-hint muted' }, '提示：也可以直接把 .json／.me.json，或 ODB++ 壓縮檔（.zip／.tgz）拖曳到此視窗。ODB++ 只在本機瀏覽器解析，不會上傳。'),
  ));
}
