// STL export + pre-export mesh validation. STL has no unit metadata: values are millimetres.
import type { PlainMesh } from './GeometryEngine';

export interface MeshCheck { name: string; status: 'PASS' | 'WARNING' | 'FAIL' | 'NOT VERIFIED'; detail: string }

export interface MeshValidation { ok: boolean; checks: MeshCheck[]; triangles: number; volume: number }

/** Signed volume via divergence theorem (positive = outward normals). */
export function signedVolume(m: PlainMesh): number {
  const p = m.positions, ix = m.indices;
  let v = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

export function validateMesh(m: PlainMesh, opts: { kernelStatus?: string; booleanOk?: boolean; minWallParam?: { value: number; min: number } } = {}): MeshValidation {
  const checks: MeshCheck[] = [];
  const ix = m.indices, p = m.positions;
  const tris = ix.length / 3;
  // directed edge map: each undirected edge must appear exactly twice, once per direction
  const edges = new Map<string, number>();
  let degenerate = 0, invalid = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const v = [ix[t], ix[t + 1], ix[t + 2]];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) { invalid++; continue; }
    const [a, b, c] = v.map((i) => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
    if (![...a, ...b, ...c].every(Number.isFinite)) { invalid++; continue; }
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
    const area = 0.5 * Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
    if (area < 1e-10) degenerate++;
    for (let k = 0; k < 3; k++) {
      const i = v[k], j = v[(k + 1) % 3];
      const key = `${i},${j}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let open = 0, nonManifold = 0, flipped = 0;
  for (const [key, cnt] of edges) {
    const [i, j] = key.split(',');
    const rev = edges.get(`${j},${i}`) ?? 0;
    if (cnt > 1) nonManifold++;
    if (rev === 0) open++;
    if (cnt === 1 && rev > 1) flipped++;
  }
  const vol = signedVolume(m);
  checks.push({ name: '封閉網格（水密）', status: open === 0 && tris > 0 ? 'PASS' : 'FAIL', detail: open ? `${open} 條開放邊界` : `${tris} 個三角面，沒有開放邊界` });
  checks.push({ name: 'Non-manifold 幾何', status: nonManifold === 0 && flipped === 0 ? 'PASS' : 'FAIL', detail: nonManifold || flipped ? `${nonManifold} 條邊被過度共用／${flipped} 條邊方向不一致` : '每條邊恰好由兩個面共用' });
  checks.push({ name: '無效三角形', status: invalid === 0 ? 'PASS' : 'FAIL', detail: `${invalid} 個無效（重複索引或非有限數值）` });
  checks.push({ name: '零面積三角形', status: degenerate === 0 ? 'PASS' : 'WARNING', detail: `${degenerate} 個退化三角形` });
  checks.push({ name: '零體積幾何', status: Math.abs(vol) > 1e-3 ? 'PASS' : 'FAIL', detail: `體積 ${vol.toFixed(2)} mm³` });
  checks.push({ name: '法向量方向', status: vol > 0 ? 'PASS' : 'FAIL', detail: vol > 0 ? '朝外（有號體積為正）' : '反向' });
  checks.push({ name: '自相交', status: 'NOT VERIFIED', detail: '未做幾何測試；此為 Manifold 核心輸出，有效輸入下可保持 manifold' });
  if (opts.minWallParam) checks.push({ name: '最小壁厚', status: opts.minWallParam.value >= opts.minWallParam.min ? 'PASS' : 'WARNING', detail: `僅參數檢查：最薄側壁／蓋板參數 ${opts.minWallParam.value} mm，要求 ${opts.minWallParam.min} mm（非幾何壁厚分析）` });
  if (opts.kernelStatus !== undefined) checks.push({ name: '布林運算', status: opts.booleanOk && opts.kernelStatus === 'NoError' ? 'PASS' : 'FAIL', detail: `Manifold 狀態：${opts.kernelStatus}` });
  const ok = checks.every((c) => c.status !== 'FAIL');
  return { ok, checks, triangles: tris, volume: vol };
}

/** Concatenate meshes (separate shells, each closed). */
export function mergeMeshes(ms: PlainMesh[]): PlainMesh {
  const nv = ms.reduce((s, m) => s + m.positions.length, 0);
  const ni = ms.reduce((s, m) => s + m.indices.length, 0);
  const positions = new Float32Array(nv);
  const indices = new Uint32Array(ni);
  let pv = 0, pi = 0;
  for (const m of ms) {
    positions.set(m.positions, pv);
    const base = pv / 3;
    for (let i = 0; i < m.indices.length; i++) indices[pi + i] = m.indices[i] + base;
    pv += m.positions.length; pi += m.indices.length;
  }
  return { positions, indices };
}

/** Flip upper cover for printing (rotate 180° about X, rest on Z = 0). */
export function printOrient(m: PlainMesh, flip: boolean): PlainMesh {
  const p = new Float32Array(m.positions);
  if (flip) for (let i = 0; i < p.length; i += 3) { p[i + 1] = -p[i + 1]; p[i + 2] = -p[i + 2]; }
  let minZ = Infinity;
  for (let i = 2; i < p.length; i += 3) minZ = Math.min(minZ, p[i]);
  for (let i = 2; i < p.length; i += 3) p[i] -= minZ;
  return { positions: p, indices: m.indices };
}

export function toBinarySTL(m: PlainMesh, name: string): ArrayBuffer {
  const tris = m.indices.length / 3;
  const buf = new ArrayBuffer(84 + tris * 50);
  const dv = new DataView(buf);
  const header = `ME Studio STL | ${name} | units: mm (STL carries no unit metadata)`.slice(0, 80);
  for (let i = 0; i < 80; i++) dv.setUint8(i, i < header.length ? header.charCodeAt(i) & 0x7f : 0x20);
  dv.setUint32(80, tris, true);
  const p = m.positions, ix = m.indices;
  let o = 84;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const wx = p[c] - p[a], wy = p[c + 1] - p[a + 1], wz = p[c + 2] - p[a + 2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    for (const v of [nx, ny, nz]) { dv.setFloat32(o, v, true); o += 4; }
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) { dv.setFloat32(o, p[i + k], true); o += 4; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return buf;
}

export function parseBinarySTLTriangleCount(buf: ArrayBuffer): number {
  return new DataView(buf).getUint32(80, true);
}
