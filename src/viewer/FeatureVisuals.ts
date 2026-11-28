import * as THREE from 'three';
import type { PanelFeature } from '../models/types';
import { facePoint, type FaceFrame } from '../engines/CutoutEngine';

/**
 * Visual model of an LED / button in a face-local frame: +Z points out of the enclosure,
 * Z = 0 is the outer surface. Purchased-part look only; the hole itself is real CSG.
 */
export function buildFeatureVisual(f: PanelFeature, fr: FaceFrame): THREE.Group {
  const U = new THREE.Vector3(...fr.U), N = new THREE.Vector3(...fr.N);
  const V = N.clone().cross(U); // right-handed: U × V = N
  const rotSign = V.dot(new THREE.Vector3(...fr.V)) >= 0 ? 1 : -1;
  const outer = new THREE.Group();
  outer.matrixAutoUpdate = true;
  outer.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(U, V, N));
  outer.position.copy(new THREE.Vector3(...facePoint(fr, f.cu, f.cv)));
  outer.userData.rotSign = rotSign;
  const g = new THREE.Group();
  g.rotation.z = THREE.MathUtils.degToRad(rotSign * f.rotation);
  outer.add(g);
  const t = fr.thickness;
  const col = new THREE.Color(f.color);
  const std = (c: THREE.ColorRepresentation, o: Partial<THREE.MeshStandardMaterialParameters> = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.45, metalness: 0.1, ...o });
  const cylZ = (r: number, h: number, mat: THREE.Material, z0: number, seg = 32) => {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
    m.rotation.x = Math.PI / 2; m.position.z = z0 + h / 2; return m;
  };
  const boxZ = (w: number, h: number, d: number, mat: THREE.Material, z0: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.z = z0 + d / 2; return m;
  };
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x15171a, transparent: true, opacity: 0.35, depthWrite: false, roughness: 0.8 });
  switch (f.kind) {
    case 'led': {
      const r = f.size / 2;
      const lens = std(col, { emissive: col, emissiveIntensity: f.lit ? 1.8 : 0.08, transparent: true, opacity: 0.92, roughness: 0.15 });
      g.add(cylZ(r, t + f.protrusion * 0.4, lens, -t));
      const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), lens);
      dome.rotation.x = Math.PI / 2;
      dome.scale.set(1, Math.max(0.05, (f.protrusion * 0.6) / r), 1);
      dome.position.z = f.protrusion * 0.4;
      g.add(dome);
      g.add(cylZ(r * 0.8, f.depth, bodyMat, -t - f.depth, 16)); // light pipe
      if (f.lit) {
        const halo = new THREE.Mesh(new THREE.CircleGeometry(r * 2.4, 32), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.22, depthWrite: false }));
        halo.position.z = 0.02;
        g.add(halo);
      }
      break;
    }
    case 'button-round': {
      const r = f.size / 2;
      g.add(cylZ(r + f.clearance + 0.8, 0.25, std(0x9aa0a8, { metalness: 0.8, roughness: 0.3 }), 0)); // bezel ring
      g.add(cylZ(r, t + f.protrusion, std(col), -t));
      g.add(cylZ(r * 0.82, 0.08, std(col.clone().offsetHSL(0, 0, 0.08)), f.protrusion));
      g.add(boxZ(f.size + 2, f.size + 2, f.depth, bodyMat, -t - f.depth));
      break;
    }
    case 'button-square': {
      g.add(boxZ(f.size + 2 * f.clearance + 1.6, f.height + 2 * f.clearance + 1.6, 0.25, std(0x9aa0a8, { metalness: 0.8, roughness: 0.3 }), 0));
      g.add(boxZ(f.size, f.height, t + f.protrusion, std(col), -t));
      g.add(boxZ(f.size + 2, f.height + 2, f.depth, bodyMat, -t - f.depth));
      break;
    }
    case 'rocker': {
      const fw = f.size + 2 * f.clearance + 2, fh = f.height + 2 * f.clearance + 2;
      g.add(boxZ(fw, fh, f.protrusion * 0.35, std(0x26282c), 0)); // frame
      const cap = boxZ(f.size * 0.92, f.height * 0.92, f.protrusion * 0.6, std(col), f.protrusion * 0.2);
      cap.rotation.y = THREE.MathUtils.degToRad(8);
      g.add(cap);
      const mark = new THREE.Mesh(new THREE.BoxGeometry(f.size * 0.08, f.height * 0.5, 0.05), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      mark.position.set(-f.size * 0.25, 0, f.protrusion * 0.85);
      g.add(mark);
      g.add(boxZ(f.size, f.height, t, std(0x26282c), -t));
      g.add(boxZ(f.size + 1, f.height + 1, f.depth, bodyMat, -t - f.depth));
      break;
    }
  }
  return outer;
}
