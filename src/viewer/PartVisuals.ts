// Simplified, parametric package visuals. The outer envelope always equals the JSON body
// (bodyL × bodyW × height); detail (balls, leads, terminals) stays inside that envelope.
import * as THREE from 'three';
import type { PartInstance } from '../models/types';

const M = {
  black: new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: 0.55, metalness: 0.05 }),
  substrate: new THREE.MeshStandardMaterial({ color: 0x2f4a2a, roughness: 0.7 }),
  solder: new THREE.MeshStandardMaterial({ color: 0xc9ccd1, roughness: 0.3, metalness: 0.9 }),
  tin: new THREE.MeshStandardMaterial({ color: 0xb9bcc0, roughness: 0.35, metalness: 0.85 }),
  gold: new THREE.MeshStandardMaterial({ color: 0xd4af37, roughness: 0.3, metalness: 0.95 }),
  ceramic: new THREE.MeshStandardMaterial({ color: 0xb9a27a, roughness: 0.8 }),
  resistor: new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.7 }),
  inductor: new THREE.MeshStandardMaterial({ color: 0x555a60, roughness: 0.6 }),
  plastic: new THREE.MeshStandardMaterial({ color: 0x3b3f46, roughness: 0.75 }),
  plasticLight: new THREE.MeshStandardMaterial({ color: 0xd8d2c0, roughness: 0.75 }),
  pin1: new THREE.MeshStandardMaterial({ color: 0xe0e0e0, roughness: 0.5 }),
  custom: new THREE.MeshStandardMaterial({ color: 0x6d7480, roughness: 0.6 }),
};
export const SHARED_PART_MATERIALS = Object.values(M);

const boxGeo = new THREE.BoxGeometry(1, 1, 1);
function box(mat: THREE.Material, sx: number, sy: number, sz: number, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(boxGeo, mat);
  m.scale.set(Math.max(sx, 1e-3), Math.max(sy, 1e-3), Math.max(sz, 1e-3));
  m.position.set(x, y, z + sz / 2);
  return m;
}

/** Build a part in its local frame: centred at origin, z ∈ [0, height] going away from the board. */
export function buildPartVisual(p: PartInstance): THREE.Group {
  const g = new THREE.Group();
  const L = p.bodyL, W = p.bodyW, H = p.height;
  switch (p.pkg) {
    case 'BGA': {
      const ballH = Math.min(0.3, H * 0.2), subH = Math.min(0.35, H * 0.25);
      g.add(box(M.substrate, L, W, subH, 0, 0, ballH));
      g.add(box(M.black, L * 0.92, W * 0.92, H - ballH - subH, 0, 0, ballH + subH));
      const pitch = Math.max(0.5, Math.min(1.0, Math.min(L, W) / 12));
      const nx = Math.max(1, Math.floor((L - pitch) / pitch)), ny = Math.max(1, Math.floor((W - pitch) / pitch));
      const count = Math.min(nx * ny, 900);
      const geo = new THREE.SphereGeometry(ballH * 0.6, 8, 6);
      const inst = new THREE.InstancedMesh(geo, M.solder, count);
      const mtx = new THREE.Matrix4();
      let k = 0;
      for (let i = 0; i < nx && k < count; i++) for (let j = 0; j < ny && k < count; j++) {
        mtx.makeTranslation(-((nx - 1) * pitch) / 2 + i * pitch, -((ny - 1) * pitch) / 2 + j * pitch, ballH * 0.5);
        inst.setMatrixAt(k++, mtx);
      }
      inst.count = k;
      g.add(inst);
      break;
    }
    case 'QFN':
    case 'LGA': {
      g.add(box(M.black, L, W, H * 0.97, 0, 0, H * 0.03));
      g.add(box(M.tin, L * 0.5, W * 0.5, H * 0.03));
      const n = Math.max(2, Math.min(16, Math.round(Math.min(L, W) / 0.5)));
      for (let i = 0; i < n; i++) {
        const t = -0.42 + (0.84 * i) / (n - 1);
        g.add(box(M.tin, L * 0.05, W * 0.035, H * 0.03, t * L, -W * 0.47), box(M.tin, L * 0.05, W * 0.035, H * 0.03, t * L, W * 0.47));
        g.add(box(M.tin, L * 0.035, W * 0.05, H * 0.03, -L * 0.47, t * W), box(M.tin, L * 0.035, W * 0.05, H * 0.03, L * 0.47, t * W));
      }
      break;
    }
    case 'QFP':
    case 'SOP':
    case 'SOT': {
      const bodyL = p.pkg === 'QFP' ? L * 0.75 : L * 0.7;
      const bodyW = p.pkg === 'QFP' ? W * 0.75 : W * (p.pkg === 'SOT' ? 0.55 : 0.7);
      g.add(box(M.black, bodyL, bodyW, H * 0.85, 0, 0, H * 0.15));
      const n = p.pkg === 'SOT' ? 3 : Math.max(3, Math.min(20, Math.round(bodyL / 0.65)));
      for (let i = 0; i < n; i++) {
        const t = n === 1 ? 0 : -0.4 + (0.8 * i) / (n - 1);
        g.add(box(M.tin, L * 0.06, (W - bodyW) / 2, H * 0.15, t * bodyL, -(bodyW + (W - bodyW) / 2) / 2));
        if (p.pkg !== 'SOT' || i !== 1) g.add(box(M.tin, L * 0.06, (W - bodyW) / 2, H * 0.15, t * bodyL, (bodyW + (W - bodyW) / 2) / 2));
        if (p.pkg === 'QFP') {
          g.add(box(M.tin, (L - bodyL) / 2, W * 0.06, H * 0.15, -(bodyL + (L - bodyL) / 2) / 2, t * bodyW));
          g.add(box(M.tin, (L - bodyL) / 2, W * 0.06, H * 0.15, (bodyL + (L - bodyL) / 2) / 2, t * bodyW));
        }
      }
      break;
    }
    case 'RLC': {
      const name = `${p.def.type} ${p.def.name}`.toLowerCase();
      const mat = /res/.test(name) ? M.resistor : /ind/.test(name) ? M.inductor : M.ceramic;
      const cap = L * 0.2;
      g.add(box(mat, L - 2 * cap, W, H * 0.98));
      g.add(box(M.tin, cap, W, H, -(L - cap) / 2), box(M.tin, cap, W, H, (L - cap) / 2));
      break;
    }
    case 'SMA': {
      // package body only — the threaded barrel through the wall is drawn by SceneContent
      g.add(box(M.gold, L, W, H * 0.6));
      g.add(box(M.gold, L * 0.7, W * 0.7, H * 0.4, 0, 0, H * 0.6));
      break;
    }
    case 'Connector': {
      const light = /b2b|btb|board/i.test(`${p.def.type} ${p.def.name}`);
      g.add(box(light ? M.plasticLight : M.plastic, L, W, H * 0.92));
      g.add(box(M.tin, L * 0.98, W * 0.12, H * 0.08, 0, -W * 0.44, H * 0.92), box(M.tin, L * 0.98, W * 0.12, H * 0.08, 0, W * 0.44, H * 0.92));
      g.add(box(M.tin, L * 0.9, W * 0.3, H * 0.02, 0, 0, H * 0.9));
      break;
    }
    default:
      g.add(box(M.custom, L, W, H));
  }
  if (p.pkg !== 'RLC' && p.pkg !== 'SMA' && L > 1.5 && W > 1.5) {
    const dot = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(L, W) * 0.05, Math.min(L, W) * 0.05, 0.02, 12), M.pin1);
    dot.rotation.x = Math.PI / 2;
    dot.position.set(-L * 0.38, W * 0.38, H + 0.011);
    g.add(dot);
  }
  return g;
}

/** Invisible-but-raycastable envelope used for picking, highlight and thermal/collision colouring. */
export function envelopeMesh(L: number, W: number, H: number): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false });
  const m = new THREE.Mesh(boxGeo, mat);
  m.scale.set(L + 0.02, W + 0.02, H + 0.02);
  m.position.z = H / 2;
  m.renderOrder = 5;
  return m;
}
