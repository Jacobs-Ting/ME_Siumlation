// Thin wrapper around the Manifold WASM CSG kernel. Render-agnostic: produces
// Manifold solids and plain typed-array meshes; the viewer converts those to Three.js.
import Module from 'manifold-3d';
import type { ManifoldToplevel, Manifold as MFType, CrossSection as CSType } from 'manifold-3d';

export type ManifoldAPI = ManifoldToplevel;
export type MF = MFType;
export type CS = CSType;

let api: ManifoldAPI | null = null;
let pending: Promise<ManifoldAPI> | null = null;

export function initGeometry(wasmUrl?: string): Promise<ManifoldAPI> {
  if (api) return Promise.resolve(api);
  if (!pending) {
    // A data: URL (single-file build) is decoded and handed over directly, so nothing is fetched —
    // this is what lets the standalone HTML run from file:// by double-click.
    let opts: object | undefined;
    if (wasmUrl?.startsWith('data:')) {
      const b64 = wasmUrl.slice(wasmUrl.indexOf(',') + 1);
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      opts = { wasmBinary: bytes.buffer, locateFile: () => '' };
    } else if (wasmUrl) opts = { locateFile: () => wasmUrl };
    pending = (Module as unknown as (o?: object) => Promise<ManifoldAPI>)(opts).then((m) => {
      m.setup();
      m.setMinCircularAngle(6);
      m.setMinCircularEdgeLength(0.3);
      api = m;
      return m;
    });
  }
  return pending;
}

export function geometry(): ManifoldAPI {
  if (!api) throw new Error('Geometry kernel not initialised');
  return api;
}

export interface PlainMesh {
  positions: Float32Array; // xyz per vertex
  indices: Uint32Array;    // 3 per triangle
}

export function toPlainMesh(m: MF): PlainMesh {
  const mesh = m.getMesh();
  const np = mesh.numProp;
  const nv = mesh.vertProperties.length / np;
  const positions = new Float32Array(nv * 3);
  for (let i = 0; i < nv; i++) {
    positions[i * 3] = mesh.vertProperties[i * np];
    positions[i * 3 + 1] = mesh.vertProperties[i * np + 1];
    positions[i * 3 + 2] = mesh.vertProperties[i * np + 2];
  }
  return { positions, indices: new Uint32Array(mesh.triVerts) };
}

/** Rounded rectangle cross-section centred at (cx, cy). */
export function roundedRect(M: ManifoldAPI, cx: number, cy: number, w: number, h: number, r: number): CS {
  const rr = Math.max(0, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3));
  const base = rr > 0.05
    ? M.CrossSection.square([w - 2 * rr, h - 2 * rr], true).offset(rr, 'Round', 2, Math.max(16, Math.ceil(rr * 8)))
    : M.CrossSection.square([w, h], true);
  return base.translate([cx, cy]);
}

export function rectCS(M: ManifoldAPI, minX: number, maxX: number, minY: number, maxY: number, r: number): CS {
  return roundedRect(M, (minX + maxX) / 2, (minY + maxY) / 2, maxX - minX, maxY - minY, r);
}

export function prism(cs: CS, z0: number, z1: number): MF {
  return cs.extrude(z1 - z0).translate([0, 0, z0]);
}

export function cylinderZ(M: ManifoldAPI, cx: number, cy: number, r: number, z0: number, z1: number, segs = 0): MF {
  const s = segs || Math.max(24, Math.ceil(r * 12));
  return M.Manifold.cylinder(z1 - z0, r, r, s).translate([cx, cy, z0]);
}

export function safeDelete(...ms: (MF | CS | null | undefined)[]) {
  for (const m of ms) {
    try { m?.delete(); } catch { /* already deleted */ }
  }
}

export interface SolidReport {
  ok: boolean;
  status: string;
  empty: boolean;
  volume: number;
  triangles: number;
  genus: number;
}

export function report(m: MF): SolidReport {
  const status = m.status();
  const empty = m.isEmpty();
  return { ok: status === 'NoError' && !empty, status, empty, volume: empty ? 0 : m.volume(), triangles: m.numTri(), genus: empty ? 0 : m.genus() };
}
