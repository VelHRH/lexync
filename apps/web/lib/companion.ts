'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { ACHIEVEMENT_FAMILY_NAMES, isAchievementFamily, type AchievementFamilyKey } from './achievements';
import { supabase } from './supabase';

export type AccessorySlot = 'head' | 'eyes' | 'face' | 'neck';
export type Accessory = { id: string; slot: AccessorySlot; family: AchievementFamilyKey | null; tier: number | null; owned: boolean; equipped: boolean };
export type Companion = { name: string | null; equipped: Partial<Record<AccessorySlot, string>>; accessories: Accessory[] };
export type UnrevealedAccessory = { id: string; slot: AccessorySlot; family: AchievementFamilyKey | null; tier: number | null; retroactive: boolean };

type Row = Record<string, unknown>;

export const ACCESSORY_SLOTS: AccessorySlot[] = ['head', 'eyes', 'face', 'neck'];

export const ACCESSORY_SLOT_NAMES: Record<AccessorySlot, string> = {
  head: 'Head',
  eyes: 'Eyes',
  face: 'Face',
  neck: 'Neck',
};

export const COMPANION_NAME_LIMIT = 40;

function isSlot(value: unknown): value is AccessorySlot {
  return typeof value === 'string' && (ACCESSORY_SLOTS as string[]).includes(value);
}

export function parseCompanion(data: unknown): Companion | null {
  if (typeof data !== 'object' || data === null) return null;
  const row = data as Row;
  const equipped: Partial<Record<AccessorySlot, string>> = {};
  if (typeof row.equipped === 'object' && row.equipped !== null) {
    for (const [slot, id] of Object.entries(row.equipped as Row)) {
      if (isSlot(slot) && typeof id === 'string') equipped[slot] = id;
    }
  }
  const accessories = Array.isArray(row.accessories)
    ? row.accessories.filter((item): item is Row => typeof item === 'object' && item !== null && typeof (item as Row).id === 'string' && isSlot((item as Row).slot)).map((item) => ({
      id: item.id as string,
      slot: item.slot as AccessorySlot,
      family: isAchievementFamily(item.family) ? item.family : null,
      tier: typeof item.tier === 'number' ? item.tier : null,
      owned: item.owned === true,
      equipped: item.equipped === true,
    }))
    : [];
  return { name: typeof row.name === 'string' ? row.name : null, equipped, accessories };
}

export function accessorySource(accessory: Pick<Accessory, 'family' | 'tier'>) {
  if (accessory.family === null || accessory.tier === null) return 'Starter';
  const family = ACHIEVEMENT_FAMILY_NAMES[accessory.family];
  return `${accessory.tier} ${family}`;
}

export function companionLabel(companion: Companion | null) {
  return companion?.name ? `${companion.name}, your Companion` : 'Your Companion';
}

let current: Companion | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: Companion | null) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function load() {
  try {
    const { data, error } = await supabase.rpc('learner_companion');
    if (error) throw new Error(error.message);
    publish(parseCompanion(data));
  } finally {
    loading = null;
  }
}

export function refreshCompanion() {
  loading ??= load();
  return loading;
}

export function resetCompanion() {
  publish(null);
}

export function useCompanion() {
  const companion = useSyncExternalStore(subscribe, () => current, () => null);
  useEffect(() => {
    if (!current) refreshCompanion().catch(() => undefined);
  }, []);
  return companion;
}

async function save(request: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<{ error: string } | { companion: Companion }> {
  const { data, error } = await request;
  if (error) return { error: error.message };
  const companion = parseCompanion(data);
  if (!companion) return { error: 'The Companion could not be read.' };
  publish(companion);
  return { companion };
}

export function equipAccessory(accessoryId: string) {
  return save(supabase.rpc('equip_accessory', { p_accessory_id: accessoryId }));
}

export function unequipAccessory(slot: AccessorySlot) {
  return save(supabase.rpc('unequip_accessory', { p_slot: slot }));
}

export function setCompanionName(name: string) {
  return save(supabase.rpc('set_companion_name', { p_name: name }));
}

function parseUnrevealedAccessories(data: unknown): UnrevealedAccessory[] {
  if (!Array.isArray(data)) return [];
  return data.filter((item): item is Row => typeof item === 'object' && item !== null && typeof (item as Row).id === 'string' && isSlot((item as Row).slot)).map((item) => ({
    id: item.id as string,
    slot: item.slot as AccessorySlot,
    family: isAchievementFamily(item.family) ? item.family : null,
    tier: typeof item.tier === 'number' ? item.tier : null,
    retroactive: item.retroactive === true,
  }));
}

export async function readUnrevealedAccessories() {
  const { data, error } = await supabase.rpc('unrevealed_accessories');
  if (error) throw new Error(error.message);
  return parseUnrevealedAccessories(data);
}

export async function markAccessoriesRevealed(accessoryIds: string[]) {
  const { error } = await supabase.rpc('mark_accessories_revealed', { p_accessory_ids: accessoryIds });
  if (error) throw new Error(error.message);
}
