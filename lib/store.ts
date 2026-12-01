// Durable storage on Vercel Blob, so generated briefs and thumbnails survive
// restarts and are shared by every server instance. Needs BLOB_READ_WRITE_TOKEN,
// which Vercel adds automatically when a Blob store is connected to the project.
// Without it, everything falls back to the in-memory cache.

import { createHash } from 'crypto';
import { head, put } from '@vercel/blob';

export const hasStore = () => !!process.env.BLOB_READ_WRITE_TOKEN;

export function fingerprint(...parts: string[]): string {
  return createHash('sha256').update(parts.join('␟')).digest('hex').slice(0, 32);
}

/** Public URL of a stored file, or null if it doesn't exist. */
export async function storedUrl(pathname: string): Promise<string | null> {
  if (!hasStore()) return null;
  try {
    return (await head(pathname)).url;
  } catch {
    return null; // not found, or store unavailable
  }
}

export async function saveFile(pathname: string, body: Buffer | string, contentType: string): Promise<string | null> {
  if (!hasStore()) return null;
  try {
    const res = await put(pathname, body, {
      access: 'public',
      contentType,
      addRandomSuffix: false,
      allowOverwrite: true,
      cacheControlMaxAge: 60 * 60 * 24 * 30,
    });
    return res.url;
  } catch (err) {
    console.error('[store] save failed', pathname, err instanceof Error ? err.message : err);
    return null;
  }
}

export async function readJSON<T>(pathname: string): Promise<T | null> {
  const url = await storedUrl(pathname);
  if (!url) return null;
  try {
    const res = await fetch(url, { cache: 'no-store' });
    return res.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

export function saveJSON(pathname: string, data: unknown) {
  return saveFile(pathname, JSON.stringify(data), 'application/json');
}

// ── Signed ideas ─────────────────────────────────────────────────────────────
// Thumbnails cost money, so the image endpoint only accepts ideas this server wrote. Each idea is
// signed with a server-only secret when the brief is made; a made-up title has no valid signature.

import { createHmac, timingSafeEqual } from 'node:crypto';

const secret = () => process.env.THUMB_SECRET || `ideaforge:${process.env.GEMINI_API_KEY || ''}:${process.env.YOUTUBE_API_KEY || ''}`;
const norm = (s: string) => s.trim().toLowerCase();

export function signIdea(title: string, thumbnailText: string): string {
  return createHmac('sha256', secret()).update(`${norm(title)}|${norm(thumbnailText)}`).digest('base64url').slice(0, 32);
}

export function validIdeaSig(title: string, thumbnailText: string, sig: unknown): boolean {
  if (typeof sig !== 'string' || sig.length !== 32) return false;
  const a = Buffer.from(signIdea(title, thumbnailText));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}