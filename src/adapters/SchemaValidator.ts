// Treat all imported JSON as untrusted. No eval, no prototype pollution, no NaN/Infinity.

export function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse a finite number from number or numeric string ("8", "8 W", "1.6mm"). */
export function parseNum(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string') {
    const m = v.trim().match(/^[-+]?\d*\.?\d+(e[-+]?\d+)?/i);
    if (!m) return null;
    const n = Number(m[0]);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function parseBoolOrNum(v: unknown): number | boolean | null {
  if (typeof v === 'boolean') return v;
  const n = parseNum(v);
  if (n !== null) return n;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (['true', 'yes', 'y'].includes(s)) return true;
    if (['false', 'no', 'n'].includes(s)) return false;
  }
  return null;
}

export function str(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v.slice(0, 500);
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return fallback;
}

/** Non-negative dimension. Returns null if missing/invalid; records problems. */
export function dim(v: unknown, label: string, problems: string[], { allowZero = false, max = 10000 } = {}): number | null {
  const n = parseNum(v);
  if (v === undefined || v === null || v === '') return null;
  if (n === null) { problems.push(`${label}：不是數字（${JSON.stringify(v).slice(0, 40)}）`); return null; }
  if (n < 0 || (!allowZero && n === 0)) { problems.push(`${label}：必須 > 0（目前為 ${n}）`); return null; }
  if (n > max) { problems.push(`${label}：數值過大（${n}）`); return null; }
  return n;
}

export function coord(v: unknown, label: string, problems: string[], lim = 100000): number | null {
  const n = parseNum(v);
  if (n === null) { problems.push(`${label}：座標缺少或無效`); return null; }
  if (Math.abs(n) > lim) { problems.push(`${label}：超出範圍（${n}）`); return null; }
  return n;
}

export function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

export function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    Object.freeze(v);
    for (const k of Object.keys(v as object)) deepFreeze((v as Record<string, unknown>)[k]);
  }
  return v;
}

/** Safe JSON parse that rejects prototype-pollution keys. */
export function safeParseJson(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  if (text.length > 50 * 1024 * 1024) return { ok: false, error: '檔案過大（> 50 MB）' };
  try {
    const value = JSON.parse(text, (k, v) => (k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v));
    return { ok: true, value };
  } catch (e) {
    return { ok: false, error: `JSON 格式錯誤：${(e as Error).message}` };
  }
}

export interface RootCheck { errors: string[]; warnings: string[]; version: number | null }

export function validatePlacementRoot(raw: unknown): RootCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isObj(raw)) return { errors: ['根節點必須是 JSON 物件'], warnings, version: null };
  if (!isObj(raw.board)) errors.push('缺少 "board" 物件');
  if (!Array.isArray(raw.components)) errors.push('缺少 "components" 陣列');
  if (!Array.isArray(raw.placements)) errors.push('缺少 "placements" 陣列');
  const proj = isObj(raw.project) ? raw.project : {};
  const version = parseNum(proj.version ?? raw.version ?? (raw as Record<string, unknown>).schemaVersion);
  if (version === null) warnings.push('找不到來源版本，假設為 Version 3 格式');
  else if (version !== 3) warnings.push(`來源版本為 ${version}，ME Studio v1 只驗證過 Version 3`);
  const expected = ['project', 'board', 'components', 'placements', 'zones', 'thermal'];
  for (const k of expected) if (!(k in raw)) warnings.push(`根節點缺少 "${k}"`);
  if ((raw as Record<string, unknown>).schemaVersion === 1 && 'sourcePlacement' in raw) {
    errors.push('這是 ME Studio 專案檔（.me.json），請改用「開啟」。');
  }
  return { errors, warnings, version };
}
