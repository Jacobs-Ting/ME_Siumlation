import type { Material, MaterialCategory } from '../models/types';

/** Typical handbook values; all editable in the UI. Weight assumes 100 % solid parts. */
export const DEFAULT_MATERIALS: Record<string, Material> = {
  ABS: { name: 'ABS', density: 1.04, color: '#3a3f47', metalness: 0.0, roughness: 0.6, transparency: 0, thermalConductivity: 0.17 },
  PLA: { name: 'PLA', density: 1.24, color: '#e8e4da', metalness: 0.0, roughness: 0.5, transparency: 0, thermalConductivity: 0.13 },
  PETG: { name: 'PETG', density: 1.27, color: '#5d7f99', metalness: 0.0, roughness: 0.35, transparency: 0.1, thermalConductivity: 0.2 },
  PC: { name: 'PC', density: 1.2, color: '#9aa7b3', metalness: 0.0, roughness: 0.3, transparency: 0.15, thermalConductivity: 0.2 },
  Nylon: { name: 'Nylon', density: 1.01, color: '#d9d4c7', metalness: 0.0, roughness: 0.7, transparency: 0, thermalConductivity: 0.25 },
  Aluminum: { name: 'Aluminum', density: 2.7, color: '#b8bcc2', metalness: 0.9, roughness: 0.35, transparency: 0, thermalConductivity: 167 },
  Steel: { name: 'Steel', density: 7.85, color: '#8d9095', metalness: 0.85, roughness: 0.4, transparency: 0, thermalConductivity: 50 },
  Acrylic: { name: 'Acrylic', density: 1.18, color: '#d8ecf4', metalness: 0.0, roughness: 0.05, transparency: 0.75, thermalConductivity: 0.19 },
  Custom: { name: 'Custom', density: 1.0, color: '#7a6fa8', metalness: 0.1, roughness: 0.5, transparency: 0, thermalConductivity: 0.2 },
};

export const MATERIAL_CATEGORIES: { id: MaterialCategory; label: string; materials: string[]; defaultMaterial: string; note: string }[] = [
  { id: 'metal', label: '金屬', materials: ['Aluminum', 'Steel'], defaultMaterial: 'Aluminum',
    note: '金屬外殼重量以實心金屬計算。金屬會遮蔽內部天線，RF 訊號需經由外部連接器（如 SMA）或非金屬窗口引出。量產多為 CNC 或鈑金，STL 可作為金屬 3D 列印或打樣參考。' },
  { id: 'plastic', label: '塑膠', materials: ['PETG', 'ABS', 'PLA', 'PC', 'Nylon'], defaultMaterial: 'PETG',
    note: '適合 FDM／SLA 3D 列印。重量以 100% 填充率估算，實際列印依填充率而較輕。' },
  { id: 'acrylic', label: '透明壓克力', materials: ['Acrylic'], defaultMaterial: 'Acrylic',
    note: '透明壓克力（PMMA）可直接看到內部 PCB。此處為一體成形的殼體模型；實際製作常用雷射切割板材再黏合或鎖附，或以透明樹脂 3D 列印。壓克力較脆，螺絲柱與鎖附處建議加大壁厚。' },
];

export const CATEGORY_LABEL: Record<MaterialCategory, string> = { metal: '金屬', plastic: '塑膠', acrylic: '透明壓克力' };

/** Category a material belongs to; user-defined ("Custom" or unknown) materials fall back to plastic. */
export function categoryOfMaterial(name: string): MaterialCategory {
  return MATERIAL_CATEGORIES.find((c) => c.materials.includes(name))?.id ?? 'plastic';
}

/** Materials selectable for a category ("Custom" is offered in every category). */
export function materialsForCategory(cat: MaterialCategory, all: string[]): string[] {
  const listed = MATERIAL_CATEGORIES.find((c) => c.id === cat)?.materials ?? [];
  const known = new Set(MATERIAL_CATEGORIES.flatMap((c) => c.materials));
  return [...listed.filter((m) => all.includes(m)), ...all.filter((m) => !known.has(m))];
}

export function cloneMaterials(): Record<string, Material> {
  return JSON.parse(JSON.stringify(DEFAULT_MATERIALS));
}
