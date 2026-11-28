import type { Face } from '../models/types';

export const FACE_ZH: Record<Face, string> = { top: '頂面', bottom: '底面', front: '前面', rear: '後面', left: '左面', right: '右面' };
export const SIDE_ZH = (s: string) => (s === 'top' ? '正面' : s === 'bottom' ? '背面' : s);
export const PATTERN_ZH: Record<string, string> = { circle: '圓孔陣列', slot: '長條孔', hex: '蜂巢孔', square: '方孔' };
export const SHAPE_ZH: Record<string, string> = { circle: '圓形', rect: '矩形', roundrect: '圓角矩形', slot: '長槽', dshape: 'D 形', custom: '自訂' };
export const FIX_ZH: Record<string, string> = { 'self-tapping': '自攻', machine: '機械牙', 'heat-set': '熱熔銅螺母', nut: '螺帽', through: '貫穿' };
export const PAD_ZH: Record<string, string> = { 'ic-enclosure': 'IC→外殼', 'ic-heatsink': 'IC→散熱器', 'gap-filler': '填隙材', 'metal-block': '金屬導熱塊' };
