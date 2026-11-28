import * as THREE from 'three';
import type { Antenna } from '../models/types';
import type { Barrel } from '../engines/ConnectorEngine';
import { antennaPose, type AntennaPose, type V3 } from '../engines/AntennaEngine';

const Y = new THREE.Vector3(0, 1, 0);
function between(p0: V3, p1: V3, r0: number, r1: number, mat: THREE.Material, seg = 32): THREE.Mesh {
  const a = new THREE.Vector3(...p0), b = new THREE.Vector3(...p1);
  const d = b.clone().sub(a), L = d.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, Math.max(L, 1e-3), seg), mat);
  m.position.copy(a.clone().add(b).multiplyScalar(0.5));
  m.quaternion.setFromUnitVectors(Y, d.normalize());
  return m;
}
const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Visual of a foldable dipole: knurled nut, sleeve, hinge knuckle, tapered rubber body, optional fold sweep. */
export function buildAntennaVisual(a: Antenna, b: Barrel, proxyMat: THREE.Material): { group: THREE.Group; proxies: THREE.Mesh[]; pose: AntennaPose } {
  const pose = antennaPose(a, b);
  const g = new THREE.Group();
  const rubber = new THREE.MeshStandardMaterial({ color: a.color, roughness: 0.82, metalness: 0.0 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xc8ccd2, roughness: 0.3, metalness: 0.9 });
  const [nut, sleeve, body] = pose.segs;
  // knurled coupling nut: faceted cylinder + grooves
  g.add(between(nut.p0, nut.p1, nut.r0, nut.r1, metal, 24));
  for (let i = 1; i < 4; i++) {
    const c = lerp(nut.p0, nut.p1, i / 4);
    const ring = between(lerp(c, nut.p1, -0.02), lerp(c, nut.p1, 0.02), nut.r0 * 1.015, nut.r0 * 1.015, new THREE.MeshStandardMaterial({ color: 0x8f949b, roughness: 0.5, metalness: 0.8 }), 24);
    g.add(ring);
  }
  g.add(between(sleeve.p0, sleeve.p1, sleeve.r0 * 0.92, sleeve.r1, rubber, 32));
  // hinge knuckle (axis perpendicular to connector axis and fold direction)
  const kh = a.hingeD * 1.05;
  const hc = pose.hinge, ha = pose.hingeAxis;
  g.add(between([hc[0] - ha[0] * kh / 2, hc[1] - ha[1] * kh / 2, hc[2] - ha[2] * kh / 2], [hc[0] + ha[0] * kh / 2, hc[1] + ha[1] * kh / 2, hc[2] + ha[2] * kh / 2], a.hingeD / 2, a.hingeD / 2, rubber, 32));
  const pin = between([hc[0] - ha[0] * (kh / 2 + 0.2), hc[1] - ha[1] * (kh / 2 + 0.2), hc[2] - ha[2] * (kh / 2 + 0.2)], [hc[0] + ha[0] * (kh / 2 + 0.2), hc[1] + ha[1] * (kh / 2 + 0.2), hc[2] + ha[2] * (kh / 2 + 0.2)], a.hingeD * 0.18, a.hingeD * 0.18, metal, 16);
  g.add(pin);
  // tapered body + rounded tip + a moulded band near the base
  g.add(between(body.p0, body.p1, body.r0, body.r1, rubber, 40));
  const tip = new THREE.Mesh(new THREE.SphereGeometry(body.r1, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), rubber);
  tip.position.set(...body.p1);
  tip.quaternion.setFromUnitVectors(Y, new THREE.Vector3(...pose.dir));
  g.add(tip);
  const band = between(lerp(body.p0, body.p1, 0.06), lerp(body.p0, body.p1, 0.075), body.r0 * 1.02, body.r0 * 1.02, new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.6 }), 40);
  g.add(band);
  // pick proxies
  const proxies = [between(nut.p0, sleeve.p1, a.nutD / 2 + 0.3, a.nutD / 2 + 0.3, proxyMat, 12), between(body.p0, body.p1, body.r0 + 0.5, body.r1 + 0.5, proxyMat, 12)];
  g.add(...proxies);
  // fold sweep: ghosts at 0 / 45 / 90° and the tip arc
  if (a.showSweep) {
    const ghostMat = new THREE.MeshBasicMaterial({ color: 0x4aa3ff, transparent: true, opacity: 0.1, depthWrite: false });
    for (const ang of [0, 45, 90]) {
      if (Math.abs(ang - a.angle) < 3) continue;
      const s = antennaPose(a, b, ang).segs[2];
      const m = between(s.p0, s.p1, s.r0, s.r1, ghostMat, 20);
      m.userData.ghost = true;
      g.add(m);
    }
    const arc: THREE.Vector3[] = [];
    for (let ang = 0; ang <= 90; ang += 3) arc.push(new THREE.Vector3(...antennaPose(a, b, ang).tip));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(arc), new THREE.LineDashedMaterial({ color: 0x4aa3ff, dashSize: 2, gapSize: 1.5, transparent: true, opacity: 0.8 }));
    line.computeLineDistances();
    line.userData.ghost = true;
    g.add(line);
  }
  g.traverse((o) => { o.userData.noFit = true; });
  return { group: g, proxies, pose };
}
