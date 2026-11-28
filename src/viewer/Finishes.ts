import * as THREE from 'three';

/** World-space size (mm) of one tile of the hairline texture. */
export const FINISH_TILE_MM = 60;

/** Box-projected UVs (mm / tile) so procedural finishes keep a constant real-world scale. */
export function addBoxUVs(g: THREE.BufferGeometry) {
  const p = g.getAttribute('position'), n = g.getAttribute('normal');
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)), nz = Math.abs(n.getZ(i));
    let u: number, v: number;
    if (nz >= nx && nz >= ny) { u = p.getX(i); v = p.getY(i); }
    else if (ny >= nx) { u = p.getX(i); v = p.getZ(i); }
    else { u = p.getY(i); v = p.getZ(i); }
    uv[i * 2] = u / FINISH_TILE_MM; uv[i * 2 + 1] = v / FINISH_TILE_MM;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const cache = new Map<string, { map: THREE.CanvasTexture; rough: THREE.CanvasTexture }>();

/** Procedural brushed-metal (hairline) texture: long fine streaks along U. */
export function hairlineTextures(strength: number, vertical: boolean) {
  const key = `${Math.round(strength * 10)}-${vertical}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const S = 1024;
  const mk = (base: number, amp: number, seed: number) => {
    const c = document.createElement('canvas');
    c.width = S; c.height = S;
    const g = c.getContext('2d')!;
    g.fillStyle = `rgb(${base},${base},${base})`;
    g.fillRect(0, 0, S, S);
    let r = seed;
    const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
    for (let i = 0; i < 2600; i++) {
      const y = rnd() * S;
      const len = S * (0.3 + rnd() * 0.9);
      const x = rnd() * S - len * 0.2;
      const shade = base + (rnd() - 0.5) * 2 * amp;
      g.strokeStyle = `rgba(${shade | 0},${shade | 0},${shade | 0},${0.25 + rnd() * 0.5})`;
      g.lineWidth = 0.4 + rnd() * 1.1;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (rnd() - 0.5) * 0.6); g.stroke();
      if (x + len > S) { g.beginPath(); g.moveTo(x - S, y); g.lineTo(x + len - S, y); g.stroke(); }
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 8;
    if (vertical) { t.center.set(0.5, 0.5); t.rotation = Math.PI / 2; }
    return t;
  };
  const s = Math.min(1, Math.max(0, strength));
  const map = mk(236, 10 + 34 * s, 7);
  map.colorSpace = THREE.SRGBColorSpace;
  const rough = mk(150, 30 + 90 * s, 11);
  const out = { map, rough };
  cache.set(key, out);
  return out;
}
