import * as THREE from 'three';
import type { MEProjectState } from '../models/types';
import type { AssemblyModel, EnclosureLayout } from '../engines/EnclosureEngine';
import { breakGeoms, receiverGrilles, frontCamHoleD, frontCameras, lensDiameter, nozzleFrame, rearCameras, watchSensorXY } from '../engines/ProductEngine';
import { faceFrame, facePoint } from '../engines/CutoutEngine';

const Y = new THREE.Vector3(0, 1, 0);
const glassMat = () => new THREE.MeshPhysicalMaterial({ color: 0x0c1016, roughness: 0.04, metalness: 0.1, transparent: true, opacity: 0.55, clearcoat: 1, depthWrite: false });
function zCyl(r: number, z0: number, z1: number, mat: THREE.Material, x: number, y: number, seg = 48) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, Math.max(0.01, z1 - z0), seg), mat);
  m.rotation.x = Math.PI / 2; m.position.set(x, y, (z0 + z1) / 2);
  return m;
}
function boxMesh(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, mat: THREE.Material) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), mat);
  m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return m;
}

export interface ProductVisuals { upper: THREE.Object3D[]; lower: THREE.Object3D[]; pcb: THREE.Object3D[]; battery: THREE.Mesh | null; batteryInfo: string; fpcs: { id: string; label: string; info: string; meshes: THREE.Mesh[] }[] }

export function buildProductVisuals(s: MEProjectState, A: AssemblyModel, L: EnclosureLayout): ProductVisuals {
  const out: ProductVisuals = { upper: [], lower: [], pcb: [], battery: null, batteryInfo: '', fpcs: [] };
  const P = L.product;
  if (!P) return out;
  const e = s.enclosure, o = L.outer, i = L.inner;
  if (P.type === 'phone') {
    const ph = s.product.phone;
    const d = P.display;
    if (d) {
      // active area seen through the (opaque, glossy) cover glass
      const shape = new THREE.Shape();
      const rr = Math.min(6, (d.maxX - d.minX) / 2 - 0.1, (d.maxY - d.minY) / 2 - 0.1), x0 = d.minX, x1 = d.maxX, y0 = d.minY, y1 = d.maxY;
      shape.moveTo(x0 + rr, y0); shape.lineTo(x1 - rr, y0); shape.quadraticCurveTo(x1, y0, x1, y0 + rr); shape.lineTo(x1, y1 - rr); shape.quadraticCurveTo(x1, y1, x1 - rr, y1);
      shape.lineTo(x0 + rr, y1); shape.quadraticCurveTo(x0, y1, x0, y1 - rr); shape.lineTo(x0, y0 + rr); shape.quadraticCurveTo(x0, y0, x0 + rr, y0);
      // leave the earpiece grille uncovered so its holes are visible
      if (ph.features.receiverGrille) for (const g of receiverGrilles(A, ph)) {
        const m = 0.3, r2 = g.rect;
        const hp = new THREE.Path();
        hp.moveTo(r2.minX - m, r2.minY - m); hp.lineTo(r2.minX - m, r2.maxY + m); hp.lineTo(r2.maxX + m, r2.maxY + m); hp.lineTo(r2.maxX + m, r2.minY - m); hp.lineTo(r2.minX - m, r2.minY - m);
        shape.holes.push(hp);
      }
      const scr = new THREE.Mesh(new THREE.ShapeGeometry(shape, 8), new THREE.MeshStandardMaterial({ color: 0x0d1826, emissive: 0x0b2036, emissiveIntensity: 0.55, roughness: 0.15, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -2 }));
      scr.position.z = o.maxZ + 0.02;
      out.upper.push(scr);
    }
    if (ph.features.frontCamera) for (const c of frontCameras(A, ph)) out.upper.push(zCyl(frontCamHoleD(c) / 2 - 0.15, i.maxZ - 0.3, o.maxZ + 0.05, new THREE.MeshStandardMaterial({ color: 0x020203, roughness: 0.1, metalness: 0.4 }), c.cx, c.cy));
    if (ph.features.cameraBump) for (const c of rearCameras(A, ph)) {
      const r = lensDiameter(c) / 2, zb = o.minZ - ph.bumpH;
      out.lower.push(zCyl(r - 0.05, zb + 0.05, zb + 0.35, new THREE.MeshPhysicalMaterial({ color: 0x07080c, roughness: 0.03, metalness: 0.3, clearcoat: 1 }), c.cx, c.cy));
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 0.15, 0.25, 12, 48), new THREE.MeshStandardMaterial({ color: 0xc9ccd1, metalness: 0.95, roughness: 0.2 }));
      ring.position.set(c.cx, c.cy, zb + 0.05);
      out.lower.push(ring);
    }
    if (ph.features.antennaBreaks) {
      const nmt = new THREE.MeshStandardMaterial({ color: 0x2b2e34, roughness: 0.55 });
      for (const b of breakGeoms(ph, L)) {
        const fr = faceFrame(b.face, L, e.wall, e.upperT, e.lowerT);
        const p = facePoint(fr, b.u, (b.z0 + b.z1) / 2);
        const m = new THREE.Mesh(new THREE.BoxGeometry(b.width, e.wall + 0.02, b.z1 - b.z0 - 0.02), nmt);
        const n = new THREE.Vector3(...fr.N);
        m.position.set(p[0] - n.x * e.wall / 2, p[1] - n.y * e.wall / 2, p[2]);
        if (b.face === 'left' || b.face === 'right') m.rotation.z = Math.PI / 2;
        out.lower.push(m);
      }
    }
    for (const F of [P.fpc, P.subFpc].filter((x): x is NonNullable<typeof x> => !!x)) {
      const isSub = F === P.subFpc;
      const sub = P.subFpc;
      const entry = { id: isSub ? 'fpc-sub' : 'fpc-battery', label: isSub ? '主板－小板 FPC' : '電池 FPC', info: isSub && sub ? `主板－小板 FPC（跨過電池）・小板端「${sub.connector}」→ 主板端「${sub.mainConnector ?? '主板板邊（未偵測到連接器）'}」・長約 ${sub.length.toFixed(1)} mm・寬 ${sub.width.toFixed(1)} mm` : `電池 FPC・接到「${F.connector}」・長約 ${F.length.toFixed(1)} mm・寬 ${F.width.toFixed(1)} mm`, meshes: [] as THREE.Mesh[] };
      out.fpcs.push(entry);
      const fm = new THREE.MeshStandardMaterial({ color: isSub ? 0xd99a2b : 0xc98a2b, roughness: 0.45, metalness: 0.2 });
      const pts = F.pts.map((p) => new THREE.Vector3(...p));
      const longV = P.longAxis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      let prevDir: THREE.Vector3 | null = null;
      const J = isSub ? P.subFpc?.jog : undefined, TW = isSub ? P.subFpc?.tailW : undefined;
      const Lof = (v: THREE.Vector3) => (P.longAxis === 'x' ? v.x : v.y);
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1], b = pts[k], d = b.clone().sub(a), len = d.length();
        if (len < 1e-3) continue;
        if (J && TW) {
          const nd0 = d.clone().normalize();
          const sideways = Math.abs(nd0.z) < 0.1 && Math.abs(nd0.dot(longV)) < 0.1 && Math.abs(Lof(a) - J.l) < 1e-3 && Math.abs(Lof(b) - J.l) < 1e-3;
          if (sideways) {
            // the step between the two tails: one flat piece covering both tail widths
            const s0 = Math.min(J.s1 - TW[0] / 2, J.s2 - TW[1] / 2), s1 = Math.max(J.s1 + TW[0] / 2, J.s2 + TW[1] / 2);
            const jb = Math.min(TW[0], TW[1], 4);
            const g = P.longAxis === 'x' ? new THREE.BoxGeometry(jb, s1 - s0, 0.15) : new THREE.BoxGeometry(s1 - s0, jb, 0.15);
            const m = new THREE.Mesh(g, fm);
            m.position.set(P.longAxis === 'x' ? J.l : (s0 + s1) / 2, P.longAxis === 'x' ? (s0 + s1) / 2 : J.l, a.z);
            out.pcb.push(m); entry.meshes.push(m);
            continue;
          }
        }
        const segMidL = Lof(a.clone().add(b).multiplyScalar(0.5));
        const w = J && TW ? (Math.sign(segMidL - J.l) === J.subSide ? TW[0] : TW[1]) : F.width;
        const seg = new THREE.Mesh(new THREE.BoxGeometry(w, len, 0.15), fm);
        seg.position.copy(a.clone().add(b).multiplyScalar(0.5));
        // a sideways jog after a run along the phone: keep the ribbon inside the run's footprint
        // (behind the turn) so nothing sticks out past the connector
        const nd = d.clone().normalize();
        if (!J && prevDir && Math.abs(nd.z) < 0.1 && Math.abs(nd.dot(longV)) < 0.1 && Math.abs(prevDir.dot(longV)) > 0.9) seg.position.addScaledVector(prevDir, -F.width / 2);
        prevDir = nd;
        // ribbon: long along the path, wide sideways, thin vertically
        const dir = d.normalize();
        // vertical runs keep the ribbon's width across the phone (short axis), like a real fold
        const up = Math.abs(dir.z) > 0.9 ? (P.longAxis === 'x' ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)) : new THREE.Vector3(0, 0, 1);
        const xAx = new THREE.Vector3().crossVectors(dir, up).normalize();
        const zAx = new THREE.Vector3().crossVectors(xAx, dir).normalize();
        seg.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAx, dir, zAx));
        out.pcb.push(seg);
        entry.meshes.push(seg);
      }
    }
    if (P.battery) {
      const b = P.battery;
      const m = boxMesh(b.minX, b.maxX, b.minY, b.maxY, b.minZ + 0.02, b.maxZ, new THREE.MeshStandardMaterial({ color: 0x6f7b8c, roughness: 0.75, metalness: 0.15 }));
      out.battery = m;
      out.batteryInfo = `電池（樣板示意）${(b.maxX - b.minX).toFixed(1)} × ${(b.maxY - b.minY).toFixed(1)} × ${(b.maxZ - b.minZ).toFixed(1)} mm・${ph.battery.auto ? '自動尺寸' : '手動尺寸'}${P.fpc ? `・FPC 接到「${P.fpc.connector}」，長約 ${P.fpc.length.toFixed(1)} mm` : '・未偵測到電池接頭'}`;
    }
  } else if (P.type === 'watch') {
    const w = s.product.watch, d = P.display;
    if (d) {
      const cx = (d.minX + d.maxX) / 2, cy = (d.minY + d.maxY) / 2, dw = d.maxX - d.minX, dh = d.maxY - d.minY;
      const crystal = d.round ? zCyl(dw / 2 - 0.05, i.maxZ, o.maxZ + 0.25, glassMat(), cx, cy, 96) : boxMesh(d.minX + 0.05, d.maxX - 0.05, d.minY + 0.05, d.maxY - 0.05, i.maxZ, o.maxZ + 0.2, glassMat());
      out.upper.push(crystal);
      const face = d.round ? new THREE.Mesh(new THREE.CircleGeometry(dw / 2 + 0.6, 96), new THREE.MeshStandardMaterial({ color: 0x0b1622, emissive: 0x0a1a2c, emissiveIntensity: 0.6 })) : new THREE.Mesh(new THREE.PlaneGeometry(dw + 1, dh + 1), new THREE.MeshStandardMaterial({ color: 0x0b1622, emissive: 0x0a1a2c, emissiveIntensity: 0.6 }));
      face.position.set(cx, cy, d.maxZ - 0.05);
      out.upper.push(face);
    }
    if (w.sensorWindow) {
      const [sx, sy] = watchSensorXY(A, w, L);
      out.lower.push(zCyl(w.sensorD / 2 - 0.05, o.minZ - 0.35, i.minZ, glassMat(), sx, sy, 64));
    }
  } else if (P.type === 'tws-case' && s.product.tws.hinge) {
    const ax = P.longAxis, len = 0.4 * (ax === 'x' ? o.maxX - o.minX : o.maxY - o.minY);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, len, 24), new THREE.MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.8, roughness: 0.3 }));
    if (ax === 'x') { m.rotation.z = Math.PI / 2; m.position.set((o.minX + o.maxX) / 2, o.maxY + 0.6, L.splitZ); }
    else { m.position.set(o.maxX + 0.6, (o.minY + o.maxY) / 2, L.splitZ); }
    out.lower.push(m);
  } else if (P.type === 'tws-bud' && s.product.tws.nozzle) {
    const t = s.product.tws;
    const { base, dir } = nozzleFrame(t, L);
    const D = new THREE.Vector3(...dir).normalize();
    const tip = new THREE.Vector3(...base).addScaledVector(D, t.nozzleL + 2);
    const ear = new THREE.Mesh(new THREE.CylinderGeometry(t.nozzleD / 2 + 3.4, t.nozzleD / 2 + 0.5, 5, 48, 1, true), new THREE.MeshStandardMaterial({ color: 0xd9dce0, roughness: 0.9, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
    ear.quaternion.setFromUnitVectors(Y, D);
    ear.position.copy(tip.clone().addScaledVector(D, -2.2));
    out.lower.push(ear);
  }
  for (const g of [out.upper, out.lower]) for (const m of g) m.traverse((x) => { x.userData.noFit = true; });
  return out;
}
