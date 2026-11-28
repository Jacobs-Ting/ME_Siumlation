import type { ConnectorKind, PartInstance } from '../models/types';

/**
 * Connector classification by keyword. Generic "Connector" parts are NOT assumed
 * to be external: board-to-board / FPC / header types are internal by default.
 */
export function classifyConnector(text: string, pkgIsConnectorish: boolean): ConnectorKind | null {
  const s = text.toUpperCase();
  if (/RP-?SMA/.test(s)) return 'RP-SMA';
  if (/\bSMA\b/.test(s)) return 'SMA';
  if (/TYPE-?C|USB-?C/.test(s)) return 'USB-C';
  if (/MICRO-?USB/.test(s)) return 'Micro-USB';
  if (/TYPE-?A|USB-?A|\bUSB\b/.test(s)) return 'USB-A';
  if (/RJ-?45|ETHERNET/.test(s)) return 'RJ45';
  if (/HDMI/.test(s)) return 'HDMI';
  if (/DC\s*-?JACK|BARREL/.test(s)) return 'DC-Jack';
  if (/D-?SUB|DB-?9|DE-?9/.test(s)) return 'D-Sub';
  if (/B2B|BTB|BOARD[\s-]?TO[\s-]?BOARD|MEZZ|FPC|FFC|HEADER|PIN\s*HEADER/.test(s)) return 'B2B';
  return pkgIsConnectorish ? 'Generic' : null;
}

export const EXTERNAL_KINDS: ConnectorKind[] = ['SMA', 'RP-SMA', 'USB-C', 'USB-A', 'Micro-USB', 'RJ45', 'HDMI', 'DC-Jack', 'D-Sub'];

export type ExternalConfidence = 'external' | 'uncertain' | 'internal';

export function externalConfidence(p: PartInstance): ExternalConfidence {
  if (!p.connector) return 'internal';
  if (p.connector === 'B2B') return 'internal';
  if (EXTERNAL_KINDS.includes(p.connector)) return 'external';
  return 'uncertain';
}

/** Circular-profile connectors (barrel style). */
export function isRoundConnector(k: ConnectorKind | null): boolean {
  return k === 'SMA' || k === 'RP-SMA' || k === 'DC-Jack';
}
