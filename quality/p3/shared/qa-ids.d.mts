export type SlotName = 'MAIN' | 'TTL30' | 'SCHED' | 'CLOSED';
export type SaleState = 'SCHEDULED' | 'OPEN' | 'CLOSED';
export type SectorName = 'General' | 'B1' | 'B2' | 'B3' | 'Palco' | 'Mesa' | 'Balcón';

export interface SalesRules {
  maxTicketsPerPerson: number;
  reservationTtlSeconds: number;
  openingWindowSeconds: number;
}

export interface SlotDef {
  expectedSaleState: SaleState;
  opensOffsetMs: number;
  closesOffsetMs: number;
  sectors: { name: SectorName; capacity: number; priceCents: number }[];
  rules: SalesRules;
}

export interface SlotIds {
  eventId: string;
  sectors: Partial<Record<SectorName, string>>;
  expectedSaleState: SaleState;
  rules: SalesRules;
}

export const NAMESPACE_RE: RegExp;
export const BASE_NAMESPACE: 'base';
export const SLOT_NAMES: readonly SlotName[];
export const SLOT_DEFS: Record<SlotName, SlotDef>;
export function uuidv4Shape(bytes: Uint8Array): string;
export function qaId(ns: string, slot: SlotName, part: string): string;
export function isSeedableNamespace(ns: string): boolean;
export function slotIds(ns: string, slot: SlotName): SlotIds | null;
