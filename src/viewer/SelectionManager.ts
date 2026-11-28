import * as THREE from 'three';
import type { SceneManager } from './SceneManager';

export interface Pick { id: string | null; point: THREE.Vector3; normal: THREE.Vector3 | null; object: THREE.Object3D }

/** Raycast picking with click-vs-drag discrimination and throttled hover. */
export class SelectionManager {
  private ray = new THREE.Raycaster();
  private down: { x: number; y: number } | null = null;
  private hoverPending = false;
  onClick: ((p: Pick | null, ev: PointerEvent) => void) | null = null;
  onHover: ((p: Pick | null, ev: PointerEvent) => void) | null = null;

  constructor(private sm: SceneManager) {
    const el = sm.renderer.domElement;
    el.addEventListener('pointerdown', (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointerup', (e) => {
      if (!this.down) return;
      const moved = Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y);
      this.down = null;
      if (moved < 4 && e.button === 0) this.onClick?.(this.pick(e), e);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.hoverPending || e.buttons) return;
      this.hoverPending = true;
      requestAnimationFrame(() => { this.hoverPending = false; this.onHover?.(this.pick(e), e); });
    });
    el.addEventListener('pointerleave', (e) => this.onHover?.(null, e));
  }

  pick(e: PointerEvent | MouseEvent): Pick | null {
    const el = this.sm.renderer.domElement;
    const r = el.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.sm.camera);
    const hits = this.ray.intersectObject(this.sm.root, true).filter((h) => {
      if (!h.object.visible || (h.object as THREE.LineSegments).isLineSegments) return false;
      let o: THREE.Object3D | null = h.object;
      while (o) { if (!o.visible) return false; o = o.parent; }
      const planes = this.sm.renderer.clippingPlanes.length ? this.sm.renderer.clippingPlanes : ((h.object as THREE.Mesh).material as THREE.Material)?.clippingPlanes ?? [];
      return planes.every((p) => p.distanceToPoint(h.point) >= 0);
    });
    // prefer pick proxies of small objects over large shells when both are hit within 1 mm
    if (!hits.length) return null;
    let best = hits[0];
    for (const h of hits) {
      if (h.distance - hits[0].distance > 1.5) break;
      if (idOf(h.object) && idOf(h.object) !== 'upper' && idOf(h.object) !== 'lower') { best = h; break; }
    }
    const n = best.face ? best.face.normal.clone().transformDirection(best.object.matrixWorld) : null;
    return { id: idOf(best.object), point: best.point.clone(), normal: n, object: best.object };
  }
}

function idOf(o: THREE.Object3D | null): string | null {
  while (o) { if (o.userData.objId) return o.userData.objId as string; o = o.parent; }
  return null;
}
