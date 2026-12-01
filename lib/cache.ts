// Caching and rate limits.
// Briefs: one per channel per day (UTC), kept in memory and in Vercel Blob,
// so re-running a channel the same day makes no AI calls.

import type { StreamEvent } from './types';
import { readJSON, saveJSON } from './store';

// Bump this whenever prompts, scoring or the brief's shape change, so old briefs aren't served
const BRIEF_VERSION = 'v20';
const today = () => new Date().toISOString().slice(0, 10);
const briefPath = (channelId: string) => `briefs/${BRIEF_VERSION}/${channelId}/${today()}.json`;

const memory = new Map<string, StreamEvent[]>();

export async function getCached(channelId: string): Promise<StreamEvent[] | null> {
  const key = briefPath(channelId);
  const hit = memory.get(key);
  if (hit) return hit;

  const stored = await readJSON<StreamEvent[]>(key);
  if (stored?.length) {
    remember(key, stored);
    return stored;
  }
  return null;
}

export async function setCached(channelId: string, events: StreamEvent[]) {
  const key = briefPath(channelId);
  remember(key, events);
  await saveJSON(key, events);
}

function remember(key: string, events: StreamEvent[]) {
  if (memory.size > 200) memory.delete(memory.keys().next().value as string);
  memory.set(key, events);
}

// ── Rate limits ─────────────────────────────────────────────────────────────
// With Upstash Redis connected (Vercel → Storage → Upstash for Redis, which sets KV_REST_API_URL and
// KV_REST_API_TOKEN), limits are shared by every server instance. Without it they're kept per instance,
// which a burst of parallel requests can get around.

const REDIS_URL = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const REDIS_TOKEN = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const hasRedis = () => !!(REDIS_URL() && REDIS_TOKEN());

/** Adds 1 to a counter that resets after `ttl` seconds, and returns the new count. */
async function bump(key: string, ttl: number): Promise<number> {
  if (hasRedis()) {
    try {
      const res = await fetch(`${REDIS_URL()}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${REDIS_TOKEN()}`, 'Content-Type': 'application/json' },
        body: JSON.stringify([['INCR', key], ['EXPIRE', key, String(ttl), 'NX']]),
        signal: AbortSignal.timeout(2_000),
      });
      const out = await res.json();
      const n = Number(out?.[0]?.result);
      if (Number.isFinite(n)) return n;
    } catch { /* fall back to memory */ }
  }
  const now = Date.now();
  const hit = counters.get(key);
  if (!hit || hit.reset < now) {
    counters.set(key, { n: 1, reset: now + ttl * 1000 });
    if (counters.size > 5_000) counters.delete(counters.keys().next().value as string);
    return 1;
  }
  return ++hit.n;
}
const counters = new Map<string, { n: number; reset: number }>();

const LIMITS = {
  lookup: [[60, 20], [3600, 120]], // any request, cached or not: 20 a minute, 120 an hour
  brief: [[60, 3], [3600, 15]],    // NEW channels (these spend YouTube quota): 3 a minute, 15 an hour
  image: [[60, 3], [3600, 12]],    // new thumbnails (paid): 3 a minute, 12 an hour
} as const;

/** Returns seconds to wait, or 0 if allowed. */
export async function rateLimit(ip: string, kind: keyof typeof LIMITS = 'brief'): Promise<number> {
  for (const [window, max] of LIMITS[kind]) {
    const slot = Math.floor(Date.now() / 1000 / window);
    const n = await bump(`rl:${kind}:${window}:${ip}:${slot}`, window);
    if (n > max) return window - (Math.floor(Date.now() / 1000) % window);
  }
  return 0;
}

/**
 * A ceiling on fresh (uncached) briefs per day across everyone, so a script can't burn the
 * YouTube quota (10,000 units a day; a fresh brief uses about 250). Set MAX_DAILY_BRIEFS to change it.
 */
export async function dailyBudgetLeft(): Promise<boolean> {
  const max = Number(process.env.MAX_DAILY_BRIEFS) || 30;
  const n = await bump(`budget:briefs:${today()}`, 26 * 3600);
  return n <= max;
}

// Channel lookups by name cost 100 YouTube units each, so remember what a query resolved to.
const resolved = new Map<string, string>();
export const rememberedChannel = (q: string) => resolved.get(q.toLowerCase());
export function rememberChannel(q: string, id: string) {
  if (resolved.size > 2_000) resolved.delete(resolved.keys().next().value as string);
  resolved.set(q.toLowerCase(), id);
}

/** A ceiling on new thumbnails per day across everyone (each one is a paid image). Set MAX_DAILY_IMAGES to change it. */
export async function dailyImagesLeft(): Promise<boolean> {
  const max = Number(process.env.MAX_DAILY_IMAGES) || 40;
  const n = await bump(`budget:images:${today()}`, 26 * 3600);
  return n <= max;
}