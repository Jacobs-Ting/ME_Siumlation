// Generates examples/placement-v3-sample.json — a synthetic, de-identified Version-3 placement file
// whose numbers reproduce the ME Studio acceptance table. Not a real product design.
import { writeFileSync } from 'node:fs';
let n = 0;
const uid = (p) => `${p}-${(++n).toString(16).padStart(4, '0')}-synthetic`;
const comps = [];
const placements = [];
function comp(o) {
  const c = {
    id: uid('cmp'), name: o.name, type: o.type ?? 'IC', category: o.category ?? 'Digital', vendor: o.vendor ?? 'Generic',
    partNumber: o.pn ?? 'SYN-' + n, x: 100 + n * 37, y: 60 + (n % 5) * 90, width: 140, height: 70,
    icWidth: o.w, icHeight: o.h, icThickness: o.t, icPackage: o.pkg, icPinCount: o.pins ?? null,
    keepOutSame: o.koS ?? false, keepOutOpposite: o.koO ?? false, keepOutMargin: o.koM ?? 0,
    powerW: o.p ?? null, powerMaxW: o.pmax ?? null, heatsinkHeightMm: o.hs ?? 10, heatsinkThetaSa: o.tsa ?? null, heatsinkThetaCs: o.tcs ?? null,
  };
  if (o.screw) Object.assign(c, { screwSize: o.screw, holeDiameter: o.hole, padDiameter: o.pad });
  comps.push(c);
  return c;
}
function place(c, x, y, rot = 0, side = 'top', w = c.icWidth, h = c.icHeight) {
  placements.push({ id: uid('plc'), componentId: c.id, x, y, width: w, height: h, rotation: rot, side });
}
const imx = comp({ name: 'I.MX95', type: 'Processor', category: 'Digital', pkg: 'FCBGA', w: 20, h: 20, t: 1.5, pins: 1063, p: 8, pmax: 12, tsa: 8, tcs: 0.5 });
const ddr = comp({ name: 'DDR', type: 'Memory', category: 'Memory', pkg: 'BGA', w: 10, h: 13, t: 1.2, pins: 200, p: 1, pmax: 1.5 });
const emmc = comp({ name: 'eMMC', type: 'Memory', category: 'Memory', pkg: 'BGA', w: 11.5, h: 13, t: 1.0, pins: 153, p: 1 });
const pmic = comp({ name: 'PMIC', type: 'Power', category: 'Power', pkg: 'QFN', w: 6, h: 6, t: 1.0, pins: 48, p: 1 });
const la = comp({ name: 'LA1234', type: 'Modem', category: 'RF', pkg: 'LGA', w: 12, h: 12, t: 1.5, pins: 300, p: 7, pmax: 10, koS: true, koM: 1 });
const rft = comp({ name: 'RF Transceiver', type: 'Transceiver', category: 'RF', pkg: 'QFN', w: 12, h: 12, t: 1.5, pins: 88, koS: true, koM: 1 });
const pa = comp({ name: 'PA', type: 'Power Amplifier', category: 'RF', pkg: 'QFN', w: 3, h: 3, t: 1.5, pins: 16, p: 15, pmax: 22, koS: true, koM: 0.5 });
const sma = comp({ name: 'SMA Edge Mount', type: 'SMA Edge Mount', category: 'Connector', pkg: 'SMA', w: 6.35, h: 4.5, t: 2.4, pins: 5 });
const clk = comp({ name: 'Clock Generator', type: 'Clock', category: 'Clock', pkg: 'QFN', w: 5, h: 5, t: 0.9, pins: 32, p: 2 });
const lna = comp({ name: 'LNA', type: 'Amplifier', category: 'RF', pkg: 'DFN', w: 2, h: 2, t: 0.75, pins: 8 });
const saw = comp({ name: 'SAW Filter', type: 'Filter', category: 'RF', pkg: 'LGA', w: 1.4, h: 1.1, t: 0.6, pins: 5 });
const xtal = comp({ name: 'Crystal 26MHz', type: 'Crystal', category: 'Clock', pkg: '3225', w: 3.2, h: 2.5, t: 0.8, pins: 4 });
const ldo = comp({ name: 'LDO', type: 'Regulator', category: 'Power', pkg: 'SOT-23-5', w: 2.9, h: 2.8, t: 1.1, pins: 5 });
const cap = comp({ name: 'Capacitor', type: 'Capacitor', category: 'Passive', pkg: '0402', w: 1.0, h: 0.5, t: 0.5, pins: 2 });
const res = comp({ name: 'Resistor', type: 'Resistor', category: 'Passive', pkg: '0603', w: 1.6, h: 0.8, t: 0.45, pins: 2 });
const ind = comp({ name: 'Inductor', type: 'Inductor', category: 'Passive', pkg: '0805', w: 2.0, h: 1.25, t: 0.9, pins: 2 });
const conn = comp({ name: 'Connector', type: 'Connector', category: 'Connector', pkg: 'Connector', w: 40, h: 8, t: 9, pins: 80 });
const gnss = comp({ name: 'GNSS Module (not placed)', type: 'Module', category: 'RF', pkg: 'LGA', w: 10, h: 10, t: 2.2, p: 0.1 });
const hole = comp({ name: 'Screw Hole', type: 'Screw Hole', category: 'Mechanical', pkg: 'Hole', w: 4.5, h: 4.5, t: 1.6, screw: 'M2', hole: 2.2, pad: 4.5, hs: 0 });
void gnss;

place(imx, 14, 17);
place(ddr, 38, 17);
place(emmc, 52, 17);
place(pmic, 38, 33);
place(la, 15, 44);
place(rft, 38, 45);
place(pa, 58, 44);
place(sma, 73.65, 48, 90);
place(clk, 52, 33);
place(lna, 62, 45);
place(saw, 66, 45);
place(xtal, 60, 33);
place(ldo, 46, 33, 90);
place(cap, 36, 40); place(cap, 36, 42); place(cap, 52, 40);
place(res, 30, 60);
place(ind, 40, 62);
place(conn, 3, 16, 90, 'bottom');
place(hole, 75, 75.5); place(hole, 0, 0); place(hole, 75.5, 0); place(hole, 0, 75);

const doc = {
  project: { name: '5G UAV Communication Platform', version: 3, description: 'SYNTHETIC sample for ME Studio tests — not a real design', author: 'synthetic', createdAt: '2026-01-01T00:00:00.000Z' },
  appearance: { theme: 'dark' },
  workspace: { zoom: 1, panX: 0, panY: 0 },
  board: { width: 80, height: 80, thickness: 1.6, unit: 'mm', layers: 8 },
  linkBudget: { note: 'unused by ME Studio, preserved' },
  thermal: { ambientC: 25 },
  prd: { text: 'synthetic' },
  components: comps,
  ports: [],
  connections: [],
  textBoxes: [],
  placements,
  zones: [{ id: 'zone-ant', name: 'Antenna Keep-out', type: 'antenna', x: 68, y: 40, width: 12, height: 20, side: 'top' }],
  rules: [],
  lines: [],
};
writeFileSync(new URL('../examples/placement-v3-sample.json', import.meta.url), JSON.stringify(doc, null, 2));
console.log('components', comps.length, 'placements', placements.length);
