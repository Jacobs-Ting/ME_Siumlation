// Rule-based product-type detection from the placement data (no LLM). Each rule adds or subtracts
// points and leaves a human-readable piece of evidence; the dialog shows both so the user decides.
import type { NormalizedPcb, PartInstance, ProductType } from '../models/types';

export type Role = 'camera' | 'antennaContact' | 'pogo' | 'display' | 'battery' | 'sim' | 'speaker' | 'receiver' | 'mic' | 'vibrator'
  | 'ppg' | 'bt' | 'key' | 'hall' | 'led' | 'usb' | 'industrial';

const RX: [Role, RegExp][] = [
  ['pogo', /POGO|SPRING[\s_-]*PIN|彈簧針|頂針/i],
  ['antennaContact', /SHRAPNEL|SPRING[\s_-]*(FINGER|CONTACT|CLIP)|C[\s_-]?CLIP|\bCLIP\b|FINGER|彈片|ANT(ENNA)?[\s_-]*(FEED|CONTACT|SPRING|PAD|CLIP)|饋點/i],
  ['camera', /CAMERA|\bCAM\b|CAM[\s_-]|IMX\d|OV\d{2}|S5K|\bGC\d{3}|HI\d{3}|鏡頭|相機|攝/i],
  ['display', /DISPLAY|\bLCD|LCM|OLED|AMOLED|\bTFT|PANEL|TOUCH|螢幕|顯示/i],
  ['battery', /BATT|電池|\bBAT\b|BAT[\s_-]/i],
  ['sim', /\bSIM\b|SIM[\s_-]|SIM卡|NANO[\s_-]?SIM/i],
  ['receiver', /RECEIVER|\bRCV\b|聽筒|受話/i],
  ['speaker', /SPEAKER|\bSPK|喇叭|揚聲/i],
  ['mic', /\bMIC\b|MIC[\s_-]|MICROPHONE|麥克風/i],
  ['vibrator', /MOTOR|VIBRA|\bLRA\b|\bERM\b|馬達|震動|振動/i],
  ['ppg', /PPG|HEART|\bHR[\s_-]|SPO2|AFE4\d|MAX3010|MAX8614|GH3\d|心率|血氧/i],
  ['bt', /BLUETOOTH|\bBLE\b|\bBT\b|BT[\s_-]|NRF5|QCC\d|BES2|\bAB1[56]|RTL87|藍牙/i],
  ['hall', /HALL|霍爾|MAGNET|磁/i],
  ['key', /\bKEY\b|BUTTON|\bTACT\b|TACT[\s_-]?SWITCH|SIDE[\s_-]?KEY|POWER[\s_-]?KEY|\bVOL|按鍵|側鍵|開關/i],
  ['led', /\bLED\b|指示燈/i],
];

export function partText(p: PartInstance) { return `${p.def.name} ${p.def.type} ${p.def.category} ${p.def.partNumber} ${p.def.spec ?? ''}`; }

export function partRoles(p: PartInstance): Role[] {
  const t = partText(p);
  const out: Role[] = [];
  for (const [r, rx] of RX) if (rx.test(t)) out.push(r);
  if (out.includes('antennaContact') || out.includes('pogo')) { const i = out.indexOf('key'); if (i >= 0) out.splice(i, 1); }
  // a spring pin is a pogo, not a finger; a camera BTB connector is still a camera
  if (out.includes('pogo')) { const i = out.indexOf('antennaContact'); if (i >= 0 && !/ANT/i.test(t)) out.splice(i, 1); }
  if (p.connector === 'USB-C' || p.connector === 'Micro-USB' || p.connector === 'USB-A') out.push('usb');
  if (p.connector && ['RJ45', 'SMA', 'RP-SMA', 'HDMI', 'DC-Jack', 'D-Sub'].includes(p.connector)) out.push('industrial');
  if (p.connector === 'B2B' || p.connector === 'Generic') {
    // a B2B connector named for a display / battery / camera keeps that role (FPC to the module)
  }
  return [...new Set(out)];
}

export interface Detection {
  type: ProductType;
  confidence: number;
  scores: Record<ProductType, number>;
  probs: Record<ProductType, number>;
  evidence: Record<ProductType, string[]>;
  roles: Map<string, Role[]>;
  byRole: Record<Role, PartInstance[]>;
  hint: string | null;
  board: { long: number; short: number; circle: boolean; diameter: number | null };
}

export const PRODUCT_LABEL: Record<ProductType, string> = {
  box: '一般方盒外殼',
  phone: '手機',
  watch: '智慧手錶',
  'tws-bud': 'TWS 耳機本體（概念外型）',
  'tws-case': 'TWS 充電盒',
};

function hintType(h: string): ProductType | null {
  const t = h.toLowerCase();
  if (/phone|handset|手機/.test(t)) return 'phone';
  if (/watch|手錶|wear/.test(t)) return 'watch';
  if (/case|充電盒|cradle/.test(t) && /tws|ear|bud|耳機/.test(t)) return 'tws-case';
  if (/tws|earbud|ear-bud|earphone|耳機/.test(t)) return 'tws-bud';
  if (/box|enclosure|module|gateway|router|方盒/.test(t)) return 'box';
  return null;
}

export function detectProduct(pcbs: NormalizedPcb[], projectName: string): Detection {
  // board cutouts count too: a cut-out named for the camera marks where the camera module goes
  const parts = pcbs.flatMap((p) => [...p.parts, ...(p.boardCutouts ?? []).filter((c) => !c.throughOf && RX.find(([r]) => r === 'camera')![1].test(partText(c)))]);
  const roles = new Map<string, Role[]>();
  const byRole = {} as Record<Role, PartInstance[]>;
  for (const [r] of RX) byRole[r] = [];
  byRole.usb = []; byRole.industrial = [];
  for (const p of parts) { const r = partRoles(p); roles.set(p.placementId, r); for (const x of r) byRole[x].push(p); }
  const b0 = pcbs[0]?.board;
  const W = Math.max(0, ...pcbs.map((p) => p.board.width)), H = Math.max(0, ...pcbs.map((p) => p.board.height));
  const long = Math.max(W, H), short = Math.min(W, H);
  const circle = b0?.outline?.kind === 'circle';
  const diameter = b0?.outline?.kind === 'circle' ? 2 * b0.outline.r : null;
  const name = projectName || '';
  const S: Record<ProductType, number> = { box: 20, phone: 0, watch: 0, 'tws-bud': 0, 'tws-case': 0 };
  const E: Record<ProductType, string[]> = { box: [], phone: [], watch: [], 'tws-bud': [], 'tws-case': [] };
  const add = (t: ProductType, n: number, why: string) => { S[t] += n; E[t].push(`${n > 0 ? '+' : ''}${n}　${why}`); };
  const has = (r: Role) => byRole[r].length;
  const names = (r: Role) => byRole[r].slice(0, 3).map((p) => p.def.name).join('、');

  // project name
  if (/PHONE|HANDSET|手機|MOBILE/i.test(name)) add('phone', 40, `專案名稱含手機關鍵字（${name}）`);
  if (/WATCH|手錶|腕錶|WEARABLE|手環/i.test(name)) add('watch', 40, `專案名稱含手錶關鍵字（${name}）`);
  if (/TWS|EARBUD|EARPHONE|EAR[\s_-]?BUD|耳機|BUDS/i.test(name)) {
    if (/CASE|充電盒|CRADLE/i.test(name)) add('tws-case', 45, `專案名稱含充電盒關鍵字（${name}）`);
    else add('tws-bud', 40, `專案名稱含耳機關鍵字（${name}）`);
  }
  // board size / outline
  if (circle) { add('watch', 30, `板子外型為圓形（Ø${diameter!.toFixed(1)} mm）`); add('tws-bud', 8, '圓形小板'); }
  if (long > 0) {
    if (long >= 50 && long <= 175 && short >= 20 && short <= 85) add('phone', 10, `板子尺寸 ${long.toFixed(0)}×${short.toFixed(0)} mm 落在手機主板範圍`);
    if (long >= 22 && long <= 50 && short >= 18) add('watch', 12, `板子 ${long.toFixed(0)}×${short.toFixed(0)} mm 落在手錶範圍`);
    if (long <= 26) add('tws-bud', 22, `板子很小（${long.toFixed(0)}×${short.toFixed(0)} mm）`);
    if (long >= 35 && long <= 80 && short <= 45) add('tws-case', 6, '板子尺寸接近充電盒');
    if (long > 60) { add('watch', -30, '板子太大，不像手錶'); }
    if (long > 35) add('tws-bud', -40, '板子太大，不像耳機本體');
    if (long > 180) add('phone', -30, '板子大於手機主板常見尺寸');
    if (long > 100) add('box', 10, '大尺寸電路板');
  }
  // components
  if (has('display')) { add('phone', 15, `有顯示器相關元件（${names('display')}）`); add('watch', 15, '有顯示器'); add('tws-bud', -20, '有顯示器'); add('tws-case', -15, '有顯示器'); }
  if (has('camera')) { add('phone', has('camera') >= 2 ? 30 : 20, `相機模組 ×${has('camera')}（${names('camera')}）`); add('watch', -10, '有相機'); add('tws-bud', -25, '有相機'); }
  if (has('antennaContact')) add('phone', 15, `天線彈片 ×${has('antennaContact')}（${names('antennaContact')}）`);
  if (has('pogo')) { add('phone', 5, `Pogo pin ×${has('pogo')}`); add('tws-bud', 10, 'Pogo pin（充電接點）'); add('tws-case', 10, 'Pogo pin（對耳機充電）'); add('watch', 5, 'Pogo pin（充電接點）'); }
  if (has('battery')) { for (const t of ['phone', 'watch', 'tws-bud', 'tws-case'] as const) add(t, 8, `有電池接點（${names('battery')}）`); }
  if (has('sim')) { add('phone', 12, `有 SIM 卡座（${names('sim')}）`); add('tws-bud', -15, '有 SIM 卡座'); }
  if (has('receiver')) add('phone', 8, '有受話器');
  if (has('speaker')) { add('phone', 5, '有喇叭'); add('tws-bud', 15, '有喇叭（發聲單體）'); }
  if (has('mic')) { add('phone', 4, '有麥克風'); add('tws-bud', 10, '有麥克風'); add('watch', 3, '有麥克風'); }
  if (has('vibrator')) { add('phone', 4, '有震動馬達'); add('watch', 6, '有震動馬達'); }
  if (has('ppg')) { add('watch', 25, `有心率／血氧感測器（${names('ppg')}）`); add('tws-bud', 6, '有心率感測器'); }
  if (has('bt')) { add('tws-bud', 12, `有藍牙 SoC（${names('bt')}）`); add('watch', 6, '有藍牙'); add('tws-case', 4, '有藍牙'); }
  if (has('hall')) add('tws-case', 15, '有霍爾／磁鐵感測（開蓋偵測）');
  if (has('key')) { add('watch', 4, '有按鍵'); add('phone', 3, '有按鍵'); }
  if (has('usb')) { add('phone', 5, 'USB-C／Micro-USB'); add('tws-case', 10, 'USB-C／Micro-USB'); add('tws-bud', -20, '有 USB 接頭'); add('watch', -10, '有 USB 接頭'); }
  if (has('industrial')) {
    const n = names('industrial');
    add('box', 30, `有 RJ45／SMA／DC Jack 等外接接頭（${n}）`);
    for (const t of ['phone', 'watch', 'tws-bud', 'tws-case'] as const) add(t, -35, `有外接工業接頭（${n}）`);
  }
  if (!E.box.length) E.box.push('+20　預設選項');

  let hint: string | null = pcbs.find((p) => p.board.productHint)?.board.productHint ?? null;
  const ht = hint ? hintType(hint) : null;
  if (hint && !ht) hint = `${hint}（無法辨識）`;
  if (ht) { S[ht] += 1000; E[ht].unshift(`JSON 指定 productType = "${hint}"`); }

  const types = Object.keys(S) as ProductType[];
  const mx = Math.max(...types.map((t) => S[t]));
  const ex = types.map((t) => Math.exp((S[t] - mx) / 12));
  const sum = ex.reduce((a, b) => a + b, 0);
  const probs = Object.fromEntries(types.map((t, i) => [t, ex[i] / sum])) as Record<ProductType, number>;
  const type = types.reduce((a, b) => (S[b] > S[a] ? b : a));
  return { type, confidence: Math.round(probs[type] * 100), scores: S, probs, evidence: E, roles, byRole, hint, board: { long, short, circle, diameter } };
}
