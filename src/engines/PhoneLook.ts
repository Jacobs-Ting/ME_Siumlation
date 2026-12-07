// Appearance + weight data for the phone parts that are not the enclosure material.
import type { Material, PhoneParams } from '../models/types';

export const GLASS: Material = { name: 'Glass', density: 2.5, color: '#1d222b', metalness: 0.25, roughness: 0.1, transparency: 0, thermalConductivity: 1.0 };
export const BACK_DEFAULT: Record<PhoneParams['back']['material'], string> = { glass: '#1d222b', metal: '', plastic: '#2b2f36' };
export const BACK_LABEL: Record<PhoneParams['back']['material'], string> = { glass: '玻璃', metal: '金屬（與中框相同）', plastic: '塑膠' };
export const BACK_COLORS: [string, string][] = [['#1d222b', '曜石黑'], ['#e9e7e2', '珍珠白'], ['#3c4f66', '霧藍'], ['#5e6b52', '橄欖綠'], ['#c9b8a6', '奶茶'], ['#d9a6a0', '玫瑰金'], ['#8a2b2b', '酒紅'], ['#b9bec6', '銀']];
