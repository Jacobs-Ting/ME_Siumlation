import './styles/main.css';
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { initGeometry } from './engines/GeometryEngine';
import { App } from './app/App';
import { setTextRasterizer } from './engines/TextEngine';
import { canvasRasterizer } from './viewer/TextRaster';
import { toast } from './ui/dom';
import { isOdbArchiveName } from './adapters/OdbAdapter';
import { readPlacementSource } from './ui/Toolbar';

const $ = (id: string) => document.getElementById(id) as HTMLElement;

async function boot() {
  const bootEl = $('boot');
  try {
    await initGeometry(wasmUrl);
  } catch (e) {
    bootEl.textContent = `幾何運算核心（WebAssembly）載入失敗：${(e as Error).message}`;
    return;
  }
  bootEl.remove();
  document.getElementById('boot-hint')?.remove();
  setTextRasterizer(canvasRasterizer);
  const app = new App({ toolbar: $('toolbar'), tabs: $('tabs'), explorer: $('explorer'), right: $('right'), status: $('status'), viewport: $('viewport'), viewbar: $('viewbar'), tooltip: $('tooltip'), welcome: $('welcome') });
  await app.start();

  // drag & drop: .me.json → open project, anything else → import placement
  window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    document.body.classList.remove('dragging');
    const f = e.dataTransfer?.files?.[0];
    if (!f) return;
    if (isOdbArchiveName(f.name)) { const r = await readPlacementSource(f); if (r) app.loadPlacement(r.text, f.name, r); return; }
    if (f.size > 50 * 1024 * 1024) { toast('檔案過大', 'error'); return; }
    const text = await f.text();
    const isProject = /\.me\.json$/i.test(f.name) || /"format"\s*:\s*"me-studio-project"/.test(text.slice(0, 400));
    if (isProject) app.openProject(text); else app.loadPlacement(text, f.name);
  });
  window.addEventListener('error', (e) => toast(`未預期的錯誤：${e.message}`, 'error', 6000));
  window.addEventListener('unhandledrejection', (e) => toast(`未預期的錯誤：${String((e as PromiseRejectionEvent).reason)}`, 'error', 6000));
  (window as unknown as { meStudio: App }).meStudio = app;
}

boot();
