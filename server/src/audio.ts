import { randomUUID } from 'node:crypto';
import { sarvamStatus, synthesize } from './sarvam.js';

interface CachedAudio {
  wav: Buffer;
  expiresAt: number;
  key?: string;
}

const cache = new Map<string, CachedAudio>();
const textToId = new Map<string, string>();
const TTL_MS = 10 * 60_000;
const MAX_ITEMS = 200;

function remove(id: string) {
  const key = cache.get(id)?.key;
  if (key && textToId.get(key) === id) textToId.delete(key);
  cache.delete(id);
}

function prune() {
  const now = Date.now();
  for (const [id, entry] of cache) {
    if (entry.expiresAt <= now) remove(id);
  }
  while (cache.size > MAX_ITEMS) {
    const oldest = cache.keys().next().value;
    if (oldest) remove(oldest);
    else break;
  }
}

export function putCachedAudio(wav: Buffer, key?: string): string {
  prune();
  const id = randomUUID();
  cache.set(id, { wav, key, expiresAt: Date.now() + TTL_MS });
  prune();
  if (key) textToId.set(key, id);
  return id;
}

export function getCachedAudio(turnId: string): Buffer | null {
  prune();
  const entry = cache.get(turnId);
  return entry ? entry.wav : null;
}

export async function ensureTurnAudio(text: string, pace = 0.9): Promise<string | null> {
  if (sarvamStatus().status !== 'configured' || !text.trim()) return null;
  const cacheKey = `${pace.toFixed(2)}:${text}`;
  const existingId = textToId.get(cacheKey);
  if (existingId && getCachedAudio(existingId)) return existingId;
  try {
    const wav = await synthesize(text, pace, 8000);
    return putCachedAudio(wav, cacheKey);
  } catch {
    return null;
  }
}
