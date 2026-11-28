// All geometry is in millimetres. STL carries no unit metadata — exported values are mm.
export const UNIT = 'mm';
export function mm(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${(Math.round(v * 10 ** digits) / 10 ** digits).toString()} mm`;
}
export function fmt(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return (Math.round(v * 10 ** digits) / 10 ** digits).toString();
}
