import type { ComponentDef, PackageClass } from '../models/types';

export function isMountingHole(def: ComponentDef): boolean {
  const t = def.type.toLowerCase();
  const c = def.category.toLowerCase();
  const p = def.icPackage.toLowerCase();
  if (/screw\s*hole|mounting\s*hole/.test(t)) return true;
  return c === 'mechanical' && p === 'hole';
}

export function classifyPackage(def: ComponentDef): PackageClass {
  if (isMountingHole(def)) return 'Hole';
  const p = def.icPackage.toUpperCase();
  const all = `${def.type} ${def.category} ${def.name} ${def.icPackage}`.toUpperCase();
  // ICs whose name mentions an interface (USB Hub, Ethernet PHY, HDMI bridge…) are chips, not connectors
  const icPkg = /BGA|LGA|QFN|DFN|QFP|SOT|SOP|SOIC|TSSOP|MSOP|CSP/.test(p);
  const icRole = /\b(HUB|PHY|CONTROLLER|BRIDGE|TRANSCEIVER|SWITCH IC|REDRIVER|RETIMER|MUX)\b/.test(`${def.type} ${def.name}`.toUpperCase());
  if (!(icPkg || icRole)) {
    if (/\bSMA\b|RP-?SMA|U\.?FL|IPEX|MMCX/.test(all)) return 'SMA';
    if (/CONNECTOR|\bCONN\b|USB|RJ45|HDMI|JACK|HEADER|B2B|BTB|D-?SUB|FPC|RECEPTACLE|CARD SLOT/.test(all) || def.category.toLowerCase() === 'connector') return 'Connector';
  }
  if (/BGA/.test(p)) return 'BGA';
  if (/LGA/.test(p)) return 'LGA';
  if (/QFN|DFN|SON\b|MLF/.test(p)) return 'QFN';
  if (/QFP|LQFP|TQFP/.test(p)) return 'QFP';
  if (/SOT|SC-?70|TSOT/.test(p)) return 'SOT';
  if (/SOP|SOIC|TSSOP|MSOP|SSOP/.test(p)) return 'SOP';
  if (/^(0201|0402|0603|0805|1206|1210|2010|2512|01005)/.test(p) || /\b(RLC|RESISTOR|CAPACITOR|INDUCTOR)\b/.test(all)) return 'RLC';
  return 'Custom';
}
