import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { MEProjectState, PartInstance, ViewSettings } from '../models/types';
import type { AssemblyModel, EnclosureLayout } from '../engines/EnclosureEngine';
import type { BuildResult } from '../engines/BuildPipeline';
import type { KeepOutVolume } from '../engines/KeepOutEngine';
import { KO_COLORS } from '../engines/KeepOutEngine';
import { toPlainMesh, type MF } from '../engines/GeometryEngine';
import { faceFrame, facePoint } from '../engines/CutoutEngine';
import { FACE_ZH } from '../ui/i18n';
import { SMA_NUT_AF, SMA_NUT_T, SMA_THREAD_D, computeBarrel, hasThreadedBarrel, matingFor } from '../engines/ConnectorEngine';
import { standoffZ } from '../engines/StandoffEngine';
import { heatColor, type ThermalSummary } from '../engines/ThermalEngine';
import { SCREWS } from '../libraries/ScrewLibrary';
import type { ScrewSize } from '../models/types';
import { buildPartVisual, envelopeMesh, SHARED_PART_MATERIALS } from './PartVisuals';
import { disposeObject, type SceneManager } from './SceneManager';
import { addBoxUVs, hairlineTextures } from './Finishes';
import { buildFeatureVisual } from './FeatureVisuals';
import { buildTextVisual } from './TextVisuals';
import { buildAntennaVisual } from './AntennaVisuals';
import { buildProductVisuals } from './ProductVisuals';
import { BACK_DEFAULT } from '../engines/PhoneLook';
import { antennaTotalLength, resolveAntennas } from '../engines/AntennaEngine';
import { MODE_LABEL } from '../engines/TextEngine';
import { FEATURE_LABEL, openingHalf } from '../engines/PanelFeatureEngine';

export interface Entry {
  id: string;
  kind: 'part' | 'board' | 'hole' | 'upper' | 'lower' | 'standoff' | 'boss' | 'cutout' | 'vent' | 'feature' | 'text' | 'antenna' | 'battery' | 'heatsink' | 'pad' | 'keepout' | 'screw';
  label: string;
  info: string;
  proxies: THREE.Mesh[];
  solids: THREE.Mesh[];
  objects: THREE.Object3D[];
}

const KEEP = new Set<THREE.Material>(SHARED_PART_MATERIALS);

function meshFromManifold(m: MF, mat: THREE.Material, uvs = false): THREE.Mesh {
  const pm = toPlainMesh(m);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pm.positions, 3));
  g.setIndex(new THREE.BufferAttribute(pm.indices, 1));
  const ng = g.toNonIndexed();
  g.dispose();
  ng.computeVertexNormals();
  if (uvs) addBoxUVs(ng);
  const mesh = new THREE.Mesh(ng, mat);
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(ng, 35), new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }));
  edges.userData.noFit = true;
  edges.userData.isEdge = true;
  mesh.add(edges);
  return mesh;
}

function proxyMaterial() {
  return new THREE.MeshBasicMaterial({ color: 0x4cc3ff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
}

export class SceneContent {
  readonly pcbGroup = new THREE.Group();
  readonly hsGroup = new THREE.Group();
  readonly upperGroup = new THREE.Group();
  readonly lowerGroup = new THREE.Group();
  readonly koGroup = new THREE.Group();
  private partsGroup = new THREE.Group();
  private mechPcb = new THREE.Group(); // boards (CSG), holes, screws
  entries = new Map<string, Entry>();
  private partEntries = new Map<string, Entry>();
  private labelsGroup = new THREE.Group();
  upperMat = new THREE.MeshStandardMaterial({ color: 0x5d7f99, roughness: 0.45, metalness: 0.05, side: THREE.DoubleSide });
  lowerMat = new THREE.MeshStandardMaterial({ color: 0x5d7f99, roughness: 0.45, metalness: 0.05, side: THREE.DoubleSide });
  boardMat = new THREE.MeshStandardMaterial({ color: 0x1f6b3a, roughness: 0.6, metalness: 0.05 });
  hsMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc2, roughness: 0.35, metalness: 0.85 });
  layout: EnclosureLayout | null = null;
  private barrelObjs: THREE.Object3D[] = [];
  private antennaObjs: THREE.Object3D[] = [];
  private productPcbObjs: THREE.Object3D[] = [];
  /** phone antenna segments: meshes (gold when shown) and their ANT labels */
  private antSegs: { mesh: THREE.Mesh; label: THREE.Object3D | null; id: string }[] = [];
  private productType: string = 'box';
  private backLook: { material: 'glass' | 'metal' | 'plastic'; color: string } = { material: 'glass', color: '' };
  goldMat = new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.28, metalness: 0.95 });
  /** phone: back cover (glass) and antenna segments of the mid-frame */
  backMat = new THREE.MeshStandardMaterial({ color: 0x1d222b, roughness: 0.12, metalness: 0.25, side: THREE.DoubleSide });
  antMat = new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.35, metalness: 0.85, side: THREE.DoubleSide });

  constructor(private sm: SceneManager) {
    this.pcbGroup.add(this.partsGroup, this.mechPcb, this.hsGroup, this.koGroup, this.labelsGroup);
    sm.root.add(this.pcbGroup, this.upperGroup, this.lowerGroup);
  }

  private register(e: Entry) {
    this.entries.set(e.id, e);
    for (const o of [...e.proxies, ...e.solids, ...e.objects]) o.userData.objId = e.id;
  }

  // ---------- electronic parts (rebuilt only on import / convention change) ----------
  setParts(parts: PartInstance[]) {
    for (const c of [...this.partsGroup.children]) disposeObject(c, KEEP);
    for (const id of this.partEntries.keys()) this.entries.delete(id);
    this.partEntries.clear();
    for (const p of parts) {
      const g = new THREE.Group();
      const vis = buildPartVisual(p);
      const env = envelopeMesh(p.bodyL, p.bodyW, p.height);
      env.material = proxyMaterial();
      g.add(vis, env);
      if (p.side === 'bottom') { g.rotation.x = Math.PI; g.position.z = p.z1; } else g.position.z = p.z0;
      const wrap = new THREE.Group();
      wrap.add(g);
      wrap.position.set(p.cx, p.cy, 0);
      wrap.rotation.z = THREE.MathUtils.degToRad(p.angleDeg);
      this.partsGroup.add(wrap);
      const e: Entry = { id: p.placementId, kind: 'part', label: p.def.name, info: `${p.def.name}・${p.def.icPackage || p.pkg}・${p.bodyL}×${p.bodyW}×${p.height} mm・${p.side === 'top' ? '正面' : '背面'}・${p.src.rotation}°`, proxies: [env], solids: [], objects: [wrap] };
      this.register(e);
      this.partEntries.set(e.id, e);
    }
    this.sm.invalidate();
  }

  // ---------- mechanical build (rebuilt on every parameter change) ----------
  setBuild(b: BuildResult, state: MEProjectState, keepOuts: KeepOutVolume[]) {
    const A = b.assembly, L = b.layout;
    this.layout = L;
    for (const g of [this.mechPcb, this.hsGroup, this.koGroup, this.upperGroup, this.lowerGroup]) for (const c of [...g.children]) disposeObject(c, new Set([this.upperMat, this.lowerMat, this.boardMat, this.hsMat, this.backMat, this.antMat]));
    for (const [id, e] of [...this.entries]) if (e.kind !== 'part') this.entries.delete(id);
    this.antSegs = [];

    // boards
    b.boards.forEach((m, i) => {
      const bd = A.boards[i];
      if (!bd) return;
      this.boardMat.color.set(bd.cfg.boardColor);
      const mesh = meshFromManifold(m, this.boardMat);
      this.mechPcb.add(mesh);
      this.register({ id: bd.cfg.id, kind: 'board', label: bd.cfg.name, info: `${bd.cfg.name}・${bd.pcb.board.width}×${bd.pcb.board.height}×${bd.pcb.board.thickness} mm`, proxies: [], solids: [mesh], objects: [mesh] });
      for (const h of bd.pcb.holes) {
        const ring = new THREE.Mesh(new THREE.RingGeometry(h.holeDiameter / 2, h.padDiameter / 2, 32), new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.9, roughness: 0.3, side: THREE.DoubleSide }));
        ring.position.set(h.cx, h.cy, bd.z1 + 0.01);
        const ring2 = ring.clone(); ring2.position.z = bd.z0 - 0.01;
        const prox = new THREE.Mesh(new THREE.CylinderGeometry(h.padDiameter / 2, h.padDiameter / 2, bd.z1 - bd.z0 + 0.1, 24), proxyMaterial());
        prox.rotation.x = Math.PI / 2; prox.position.set(h.cx, h.cy, (bd.z0 + bd.z1) / 2);
        const lib = SCREWS[h.screwSize as ScrewSize] ?? SCREWS.M2;
        const head = new THREE.Mesh(new THREE.CylinderGeometry(lib.headD / 2, lib.headD / 2, lib.headH, 24), new THREE.MeshStandardMaterial({ color: 0x8e949b, metalness: 0.8, roughness: 0.35 }));
        head.rotation.x = Math.PI / 2; head.position.set(h.cx, h.cy, bd.z1 + lib.headH / 2);
        const so = state.standoffs.find((s) => s.holeId === h.id);
        const tip = so ? standoffZ(so, L).z1 - Math.min(so.engagement, standoffZ(so, L).height) : bd.z0 - 4;
        const shaft = new THREE.Mesh(new THREE.CylinderGeometry(lib.nominal / 2 * 0.9, lib.nominal / 2 * 0.9, bd.z1 - tip, 16), head.material);
        shaft.rotation.x = Math.PI / 2; shaft.position.set(h.cx, h.cy, (bd.z1 + tip) / 2);
        head.userData.noFit = true; shaft.userData.noFit = true;
        this.mechPcb.add(ring, ring2, prox, head, shaft);
        this.register({ id: `hole:${h.id}`, kind: 'hole', label: `固定孔（${h.screwSize}）`, info: `${h.name}・孔徑 Ø${h.holeDiameter}／Pad Ø${h.padDiameter}・${h.screwSize}・中心 (${h.cx.toFixed(2)}, ${h.cy.toFixed(2)})`, proxies: [prox], solids: [], objects: [ring, ring2, prox] });
        this.register({ id: `screw-${h.id}`, kind: 'screw', label: `${h.screwSize} 螺絲`, info: `${h.screwSize} 圓頭螺絲（典型包絡 Ø${lib.headD}×${lib.headH}）`, proxies: [], solids: [head, shaft], objects: [head, shaft] });
      }
    });

    // threaded RF connectors (SMA): barrel through the wall + nut on the outside
    for (const ob of this.barrelObjs) { const ent = this.entries.get(ob.userData.objId as string); if (ent) ent.objects = ent.objects.filter((x) => x !== ob); disposeObject(ob, new Set([this.goldMat])); }
    this.barrelObjs = [];
    const boardRect = A.boards[0]?.rect ?? A.rect;
    for (const p of A.parts) {
      if (!hasThreadedBarrel(p)) continue;
      const bl = computeBarrel(p, matingFor(state, p.placementId), boardRect, L);
      const grp = new THREE.Group();
      const len = Math.abs(bl.to - bl.from), mid = (bl.from + bl.to) / 2;
      const thread = new THREE.Mesh(new THREE.CylinderGeometry(bl.r, bl.r, len, 32), this.goldMat);
      const nutR = Math.max(bl.r * 1.25, SMA_NUT_AF / Math.sqrt(3) * (bl.r / (SMA_THREAD_D / 2)));
      const nut = new THREE.Mesh(new THREE.CylinderGeometry(nutR, nutR, SMA_NUT_T, 6), this.goldMat);
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(bl.r * 0.35, bl.r * 0.35, 0.4, 16), new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.3 }));
      const ringGeo = new THREE.TorusGeometry(bl.r * 1.0, 0.08, 6, 32);
      const along = (m: THREE.Object3D, c: number) => {
        if (bl.axis === 'x') { m.rotation.z = Math.PI / 2; m.position.set(c, bl.u, bl.z); }
        else { m.position.set(bl.u, c, bl.z); }
      };
      along(thread, mid);
      along(nut, bl.wall + bl.sign * SMA_NUT_T / 2);
      along(tip, bl.to - bl.sign * 0.2);
      grp.add(thread, nut, tip);
      for (let k = 1; k * 0.7 < Math.abs(bl.to - bl.wall) - SMA_NUT_T; k++) {
        const ring = new THREE.Mesh(ringGeo, this.goldMat);
        if (bl.axis === 'x') { ring.rotation.y = Math.PI / 2; ring.position.set(bl.wall + bl.sign * (SMA_NUT_T + k * 0.7), bl.u, bl.z); }
        else { ring.rotation.x = Math.PI / 2; ring.position.set(bl.u, bl.wall + bl.sign * (SMA_NUT_T + k * 0.7), bl.z); }
        grp.add(ring);
      }
      grp.traverse((x) => { x.userData.objId = p.placementId; x.userData.noFit = false; });
      grp.userData.objId = p.placementId;
      this.pcbGroup.add(grp);
      this.barrelObjs.push(grp);
      const ent = this.entries.get(p.placementId);
      if (ent) { ent.objects.push(grp); ent.info = `${p.def.name}・螺紋接頭 Ø${(2 * bl.r).toFixed(2)} 朝${FACE_ZH[bl.face]}${bl.autoFace ? '（自動判斷）' : ''}・伸出外殼 ${Math.abs(bl.to - bl.wall).toFixed(1)} mm（暫定值）`; }
    }

    // product template visuals (glass, display, battery, NMT inserts, lenses, crystal, hinge, ear tip)
    for (const ob of this.productPcbObjs) { ob.removeFromParent(); disposeObject(ob); }
    this.productPcbObjs = [];
    this.productType = state.product.type;
    this.backLook = state.product.phone.back;
    {
      const pv = buildProductVisuals(state, A, L);
      this.upperGroup.add(...pv.upper);
      this.lowerGroup.add(...pv.lower);
      for (const o of pv.pcb) { o.userData.noFit = true; this.pcbGroup.add(o); this.productPcbObjs.push(o); }
      for (const f of pv.fpcs) this.register({ id: f.id, kind: 'battery', label: f.label, info: f.info, proxies: [], solids: f.meshes, objects: f.meshes });
      if (pv.battery) {
        this.pcbGroup.add(pv.battery);
        this.productPcbObjs.push(pv.battery);
        this.register({ id: 'battery', kind: 'battery', label: '電池', info: pv.batteryInfo, proxies: [], solids: [pv.battery], objects: [pv.battery] });
      }
    }

    // optional antennas screwed onto the threaded connectors (visual + DRC only)
    for (const ob of this.antennaObjs) { ob.removeFromParent(); disposeObject(ob); }
    this.antennaObjs = [];
    for (const x of resolveAntennas(state, A, L).ok) {
      const an = x.antenna;
      const { group, proxies } = buildAntennaVisual(an, x.barrel, proxyMaterial());
      this.pcbGroup.add(group);
      this.antennaObjs.push(group);
      this.register({ id: an.id, kind: 'antenna', label: an.name, info: `${an.name}・可折式天線（選配外購件，不匯出 STL）・鎖在 ${x.part.def.name}・${an.angle}° 折疊・總長約 ${antennaTotalLength(an).toFixed(0)} mm`, proxies, solids: [], objects: [group] });
    }

    // shells
    const o = L.outer;
    const isPhone = !!b.phone;
    if (b.upper) {
      const m = meshFromManifold(b.upper, this.upperMat, true);
      this.upperGroup.add(m);
      if (isPhone) this.register({ id: 'upper', kind: 'upper', label: '前蓋玻璃', info: `前蓋玻璃（含顯示模組示意）・${L.length.toFixed(1)}×${L.width.toFixed(1)} mm・厚 ${(o.maxZ - L.splitZ).toFixed(2)} mm`, proxies: [], solids: [m], objects: [m] });
      else this.register({ id: 'upper', kind: 'upper', label: '上蓋', info: `上蓋・${L.length}×${L.width} mm・Z ${L.splitZ.toFixed(2)}…${o.maxZ.toFixed(2)}`, proxies: [], solids: [m], objects: [m] });
    }
    if (b.phone) {
      const back = meshFromManifold(b.phone.back, this.backMat, true);
      this.lowerGroup.add(back);
      this.register({ id: 'lower', kind: 'lower', label: '背蓋', info: `背蓋（含相機凸台與螺絲柱）・厚 ${state.enclosure.lowerT} mm`, proxies: [], solids: [back], objects: [back] });
      let k = 0, n = 0;
      this.antSegs = [];
      for (const seg of b.phone.segments) {
        const m = meshFromManifold(seg.solid, seg.antenna ? this.antMat : this.lowerMat, true);
        this.lowerGroup.add(m);
        const id = `frame-${n++}`;
        const fMHz = 75000 / Math.max(1, seg.length);
        const names = seg.feeds.map((f) => A.parts.find((p) => p.placementId === f)?.def.name ?? f);
        const label = seg.antenna ? `天線段 ANT${++k}` : `中框段 ${n}`;
        const objs: THREE.Object3D[] = [m];
        if (seg.antenna) {
          const div = document.createElement('div');
          div.className = 'ant-label';
          div.textContent = `ANT${k} · ${seg.length.toFixed(0)} mm`;
          const lbl = new CSS2DObject(div);
          // anchor at the (first) feed, just outside the frame face it touches
          const fp = A.parts.find((p) => p.placementId === seg.feeds[0]);
          let px = seg.center[0], py = seg.center[1];
          if (fp) {
            const g: [number, number, number][] = [[fp.aabb.minX - o.minX, -1, 0], [o.maxX - fp.aabb.maxX, 1, 0], [fp.aabb.minY - o.minY, 0, -1], [o.maxY - fp.aabb.maxY, 0, 1]];
            const [, nx, ny] = g.reduce((x, y) => (y[0] < x[0] ? y : x));
            px = nx ? (nx > 0 ? o.maxX + 7 : o.minX - 7) : fp.cx;
            py = ny ? (ny > 0 ? o.maxY + 4 : o.minY - 4) : fp.cy;
          }
          lbl.position.set(px, py, seg.center[2]);
          this.lowerGroup.add(lbl);
          objs.push(lbl);
          this.antSegs.push({ mesh: m, label: lbl, id });
        }
        this.register({ id, kind: 'lower', label, info: seg.antenna
          ? `${label}・中框金屬段，饋點：${names.join('、')}・沿中框長約 ${seg.length.toFixed(1)} mm・λ/4 粗估 ≈ ${fMHz.toFixed(0)} MHz（未含接地點、匹配與介質效應，僅供參考）`
          : `${label}・中框（無饋點，接地／結構段）・沿中框長約 ${seg.length.toFixed(1)} mm`, proxies: [], solids: [m], objects: objs });
      }
    } else if (b.lower) {
      const m = meshFromManifold(b.lower, this.lowerMat, true);
      this.lowerGroup.add(m);
      this.register({ id: 'lower', kind: 'lower', label: '下蓋', info: `下蓋（含已合併的螺絲柱）・Z ${o.minZ.toFixed(2)}…${L.splitZ.toFixed(2)}`, proxies: [], solids: [m], objects: [m] });
    }
    // standoff / boss proxies
    for (const s of state.standoffs) {
      const z = standoffZ(s, L);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(s.od / 2 + 0.05, s.od / 2 + 0.05, z.height, 28), proxyMaterial());
      p.rotation.x = Math.PI / 2; p.position.set(s.x, s.y, (z.z0 + z.z1) / 2);
      this.lowerGroup.add(p);
      this.register({ id: s.id, kind: 'standoff', label: s.name, info: `${s.name}・外徑 ${s.od}・高 ${z.height.toFixed(2)}・${s.screw}・(${s.x.toFixed(2)}, ${s.y.toFixed(2)})`, proxies: [p], solids: [], objects: [p] });
    }
    for (const bo of state.screwBosses) {
      const h = L.inner.maxZ - L.inner.minZ;
      const p = new THREE.Mesh(new THREE.CylinderGeometry(bo.od / 2 + 0.05, bo.od / 2 + 0.05, h, 28), proxyMaterial());
      p.rotation.x = Math.PI / 2; p.position.set(bo.x, bo.y, (L.inner.minZ + L.inner.maxZ) / 2);
      this.lowerGroup.add(p);
      this.register({ id: bo.id, kind: 'boss', label: bo.name, info: `${bo.name}・外徑 ${bo.od}・${bo.screw}`, proxies: [p], solids: [], objects: [p] });
    }
    // cutout + vent proxies (thin plates on the face)
    const e = state.enclosure;
    const plate = (id: string, kind: 'cutout' | 'vent', label: string, info: string, face: Parameters<typeof faceFrame>[0], cu: number, cv: number, w: number, h: number, rot: number) => {
      const f = faceFrame(face, L, e.wall, e.upperT, e.lowerT);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(w, 0.5), Math.max(h, 0.5)), proxyMaterial());
      const U = new THREE.Vector3(...f.U), V = new THREE.Vector3(...f.V), N = new THREE.Vector3(...f.N);
      p.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(U, V, U.clone().cross(V)));
      p.rotateZ(THREE.MathUtils.degToRad(rot));
      const pt = new THREE.Vector3(...facePoint(f, cu, cv)).addScaledVector(N, 0.05);
      p.position.copy(pt);
      const zc = f.face === 'top' ? Infinity : f.face === 'bottom' ? -Infinity : cv;
      (zc > L.splitZ ? this.upperGroup : this.lowerGroup).add(p);
      this.register({ id, kind, label, info, proxies: [p], solids: [], objects: [p] });
    };
    for (const c of state.cutouts) {
      const d = c.shape === 'circle' || c.shape === 'dshape' ? c.diameter : 0;
      plate(c.id, 'cutout', c.name, `${c.name}・${c.status === 'draft' ? '草稿' : '已確認'}`, c.face, c.cu, c.cv, (d || c.width) + 2 * c.tolerance, (c.shape === 'circle' ? d : c.height) + 2 * c.tolerance, c.rotation);
    }
    for (const v of state.ventilation) {
      const info = b.vents.get(v.id);
      const cols = v.pattern === 'slot' ? v.cols * (v.slotLength + Math.max(0.8, v.pitch - v.holeSize)) : v.cols * v.pitch;
      plate(v.id, 'vent', v.name, `${v.name}・${v.rows}×${v.cols}・開孔面積 ${info ? info.area.toFixed(1) : '—'} mm²`, v.face, v.cu, v.cv, cols, v.rows * v.pitch, v.rotation);
    }
    // status LEDs / buttons
    for (const f of state.panelFeatures) {
      const fr = faceFrame(f.face, L, e.wall, e.upperT, e.lowerT);
      const g = buildFeatureVisual(f, fr);
      const [hu, hv] = openingHalf(f);
      const prox = new THREE.Mesh(new THREE.BoxGeometry(2 * hu + 0.4, 2 * hv + 0.4, f.protrusion + fr.thickness + 0.4), proxyMaterial());
      prox.position.z = (f.protrusion - fr.thickness) / 2;
      prox.rotation.z = THREE.MathUtils.degToRad(g.userData.rotSign * f.rotation);
      g.add(prox);
      const side = f.face !== 'top' && f.face !== 'bottom';
      (f.face === 'top' || (side && f.cv > L.splitZ) ? this.upperGroup : this.lowerGroup).add(g);
      g.userData.featureId = f.id;
      this.register({ id: f.id, kind: 'feature', label: f.name, info: `${f.name}・${FEATURE_LABEL[f.kind]}・${FACE_ZH[f.face]} (${f.cu.toFixed(1)}, ${f.cv.toFixed(1)})${f.label ? `・「${f.label}」` : ''}・選取後可拖曳移動`, proxies: [prox], solids: [], objects: [g] });
    }
    // enclosure text (decal for print mode, pick proxy for all modes)
    for (const t of state.texts) {
      const fr = faceFrame(t.face, L, e.wall, e.upperT, e.lowerT);
      const { group, proxy } = buildTextVisual(t, fr, proxyMaterial());
      const side = t.face !== 'top' && t.face !== 'bottom';
      (t.face === 'top' || (side && t.cv > L.splitZ) ? this.upperGroup : this.lowerGroup).add(group);
      this.register({ id: t.id, kind: 'text', label: t.name, info: `「${t.text.split('\n')[0].slice(0, 24)}」・${MODE_LABEL[t.mode]}・${FACE_ZH[t.face]}・字級 ${t.size} mm${t.mode !== 'print' ? `・${t.mode === 'engrave' ? '深' : '高'} ${t.depth} mm` : ''}・選取後可拖曳移動`, proxies: [proxy], solids: [], objects: [group] });
    }
    // heatsinks
    for (const hp of A.heatsinks) {
      const m = b.heatsinks.get(hp.hs.id);
      if (!m) continue;
      const mat = this.hsMat.clone();
      const mat2 = state.materials[hp.hs.material];
      if (mat2) { mat.color.set(mat2.color); mat.metalness = mat2.metalness; mat.roughness = mat2.roughness; }
      const mesh = meshFromManifold(m, mat);
      this.hsGroup.add(mesh);
      this.register({ id: hp.hs.id, kind: 'heatsink', label: hp.hs.name, info: `${hp.hs.name}・${hp.hs.length}×${hp.hs.width}×${hp.hs.totalHeight} mm・${hp.hs.finCount} 片鰭片・TIM ${hp.hs.timThickness} mm`, proxies: [], solids: [mesh], objects: [mesh] });
    }
    // thermal pads
    for (const pad of state.thermalPads) {
      const p = A.parts.find((q) => q.placementId === pad.placementId);
      if (!p) continue;
      const top = p.side === 'top';
      let z0: number, z1: number;
      if (pad.type === 'ic-heatsink') { const hs = A.heatsinks.find((h) => h.part.placementId === p.placementId); if (!hs) continue; z0 = top ? p.z1 : hs.z1; z1 = top ? hs.z0 : p.z0; }
      else { const gap = top ? L.inner.maxZ - p.z1 : p.z0 - L.inner.minZ; const t = Math.min(pad.thickness, Math.max(gap, 0.05)); z0 = top ? p.z1 : p.z0 - t; z1 = top ? p.z1 + t : p.z0; }
      if (z1 - z0 < 0.01) continue;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.bodyL * 0.96, p.bodyW * 0.96, z1 - z0), new THREE.MeshStandardMaterial({ color: pad.type === 'metal-block' ? 0xc0c4ca : 0x7fd1c4, metalness: pad.type === 'metal-block' ? 0.8 : 0, roughness: 0.6, transparent: true, opacity: 0.85 }));
      mesh.position.set(p.cx, p.cy, (z0 + z1) / 2);
      mesh.rotation.z = THREE.MathUtils.degToRad(p.angleDeg);
      this.hsGroup.add(mesh);
      this.register({ id: pad.id, kind: 'pad', label: pad.name, info: `${pad.name}・未壓縮 ${pad.thickness} mm・壓縮率 ${(pad.compression * 100).toFixed(0)}%`, proxies: [], solids: [mesh], objects: [mesh] });
    }
    // keep-outs
    for (const k of keepOuts) {
      const h = Math.max(0.05, k.z1 - k.z0);
      const geo = k.shape.kind === 'cyl' ? new THREE.CylinderGeometry(k.shape.r, k.shape.r, h, 24) : new THREE.BoxGeometry(k.shape.l, k.shape.w, h);
      const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: KO_COLORS[k.kind], transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide }));
      if (k.shape.kind === 'cyl') mesh.rotation.x = Math.PI / 2; else mesh.rotation.z = THREE.MathUtils.degToRad(k.shape.angleDeg);
      mesh.position.set(k.shape.cx, k.shape.cy, (k.z0 + k.z1) / 2);
      mesh.userData.noFit = true;
      mesh.userData.baseColor = KO_COLORS[k.kind];
      this.koGroup.add(mesh);
      this.register({ id: k.id, kind: 'keepout', label: k.name, info: `${k.name}・Z ${k.z0.toFixed(2)}…${k.z1.toFixed(2)}${k.tentativeZ ? '（暫定 Z）' : ''}・${k.note}`, proxies: [], solids: [mesh], objects: [mesh] });
    }
    this.sm.invalidate();
  }

  /** see-through amount of the enclosure material itself (e.g. clear acrylic), 0 = opaque */
  private encTransparency = 0;

  setEnclosureMaterial(color: string, metalness: number, roughness: number, transparency = 0, finish: { hairline: boolean; vertical: boolean; strength: number } = { hairline: false, vertical: false, strength: 0 }) {
    this.encTransparency = Math.min(0.95, Math.max(0, transparency));
    const tex = finish.hairline ? hairlineTextures(finish.strength, finish.vertical) : null;
    for (const m of [this.upperMat, this.lowerMat]) {
      m.color.set(color); m.metalness = metalness; m.roughness = tex ? Math.max(roughness, 0.45) : roughness; m.envMapIntensity = 1;
      m.map = tex?.map ?? null; m.roughnessMap = tex?.rough ?? null; m.needsUpdate = true;
    }
    this.antMat.color.set(color).lerp(new THREE.Color(0xe0a030), 0.55); this.antMat.metalness = Math.max(0.6, metalness); this.antMat.roughness = 0.3; this.antMat.needsUpdate = true;
    {
      // phone back cover
      const bk = this.backLook, m = this.backMat;
      const def = BACK_DEFAULT[bk.material];
      const c = /^#[0-9a-fA-F]{6}$/.test(bk.color) ? bk.color : bk.material === 'metal' ? color : def;
      m.color.set(c);
      if (bk.material === 'glass') { m.metalness = 0.25; m.roughness = 0.1; m.map = null; m.roughnessMap = null; }
      else if (bk.material === 'metal') { m.metalness = metalness; m.roughness = tex ? Math.max(roughness, 0.45) : roughness; m.map = tex?.map ?? null; m.roughnessMap = tex?.rough ?? null; }
      else { m.metalness = 0; m.roughness = 0.55; m.map = null; m.roughnessMap = null; }
      m.needsUpdate = true;
    }
    if (this.productType === 'phone') {
      // the upper part of a phone is the cover glass
      const g = this.upperMat;
      g.color.set(0x0c1016); g.metalness = 0.1; g.roughness = 0.04; g.map = null; g.roughnessMap = null; g.needsUpdate = true;
    }
    this.sm.invalidate();
  }

  setExplode(d: number) {
    this.upperGroup.position.z = d;
    this.pcbGroup.position.z = d * 0.5;
    this.hsGroup.position.z = d * 0.25;
    this.sm.invalidate();
  }

  /** Apply display mode, visibility, thermal/collision colouring and highlight tints. */
  applyDisplay(v: ViewSettings, ctx: { hidden: Set<string>; thermal: ThermalSummary | null; status: Map<string, 'FAIL' | 'WARNING'>; selected: string | null; hover: string | null; flagged: Set<string>; encVisible: { upper: boolean; lower: boolean } }) {
    const mode = v.displayMode;
    const showPcb = mode !== 'enclosure-only';
    const showEnc = mode !== 'pcb-only';
    this.pcbGroup.visible = showPcb;
    this.upperGroup.visible = showEnc && ctx.encVisible.upper && !ctx.hidden.has('upper');
    this.lowerGroup.visible = showEnc && ctx.encVisible.lower && !ctx.hidden.has('lower');
    this.koGroup.visible = v.showKeepOuts;
    const transparent = mode === 'transparent' || mode === 'thermal' || mode === 'collision';
    // a clear material (acrylic) stays see-through in Solid mode too
    const clear = mode === 'solid' && this.encTransparency > 0.01;
    for (const m of [this.upperMat, this.lowerMat, this.backMat, this.antMat]) {
      const glass = false;
      const see = transparent || clear || glass;
      m.transparent = see; m.opacity = transparent ? 0.22 : glass ? 0.45 : clear ? Math.max(0.12, 1 - this.encTransparency) : 1; m.depthWrite = !see; m.wireframe = mode === 'wireframe'; m.needsUpdate = true;
    }
    this.sm.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) if ('wireframe' in m && !o.userData.objId?.startsWith?.('ko')) (m as THREE.MeshStandardMaterial).wireframe = mode === 'wireframe' && !(m as THREE.MeshBasicMaterial).transparent;
    });
    for (const e of this.entries.values()) {
      const hidden = ctx.hidden.has(e.id);
      for (const ob of e.objects) ob.visible = !hidden;
      let color: number | null = null, opacity = 0;
      if (mode === 'thermal' && e.kind === 'part' && ctx.thermal) {
        const row = ctx.thermal.rows.find((r) => r.part.placementId === e.id);
        const val = v.thermalMode === 'peak' ? row?.peak : row?.nominal;
        const max = v.thermalMode === 'peak' ? ctx.thermal.maxPeak : ctx.thermal.maxNominal;
        if (val === null || val === undefined) { color = 0x8a8f98; opacity = 0.55; }
        else { const [r, g, b] = heatColor(max > 0 ? val / max : 0); color = new THREE.Color(r, g, b).getHex(); opacity = 0.85; }
      }
      if (mode === 'collision') {
        const st = ctx.status.get(e.id);
        if (st === 'FAIL') { color = 0xff3b30; opacity = 0.75; }
        else if (st === 'WARNING') { color = 0xff9f0a; opacity = 0.65; }
        else if (e.kind === 'part' || e.kind === 'standoff' || e.kind === 'boss') { color = 0x30d158; opacity = 0.25; }
      }
      if (ctx.flagged.has(e.id)) { color = 0xff3b30; opacity = 0.7; }
      if (ctx.hover === e.id && color === null) { color = 0x4cc3ff; opacity = 0.3; }
      if (ctx.selected === e.id) { color = ctx.flagged.has(e.id) ? 0xff3b30 : 0x4cc3ff; opacity = Math.max(opacity, 0.5); }
      for (const p of e.proxies) {
        const m = p.material as THREE.MeshBasicMaterial;
        m.opacity = color === null ? 0 : opacity;
        if (color !== null) m.color.setHex(color);
      }
      for (const s of e.solids) {
        const m = s.material as THREE.MeshStandardMaterial;
        if (e.kind === 'keepout') {
          m.color.set(ctx.flagged.has(e.id) ? 0xff3b30 : (s.userData.baseColor as string));
          m.opacity = ctx.flagged.has(e.id) || ctx.selected === e.id ? 0.45 : 0.16;
          continue;
        }
        if (!m.emissive) continue;
        const tint = ctx.selected === e.id || ctx.hover === e.id || ctx.flagged.has(e.id) || (mode === 'collision' && ctx.status.has(e.id));
        m.emissive.setHex(tint ? (ctx.flagged.has(e.id) || ctx.status.get(e.id) === 'FAIL' ? 0x661010 : ctx.status.get(e.id) === 'WARNING' && mode === 'collision' ? 0x553300 : ctx.selected === e.id ? 0x0d4a66 : 0x08303f) : 0x000000);
      }
    }
    {
      const bat = this.entries.get('battery');
      const see = mode === 'transparent' || mode === 'collision' || mode === 'thermal';
      for (const s of bat?.solids ?? []) { const m = s.material as THREE.MeshStandardMaterial; m.transparent = see; m.opacity = see ? 0.3 : 1; m.depthWrite = !see; m.needsUpdate = true; }
    }
    // antenna-segment highlight on / off (appearance only)
    const showAnt = v.showAntennaSegments !== false;
    for (const a of this.antSegs) {
      a.mesh.material = showAnt ? this.antMat : this.lowerMat;
      if (a.label) a.label.visible = showAnt && !ctx.hidden.has(a.id);
    }
    this.setThermalLabels(mode === 'thermal' ? ctx.thermal : null, v.thermalMode);
    this.sm.invalidate();
  }

  private setThermalLabels(t: ThermalSummary | null, which: 'nominal' | 'peak') {
    for (const c of [...this.labelsGroup.children]) disposeObject(c);
    if (!t) return;
    for (const r of t.rows) {
      const val = which === 'peak' ? r.peak : r.nominal;
      if (val === null && r.part.bodyL * r.part.bodyW < 16) continue; // skip tiny unknown-power parts to limit clutter
      const div = document.createElement('div');
      div.className = `power-label ${val === null ? 'unknown' : ''}`;
      div.textContent = val === null ? `${r.part.def.name}：未知` : `${r.part.def.name}：${val} W`;
      const lbl = new CSS2DObject(div);
      lbl.position.set(r.part.cx, r.part.cy, r.part.side === 'top' ? r.part.z1 + 1 : r.part.z0 - 1);
      this.labelsGroup.add(lbl);
    }
  }

  sectionBox(): THREE.Box3 {
    const L = this.layout;
    if (!L) return this.sm.visibleBox();
    return new THREE.Box3(new THREE.Vector3(L.outer.minX, L.outer.minY, L.outer.minZ), new THREE.Vector3(L.outer.maxX, L.outer.maxY, L.outer.maxZ));
  }
}
