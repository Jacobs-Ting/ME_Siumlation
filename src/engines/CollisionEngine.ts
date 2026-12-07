// Mechanical DRC rules. Geometry primitives live in CollisionGeometry.ts.
import type { Cutout, MEProjectState, PartInstance, ScrewSize } from '../models/types';
import type { AssemblyModel, Box3, EnclosureLayout } from './EnclosureEngine';
import type { BuildResult } from './BuildPipeline';
import type { KeepOutVolume } from './KeepOutEngine';
import { SCREWS } from '../libraries/ScrewLibrary';
import { externalConfidence } from '../libraries/ConnectorLibrary';
import { standoffHoleD, standoffZ } from './StandoffEngine';
import { FACE_ZH } from '../ui/i18n';
import { featureBody, placementIssues } from './PanelFeatureEngine';
import { textIssues } from './TextEngine';
import { PRODUCT_LABEL } from './ProductDetector';
import { bumpRect, rearCameras, receiverGrilles } from './ProductEngine';
import type { SideFace4 } from '../models/types';
import { angleRanges, antennaObstacles, antennaPose, poseHits, resolveAntennas, sweepHits } from './AntennaEngine';
import { alignedCutoutValues, barrelBody, barrelCoverage, computeBarrel, hasThreadedBarrel, matingFor, type Barrel } from './ConnectorEngine';
import { newCutout } from './CutoutEngine';
import { faceFrame } from './CutoutEngine';
import { EPS, aabb2, aabbOverlap, bodyBox, clearance, partBody, unionBox, type Body } from './CollisionGeometry';

export type DrcStatus = 'PASS' | 'WARNING' | 'FAIL' | 'NOT VERIFIED';

export type AutoFix =
  | { kind: 'enclosure-grow'; label: string; dL: number; dW: number; dH: number }
  | { kind: 'standoff-height'; label: string; id: string }
  | { kind: 'standoff-od'; label: string; id: string; od: number }
  | { kind: 'cutout-size'; label: string; id: string; width: number; height: number; diameter: number }
  | { kind: 'clear-top'; label: string; value: number }
  | { kind: 'clear-sides'; label: string; add: number }
  | { kind: 'cutout-align'; label: string; id: string | null; placementId: string; name: string; face: 'front' | 'rear' | 'left' | 'right'; cu: number; cv: number; diameter: number };

export interface DrcResult {
  id: string;
  ruleId: string;
  rule: string;
  status: DrcStatus;
  objA: string;
  objB: string;
  type: string;
  interference: number | null;
  required: number | null;
  actual: number | null;
  fix: string;
  focus: Box3 | null;
  objectIds: string[];
  autoFix?: AutoFix;
}

export interface DrcInput {
  state: MEProjectState;
  assembly: AssemblyModel;
  layout: EnclosureLayout;
  keepOuts: KeepOutVolume[];
  build: BuildResult | null;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;
type Push = (r: Omit<DrcResult, 'id'>) => void;

export function runDrc(inp: DrcInput): DrcResult[] {
  const out: DrcResult[] = [];
  let n = 0;
  const push: Push = (r) => out.push({ ...r, id: `drc-${n++}` });
  const ctx = makeCtx(inp, out, push);
  ruleWalls(ctx);
  ruleStandoffs(ctx);
  ruleMechanical(ctx);
  ruleConnectors(ctx);
  ruleKeepOuts(ctx);
  rulePanel(ctx);
  ruleText(ctx);
  ruleAntenna(ctx);
  ruleProduct(ctx);
  ruleMisc(ctx);
  return out;
}

interface Ctx {
  inp: DrcInput;
  out: DrcResult[];
  push: Push;
  partBodies: Body[];
  standoffBodies: Body[];
  ribBodies: Body[];
  bossBodies: Body[];
  hsBodies: Body[];
  boardBodies: Body[];
  pairCheck: (ruleId: string, rule: string, as: Body[], bs: Body[], req: number, fixText: string, skip?: (a: Body, b: Body) => boolean) => void;
}

function makeCtx(inp: DrcInput, out: DrcResult[], push: Push): Ctx {
  const { state, assembly: A, layout: L } = inp;
  const inner = L.inner;
  const standoffBodies: Body[] = [];
  const ribBodies: Body[] = [];
  for (const s of state.standoffs) {
    const z = standoffZ(s, L);
    standoffBodies.push({ id: s.id, name: s.name, shape: { kind: 'cyl', cx: s.x, cy: s.y, r: s.od / 2 }, z0: z.z0, z1: z.z1 });
    if (s.ribs) for (let k = 0; k < s.ribCount; k++) {
      const ang = (360 / s.ribCount) * k + 45;
      const len = s.od / 2 + s.ribLength;
      const a = (ang * Math.PI) / 180;
      ribBodies.push({ id: s.id, name: `${s.name} rib ${k + 1}`, shape: { kind: 'obb', cx: s.x + (Math.cos(a) * len) / 2, cy: s.y + (Math.sin(a) * len) / 2, l: len, w: s.ribThickness, angleDeg: ang }, z0: z.z0, z1: z.z0 + Math.max(0.5, z.height * 0.6) });
    }
  }
  const pairCheck: Ctx['pairCheck'] = (ruleId, rule, as, bs, req, fixText, skip) => {
    let checked = 0, worst = Infinity, bad = 0;
    for (const a of as) for (const b of bs) {
      if (skip?.(a, b)) continue;
      checked++;
      if (!aabbOverlap(a, b, req + 0.01)) continue; // broad phase reject
      const c = clearance(a, b); // narrow phase
      worst = Math.min(worst, c);
      if (c < req - EPS) {
        bad++;
        const interfere = c < -EPS;
        push({ ruleId, rule, status: interfere ? 'FAIL' : 'WARNING', objA: a.name, objB: b.name, type: interfere ? '干涉' : '間距低於要求', interference: interfere ? r3(-c) : null, required: req, actual: r3(c), fix: fixText, focus: unionBox([bodyBox(a), bodyBox(b)]), objectIds: [a.id, b.id] });
      }
    }
    if (checked && !bad) push({ ruleId, rule, status: 'PASS', objA: `${as.length} 個物件`, objB: `${bs.length} 個物件`, type: '間距', interference: null, required: req, actual: Number.isFinite(worst) ? r3(worst) : null, fix: '', focus: null, objectIds: [] });
  };
  return {
    inp, out, push, pairCheck,
    partBodies: A.parts.map(partBody),
    standoffBodies, ribBodies,
    bossBodies: state.screwBosses.map((b) => ({ id: b.id, name: b.name, shape: { kind: 'cyl', cx: b.x, cy: b.y, r: b.od / 2 }, z0: inner.minZ, z1: inner.maxZ })),
    hsBodies: A.heatsinks.map((h) => ({ id: h.hs.id, name: h.hs.name, shape: { kind: 'obb', cx: h.cx, cy: h.cy, l: h.hs.length, w: h.hs.width, angleDeg: h.angleDeg }, z0: h.z0, z1: h.z1 })),
    boardBodies: A.boards.map((b) => ({ id: b.cfg.id, name: b.cfg.name, shape: { kind: 'obb', cx: (b.rect.minX + b.rect.maxX) / 2, cy: (b.rect.minY + b.rect.maxY) / 2, l: b.rect.maxX - b.rect.minX, w: b.rect.maxY - b.rect.minY, angleDeg: 0 }, z0: b.z0, z1: b.z1 })),
  };
}

function growFix(mode: 'auto' | 'manual', dL: number, dW: number, dH: number): AutoFix | undefined {
  if (mode === 'auto') return dL > 0 || dW > 0 ? { kind: 'clear-sides', label: `側邊淨空各加大 ${r3(Math.max(dL, dW) / 2)} mm`, add: r3(Math.max(dL, dW) / 2) } : undefined;
  return { kind: 'enclosure-grow', label: `放大外殼（長 +${r3(dL)}、寬 +${r3(dW)}、高 +${r3(dH)} mm）`, dL: r3(dL), dW: r3(dW), dH: r3(dH) };
}

function ruleWalls(c: Ctx) {
  const { state, assembly: A, layout: L } = c.inp;
  const e = state.enclosure, inner = L.inner;
  for (const b of A.boards) {
    const act = Math.min(b.rect.minX - inner.minX, inner.maxX - b.rect.maxX, b.rect.minY - inner.minY, inner.maxY - b.rect.maxY);
    const st: DrcStatus = act < -EPS ? 'FAIL' : act < e.assemblyGap - EPS ? 'WARNING' : 'PASS';
    const need = Math.max(0, e.assemblyGap - act) * 2;
    c.push({ ruleId: 'R01', rule: 'PCB 與外殼側壁', status: st, objA: b.cfg.name, objB: '側壁', type: act < 0 ? '干涉' : '間距', interference: act < 0 ? r3(-act) : null, required: e.assemblyGap, actual: r3(act), fix: st === 'PASS' ? '' : '加大外殼長寬或側邊淨空', focus: { ...b.rect, minZ: b.z0, maxZ: b.z1 }, objectIds: [b.cfg.id], autoFix: st !== 'PASS' ? growFix(e.mode, need, need, 0) : undefined });
  }
  const vertical = [
    ...A.parts.map((p) => ({ body: partBody(p), side: p.side, isHs: false, part: p as PartInstance | null })),
    ...c.hsBodies.map((b) => ({ body: b, side: A.heatsinks.find((h) => h.hs.id === b.id)!.part.side, isHs: true, part: null })),
  ];
  const sum = { top: { worst: Infinity, n: 0, bad: 0 }, bottom: { worst: Infinity, n: 0, bad: 0 } };
  // one Auto Fix that clears the worst top-side shortfall (not just the clicked item)
  const topNeed = Math.max(0, ...vertical.filter((v) => v.side === 'top').map((v) => e.clearTop - (inner.maxZ - v.body.z1)));
  const ph = L.product?.type === 'phone' && state.product.phone.features.cameraBump ? state.product.phone : null;
  const inBump = new Set(ph ? Object.entries(ph.cameraFacing).filter(([, f]) => f === 'rear').map(([k]) => k) : []);
  for (const v of vertical) {
    if (v.part && inBump.has(v.part.placementId)) continue; // rear cameras sink into the camera bump (checked by R21)
    const top = v.side === 'top';
    const act = top ? inner.maxZ - v.body.z1 : v.body.z0 - inner.minZ;
    const req = top ? e.clearTop : e.clearBottom;
    const s = sum[v.side];
    s.worst = Math.min(s.worst, act); s.n++;
    if (act < req - EPS) {
      s.bad++;
      const autoFix: AutoFix | undefined = top
        ? (e.mode === 'auto' ? undefined : growFix('manual', 0, 0, r3(topNeed)))
        : undefined;
      c.push({ ruleId: v.isHs ? 'R07' : top ? 'R02' : 'R03', rule: v.isHs ? '散熱器與外殼' : top ? '正面元件與上蓋' : '背面元件與下蓋', status: act < -EPS ? 'FAIL' : 'WARNING', objA: v.body.name, objB: top ? '上蓋' : '下蓋底板', type: act < 0 ? '干涉' : '間距低於要求', interference: act < 0 ? r3(-act) : null, required: req, actual: r3(act), fix: top ? '加高外殼（手動模式）或切換為自動模式' : '加大下方淨空（螺絲柱會隨之加高）', focus: bodyBox(v.body), objectIds: [v.body.id], autoFix });
    }
    if (v.part && externalConfidence(v.part) !== 'internal') continue; // connectors: R08
    const bb = aabb2(v.body.shape);
    const xy = Math.min(bb.minX - inner.minX, inner.maxX - bb.maxX, bb.minY - inner.minY, inner.maxY - bb.maxY);
    if (xy < -EPS) c.push({ ruleId: 'R02b', rule: '元件與側壁', status: 'FAIL', objA: v.body.name, objB: '側壁', type: '干涉', interference: r3(-xy), required: 0, actual: r3(xy), fix: '加大側邊淨空或外殼尺寸', focus: bodyBox(v.body), objectIds: [v.body.id], autoFix: growFix(e.mode, -xy * 2 + 0.5, -xy * 2 + 0.5, 0) });
  }
  for (const side of ['top', 'bottom'] as const) {
    const s = sum[side];
    if (!s.n || s.bad) continue;
    c.push({ ruleId: side === 'top' ? 'R02' : 'R03', rule: side === 'top' ? '正面元件與上蓋' : '背面元件與下蓋', status: 'PASS', objA: `${s.n} 個${side === 'top' ? '正面' : '背面'}物件`, objB: side === 'top' ? '上蓋' : '下蓋', type: '間距', interference: null, required: side === 'top' ? e.clearTop : e.clearBottom, actual: r3(s.worst), fix: '', focus: null, objectIds: [] });
  }
}

function ruleStandoffs(c: Ctx) {
  const { state, assembly: A, layout: L } = c.inp;
  const rules = state.collisionRules, inner = L.inner;
  const pcbZ = A.boards[0]?.z0 ?? 0;
  for (const s of state.standoffs) {
    const body = c.standoffBodies.find((b) => b.id === s.id)!;
    const dz = body.z1 - pcbZ;
    if (Math.abs(dz) > 0.01) c.push({ ruleId: 'R04a', rule: 'PCB 螺絲柱高度', status: 'FAIL', objA: s.name, objB: 'PCB 底面', type: dz < 0 ? '有間隙（PCB 未被支撐）' : '干涉（將 PCB 頂起）', interference: dz > 0 ? r3(dz) : null, required: 0, actual: r3(-dz), fix: '將螺絲柱高度設為自動', focus: bodyBox(body), objectIds: [s.id], autoFix: s.locked ? undefined : { kind: 'standoff-height', label: '高度改為自動（底板至 PCB 底面）', id: s.id } });
    const hd = standoffHoleD(s);
    const wall = (s.od - hd) / 2;
    if (wall < rules.minStandoffWall - EPS) c.push({ ruleId: 'R04b', rule: '螺絲柱壁厚', status: 'WARNING', objA: s.name, objB: `${s.screw} 孔 Ø${hd}`, type: '壁厚不足', interference: null, required: rules.minStandoffWall, actual: r3(wall), fix: '加大外徑', focus: bodyBox(body), objectIds: [s.id], autoFix: s.locked ? undefined : { kind: 'standoff-od', label: `外徑改為 ${r3(hd + 2 * rules.minStandoffWall)} mm`, id: s.id, od: r3(hd + 2 * rules.minStandoffWall) } });
    const hole = A.boards.flatMap((b) => b.pcb.holes).find((h) => h.id === s.holeId);
    if (hole && s.od > hole.padDiameter + 0.01) c.push({ ruleId: 'R04c', rule: '螺絲柱與 PCB Pad', status: 'WARNING', objA: s.name, objB: hole.name, type: '接觸面大於 Pad', interference: r3((s.od - hole.padDiameter) / 2), required: hole.padDiameter, actual: s.od, fix: '確認固定孔周圍的 PCB 背面淨空，或縮小外徑', focus: bodyBox(body), objectIds: [s.id] });
    if (hole && Math.hypot(hole.cx - s.x, hole.cy - s.y) > 0.05) c.push({ ruleId: 'R04f', rule: '螺絲柱與 PCB 孔位對齊', status: 'FAIL', objA: s.name, objB: hole.name, type: '未對齊', interference: r3(Math.hypot(hole.cx - s.x, hole.cy - s.y)), required: 0, actual: r3(Math.hypot(hole.cx - s.x, hole.cy - s.y)), fix: '將螺絲柱移至孔中心', focus: bodyBox(body), objectIds: [s.id] });
    if (!hole && A.boards.some((b) => s.x >= b.rect.minX && s.x <= b.rect.maxX && s.y >= b.rect.minY && s.y <= b.rect.maxY)) c.push({ ruleId: 'R04d', rule: '螺絲柱下方沒有 PCB 固定孔', status: 'WARNING', objA: s.name, objB: 'PCB', type: '支撐點沒有對應固定孔', interference: null, required: null, actual: null, fix: '確認該處 PCB 背面沒有銅箔或元件', focus: bodyBox(body), objectIds: [s.id] });
    const xy = Math.min(s.x - s.od / 2 - inner.minX, inner.maxX - s.x - s.od / 2, s.y - s.od / 2 - inner.minY, inner.maxY - s.y - s.od / 2);
    if (xy < -EPS) c.push({ ruleId: 'R04e', rule: '螺絲柱與側壁', status: 'WARNING', objA: s.name, objB: '側壁', type: '與側壁相連', interference: r3(-xy), required: 0, actual: r3(xy), fix: '螺絲柱會與側壁合併，請確認是否為設計意圖', focus: bodyBox(body), objectIds: [s.id] });
  }
  // PCB resting on standoffs and screws through legal holes are design-intent contacts: the PCB
  // body itself is not tested against its own standoffs / screws.
  c.pairCheck('R04', 'PCB 螺絲柱與元件', c.standoffBodies, c.partBodies, rules.minComponentToStandoff, '移動螺絲柱（限使用者新增者）或縮小外徑');
  if (c.ribBodies.length) c.pairCheck('R11', '補強肋與元件', c.ribBodies, c.partBodies, rules.minComponentToStandoff, '停用補強肋或縮短肋片長度');
}

function ruleMechanical(c: Ctx) {
  const { state, assembly: A, layout: L } = c.inp;
  const rules = state.collisionRules, inner = L.inner;
  if (c.bossBodies.length) c.pairCheck('R05', '組裝柱與 PCB／元件', c.bossBodies, [...c.boardBodies, ...c.partBodies], rules.minComponentToMech, '將組裝柱移出 PCB 外框，或放大外殼');
  const screwBodies: Body[] = [];
  for (const b of A.boards) for (const h of b.pcb.holes) {
    const lib = SCREWS[h.screwSize as ScrewSize] ?? SCREWS.M2;
    screwBodies.push({ id: `screw-${h.id}`, name: `${h.screwSize} 螺絲頭・${h.name}`, shape: { kind: 'cyl', cx: h.cx, cy: h.cy, r: lib.headD / 2 }, z0: b.z1, z1: b.z1 + lib.headH });
    const so = state.standoffs.find((s) => s.holeId === h.id);
    const z = so ? standoffZ(so, L) : null;
    const tip = so && z ? z.z1 - Math.min(so.engagement, z.height) : b.z0 - 4;
    screwBodies.push({ id: `screw-${h.id}`, name: `${h.screwSize} 螺桿・${h.name}`, shape: { kind: 'cyl', cx: h.cx, cy: h.cy, r: lib.nominal / 2 }, z0: tip, z1: b.z1 });
  }
  c.pairCheck('R06', '螺絲與元件', screwBodies, c.partBodies, rules.minComponentToMech, '改用較小的螺絲頭，或確認固定孔附近的元件擺放');
  for (const s of screwBodies.filter((x) => x.name.includes('螺絲頭'))) {
    const act = inner.maxZ - s.z1;
    if (act < -EPS) c.push({ ruleId: 'R06b', rule: '螺絲頭與上蓋', status: 'FAIL', objA: s.name, objB: '上蓋', type: '干涉', interference: r3(-act), required: 0, actual: r3(act), fix: '加大上方淨空', focus: bodyBox(s), objectIds: [s.id] });
  }
  if (c.hsBodies.length) c.pairCheck('R07b', '散熱器與元件', c.hsBodies, c.partBodies, rules.minComponentToMech, '縮小散熱器尺寸', (a, b) => A.heatsinks.find((h) => h.hs.id === a.id)?.part.placementId === b.id);
}

function ruleConnectors(c: Ctx) {
  const { state, assembly: A, layout: L } = c.inp;
  const inner = L.inner, tol = state.collisionRules.cutoutCoverTolerance;
  const boardRect = A.boards[0]?.rect ?? A.rect;
  const barrels: Barrel[] = [];
  for (const p of A.parts) {
    if (!hasThreadedBarrel(p)) continue;
    const b = computeBarrel(p, matingFor(state, p.placementId), boardRect, L);
    barrels.push(b);
    const focus: Box3 = { ...{ minX: Math.min(p.aabb.minX, b.axis === 'x' ? Math.min(b.from, b.to) : b.u - b.r), maxX: Math.max(p.aabb.maxX, b.axis === 'x' ? Math.max(b.from, b.to) : b.u + b.r), minY: Math.min(p.aabb.minY, b.axis === 'y' ? Math.min(b.from, b.to) : b.u - b.r), maxY: Math.max(p.aabb.maxY, b.axis === 'y' ? Math.max(b.from, b.to) : b.u + b.r) }, minZ: b.z - b.r, maxZ: b.z + b.r };
    const linked = state.cutouts.find((x) => x.linkedPlacementId === p.placementId);
    const cut = linked ?? state.cutouts.find((x) => barrelCoverage(x, b, 0) >= 0);
    const v = alignedCutoutValues(b);
    const fix: AutoFix = { kind: 'cutout-align', label: cut ? '將開孔對齊螺紋接頭（圓孔、置中）' : '新增對齊螺紋接頭的開孔', id: cut?.id ?? null, placementId: p.placementId, name: `開孔・${p.def.name}`, face: b.face, cu: v.cu, cv: v.cv, diameter: v.diameter };
    const base = { ruleId: 'R08', rule: '螺紋接頭穿出外殼', objA: `${p.def.name}（螺紋 Ø${(2 * b.r).toFixed(2)}，伸出 ${(Math.abs(b.to - b.wall)).toFixed(1)} mm）`, focus };
    if (!cut) { c.push({ ...base, status: 'FAIL', objB: `${FACE_ZH[b.face]}側壁`, type: '螺紋接頭穿過側壁但沒有開孔', interference: null, required: null, actual: null, fix: '新增開孔', objectIds: [p.placementId], autoFix: fix }); continue; }
    if (cut.locked) fix.label += '（開孔已鎖定，請先解鎖）';
    const cov = barrelCoverage(cut, b, tol);
    if (cov < -EPS) c.push({ ...base, status: 'FAIL', objB: cut.name, type: cut.face !== b.face ? `開孔在${FACE_ZH[cut.face]}，但接頭朝向${FACE_ZH[b.face]}` : '開孔未完整包覆螺紋接頭（位置或孔徑不符）', interference: Number.isFinite(cov) ? r3(-cov) : null, required: tol, actual: Number.isFinite(cov) ? r3(cov) : null, fix: '對齊並調整開孔', objectIds: [p.placementId, cut.id], autoFix: cut.locked ? undefined : fix });
    else if (cut.status === 'draft') c.push({ ...base, status: 'NOT VERIFIED', objB: cut.name, type: '草稿開孔已包覆螺紋接頭；螺紋規格、伸出長度與軸心高度為暫定值', interference: null, required: tol, actual: r3(cov), fix: '對照 datasheet 確認後，將開孔標記為已確認', objectIds: [p.placementId, cut.id] });
    else c.push({ ...base, status: 'PASS', objB: cut.name, type: '開孔包覆螺紋接頭', interference: null, required: tol, actual: r3(cov), fix: '', objectIds: [p.placementId, cut.id] });
  }
  if (barrels.length) {
    const others = [...c.standoffBodies, ...c.ribBodies, ...c.bossBodies, ...c.hsBodies, ...c.partBodies];
    c.pairCheck('R08b', '螺紋接頭與機構件／元件', barrels.map(barrelBody), others, state.collisionRules.minComponentToMech, '調整接頭方向或移動機構件', (a, o) => a.id === o.id);
  }
  for (const p of A.parts) {
    const conf = externalConfidence(p);
    if (conf === 'internal' || hasThreadedBarrel(p)) continue;
    const bb = p.aabb;
    const d = { left: bb.minX - inner.minX, right: inner.maxX - bb.maxX, front: bb.minY - inner.minY, rear: inner.maxY - bb.maxY };
    const face = (Object.keys(d) as (keyof typeof d)[]).reduce((a, b) => (d[a] < d[b] ? a : b));
    const crosses = d[face] < -EPS;
    const cut = state.cutouts.find((x) => x.linkedPlacementId === p.placementId) ?? state.cutouts.find((x) => x.face === face && covers(x, p, face, 0) >= 0);
    const focus: Box3 = { ...bb, minZ: p.z0, maxZ: p.z1 };
    const base = { ruleId: 'R08', objA: p.def.name, focus };
    if (!cut) {
      if (crosses) c.push({ ...base, rule: '連接器與側壁', status: 'FAIL', objB: `${FACE_ZH[face]}側壁`, type: '干涉', interference: r3(-d[face]), required: 0, actual: r3(d[face]), fix: '在此面新增開孔', objectIds: [p.placementId] });
      else c.push({ ...base, rule: '連接器與開孔', status: conf === 'external' ? 'WARNING' : 'NOT VERIFIED', objB: `${FACE_ZH[face]}側壁`, type: conf === 'external' ? '外部連接器沒有開孔' : '無法判斷連接器為內部或外部', interference: null, required: null, actual: r3(d[face]), fix: conf === 'external' ? '新增或採用建議的開孔' : '請判斷此連接器是否需要外殼開孔（開孔分頁 → 自動開孔建議）', objectIds: [p.placementId] });
      continue;
    }
    if (cut.face !== face) {
      c.push({ ...base, rule: '連接器與開孔', status: 'WARNING', objB: cut.name, type: `開孔在${FACE_ZH[cut.face]}，但連接器最靠近${FACE_ZH[face]}`, interference: null, required: null, actual: null, fix: '請確認開孔所在面', objectIds: [p.placementId, cut.id] });
      continue;
    }
    const cov = covers(cut, p, cut.face, tol);
    if (cov === -Infinity) c.push({ ...base, rule: '連接器與開孔', status: 'NOT VERIFIED', objB: cut.name, type: `${cut.shape === 'dshape' ? 'D 形' : '自訂'}開孔無法以解析方式評估覆蓋`, interference: null, required: tol, actual: null, fix: '請用剖面圖目視確認', objectIds: [p.placementId, cut.id] });
    else if (cov < -EPS) {
      const alongX = cut.face === 'front' || cut.face === 'rear';
      const w = (alongX ? bb.maxX - bb.minX : bb.maxY - bb.minY) + 2 * tol + 2 * Math.abs(cut.cu - (alongX ? (bb.minX + bb.maxX) / 2 : (bb.minY + bb.maxY) / 2));
      const h = p.z1 - p.z0 + 2 * tol + 2 * Math.abs(cut.cv - (p.z0 + p.z1) / 2);
      c.push({ ...base, rule: '連接器與開孔', status: 'FAIL', objB: cut.name, type: '開孔小於連接器包絡', interference: r3(-cov), required: tol, actual: r3(cov), fix: '加大開孔', objectIds: [p.placementId, cut.id], autoFix: cut.locked ? undefined : { kind: 'cutout-size', label: '加大開孔以覆蓋連接器包絡', id: cut.id, width: r3(w - 2 * cut.tolerance + 0.01), height: r3(h - 2 * cut.tolerance + 0.01), diameter: r3(Math.hypot(w, h) - 2 * cut.tolerance + 0.01) } });
    } else if (cut.status === 'draft') c.push({ ...base, rule: '連接器與開孔', status: 'NOT VERIFIED', objB: cut.name, type: '草稿開孔可覆蓋 JSON 包絡', interference: null, required: tol, actual: r3(cov), fix: '輸入 datasheet 的對接尺寸後，將開孔標記為已確認', objectIds: [p.placementId, cut.id] });
    else c.push({ ...base, rule: '連接器與開孔', status: 'PASS', objB: cut.name, type: '開孔可覆蓋連接器包絡', interference: null, required: tol, actual: r3(cov), fix: '', objectIds: [p.placementId, cut.id] });
  }
}

function rulePanel(c: Ctx) {
  const { state, layout: L } = c.inp;
  const e = state.enclosure;
  if (!state.panelFeatures.length) return;
  const bodies = state.panelFeatures.map((f) => featureBody(f, L, faceFrame(f.face, L, e.wall, e.upperT, e.lowerT)));
  c.pairCheck('R17', '狀態燈／按鈕本體與內部物件', bodies, [...c.boardBodies, ...c.partBodies, ...c.standoffBodies, ...c.bossBodies, ...c.hsBodies], state.collisionRules.minComponentToMech, '移動狀態燈／按鈕位置，或縮短背後本體深度', (a, b) => { const f = state.panelFeatures.find((x) => x.id === a.id); return !!f?.actuates && (f.actuates === b.id || c.boardBodies.some((bb) => bb.id === b.id)); });
  for (const f of state.panelFeatures) {
    const issues = placementIssues(f, state.panelFeatures, state.cutouts, L, e.wall, e.upperT, e.lowerT);
    for (const i of issues) c.push({ ruleId: 'R18', rule: '狀態燈／按鈕面板位置', status: 'WARNING', objA: f.name, objB: i.other ?? FACE_ZH[f.face], type: i.message, interference: null, required: null, actual: null, fix: '調整位置（可在 3D 中拖曳或用屬性面板的微調按鈕）', focus: null, objectIds: [f.id] });
    if (!issues.length) c.push({ ruleId: 'R18', rule: '狀態燈／按鈕面板位置', status: 'PASS', objA: f.name, objB: FACE_ZH[f.face], type: '位置有效', interference: null, required: null, actual: null, fix: '', focus: null, objectIds: [f.id] });
  }
}

function ruleText(c: Ctx) {
  const { state, layout: L } = c.inp;
  const e = state.enclosure;
  for (const t of state.texts) {
    const issues = textIssues(t, L, e.wall, e.upperT, e.lowerT, { cutouts: state.cutouts, features: state.panelFeatures, texts: state.texts, minWall: state.collisionRules.minPrintableWall });
    const label = `「${t.text.split('\n')[0].slice(0, 16)}」`;
    for (const i of issues) c.push({ ruleId: 'R19', rule: '外殼文字', status: i.level, objA: `${t.name} ${label}`, objB: FACE_ZH[t.face], type: i.message, interference: null, required: null, actual: null, fix: i.kind === 'depth' ? '減少雕刻深度或加大壁厚' : i.kind === 'small' ? '加大字級，或改用印刷／雷雕' : i.kind === 'nooutline' ? '輸入文字內容' : '調整文字位置、字級或旋轉', focus: null, objectIds: [t.id] });
    if (!issues.length) c.push({ ruleId: 'R19', rule: '外殼文字', status: 'PASS', objA: `${t.name} ${label}`, objB: FACE_ZH[t.face], type: '位置與深度有效', interference: null, required: null, actual: null, fix: '', focus: null, objectIds: [t.id] });
  }
}

function ruleAntenna(c: Ctx) {
  const { state, assembly: A, layout: L } = c.inp;
  if (!state.antennas.length) return;
  const { ok, missing } = resolveAntennas(state, A, L);
  const R = 'R20', rule = '天線（選配）干涉';
  for (const a of missing) c.push({ ruleId: R, rule, status: 'NOT VERIFIED', objA: a.name, objB: '—', type: '找不到要鎖付的 SMA／RP-SMA 接頭（可能已被移除或改判為內部連接器）', interference: null, required: null, actual: null, fix: '刪除此天線，或重新指定接頭', focus: null, objectIds: [a.id] });
  const req = Math.max(0.5, state.collisionRules.minComponentToMech);
  for (const x of ok) {
    const a = x.antenna;
    const pose = antennaPose(a, x.barrel);
    const pts = [pose.start, pose.hinge, pose.tip];
    const focus: Box3 = { minX: Math.min(...pts.map((p) => p[0])) - 6, maxX: Math.max(...pts.map((p) => p[0])) + 6, minY: Math.min(...pts.map((p) => p[1])) - 6, maxY: Math.max(...pts.map((p) => p[1])) + 6, minZ: Math.min(...pts.map((p) => p[2])) - 6, maxZ: Math.max(...pts.map((p) => p[2])) + 6 };
    const base = { ruleId: R, rule, objA: `${a.name}（${x.part.def.name}，${a.angle}°）`, focus, required: req };
    const wantRp = x.part.connector === 'RP-SMA', isRp = a.plug === 'rp-sma';
    if (wantRp !== isRp) c.push({ ...base, status: 'WARNING', objB: x.part.def.name, type: `接頭極性不符：板上是 ${wantRp ? 'RP-SMA' : 'SMA'}，天線是 ${isRp ? 'RP-SMA' : 'SMA'}（螺紋相同可鎖上，但中心針腳無法導通）`, interference: null, actual: null, fix: '更換天線接頭型式', objectIds: [a.id, x.part.placementId] });
    const obs = antennaObstacles(state, A, L, x, ok);
    const hits = poseHits(pose, obs, req);
    for (const h of hits) c.push({ ...base, status: h.clearance < -EPS ? 'FAIL' : 'WARNING', objB: h.name, type: h.clearance < -EPS ? `目前角度下${SEG_ZH[h.seg]}與「${h.name}」干涉` : `目前角度下${SEG_ZH[h.seg]}與「${h.name}」間隙不足`, interference: h.clearance < 0 ? r3(-h.clearance) : null, actual: r3(h.clearance), fix: h.seg === 'nut' ? '加長接頭伸出長度，或移開周邊物件' : '調整折疊角度／方向，或移開周邊物件', objectIds: [a.id] });
    const sw = sweepHits(a, x.barrel, obs);
    const blocked = sw;
    if (blocked.length) {
      const names = [...new Set(blocked.flatMap((s) => s.hits.map((h) => h.name)))];
      const worst = Math.min(...blocked.flatMap((s) => s.hits.map((h) => h.clearance)));
      c.push({ ...base, status: 'WARNING', objB: names.join('、'), type: `折疊到 ${angleRanges(blocked.map((s) => s.angle))} 時會碰到${names.map((n) => `「${n}」`).join('')}，無法完整折動 0–90°`, interference: r3(-worst), actual: r3(worst), fix: '改變折疊方向（旋轉）、加長接頭伸出，或移開周邊物件', objectIds: [a.id] });
    }
    if (!hits.length && !blocked.length && wantRp === isRp) c.push({ ...base, status: 'PASS', objB: '外殼／桌面／周邊物件', type: '目前角度與 0–90° 折疊範圍皆無干涉', interference: null, actual: null, fix: '', objectIds: [a.id] });
  }
}
function ruleProduct(c: Ctx) {
  const { state, assembly: A, layout: L } = c.inp;
  const P = L.product, prod = state.product;
  if (!P) return;
  const R = 'R21', e = state.enclosure;
  const info = (rule: string, status: DrcStatus, objA: string, type: string, fix = '', objectIds: string[] = [], extra: Partial<DrcResult> = {}) =>
    c.push({ ruleId: R, rule, status, objA, objB: PRODUCT_LABEL[P.type], type, interference: null, required: null, actual: null, fix, focus: null, objectIds, ...extra });
  if (P.type === 'phone') {
    const ph = prod.phone;
    const bump = ph.features.cameraBump && bumpRect(A, ph) ? ph.bumpH : 0;
    info('整機尺寸', 'PASS', '機身', `${L.length.toFixed(1)} × ${L.width.toFixed(1)} × ${L.height.toFixed(2)} mm${bump ? `（相機凸台另加 ${bump} mm）` : ''}`);
    if (P.battery) {
      const b = P.battery;
      const body = { id: 'battery', name: '電池', shape: { kind: 'obb' as const, cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, l: b.maxX - b.minX, w: b.maxY - b.minY, angleDeg: 0 }, z0: b.minZ, z1: b.maxZ };
      c.pairCheck(R, '電池與元件／機構件', [body], [...c.partBodies, ...c.standoffBodies, ...c.boardBodies], 0.3, '調整電池尺寸或改為手動尺寸');
      if (P.subFpc) info('主板－小板 FPC', P.subFpc.length > 90 ? 'WARNING' : 'PASS', '主板－小板 FPC', `從小板「${P.subFpc.connector}」接到主板${P.subFpc.mainConnector ? `「${P.subFpc.mainConnector}」` : '板邊（主板未偵測到 BTB／FPC 連接器）'}，路徑長約 ${P.subFpc.length.toFixed(1)} mm（寬 ${P.subFpc.width.toFixed(1)} mm，${P.subFpc.under ? '兩端連接器都在背面，走電池下方（電池墊高 0.4 mm）' : '走電池上方'}）${P.subFpc.length > 90 ? '：偏長，訊號完整性與阻抗需特別注意' : ''}`, P.subFpc.mainConnector ? '' : '在主板加上連接小板的 BTB／FPC 連接器', [P.subFpc.connectorId]);
      if (P.fpc) info('電池 FPC', P.fpc.length > 40 ? 'WARNING' : 'PASS', '電池 FPC', `接到「${P.fpc.connector}」，路徑長約 ${P.fpc.length.toFixed(1)} mm（寬 ${P.fpc.width.toFixed(1)} mm）${P.fpc.length > 40 ? '：偏長，壓降與組裝摺疊較困難' : ''}`, P.fpc.length > 40 ? '把電池接頭移近電池，或調整電池位置' : '', [P.fpc.connectorId]);
      else info('電池 FPC', 'NOT VERIFIED', '電池 FPC', '未偵測到電池接頭（名稱或類型含「電池」／Battery），無法繪出 FPC', '在 STRATUM 為電池 BTB 接頭命名');
    }
    if (ph.features.antennaBreaks) {
      if (ph.frameMaterial === 'plastic') info('天線斷點', 'NOT VERIFIED', '中框', '塑膠中框通常不需要斷點（天線多為 LDS／FPC），斷點只會切開外殼', '關閉「天線斷點」或改用金屬中框');
      if (!ph.antennaContacts.length) info('天線斷點', 'NOT VERIFIED', '天線饋點', '沒有指定天線彈片／Pogo 饋點，無法自動定位斷點', '在產品視窗勾選天線饋點元件');
      const open = [...state.cutouts.map((x) => ({ name: x.name, face: x.face, u: x.cu, hw: (x.shape === 'circle' ? x.diameter / 2 : x.width / 2) + x.tolerance })),
        ...state.panelFeatures.map((f) => ({ name: f.name, face: f.face, u: f.cu, hw: (f.size / 2) + f.clearance }))];
      for (const b of ph.breaks) {
        const name = `斷點（${FACE_ZH[b.face]} ${b.u.toFixed(1)}）`;
        if (b.width < 0.8) info('天線斷點寬度', 'WARNING', name, `斷點寬度 ${b.width} mm 偏窄（典型 1.0–1.5 mm），寄生電容會使頻率偏移`, '加寬到 1.0 mm 以上', [], { required: 0.8, actual: b.width });
        for (const o of open) if (o.face === b.face && Math.abs(o.u - b.u) < o.hw + b.width / 2 + 1.5) info('天線斷點與開孔', 'WARNING', name, `與「${o.name}」太近，會削弱中框結構並影響天線`, '移開斷點或開孔');
        const ou = b.face === 'front' || b.face === 'rear' ? [L.outer.minX, L.outer.maxX] : [L.outer.minY, L.outer.maxY];
        if (b.u - b.width / 2 < ou[0] + L.outerRadius || b.u + b.width / 2 > ou[1] - L.outerRadius) info('天線斷點位置', 'WARNING', name, '斷點落在圓角上，加工與注塑填充較困難', '移到直線段');
      }
      for (const id of ph.antennaContacts) {
        const p = A.parts.find((q) => q.placementId === id);
        if (!p) { info('天線饋點', 'NOT VERIFIED', id, '找不到此饋點元件'); continue; }
        const i = L.inner;
        const g: [SideFace4, number][] = [['left', p.aabb.minX - i.minX], ['right', i.maxX - p.aabb.maxX], ['front', p.aabb.minY - i.minY], ['rear', i.maxY - p.aabb.maxY]];
        const [face, gap] = g.reduce((x, y) => (y[1] < x[1] ? y : x));
        const u = face === 'front' || face === 'rear' ? p.cx : p.cy;
        const focus = { ...p.aabb, minZ: p.z0, maxZ: p.z1 };
        let warned = false;
        if (gap > 2) { warned = true; info('天線饋點與中框', 'WARNING', p.def.name, `彈片距${FACE_ZH[face]}中框內壁 ${gap.toFixed(2)} mm，可能接觸不到（典型壓縮行程 0.3–1.0 mm）`, '把饋點移近板邊，或在中框加內凸接觸點', [p.placementId], { actual: r3(gap), required: 2, focus }); }
        const near = ph.breaks.filter((b) => b.face === face).map((b) => Math.abs(b.u - u) - b.width / 2);
        if (!near.length) info('天線饋點與斷點', 'WARNING', p.def.name, `饋點所在的${FACE_ZH[face]}中框沒有斷點，天線段會直接接地`, '重新產生自動斷點，或手動加斷點', [p.placementId], { focus });
        else if (Math.min(...near) < 2) info('天線饋點與斷點', 'WARNING', p.def.name, `饋點距斷點僅 ${Math.min(...near).toFixed(2)} mm`, '斷點與饋點保持 ≥ 2 mm', [p.placementId], { actual: r3(Math.min(...near)), required: 2, focus });
        else if (!warned) info('天線饋點', 'PASS', p.def.name, `接觸${FACE_ZH[face]}中框（間距 ${gap.toFixed(2)} mm），最近斷點 ${Math.min(...near).toFixed(1)} mm`, '', [p.placementId]);
      }
    }
    if (ph.features.cameraBump) for (const cm of rearCameras(A, ph)) {
      const room = cm.z0 - (L.outer.minZ - ph.bumpH + 0.6);
      info('相機凸台', room < -EPS ? 'FAIL' : 'PASS', cm.def.name, room < -EPS ? `模組超出凸台 ${(-room).toFixed(2)} mm` : `模組在凸台內（剩餘 ${room.toFixed(2)} mm）`, room < -EPS ? '加高相機凸台' : '', [cm.placementId], { actual: r3(room), required: 0 });
    }
    if (c.inp.build?.phone) {
      const segs = c.inp.build.phone.segments;
      const ants = segs.filter((x) => x.antenna);
      info('中框天線段', ants.length ? 'PASS' : ph.features.antennaBreaks && ph.antennaContacts.length ? 'WARNING' : 'NOT VERIFIED', '中框', `中框被斷點分成 ${segs.length} 段，其中 ${ants.length} 段有饋點：${ants.map((x) => `${x.length.toFixed(0)} mm（λ/4 粗估 ${(75000 / Math.max(1, x.length)).toFixed(0)} MHz）`).join('、') || '無'}`, ants.length ? '' : '確認斷點有完全切斷中框，且饋點靠近中框');
      for (const x of segs) if (x.feeds.length > 1) {
        const ps = x.feeds.map((id) => A.parts.find((p) => p.placementId === id)).filter((p): p is NonNullable<typeof p> => !!p);
        let span = 0;
        for (const p of ps) for (const q of ps) span = Math.max(span, Math.hypot(p.cx - q.cx, p.cy - q.cy));
        if (span <= 10) info('中框天線段', 'PASS', '中框', `同一段上有 ${ps.length} 個彈片、間距 ${span.toFixed(1)} mm，視為同一支天線的饋點＋接地點`, '', x.feeds);
        else info('中框天線段', 'WARNING', '中框', `同一段中框上有 ${ps.length} 個彈片、相距 ${span.toFixed(1)} mm，若屬不同天線會互相耦合`, '在彈片之間加斷點', x.feeds);
      }
    }
    if (ph.features.receiverGrille) {
      const gs = receiverGrilles(A, ph);
      if (!gs.length) info('聽筒網孔', 'NOT VERIFIED', '聽筒網孔', '沒有找到正面的聽筒（名稱含 Receiver／聽筒）', '確認聽筒在 PCB 正面');
      for (const g of gs) {
        const open = g.holes.length * Math.PI * (ph.grille.holeD / 2) ** 2;
        const area = (g.part.aabb.maxX - g.part.aabb.minX) * (g.part.aabb.maxY - g.part.aabb.minY);
        info('聽筒網孔', 'PASS', g.part.def.name, `前蓋玻璃橫排 ${g.holes.length} 孔 Ø${ph.grille.holeD} mm（孔距 ${ph.grille.pitch} mm），開孔面積 ${open.toFixed(1)} mm²（聽筒面積的 ${((open / area) * 100).toFixed(0)}%）`, '', [g.part.placementId]);
      }
    }
    const cams = Object.entries(ph.cameraFacing).filter(([, f]) => f !== 'none');
    if (cams.length) info('相機', 'NOT VERIFIED', `${cams.length} 個相機模組`, '鏡頭開孔與凸台依 JSON 外形推估（開孔 ≈ 模組短邊 70%），請依模組 datasheet 確認視角與鏡片尺寸');
    info('產品樣板', 'NOT VERIFIED', '手機', '概念設計：卡扣、肋位、背膠、防水結構與玻璃／中框公差未納入');
  } else if (P.type === 'watch') {
    const w = prod.watch;
    if (w.sensorWindow && !w.sensorPart) info('感測器窗', 'NOT VERIFIED', '背蓋感測器窗', '未指定心率／血氧感測器，窗口放在錶殼中心', '在產品設定選擇感測器元件');
    if (P.display && (P.display.maxX - P.display.minX > L.inner.maxX - L.inner.minX + EPS)) info('顯示窗', 'WARNING', '顯示窗', '顯示窗大於錶殼內腔，邊框會被切穿', '縮小顯示窗尺寸');
    info('錶耳', 'PASS', '錶耳', w.lugs ? `錶帶寬度 ${w.lugWidth} mm（彈簧棒孔 Ø1.1）` : '未加錶耳');
  } else if (P.type === 'tws-bud') {
    const o = L.outer;
    const Rr = Math.max(1, Math.min(o.maxX - o.minX, o.maxY - o.minY, o.maxZ - o.minZ) / 2 - 0.01), ri = Math.max(0.5, Rr - e.wall);
    const c0 = [o.minX + Rr, o.minY + Rr, o.minZ + Rr], c1 = [o.maxX - Rr, o.maxY - Rr, o.maxZ - Rr];
    const out = (x: number, y: number, z: number) => Math.hypot(Math.max(c0[0] - x, 0, x - c1[0]), Math.max(c0[1] - y, 0, y - c1[1]), Math.max(c0[2] - z, 0, z - c1[2])) - ri;
    let worst = -Infinity, who = '';
    const check = (name: string, b: { minX: number; maxX: number; minY: number; maxY: number }, z0: number, z1: number) => {
      for (const x of [b.minX, b.maxX]) for (const y of [b.minY, b.maxY]) for (const z of [z0, z1]) { const d = out(x, y, z); if (d > worst) { worst = d; who = name; } }
    };
    for (const p of A.parts) check(p.def.name, p.aabb, p.z0, p.z1);
    for (const b of A.boards) check(b.cfg.name, b.rect, b.z0, b.z1);
    info('耳機內腔', worst > 0.05 ? 'FAIL' : 'PASS', who || '元件', worst > 0.05 ? `「${who}」的角落超出圓弧內腔 ${worst.toFixed(2)} mm` : '所有元件都在圓弧內腔內', worst > 0.05 ? '加大淨空，或把高元件移到中央' : '', [], { actual: r3(-worst) });
    info('產品樣板', 'NOT VERIFIED', 'TWS 耳機', '概念外型：未依人耳資料調整，不保證配戴舒適度與密合度');
  }
}

const SEG_ZH = { nut: '天線螺帽', sleeve: '天線底座', body: '天線本體' } as const;

function padBodies(c: Ctx): Body[] {
  const { state, assembly: A, layout: L } = c.inp;
  const res: Body[] = [];
  for (const pad of state.thermalPads) {
    const p = A.parts.find((q) => q.placementId === pad.placementId);
    if (!p || pad.type === 'ic-heatsink') continue;
    const top = p.side === 'top';
    res.push({ id: pad.id, name: pad.name, shape: { kind: 'obb', cx: p.cx, cy: p.cy, l: p.bodyL, w: p.bodyW, angleDeg: p.angleDeg }, z0: top ? p.z1 : Math.max(L.inner.minZ, p.z0 - pad.thickness), z1: top ? Math.min(L.inner.maxZ, p.z1 + pad.thickness) : p.z0 });
  }
  return res;
}

function ruleKeepOuts(c: Ctx) {
  const { state, assembly: A, keepOuts } = c.inp;
  const mech: Body[] = [...c.standoffBodies, ...c.ribBodies, ...c.bossBodies, ...c.hsBodies, ...padBodies(c)];
  let issues = 0;
  for (const k of keepOuts) {
    const kb: Body = { id: k.id, name: k.name, shape: k.shape.kind === 'cyl' ? { ...k.shape } : { ...k.shape }, z0: k.z0, z1: k.z1 };
    for (const m of mech) {
      if (k.ownerId) {
        if (m.id === k.ownerId) continue;
        if (A.heatsinks.find((h) => h.hs.id === m.id)?.part.placementId === k.ownerId) continue;
        if (state.thermalPads.find((p) => p.id === m.id)?.placementId === k.ownerId) continue;
        if (k.origin === 'screw' && state.standoffs.find((s) => s.id === m.id)?.holeId === k.ownerId) continue;
      }
      if (!aabbOverlap(m, kb)) continue;
      const cl = clearance(m, kb);
      if (cl < -EPS) {
        issues++;
        c.push({ ruleId: 'R09', rule: '淨空區與機構件', status: k.tentativeZ ? 'WARNING' : 'FAIL', objA: m.name, objB: k.name, type: k.tentativeZ ? '進入淨空區（Z 高度為暫定值）' : '進入淨空區', interference: r3(-cl), required: 0, actual: r3(cl), fix: k.tentativeZ ? '先確認淨空區高度，再移動機構件' : '將機構件移出淨空區', focus: unionBox([bodyBox(m), bodyBox(kb)]), objectIds: [m.id, k.id] });
      }
    }
  }
  if (!issues && keepOuts.length) {
    const tent = keepOuts.some((k) => k.tentativeZ);
    c.push({ ruleId: 'R09', rule: '淨空區與機構件', status: tent ? 'NOT VERIFIED' : 'PASS', objA: `${mech.length} 個機構件`, objB: `${keepOuts.length} 個淨空區`, type: tent ? '沒有重疊，但部分淨空區高度為暫定值' : '沒有重疊', interference: null, required: 0, actual: null, fix: '', focus: null, objectIds: [] });
  }
}

/** A shield can covering a part on the same side is not an overlap. */
function shieldContains(A: AssemblyModel, a: string, b: string) {
  const pa = A.parts.find((p) => p.placementId === a), pbp = A.parts.find((p) => p.placementId === b);
  if (!pa || !pbp || pa.side !== pbp.side) return false;
  const isShield = (p: PartInstance) => /SHIELD|屏蔽/i.test(`${p.def.type} ${p.def.name} ${p.def.spec ?? ''}`);
  const [s, o] = isShield(pa) ? [pa, pbp] : isShield(pbp) ? [pbp, pa] : [null, null];
  if (!s || !o || isShield(o)) return false;
  return o.height <= s.height + 1e-6;
}

function ruleMisc(c: Ctx) {
  const { state, assembly: A, layout: L, build } = c.inp;
  const e = state.enclosure, rules = state.collisionRules, inner = L.inner;
  if (A.boards.length < 2) c.push({ ruleId: 'R10', rule: 'PCB 與 PCB／板對板對接', status: 'NOT VERIFIED', objA: '單片 PCB', objB: '—', type: '不適用（僅一片 PCB）', interference: null, required: null, actual: null, fix: '', focus: null, objectIds: [] });
  else c.pairCheck('R10', 'PCB 與 PCB', c.boardBodies, c.boardBodies, 0.5, '加大板間距', (a, b) => a.id >= b.id);

  if (rules.checkSameSideComponentOverlap) {
    let issues = 0;
    const pb = c.partBodies;
    for (let i = 0; i < pb.length; i++) for (let j = i + 1; j < pb.length; j++) {
      if (!aabbOverlap(pb[i], pb[j])) continue;
      if (shieldContains(A, pb[i].id, pb[j].id)) continue;
      const cl = clearance(pb[i], pb[j]);
      if (cl < -EPS) { issues++; c.push({ ruleId: 'R12', rule: '元件與元件（原始 Placement）', status: 'WARNING', objA: pb[i].name, objB: pb[j].name, type: '原始 Placement 中互相重疊', interference: r3(-cl), required: 0, actual: r3(cl), fix: '請在原始 Placement 工具中修正；ME Studio 不會移動電子元件', focus: unionBox([bodyBox(pb[i]), bodyBox(pb[j])]), objectIds: [pb[i].id, pb[j].id] }); }
    }
    if (!issues) c.push({ ruleId: 'R12', rule: '元件與元件（原始 Placement）', status: 'PASS', objA: `${pb.length} 個元件`, objB: '', type: '沒有重疊', interference: null, required: 0, actual: null, fix: '', focus: null, objectIds: [] });
  }

  for (const pad of state.thermalPads) {
    const p = A.parts.find((q) => q.placementId === pad.placementId);
    if (!p) continue;
    let gap: number | null;
    let target = '外殼';
    if (pad.type === 'ic-heatsink') {
      const hs = A.heatsinks.find((h) => h.part.placementId === p.placementId);
      gap = hs ? hs.hs.timThickness : null; target = '散熱器（TIM 間隙）';
    } else gap = p.side === 'top' ? inner.maxZ - p.z1 : p.z0 - inner.minZ;
    if (gap === null) { c.push({ ruleId: 'R13', rule: '導熱墊壓縮量', status: 'NOT VERIFIED', objA: pad.name, objB: '散熱器', type: '此元件沒有啟用散熱器', interference: null, required: null, actual: null, fix: '啟用散熱器並設定導熱介面厚度', focus: null, objectIds: [pad.id] }); continue; }
    const compressed = pad.thickness * (1 - pad.compression);
    const st: DrcStatus = pad.type === 'metal-block' ? 'NOT VERIFIED' : gap > pad.thickness + EPS ? 'WARNING' : gap < compressed - EPS ? 'FAIL' : 'PASS';
    c.push({ ruleId: 'R13', rule: '導熱墊壓縮量', status: st, objA: pad.name, objB: target, type: st === 'WARNING' ? '導熱墊未接觸' : st === 'FAIL' ? '壓縮過度' : st === 'PASS' ? '在壓縮範圍內' : '金屬導熱塊：未驗證公差累積', interference: st === 'FAIL' ? r3(compressed - gap) : null, required: r3(compressed), actual: r3(gap), fix: st === 'PASS' ? '' : `改用未壓縮厚度 ${r3(gap)}–${r3(gap / Math.max(0.2, 1 - pad.compression))} mm 的導熱墊`, focus: { ...p.aabb, minZ: p.z0, maxZ: p.z1 + Math.max(0, gap) }, objectIds: [pad.id, p.placementId] });
  }

  if (build) {
    for (const [k, label] of [['upper', '上蓋'], ['lower', '下蓋']] as const) {
      const rep = build.reports[k];
      c.push({ ruleId: 'R14', rule: '布林幾何運算', status: rep?.ok ? 'PASS' : 'FAIL', objA: label, objB: 'CSG 核心', type: rep ? `狀態 ${rep.status}，${rep.triangles} 個三角面，虧格 ${rep.genus}` : '未建立', interference: null, required: null, actual: null, fix: rep?.ok ? '' : '請檢查參數（例如開孔大於所在面）', focus: null, objectIds: [] });
    }
    for (const [id, v] of build.vents) if (!v.withinMargin) {
      const vv = state.ventilation.find((x) => x.id === id);
      c.push({ ruleId: 'R15', rule: '散熱孔邊緣留邊', status: 'WARNING', objA: vv?.name ?? id, objB: vv ? FACE_ZH[vv.face] : '', type: v.message, interference: null, required: vv?.edgeMargin ?? null, actual: null, fix: '減少列數／行數或移動孔陣列', focus: null, objectIds: [id] });
    }
  }
  const thin = ([['側壁', e.wall], ['上蓋', e.upperT], ['下蓋', e.lowerT]] as const).filter(([, v]) => v < rules.minPrintableWall);
  c.push({ ruleId: 'R16', rule: '最小可列印壁厚（參數檢查）', status: thin.length ? 'WARNING' : 'PASS', objA: thin.length ? thin.map(([k]) => k).join('、') : '側壁／上下蓋', objB: '', type: '僅為參數檢查，非幾何壁厚分析', interference: null, required: rules.minPrintableWall, actual: Math.min(e.wall, e.upperT, e.lowerT), fix: thin.length ? '加大側壁／上下蓋厚度' : '', focus: null, objectIds: [] });
}

/** Margin (>= 0 means covered) of a side-face cutout opening over a connector's projected envelope. */
export function covers(c: Cutout, p: PartInstance, face: string, tol: number): number {
  if (!['left', 'right', 'front', 'rear'].includes(face)) return -Infinity;
  if (c.shape === 'dshape' || c.shape === 'custom') return -Infinity;
  const alongX = face === 'front' || face === 'rear';
  const u0 = (alongX ? p.aabb.minX : p.aabb.minY) - tol, u1 = (alongX ? p.aabb.maxX : p.aabb.maxY) + tol;
  const v0 = p.z0 - tol, v1 = p.z1 + tol;
  const a = (-c.rotation * Math.PI) / 180;
  const corners = ([[u0, v0], [u1, v0], [u1, v1], [u0, v1]] as [number, number][]).map(([u, v]) => {
    const du = u - c.cu, dv = v - c.cv;
    return [du * Math.cos(a) - dv * Math.sin(a), du * Math.sin(a) + dv * Math.cos(a)] as [number, number];
  });
  if (c.shape === 'circle') {
    const r = c.diameter / 2 + c.tolerance;
    return Math.min(...corners.map(([u, v]) => r - Math.hypot(u, v)));
  }
  const hu = c.width / 2 + c.tolerance, hv = c.height / 2 + c.tolerance;
  return Math.min(...corners.map(([u, v]) => Math.min(hu - Math.abs(u), hv - Math.abs(v))));
}

/** Pure: returns a modified copy of the state. Never touches electronic placements. */
export function applyAutoFix(s: MEProjectState, f: AutoFix): MEProjectState {
  const n: MEProjectState = JSON.parse(JSON.stringify({ ...s, sources: [] }));
  n.sources = s.sources;
  switch (f.kind) {
    case 'enclosure-grow': n.enclosure.manualL += f.dL; n.enclosure.manualW += f.dW; n.enclosure.manualH += f.dH; break;
    case 'clear-top': n.enclosure.clearTop = f.value; break;
    case 'clear-sides': for (const k of ['clearLeft', 'clearRight', 'clearFront', 'clearRear'] as const) n.enclosure[k] += f.add; break;
    case 'standoff-height': { const x = n.standoffs.find((q) => q.id === f.id); if (x && !x.locked) x.heightMode = 'auto'; break; }
    case 'standoff-od': { const x = n.standoffs.find((q) => q.id === f.id); if (x && !x.locked) x.od = f.od; break; }
    case 'cutout-align': {
      let x = f.id ? n.cutouts.find((q) => q.id === f.id) : undefined;
      if (x && x.locked) break;
      if (!x) { x = newCutout(f.face, f.cu, f.cv); x.name = f.name; x.linkedPlacementId = f.placementId; x.tolerance = 0.2; n.cutouts.push(x); }
      x.face = f.face; x.cu = f.cu; x.cv = f.cv; x.shape = 'circle'; x.diameter = f.diameter; x.rotation = 0; x.linkedPlacementId = f.placementId;
      break;
    }
    case 'cutout-size': { const x = n.cutouts.find((q) => q.id === f.id); if (x && !x.locked) { x.width = Math.max(x.width, f.width); x.height = Math.max(x.height, f.height); x.diameter = Math.max(x.diameter, f.diameter); } break; }
  }
  return n;
}

export function drcSummary(rs: DrcResult[]) {
  const c: Record<DrcStatus, number> = { PASS: 0, WARNING: 0, FAIL: 0, 'NOT VERIFIED': 0 };
  for (const r of rs) c[r.status]++;
  return c;
}
