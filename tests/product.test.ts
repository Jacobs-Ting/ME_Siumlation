import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { addSubBoardToState, importPlacementText, loadProjectText, normalizeAll, serializeProject } from '../src/core/ProjectManager';
import { detectProduct } from '../src/engines/ProductDetector';
import { receiverGrilles, phoneOrientation } from '../src/engines/ProductEngine';
import { applyProduct, choicesFromDetection } from '../src/engines/ProductApply';
import { computeAssemblyAndLayout, disposeBuild, runBuild } from '../src/engines/BuildPipeline';
import { initGeometry, type ManifoldAPI } from '../src/engines/GeometryEngine';
import { runDrc } from '../src/engines/CollisionEngine';
import { loadSample } from './helpers';

let M: ManifoldAPI;
beforeAll(async () => { M = await initGeometry(); });
const load = (f: string) => {
  const r = importPlacementText(readFileSync(new URL(`../examples/${f}`, import.meta.url), 'utf8'), f);
  if (r.errors.length) throw new Error(r.errors.join());
  return r;
};
function applied(f: string, mod?: (c: ReturnType<typeof choicesFromDetection>) => void) {
  const r = load(f);
  const det = detectProduct(r.pcbs, r.state.sources[0].projectName);
  const ch = choicesFromDetection(det, r.state.product);
  mod?.(ch);
  applyProduct(r.state, r.pcbs, ch, det);
  return { ...r, det };
}

describe('product detection', () => {
  it('classifies the synthetic samples', () => {
    const t = (f: string) => { const r = load(f); return detectProduct(r.pcbs, r.state.sources[0].projectName); };
    expect(t('placement-v3-phone-sample.json').type).toBe('phone');
    expect(t('placement-v3-watch-sample.json').type).toBe('watch');
    expect(t('placement-v3-tws-sample.json').type).toBe('tws-bud');
    const box = t('placement-v3-sample.json');
    expect(box.type).toBe('box');
    expect(box.evidence.phone.join()).toMatch(/工業接頭/);
  });
  it('reads phone roles: rear/front cameras, spring fingers, SIM', () => {
    const r = load('placement-v3-phone-sample.json');
    const d = detectProduct(r.pcbs, '');
    expect(d.byRole.camera.length).toBe(3);
    expect(d.byRole.antennaContact.length).toBe(4);
    expect(d.byRole.sim.length).toBe(1);
    const ch = choicesFromDetection(d, r.state.product);
    expect(Object.values(ch.phone.cameraFacing).sort()).toEqual(['front', 'rear', 'rear']);
  });
  it('explicit productType in the JSON wins; circle outline is parsed', () => {
    const raw = JSON.parse(readFileSync(new URL('../examples/placement-v3-sample.json', import.meta.url), 'utf8'));
    raw.productType = 'smartwatch';
    raw.board.outline = { shape: 'circle', diameter: 40 };
    const r = importPlacementText(JSON.stringify(raw), 'x.json');
    expect(r.pcbs[0].board.outline).toMatchObject({ kind: 'circle', r: 20 });
    const d = detectProduct(r.pcbs, 'x');
    expect(d.type).toBe('watch');
    expect(d.evidence.watch[0]).toMatch(/JSON 指定/);
  });
});

describe('phone template', () => {
  it('default: body fits PCB + battery, display fills the glass', () => {
    const { state, pcbs } = applied('placement-v3-phone-sample.json');
    const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
    const e = state.enclosure, R = assembly.rect;
    // width = board short side + clearances + walls (battery is as wide as the board)
    expect(layout.width).toBeCloseTo(R.maxY - R.minY + e.clearFront + e.clearRear + 2 * e.wall, 1);
    expect(layout.length).toBeLessThan((R.maxX - R.minX) * 2 + 10);
    expect(layout.product!.notes.join()).toMatch(/吋/);
  });
  it('builds a display-driven body with battery, breaks, camera bump, keys and ports', () => {
    const { state, pcbs } = applied('placement-v3-phone-sample.json', (c) => { c.phone.displayAuto = false; });
    const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
    expect(layout.product?.type).toBe('phone');
    // 6.1" 19.5:9 → active ≈ 141 × 65 mm, + bezel → body ≥ 143 mm long
    expect(Math.max(layout.length, layout.width)).toBeGreaterThan(142);
    expect(layout.height).toBeLessThan(12);
    expect(layout.product!.battery).not.toBeNull();
    expect(state.product.phone.breaks.length).toBeGreaterThanOrEqual(4);
    expect(state.panelFeatures.filter((f) => f.id.startsWith('prod-')).map((f) => f.name).sort()).toEqual(['電源鍵', '音量鍵']);
    expect(state.cutouts.some((c) => c.name.startsWith('卡托開孔'))).toBe(true);
    const b = runBuild(M, state, pcbs);
    expect(b.errors).toEqual([]);
    expect(b.reports.lower.ok && b.reports.upper.ok).toBe(true);
    // camera bump sticks out of the back
    expect(b.lower!.boundingBox().min[2]).toBeLessThan(layout.outer.minZ - 1);
    const drc = runDrc({ state, assembly, layout, keepOuts: [], build: b }).filter((r) => r.ruleId === 'R21');
    expect(drc.some((r) => r.rule === '整機尺寸')).toBe(true);
    expect(drc.filter((r) => r.rule === '天線饋點').length).toBeGreaterThan(0);
    // mid-frame split into segments by the breaks; segments touched by a feed are antennas
    expect(b.phone).not.toBeNull();
    expect(b.phone!.segments.length).toBeGreaterThanOrEqual(3);
    expect(b.phone!.segments.filter((x) => x.antenna).length).toBeGreaterThanOrEqual(2);
    expect(b.reports.frame.ok && b.reports.back.ok).toBe(true);
    expect(b.phone!.frame.volume() + b.phone!.back.volume()).toBeCloseTo(b.lower!.volume(), 0);
    expect(drc.find((r) => r.rule === '中框天線段')?.status).toBe('PASS');
    disposeBuild(b);
  });
  it('plastic frame: breaks flagged as not needed', () => {
    const { state, pcbs } = applied('placement-v3-phone-sample.json', (c) => { c.phone.frameMaterial = 'plastic'; c.phone.features.antennaBreaks = true; c.phone.displayAuto = false; });
    const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
    expect(state.enclosure.materialCategory).toBe('plastic');
    expect(runDrc({ state, assembly, layout, keepOuts: [], build: null }).some((r) => r.ruleId === 'R21' && r.type.includes('塑膠中框'))).toBe(true);
  });
  it('re-applying replaces generated objects instead of duplicating', () => {
    const { state, pcbs, det } = applied('placement-v3-phone-sample.json');
    const n = state.cutouts.length + state.panelFeatures.length + state.ventilation.length;
    applyProduct(state, pcbs, choicesFromDetection(det, state.product), det);
    expect(state.cutouts.length + state.panelFeatures.length + state.ventilation.length).toBe(n);
  });
});

describe('watch / TWS templates', () => {
  it('round watch: circular board, round case, lugs, display + sensor windows', () => {
    const { state, pcbs } = applied('placement-v3-watch-sample.json');
    const { layout } = computeAssemblyAndLayout(state, pcbs);
    expect(state.product.type).toBe('watch');
    expect(layout.outerRadius).toBeCloseTo(layout.length / 2, 1);
    expect(state.product.watch.sensorPart).not.toBeNull();
    expect(state.panelFeatures.some((f) => f.name === '錶冠')).toBe(true);
    const b = runBuild(M, state, pcbs);
    expect(b.errors).toEqual([]);
    expect(b.reports.lower.ok && b.reports.upper.ok).toBe(true);
    // lugs extend beyond the round case along Y
    { const bb = b.lower!.boundingBox(); expect(bb.max[1] - bb.min[1]).toBeGreaterThan(layout.width + 10); }
    // PCB is a disc (area ≈ π r²)
    const v = b.reports[`pcb-${state.pcbAssemblies[0].id}`].volume;
    expect(v / 0.8).toBeCloseTo(Math.PI * 17 * 17, -1);
    disposeBuild(b);
  });
  it('TWS bud: pill hull with nozzle; every part inside the rounded cavity', () => {
    const { state, pcbs } = applied('placement-v3-tws-sample.json');
    const { layout, assembly } = computeAssemblyAndLayout(state, pcbs);
    const b = runDrc({ state, assembly, layout, keepOuts: [], build: null }).find((r) => r.rule === '耳機內腔')!;
    expect(b.status).toBe('PASS');
    const bb = runBuild(M, state, pcbs);
    expect(bb.errors).toEqual([]);
    expect(bb.reports.lower.ok && bb.reports.upper.ok).toBe(true);
    disposeBuild(bb);
  });
});

describe('persistence', () => {
  it('old projects stay a confirmed box; product settings round-trip', () => {
    const { state, pcbs } = loadSample();
    const o = JSON.parse(serializeProject(state, pcbs));
    delete o.product;
    expect(loadProjectText(JSON.stringify(o)).state!.product).toMatchObject({ type: 'box', confirmed: true });
    const a = applied('placement-v3-phone-sample.json');
    const back = loadProjectText(serializeProject(a.state, a.pcbs)).state!;
    expect(back.product.type).toBe('phone');
    expect(back.product.phone.breaks.length).toBe(a.state.product.phone.breaks.length);
    expect(back.product.phone.cameraFacing).toEqual(a.state.product.phone.cameraFacing);
  });
});

describe('board shape "round" from STRATUM', () => {
  const withBoard = (b: Record<string, unknown>) => {
    const raw = JSON.parse(readFileSync(new URL('../examples/placement-v3-phone-sample.json', import.meta.url), 'utf8'));
    Object.assign(raw.board, b);
    return importPlacementText(JSON.stringify(raw), 'x.json').pcbs[0].board.outline;
  };
  it('"round" + cornerRadius on a 50 × 100 board is a rounded rectangle, not a circle', () => {
    expect(withBoard({ width: 50, height: 100, shape: 'round', cornerRadius: 10 })).toEqual({ kind: 'roundrect', r: 10 });
    expect(withBoard({ width: 50, height: 100, shape: 'round' })).toMatchObject({ kind: 'roundrect' });
  });
  it('"round" on a square board without radius, or "circle", is a circle', () => {
    expect(withBoard({ width: 34, height: 34, shape: 'round', cornerRadius: undefined })).toMatchObject({ kind: 'circle', r: 17 });
    expect(withBoard({ width: 34, height: 34, shape: 'circle' })).toMatchObject({ kind: 'circle' });
  });
  it('a rounded-rect phone board is not mistaken for a watch', () => {
    const raw = JSON.parse(readFileSync(new URL('../examples/placement-v3-phone-sample.json', import.meta.url), 'utf8'));
    Object.assign(raw.board, { width: 50, height: 100, shape: 'round', cornerRadius: 10 });
    const r = importPlacementText(JSON.stringify(raw), 'x.json');
    const d = detectProduct(r.pcbs, r.state.sources[0].projectName);
    expect(d.board.circle).toBe(false);
    expect(d.evidence.watch.join()).not.toMatch(/圓形/);
  });
});

describe('STRATUM extras: Type-C from packageSpec, board cut-outs, battery beside a full-length board, shield cans', () => {
  const variant = () => {
    const raw = JSON.parse(readFileSync(new URL('../examples/placement-v3-phone-sample.json', import.meta.url), 'utf8'));
    const add = (c: Record<string, unknown>, pl: Record<string, unknown>) => { raw.components.push({ x: 0, y: 0, width: 140, height: 70, icPackage: 'Custom', ...c }); raw.placements.push({ rotation: 0, side: 'top', ...pl, componentId: c.id }); };
    // USB-C named only in packageSpec, at the board end away from the cameras (cameras are at +X)
    add({ id: 'usb', name: 'USB 接口', type: 'USB Receptacle', category: 'Mechanical', icWidth: 7.35, icHeight: 8.94, icThickness: 3.26, packageSpec: 'USB Type-C 母座', connectorVariant: 'c' }, { id: 'p-usb', x: 0, y: 28, width: 7.35, height: 8.94 });
    add({ id: 'ipex', name: 'IPEX 接頭', type: 'IPEX', category: 'Connector', icWidth: 3, icHeight: 2.6, icThickness: 1.25, packageSpec: 'IPEX MHF I（U.FL 相容）' }, { id: 'p-ipex', x: 40, y: 40, width: 3, height: 2.6 });
    add({ id: 'cut', name: '後相機撈空區', type: 'Cutout', category: 'Mechanical', icWidth: 9, icHeight: 9, icThickness: 0.1, packageSpec: '板內撈空（貫穿）', cutoutRadius: 1 }, { id: 'p-cut', x: 30, y: 50, width: 9, height: 9 });
    add({ id: 'shd', name: '屏蔽罩', type: 'Shield Can', category: 'Mechanical', icWidth: 16, icHeight: 16, icThickness: 2.5, packageSpec: 'RF 屏蔽罩（一件式）' }, { id: 'p-shd', x: 28, y: 24, width: 16, height: 16 });
    return importPlacementText(JSON.stringify(raw), 'v.json');
  };
  it('USB-C / IPEX are classified from the spec; the cut-out is not a part but cuts the PCB', () => {
    const r = variant();
    const usb = r.pcbs[0].parts.find((p) => p.placementId === 'p-usb')!;
    expect(usb.connector).toBe('USB-C');
    expect(r.pcbs[0].parts.find((p) => p.placementId === 'p-ipex')!.connector).toBe('IPEX');
    expect(r.pcbs[0].parts.some((p) => p.placementId === 'p-cut')).toBe(false);
    expect(r.pcbs[0].boardCutouts!.map((p) => p.placementId)).toEqual(['p-cut']);
    const d = detectProduct(r.pcbs, r.state.sources[0].projectName);
    expect(d.evidence.phone.join()).not.toMatch(/工業接頭/);
    expect(choicesFromDetection(d, r.state.product).phone.cameraFacing['p-cut']).toBe('rear');
  });
  it('battery goes below the board (away from the camera) with an FPC to the battery connector; shield cans hide no overlap warnings', async () => {
    const r = variant();
    const det = detectProduct(r.pcbs, r.state.sources[0].projectName);
    applyProduct(r.state, r.pcbs, choicesFromDetection(det, r.state.product), det);
    const { layout, assembly } = computeAssemblyAndLayout(r.state, r.pcbs);
    const P = layout.product!, b = P.battery!;
    // cameras are at +X → battery beyond the board's -X end
    expect(b.maxX).toBeLessThanOrEqual(assembly.rect.minX + 1e-6);
    expect(P.notes.join()).toMatch(/下方/);
    // board stays against the top (+X) frame
    expect(layout.inner.maxX - assembly.rect.maxX).toBeLessThan(1);
    expect(P.fpc).not.toBeNull();
    expect(P.fpc!.connector).toBe('Battery BTB Connector');
    const last = P.fpc!.pts[P.fpc!.pts.length - 1];
    const conn = assembly.parts.find((q) => q.def.name === 'Battery BTB Connector')!;
    expect(last[0]).toBeCloseTo(conn.cx); expect(last[1]).toBeCloseTo(conn.cy);
    const drc = runDrc({ state: r.state, assembly, layout, keepOuts: [], build: null });
    expect(drc.find((x) => x.rule === '電池 FPC')?.status).toMatch(/PASS|WARNING/);
    expect(drc.filter((x) => x.ruleId === 'R12' && x.status !== 'PASS' && (x.objA + x.objB).includes('屏蔽罩'))).toEqual([]);
    const bb = runBuild(M, r.state, r.pcbs);
    expect(bb.errors).toEqual([]);
    disposeBuild(bb);
  });
  it('battery can be forced beside the board', () => {
    const r = variant();
    const det = detectProduct(r.pcbs, r.state.sources[0].projectName);
    const ch = choicesFromDetection(det, r.state.product);
    ch.phone.battery.place = 'side';
    applyProduct(r.state, r.pcbs, ch, det);
    const { layout, assembly } = computeAssemblyAndLayout(r.state, r.pcbs);
    const b = layout.product!.battery!;
    expect(b.minY >= assembly.rect.maxY || b.maxY <= assembly.rect.minY).toBe(true);
    expect(layout.product!.fpc).not.toBeNull();
  });
});

describe('phone USB sub-board (小板)', () => {
  it('is placed below the battery, turned so the USB faces the bottom frame, linked by an FPC', async () => {
    const { state, pcbs, det } = applied('placement-v3-phone-sample.json');
    const sub = readFileSync(new URL('../examples/placement-v3-phone-usb-board-sample.json', import.meta.url), 'utf8');
    const r = addSubBoardToState(state, sub, 'usb.json');
    expect(r.ok).toBe(true);
    const all = normalizeAll(state);
    expect(all[1].parts.every((p) => p.placementId.startsWith('s1:'))).toBe(true);
    const det2 = detectProduct(all, state.sources[0].projectName);
    const ch = structuredClone(state.product);
    ch.phone.antennaContacts = [...ch.phone.antennaContacts, ...det2.byRole.antennaContact.filter((p) => p.placementId.startsWith('s1:')).map((p) => p.placementId)];
    applyProduct(state, all, ch, det2);
    void det;
    const { assembly, layout } = computeAssemblyAndLayout(state, all);
    const P = layout.product!;
    const sb = assembly.boards.find((b) => b.cfg.role === 'sub')!;
    // cameras are at +X → bottom end is -X: sub-board beyond the battery
    expect(sb.rect.maxX).toBeLessThanOrEqual(P.battery!.minX + 1e-6);
    const usb = assembly.parts.find((p) => p.placementId.startsWith('s1:') && p.connector === 'USB-C')!;
    expect(usb.aabb.minX - sb.rect.minX).toBeLessThan(1);           // USB on the bottom edge
    expect(sb.rect.minX - layout.inner.minX).toBeGreaterThan(-1e-6);   // inside the body, against the bottom frame
    expect(sb.rect.minX - layout.inner.minX).toBeLessThan(1);
    // USB cut-out on the bottom (left) face at the USB
    expect(state.cutouts.some((c) => c.linkedPlacementId === usb.placementId && c.face === 'left')).toBe(true);
    expect(P.subFpc?.mainConnector).toBe('Sub Board BTB Connector');
    expect(P.subFpc?.connector).toBe('Main Board BTB Connector');
    const b = runBuild(M, state, all);
    expect(b.errors).toEqual([]);
    expect(b.boards.length).toBe(2);
    const drc = runDrc({ state, assembly, layout, keepOuts: [], build: b });
    expect(drc.filter((x) => x.status === 'FAIL').map((x) => `${x.ruleId} ${x.objA} ${x.type}`)).toEqual([]);
    expect(drc.find((x) => x.rule === '主板－小板 FPC')).toBeTruthy();
    disposeBuild(b);
  });
  it('a manually placed, rotated sub-board keeps parts, holes and board in one frame', () => {
    const { state } = applied('placement-v3-phone-sample.json');
    addSubBoardToState(state, readFileSync(new URL('../examples/placement-v3-phone-usb-board-sample.json', import.meta.url), 'utf8'), 'usb.json');
    const cfg = state.pcbAssemblies[1];
    cfg.autoPlace = false; cfg.position = [100, 10, 0]; cfg.rotation = [0, 0, 90];
    const all = normalizeAll(state);
    const { assembly } = computeAssemblyAndLayout(state, all);
    const sb = assembly.boards[1];
    expect(sb.rect).toEqual({ minX: 100, maxX: 114, minY: 10, maxY: 52 });
    for (const p of assembly.parts.filter((q) => q.placementId.startsWith('s1:'))) {
      expect(p.cx).toBeGreaterThanOrEqual(100 - 1e-6); expect(p.cx).toBeLessThanOrEqual(114 + 1e-6);
      expect(p.cy).toBeGreaterThanOrEqual(10 - 1e-6); expect(p.cy).toBeLessThanOrEqual(52 + 1e-6);
    }
    for (const h of sb.pcb.holes) { expect(h.cx).toBeGreaterThan(100); expect(h.cy).toBeGreaterThan(10); }
  });
});

describe('main ↔ USB sub-board FPC routing', () => {
  const setup = (sideMain: string, sideSub: string) => {
    const main = JSON.parse(readFileSync(new URL('../examples/placement-v3-phone-sample.json', import.meta.url), 'utf8'));
    const sub = JSON.parse(readFileSync(new URL('../examples/placement-v3-phone-usb-board-sample.json', import.meta.url), 'utf8'));
    const setSide = (doc: { components: { id: string; name: string }[]; placements: { componentId: string; side: string }[] }, name: string, side: string) => {
      const c = doc.components.find((x) => x.name === name)!;
      doc.placements.filter((p) => p.componentId === c.id).forEach((p) => { p.side = side; });
    };
    setSide(main, 'Sub Board BTB Connector', sideMain);
    setSide(sub, 'Main Board BTB Connector', sideSub);
    const r = importPlacementText(JSON.stringify(main), 'main.json');
    const det = detectProduct(r.pcbs, '');
    applyProduct(r.state, r.pcbs, choicesFromDetection(det, r.state.product), det);
    addSubBoardToState(r.state, JSON.stringify(sub), 'sub.json');
    const all = normalizeAll(r.state);
    return { state: r.state, ...computeAssemblyAndLayout(r.state, all) };
  };
  const check = (sideMain: string, sideSub: string) => {
    const { layout, assembly } = setup(sideMain, sideSub);
    const F = layout.product!.subFpc!;
    const subC = assembly.parts.find((p) => p.def.name === 'Main Board BTB Connector')!;
    const mainC = assembly.parts.find((p) => p.def.name === 'Sub Board BTB Connector')!;
    const z = (p: typeof subC) => (p.side === 'bottom' ? p.z0 - 0.15 : p.z1 + 0.15);
    // starts on the sub-board connector, ends on the main-board connector, on their mating faces
    expect(F.pts[0]).toEqual([subC.cx, subC.cy, z(subC)].map((v) => expect.closeTo(v, 5)));
    expect(F.pts[F.pts.length - 1]).toEqual([mainC.cx, mainC.cy, z(mainC)].map((v) => expect.closeTo(v, 5)));
    // right-angle moves only (no skewed ribbon)
    for (let i = 1; i < F.pts.length; i++) {
      const moved = [0, 1, 2].filter((k) => Math.abs(F.pts[i][k] - F.pts[i - 1][k]) > 1e-6);
      expect(moved.length).toBe(1);
    }
    // each tail lines up with its own connector; any sideways step is half-way, away from both connectors
    const S = (x: number, y: number) => (F.shortAxis === 'x' ? x : y), Lg = (x: number, y: number) => (F.shortAxis === 'x' ? y : x);
    expect(F.jog!.s1).toBeCloseTo(S(subC.cx, subC.cy), 5);
    expect(F.jog!.s2).toBeCloseTo(S(mainC.cx, mainC.cy), 5);
    const [la, lb] = [Lg(subC.cx, subC.cy), Lg(mainC.cx, mainC.cy)].sort((u, v) => u - v);
    expect(F.jog!.l).toBeGreaterThan(la + 3); expect(F.jog!.l).toBeLessThan(lb - 3);
    expect(F.tailW![0]).toBeGreaterThan(2); expect(F.tailW![1]).toBeGreaterThan(2);
    return { F, layout };
  };
  it('both connectors on the back: runs under the battery, battery lifted', () => {
    const { F, layout } = check('bottom', 'bottom');
    expect(F.under).toBe(true);
    expect(layout.product!.battery!.minZ).toBeCloseTo(layout.inner.minZ + 0.4, 5);
    expect(Math.max(...F.pts.slice(1, -1).map((p) => p[2]))).toBeLessThan(layout.product!.battery!.minZ);
  });
  it('both on the front: over the battery', () => {
    const { F, layout } = check('top', 'top');
    expect(F.under).toBe(false);
    expect(Math.max(...F.pts.map((p) => p[2]))).toBeGreaterThan(layout.product!.battery!.maxZ);
  });
  it('mixed sides: wraps around the board edge', () => { check('bottom', 'top'); check('top', 'bottom'); });
});

describe('connector names', () => {
  it('"USB版連接器" (FPC to the USB board) is a board-to-board connector, not a USB jack', async () => {
    const { classifyConnector } = await import('../src/libraries/ConnectorLibrary');
    expect(classifyConnector('FPC Connector USB版連接器 Custom ZIF 0.5 mm', true)).toBe('B2B');
    expect(classifyConnector('USB Receptacle USB 接口 Custom USB Type-C 母座 c', true)).toBe('USB-C');
    expect(classifyConnector('USB Connector', true)).toBe('USB-A');
  });
});

describe('FPC tail width', () => {
  it('pins × pitch + 1 mm, never wider than the connector', async () => {
    const { fpcTailWidth } = await import('../src/engines/ProductEngine');
    const c = (spec: string) => ({ def: { name: 'USB版連接器', spec, icPackage: '', icPinCount: null } }) as unknown as Parameters<typeof fpcTailWidth>[0];
    expect(fpcTailWidth(c('ZIF 翻蓋式 0.5 mm 30P'), 19.1)).toBeCloseTo(16, 6);
    expect(fpcTailWidth(c('ZIF 0.5 mm 60P'), 19.1)).toBeCloseTo(19.1, 6);
    expect(fpcTailWidth(c(''), 10)).toBeCloseTo(8.5, 6);
  });
});

describe('earpiece grille', () => {
  it('cuts one horizontal row of holes through the cover glass over the receiver', () => {
    const { state, pcbs } = applied('placement-v3-phone-sample.json');
    expect(state.product.phone.features.receiverGrille).toBe(true);
    const { assembly, layout } = computeAssemblyAndLayout(state, pcbs);
    const gs = receiverGrilles(assembly, state.product.phone);
    expect(gs.length).toBe(1);
    const g = gs[0];
    expect(g.holes.length).toBe(3);
    const { ax } = phoneOrientation(assembly, state.product.phone);
    const k = ax === 'x' ? 0 : 1; expect(new Set(g.holes.map((h) => h[k].toFixed(3))).size).toBe(1);
    expect(g.holes[1][0]).toBeCloseTo(g.part.cx, 6); expect(g.holes[1][1]).toBeCloseTo(g.part.cy, 6);
    const off = runBuild(M, { ...state, product: { ...state.product, phone: { ...state.product.phone, features: { ...state.product.phone.features, receiverGrille: false } } } }, pcbs);
    const on = runBuild(M, state, pcbs);
    expect(on.errors).toEqual([]);
    const t = layout.outer.maxZ - layout.splitZ;
    const removed = off.reports.upper.volume - on.reports.upper.volume;
    expect(removed).toBeCloseTo(g.holes.length * Math.PI * (state.product.phone.grille.holeD / 2) ** 2 * t, 0);
    disposeBuild(on); disposeBuild(off);
  });
});

describe('through-board camera module (穿板，自動撈空)', () => {
  const load = (extra: Record<string, unknown> = {}) => {
    const raw = JSON.parse(readFileSync(new URL('../examples/placement-v3-phone-sample.json', import.meta.url), 'utf8'));
    raw.components.push({ id: 'cam9', name: '相機模組', type: 'Camera Module', category: 'Sensor', x: 0, y: 0, width: 85, height: 85, icPackage: 'Custom', icWidth: 8.5, icHeight: 8.5, icThickness: 5.5, packageSpec: '後鏡頭模組 8.5 × 8.5 × 5.5 mm（穿板，自動撈空）', ...extra });
    raw.placements.push({ id: 'p-cam9', componentId: 'cam9', x: 10, y: 8, width: 8.5, height: 8.5, rotation: 0, side: 'bottom' });
    return importPlacementText(JSON.stringify(raw), 'x.json');
  };
  it('keeps the camera as a part and also cuts a hole with the gap around it', () => {
    const pcb = load().pcbs[0];
    const cam = pcb.parts.find((p) => p.placementId === 'p-cam9')!;
    expect(cam).toBeTruthy();
    const t = pcb.board.thickness;
    expect(cam.z1).toBeCloseTo(t, 6); expect(cam.z0).toBeCloseTo(-(5.5 - t), 6);
    const hole = pcb.boardCutouts!.find((c) => c.throughOf === 'p-cam9')!;
    expect(hole.aabb.maxX - hole.aabb.minX).toBeCloseTo(8.5 + 0.6, 6);
    const pcb2 = load({ cutoutClearance: 0.5 }).pcbs[0];
    const h2 = pcb2.boardCutouts!.find((c) => c.throughOf === 'p-cam9')!;
    expect(h2.aabb.maxX - h2.aabb.minX).toBeCloseTo(9.5, 6);
  });
  it('is detected once as a camera, not twice', () => {
    const r = load();
    const d = detectProduct(r.pcbs, r.state.sources[0].projectName);
    expect(d.byRole.camera.filter((c) => /相機模組/.test(c.def.name)).length).toBe(1);
  });
  it('a plain 撈空區 cutout is still only a hole', () => {
    const raw = JSON.parse(readFileSync(new URL('../examples/placement-v3-phone-sample.json', import.meta.url), 'utf8'));
    raw.components.push({ id: 'cut', name: '後相機撈空區', type: 'Cutout', category: 'Mechanical', icWidth: 9, icHeight: 9, icThickness: 0.1, packageSpec: '板內撈空（貫穿）' });
    raw.placements.push({ id: 'p-cut', componentId: 'cut', x: 10, y: 8, width: 9, height: 9, rotation: 0, side: 'top' });
    const pcb = importPlacementText(JSON.stringify(raw), 'x.json').pcbs[0];
    expect(pcb.parts.some((p) => p.placementId === 'p-cut')).toBe(false);
    expect(pcb.boardCutouts!.some((c) => c.placementId === 'p-cut')).toBe(true);
  });
});
