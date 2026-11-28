import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

export type ViewName = 'top' | 'bottom' | 'front' | 'rear' | 'left' | 'right' | 'iso';

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly labels: CSS2DRenderer;
  readonly scene = new THREE.Scene();
  readonly persp: THREE.PerspectiveCamera;
  readonly ortho: THREE.OrthographicCamera;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  readonly controls: OrbitControls;
  readonly root = new THREE.Group();
  readonly grid: THREE.GridHelper;
  readonly axes: THREE.AxesHelper;
  readonly bboxHelper = new THREE.Box3Helper(new THREE.Box3(), 0x6aa9ff);
  readonly sectionPlane = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
  private dirty = true;
  private disposed = false;
  onFrame: (() => void) | null = null;
  onViewChange: (() => void) | null = null;

  constructor(readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;
    container.appendChild(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'label-layer';
    container.appendChild(this.labels.domElement);

    this.persp = new THREE.PerspectiveCamera(35, 1, 0.1, 5000);
    this.ortho = new THREE.OrthographicCamera(-100, 100, 100, -100, -5000, 5000);
    this.camera = this.persp;
    this.persp.position.set(160, -200, 150);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => this.invalidate());

    // neutral studio reflections so metal / clear acrylic enclosures read correctly
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.45;
    pmrem.dispose();
    this.scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x30343a, 1.1));
    const d1 = new THREE.DirectionalLight(0xffffff, 1.6); d1.position.set(80, -120, 200); this.scene.add(d1);
    const d2 = new THREE.DirectionalLight(0xffffff, 0.6); d2.position.set(-120, 100, -80); this.scene.add(d2);

    this.grid = new THREE.GridHelper(400, 80, 0x4d5560, 0x2b3038);
    this.grid.rotation.x = Math.PI / 2;
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).opacity = 0.6;
    this.axes = new THREE.AxesHelper(20);
    this.scene.add(this.grid, this.axes, this.root, this.bboxHelper);
    this.bboxHelper.visible = false;

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    const loop = () => {
      if (this.disposed) return;
      requestAnimationFrame(loop);
      this.controls.update();
      if (this.dirty) { this.dirty = false; this.renderNow(); }
    };
    loop();
  }

  invalidate() { this.dirty = true; }

  renderNow() {
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    this.onFrame?.();
  }

  setTheme(dark: boolean) {
    this.scene.background = new THREE.Color(dark ? 0x15181d : 0xe9edf2);
    const gm = this.grid.material as THREE.LineBasicMaterial;
    gm.color.set(dark ? 0x3a414b : 0xb5bcc6);
    this.invalidate();
  }

  resize() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = `${w}px`;
    this.renderer.domElement.style.height = `${h}px`;
    this.labels.setSize(w, h);
    this.persp.aspect = w / h;
    this.persp.updateProjectionMatrix();
    this.updateOrthoFrustum();
    this.invalidate();
  }

  private orthoHalf = 80;
  private updateOrthoFrustum() {
    const w = Math.max(1, this.container.clientWidth), h = Math.max(1, this.container.clientHeight);
    const a = w / h;
    this.ortho.left = -this.orthoHalf * a; this.ortho.right = this.orthoHalf * a;
    this.ortho.top = this.orthoHalf; this.ortho.bottom = -this.orthoHalf;
    this.ortho.updateProjectionMatrix();
  }

  setProjection(kind: 'perspective' | 'orthographic') {
    const from = this.camera;
    const to = kind === 'perspective' ? this.persp : this.ortho;
    if (from === to) return;
    to.position.copy(from.position);
    to.up.copy(from.up);
    to.quaternion.copy(from.quaternion);
    if (to === this.ortho) {
      const dist = from.position.distanceTo(this.controls.target);
      this.orthoHalf = dist * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2));
      this.ortho.zoom = 1;
      this.updateOrthoFrustum();
    }
    this.camera = to;
    this.controls.object = to;
    this.controls.update();
    this.invalidate();
  }

  /** Box of visible meshes under root (ignores helpers and invisible pick envelopes). */
  visibleBox(): THREE.Box3 {
    const box = new THREE.Box3();
    this.root.updateMatrixWorld(true);
    this.root.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || o.userData.noFit) return;
      const mat = m.material as THREE.Material;
      if (mat && (mat as THREE.MeshBasicMaterial).opacity === 0) return;
      box.expandByObject(o);
    });
    if (box.isEmpty()) box.set(new THREE.Vector3(-50, -50, -10), new THREE.Vector3(50, 50, 10));
    return box;
  }

  fitBox(box: THREE.Box3, dir?: THREE.Vector3, up?: THREE.Vector3) {
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.length() / 2, 5);
    const d = dir ? dir.clone().normalize() : this.camera.position.clone().sub(this.controls.target).normalize();
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(this.persp.fov / 2)) * 1.05;
    for (const cam of [this.persp, this.ortho]) {
      cam.position.copy(center).addScaledVector(d, dist);
      if (up) cam.up.copy(up);
      cam.lookAt(center);
    }
    this.orthoHalf = radius * 1.1;
    this.ortho.zoom = 1;
    this.updateOrthoFrustum();
    this.controls.target.copy(center);
    this.controls.update();
    this.invalidate();
  }

  fitAll() { this.fitBox(this.visibleBox()); }

  setView(v: ViewName) {
    const dirs: Record<ViewName, [THREE.Vector3, THREE.Vector3]> = {
      top: [new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0)],
      bottom: [new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0)],
      front: [new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1)],
      rear: [new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1)],
      left: [new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 0, 1)],
      right: [new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1)],
      iso: [new THREE.Vector3(1, -1.2, 0.9), new THREE.Vector3(0, 0, 1)],
    };
    const [d, up] = dirs[v];
    this.fitBox(this.visibleBox(), d, up);
    this.onViewChange?.();
  }

  /** Section: one clipping plane applied to every material under root. */
  setSection(axis: 'none' | 'x' | 'y' | 'z', t: number, box: THREE.Box3) {
    const planes = axis === 'none' ? [] : [this.sectionPlane];
    if (axis !== 'none') {
      // remove the half nearest the camera so the cut face is always visible
      const k = axis === 'x' ? 'x' : axis === 'y' ? 'y' : 'z';
      const pos = box.min[k] + (box.max[k] - box.min[k]) * t;
      const sign = this.camera.position[k] > pos ? -1 : 1;
      const n = new THREE.Vector3(k === 'x' ? sign : 0, k === 'y' ? sign : 0, k === 'z' ? sign : 0);
      this.sectionPlane.set(n, -sign * pos);
    }
    this.root.traverse((o) => {
      const mats = (o as THREE.Mesh).material;
      if (!mats) return;
      for (const m of Array.isArray(mats) ? mats : [mats]) { m.clippingPlanes = planes; m.clipShadows = true; m.needsUpdate = true; }
    });
    this.invalidate();
  }

  screenshot(type: 'image/png' | 'image/jpeg', transparent: boolean): string {
    const bg = this.scene.background;
    const helpers = [this.grid.visible, this.axes.visible];
    if (transparent) { this.scene.background = null; this.renderer.setClearColor(0x000000, 0); }
    this.renderer.render(this.scene, this.camera);
    const url = this.renderer.domElement.toDataURL(type, 0.95);
    this.scene.background = bg;
    [this.grid.visible, this.axes.visible] = helpers;
    this.invalidate();
    return url;
  }

  dispose() { this.disposed = true; this.renderer.dispose(); }
}

export function disposeObject(o: THREE.Object3D, keepMaterials: Set<THREE.Material> = new Set()) {
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (m.geometry && !(m.geometry as THREE.BufferGeometry).userData?.shared) m.geometry.dispose();
    const mats = m.material;
    if (mats) for (const mt of Array.isArray(mats) ? mats : [mats]) if (!keepMaterials.has(mt)) mt.dispose();
    if ((c as unknown as { element?: HTMLElement }).element) (c as unknown as { element: HTMLElement }).element.remove();
  });
  o.removeFromParent();
}
