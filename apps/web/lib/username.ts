'use client';

import { supabase } from './supabase';

export const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,30}$/;
export const USERNAME_RULE = 'A username uses 3 to 30 letters, digits, underscores or hyphens.';

export type LearnerUsername = { username: string; confirmed: boolean };

export function usernameProblem(value: string) {
  return USERNAME_PATTERN.test(value.trim()) ? '' : USERNAME_RULE;
}

export async function fetchUsername(): Promise<LearnerUsername | null> {
  const { data, error } = await supabase.rpc('username');
  if (error || !data || typeof data !== 'object') return null;
  const row = data as { username?: unknown; confirmed?: unknown };
  return typeof row.username === 'string' ? { username: row.username, confirmed: row.confirmed !== false } : null;
}

export async function saveUsername(value: string): Promise<{ username: string } | { error: string }> {
  const { data, error } = await supabase.rpc('set_username', { p_username: value.trim() });
  if (error) return { error: error.message };
  return { username: typeof data === 'string' ? data : value.trim() };
}

export async function usernameAvailable(value: string): Promise<boolean> {
  const { data, error } = await supabase.rpc('username_available', { p_username: value.trim() });
  return error ? true : data !== false;
}
