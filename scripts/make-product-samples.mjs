// Generates synthetic, de-identified product samples (phone / watch / TWS earbud) for demos and tests.
// Not real designs; dimensions are typical values only.
import { writeFileSync } from 'node:fs';

function builder(prefix) {
  let n = 0;
  const uid = (p) => `${prefix}-${p}-${(++n).toString(16).padStart(4, '0')}`;
  const comps = [], placements = [];
  const comp = (o) => {
    const c = { id: uid('cmp'), name: o.name, type: o.type ?? 'IC', category: o.category ?? 'Digital', vendor: 'Generic', partNumber: o.pn ?? `SYN-${n}`,
      x: 100 + n * 37, y: 60 + (n % 5) * 90, width: 140, height: 70, icWidth: o.w, icHeight: o.h, icThickness: o.t, icPackage: o.pkg ?? 'Custom', icPinCount: null,
      keepOutSame: false, keepOutOpposite: false, keepOutMargin: 0, powerW: o.p ?? null, powerMaxW: null, heatsinkHeightMm: 0, heatsinkThetaSa: null, heatsinkThetaCs: null };
    if (o.screw) Object.assign(c, { screwSize: o.screw, holeDiameter: o.hole, padDiameter: o.pad });
    comps.push(c); return c;
  };
  const place = (c, x, y, side = 'top', rot = 0) => {
    const sw = rot % 180 ? c.icHeight : c.icWidth, sh = rot % 180 ? c.icWidth : c.icHeight;
    placements.push({ id: uid('plc'), componentId: c.id, x, y, width: c.icWidth, height: c.icHeight, rotation: rot, side, _bw: sw, _bh: sh });
  };
  const doc = (name, board) => ({
    project: { name, version: 3, description: 'SYNTHETIC sample for ME Studio product templates — not a real design', author: 'synthetic', createdAt: '2026-01-01T00:00:00.000Z' },
    appearance: { theme: 'dark' }, workspace: { zoom: 1, panX: 0, panY: 0 }, board, linkBudget: {}, thermal: { ambientC: 25 }, prd: { text: 'synthetic' },
    components: comps, ports: [], connections: [], textBoxes: [], placements: placements.map(({ _bw, _bh, ...p }) => p), zones: [], rules: [], lines: [],
  });
  return { comp, place, doc };
}

// ---- phone main board (70 × 64 mm, 10-layer HDI)
{
  const { comp, place, doc } = builder('phn');
  const soc = comp({ name: 'Application Processor', type: 'SoC', pkg: 'BGA', w: 12, h: 12, t: 1.1, p: 4 });
  const ufs = comp({ name: 'UFS Storage', type: 'Memory', category: 'Memory', pkg: 'BGA', w: 11.5, h: 13, t: 1.0 });
  const pmic = comp({ name: 'PMIC', type: 'Power', category: 'Power', pkg: 'BGA', w: 7, h: 7, t: 0.8 });
  const rf = comp({ name: 'RF Transceiver', type: 'RF Transceiver', category: 'RF', pkg: 'BGA', w: 8, h: 8, t: 0.9 });
  const cam1 = comp({ name: 'Rear Camera Main (IMX-class)', type: 'Camera Module', category: 'Camera', w: 11, h: 11, t: 5.2 });
  const cam2 = comp({ name: 'Rear Camera Ultra-wide', type: 'Camera Module', category: 'Camera', w: 8.5, h: 8.5, t: 4.6 });
  const camf = comp({ name: 'Front Camera', type: 'Camera Module', category: 'Camera', w: 6, h: 6, t: 3.2 });
  const spr = comp({ name: 'Antenna Spring Finger', type: 'Spring Contact', category: 'RF', w: 2.5, h: 1.6, t: 1.8 });
  const sim = comp({ name: 'Nano SIM Card Slot', type: 'SIM Card Slot', category: 'Mechanical', w: 13.5, h: 12.5, t: 1.4 });
  const fpc = comp({ name: 'Display FPC Connector', type: 'B2B Connector', category: 'Connector', w: 8, h: 3, t: 0.9 });
  const bat = comp({ name: 'Battery BTB Connector', type: 'B2B Connector', category: 'Connector', w: 6, h: 3, t: 0.9 });
  const rcv = comp({ name: 'Receiver', type: 'Receiver', category: 'Audio', w: 10, h: 3.5, t: 2.2 });
  const mot = comp({ name: 'Vibration Motor LRA', type: 'Motor', category: 'Haptics', w: 8, h: 8, t: 2.5 });
  const mic = comp({ name: 'MEMS Mic', type: 'Microphone', category: 'Audio', w: 3.5, h: 2.7, t: 1.0 });
  const hole = comp({ name: 'Screw Hole', type: 'Screw Hole', category: 'Mechanical', pkg: 'Hole', w: 3.2, h: 3.2, t: 1.0, screw: 'M1.6', hole: 1.8, pad: 3.2 });
  place(soc, 30, 26); place(ufs, 46, 25); place(pmic, 30, 42); place(rf, 14, 40);
  place(cam1, 50, 5, 'bottom'); place(cam2, 51.5, 19, 'bottom'); place(camf, 34, 4);
  place(spr, 67, 6); place(spr, 67, 56); place(spr, 24, 0.2); place(spr, 24, 62.2);
  place(sim, 4, 46, 'bottom'); place(fpc, 18, 12); place(bat, 4, 26); place(rcv, 42, 1); place(mot, 6, 6, 'bottom'); place(mic, 60, 50);
  for (const [x, y] of [[4, 0.5], [62.5, 37], [4, 60], [36, 58]]) place(hole, x, y, 'top');
  const sub = comp({ name: 'Sub Board BTB Connector', type: 'B2B Connector', category: 'Connector', w: 7, h: 3, t: 0.9 });
  place(sub, 2, 40);
  writeFileSync(new URL('../examples/placement-v3-phone-sample.json', import.meta.url), JSON.stringify(doc('Smart Phone Concept (synthetic)', { width: 70, height: 64, thickness: 0.8, unit: 'mm', layers: 10 }), null, 2));
}

// ---- phone USB sub-board (小板) 42 × 14 mm: USB-C, bottom antenna springs, mic, speaker, BTB to the main board
{
  const { comp, place, doc } = builder('usb');
  const usb = comp({ name: 'USB Type-C Receptacle', type: 'USB Connector', category: 'Connector', w: 8.94, h: 7.35, t: 3.26 });
  const spr = comp({ name: 'Antenna Spring Finger', type: 'Spring Contact', category: 'RF', w: 2.5, h: 1.6, t: 1.8 });
  const mic = comp({ name: 'MEMS Mic', type: 'Microphone', category: 'Audio', w: 3.5, h: 2.7, t: 1.0 });
  const btb = comp({ name: 'Main Board BTB Connector', type: 'B2B Connector', category: 'Connector', w: 7, h: 3, t: 0.9 });
  const hole = comp({ name: 'Screw Hole', type: 'Screw Hole', category: 'Mechanical', pkg: 'Hole', w: 3.2, h: 3.2, t: 1.0, screw: 'M1.6', hole: 1.8, pad: 3.2 });
  // USB opening towards the board's lower edge (STRATUM rotation 180 = down)
  place(usb, 16.5, 6.5, 'top', 180); place(spr, 1, 12); place(spr, 38.5, 12); place(mic, 30, 9); place(btb, 17.5, 0.5);
  place(hole, 2, 2); place(hole, 36.8, 2);
  writeFileSync(new URL('../examples/placement-v3-phone-usb-board-sample.json', import.meta.url), JSON.stringify(doc('Smart Phone USB Sub-board (synthetic)', { width: 42, height: 14, thickness: 0.8, unit: 'mm', layers: 4 }), null, 2));
}

// ---- smart watch (round Ø34 mm board)
{
  const { comp, place, doc } = builder('wch');
  const ble = comp({ name: 'BLE SoC nRF52840', type: 'Bluetooth SoC', category: 'RF', pkg: 'QFN', w: 7, h: 7, t: 0.9 });
  const pmic = comp({ name: 'PMIC', type: 'Power', category: 'Power', pkg: 'QFN', w: 4, h: 4, t: 0.8 });
  const ppg = comp({ name: 'PPG Heart Rate Sensor', type: 'Optical Sensor', category: 'Sensor', w: 4.5, h: 4.5, t: 1.2 });
  const mot = comp({ name: 'Vibration Motor LRA', type: 'Motor', category: 'Haptics', w: 8, h: 4, t: 2.5 });
  const fpc = comp({ name: 'Display FPC Connector', type: 'B2B Connector', category: 'Connector', w: 6, h: 2.5, t: 0.9 });
  const bat = comp({ name: 'Battery Connector', type: 'Connector', category: 'Connector', w: 4, h: 2.5, t: 1.0 });
  const key = comp({ name: 'Side Key Tact Switch', type: 'Switch', category: 'Mechanical', w: 3.5, h: 2.9, t: 1.5 });
  const pogo = comp({ name: 'Pogo Pin Charging Pad', type: 'Pogo Pin', category: 'Connector', w: 2, h: 2, t: 1.2 });
  place(ble, 13.5, 9); place(pmic, 10, 20); place(ppg, 14.75, 14.75, 'bottom'); place(mot, 18, 20); place(fpc, 14, 4); place(bat, 22, 10); place(key, 29.5, 15.5);
  place(pogo, 9, 15, 'bottom'); place(pogo, 23, 15, 'bottom');
  writeFileSync(new URL('../examples/placement-v3-watch-sample.json', import.meta.url), JSON.stringify(doc('Smart Watch Concept (synthetic)', { width: 34, height: 34, thickness: 0.8, unit: 'mm', layers: 8, outline: { shape: 'circle' } }), null, 2));
}

// ---- TWS earbud (14 × 11 mm board)
{
  const { comp, place, doc } = builder('tws');
  const bt = comp({ name: 'Bluetooth Audio SoC', type: 'Bluetooth SoC', category: 'RF', pkg: 'BGA', w: 5, h: 5, t: 0.8 });
  const spk = comp({ name: 'Speaker Driver 10mm', type: 'Speaker', category: 'Audio', w: 10, h: 10, t: 3.5 });
  const mic = comp({ name: 'MEMS Mic', type: 'Microphone', category: 'Audio', w: 2.7, h: 1.9, t: 0.9 });
  const bat = comp({ name: 'Battery Connector', type: 'Connector', category: 'Connector', w: 3, h: 2, t: 0.8 });
  const pogo = comp({ name: 'Pogo Pin Charging Contact', type: 'Pogo Pin', category: 'Connector', w: 1.6, h: 1.6, t: 1.0 });
  place(bt, 4.5, 3); place(spk, 2, 0.5, 'bottom'); place(mic, 0.5, 0.5); place(mic, 11, 8.5); place(bat, 10.5, 1);
  place(pogo, 12, 4.5, 'bottom'); place(pogo, 12, 7, 'bottom');
  writeFileSync(new URL('../examples/placement-v3-tws-sample.json', import.meta.url), JSON.stringify(doc('TWS Earbud Concept (synthetic)', { width: 14, height: 11, thickness: 0.6, unit: 'mm', layers: 6 }), null, 2));
}
console.log('product samples written');
