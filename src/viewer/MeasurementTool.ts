import * as THREE from 'three';
import { CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import type { SceneManager } from './SceneManager';
import { disposeObject } from './SceneManager';

/** Two-point distance measurement. */
export class MeasurementTool {
  active = false;
  private first: THREE.Vector3 | null = null;
  private group = new THREE.Group();
  constructor(private sm: SceneManager) { sm.scene.add(this.group); }

  toggle(on?: boolean) {
    this.active = on ?? !this.active;
    this.first = null;
    if (!this.active) this.clear();
    return this.active;
  }

  clear() { for (const c of [...this.group.children]) disposeObject(c); this.sm.invalidate(); }

  /** returns a message for the status bar */
  click(p: THREE.Vector3): string {
    if (!this.first) {
      this.clear();
      this.first = p.clone();
      this.group.add(this.dot(p));
      this.sm.invalidate();
      return `第一點 (${p.x.toFixed(2)}, ${p.y.toFixed(2)}, ${p.z.toFixed(2)})，請點選第二點`;
    }
    const a = this.first, b = p.clone();
    this.first = null;
    this.group.add(this.dot(b));
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), new THREE.LineBasicMaterial({ color: 0xffd60a, depthTest: false }));
    line.renderOrder = 10;
    this.group.add(line);
    const d = a.distanceTo(b);
    const div = document.createElement('div');
    div.className = 'measure-label';
    div.textContent = `${d.toFixed(3)} mm  (Δx ${(b.x - a.x).toFixed(2)}, Δy ${(b.y - a.y).toFixed(2)}, Δz ${(b.z - a.z).toFixed(2)})`;
    const lbl = new CSS2DObject(div);
    lbl.position.copy(a.clone().add(b).multiplyScalar(0.5));
    this.group.add(lbl);
    this.sm.invalidate();
    return `距離 ${d.toFixed(3)} mm`;
  }

  private dot(p: THREE.Vector3) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffd60a, depthTest: false }));
    m.renderOrder = 10;
    m.position.copy(p);
    return m;
  }
}
