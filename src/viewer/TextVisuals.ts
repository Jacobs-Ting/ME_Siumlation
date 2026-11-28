import * as THREE from 'three';
import type { EnclosureText } from '../models/types';
import { facePoint, type FaceFrame } from '../engines/CutoutEngine';
import { MIRRORED_FACES, textHalf } from '../engines/TextEngine';
import { renderText } from './TextRaster';

/**
 * Text object on a face. Print mode shows a coloured decal; engrave / emboss geometry is already in
 * the shell mesh, so only a pick proxy is added. Frame: +Z out of the face, text readable from outside.
 */
export function buildTextVisual(t: EnclosureText, fr: FaceFrame, proxyMat: THREE.Material): { group: THREE.Group; proxy: THREE.Mesh } {
  const U = new THREE.Vector3(...fr.U), N = new THREE.Vector3(...fr.N);
  const V = N.clone().cross(U);
  const outer = new THREE.Group();
  outer.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(U, V, N));
  outer.position.copy(new THREE.Vector3(...facePoint(fr, t.cu, t.cv)));
  const g = new THREE.Group();
  g.rotation.z = THREE.MathUtils.degToRad(t.rotation + (MIRRORED_FACES.includes(t.face) ? 180 : 0));
  outer.add(g);
  const half = textHalf({ ...t, rotation: 0 });
  const hw = half ? half[0] : 5, hh = half ? half[1] : 2;
  const lift = t.mode === 'emboss' ? t.depth + 0.03 : 0.03;
  const proxy = new THREE.Mesh(new THREE.PlaneGeometry(2 * hw + 1, 2 * hh + 1), proxyMat);
  proxy.position.z = lift + 0.01;
  g.add(proxy);
  if (t.mode === 'print' && t.text.trim()) {
    const r = renderText(t.text, t.font, t.bold, t.size);
    if (r.ink) {
      const tex = new THREE.CanvasTexture(r.canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      const mat = new THREE.MeshStandardMaterial({ color: t.color, alphaMap: tex, transparent: true, alphaTest: 0.35, roughness: 0.6, metalness: 0.0, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
      const decal = new THREE.Mesh(new THREE.PlaneGeometry(r.w / r.ppm, r.h / r.ppm), mat);
      // align the decal's ink centre with the outline centre used everywhere else
      decal.position.set((r.w / 2 - (r.ink.x0 + r.ink.x1) / 2) / r.ppm, -(r.h / 2 - (r.ink.y0 + r.ink.y1) / 2) / r.ppm, lift);
      g.add(decal);
    }
  }
  return { group: outer, proxy };
}
