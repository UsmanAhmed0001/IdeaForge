import type { Channel, Video } from './types';

const API = 'https://www.googleapis.com/youtube/v3';

/** "PT1H2M3S" → 3723 */
export function isoSeconds(iso?: string): number {
  const m = iso?.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  const [, d, h, mi, se] = m.map(x => Number(x || 0));
  return d * 86400 + h * 3600 + mi * 60 + se;
}

/** Shorts can be up to 3 minutes; most also say #shorts. */
export const isShort = (title: string, seconds: number) => (seconds > 0 && seconds <= 180) || /#shorts?\b/i.test(title);

const key = () => process.env.YOUTUBE_API_KEY || '';

async function yt(path: string, params: Record<string, string>) {
  const qs = new URLSearchParams({ ...params, key: key() });
  const res = await fetch(`${API}/${path}?${qs}`, { signal: AbortSignal.timeout(10_000) });
  const data = await res.json();
  if (data.error) {
    console.error('[youtube]', path, data.error.message);
    const reason = `${data.error.errors?.[0]?.reason || ''} ${data.error.message || ''} ${data.error.status || ''}`;
    if (/quota|rateLimit|dailyLimit|limitExceeded|RESOURCE_EXHAUSTED/i.test(reason) || data.error.code === 429) throw new Error('IdeaForge has used up today\'s YouTube allowance. Channels already looked at today still work, and new ones will work again after midnight Pacific time (8am UK).');
    if (/key/i.test(reason)) throw new Error('IdeaForge can\'t reach YouTube right now. Try again shortly.');
    throw new Error('YouTube didn\'t answer properly. Try again in a minute.');
  }
  return data;
}

type Parsed = { kind: 'id' | 'handle' | 'username' | 'query'; value: string };

export function parseInput(raw: string): Parsed {
  const input = raw.trim();
  if (!/youtube\.com|youtu\.be/i.test(input)) {
    // "@mkbhd" or a single word is probably a handle; anything else is a search
    if (/^@?[\w.-]{3,30}$/.test(input)) return { kind: 'handle', value: input.replace(/^@/, '') };
    return { kind: 'query', value: input };
  }
  try {
    const u = new URL(input.startsWith('http') ? input : `https://${input}`);
    const [first, second] = u.pathname.split('/').filter(Boolean);
    if (first?.startsWith('@')) return { kind: 'handle', value: first.slice(1) };
    if (first === 'channel' && second) return { kind: 'id', value: second };
    if (first === 'user' && second) return { kind: 'username', value: second };
    if (first === 'c' && second) return { kind: 'query', value: second };
    if (first && !['watch', 'playlist', 'shorts', 'live', 'feed', 'results'].includes(first)) {
      return { kind: 'handle', value: first };
    }
  } catch { /* not a URL */ }
  throw new Error('That YouTube link points to a video or playlist. Paste the channel link instead.');
}

/** Resolves input to a channel id. Handle lookups cost 1 quota unit; search costs 100, so it goes last. */
export async function resolveChannelId(raw: string): Promise<string> {
  const parsed = parseInput(raw);
  if (parsed.kind === 'id') return parsed.value;

  if (parsed.kind === 'handle') {
    const d = await yt('channels', { part: 'id', forHandle: parsed.value });
    if (d.items?.length) return d.items[0].id;
  }
  if (parsed.kind === 'username') {
    const d = await yt('channels', { part: 'id', forUsername: parsed.value });
    if (d.items?.length) return d.items[0].id;
  }
  // A name like "Ali Abdaal" is usually also the handle (@aliabdaal). Checking that costs 1 quota unit
  // instead of 100 for a search, and it only counts if the channel's name really matches.
  const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const guess = squash(parsed.value);
  if (guess.length >= 3 && guess.length <= 30) {
    const h = await yt('channels', { part: 'snippet', forHandle: guess }).catch(() => null);
    const c = h?.items?.[0];
    if (c && squash(c.snippet?.title || '').startsWith(guess)) return c.id;
  }
  const d = await yt('search', { part: 'id', type: 'channel', maxResults: '1', q: parsed.value });
  const id = d.items?.[0]?.id?.channelId;
  if (!id) throw new Error(`Couldn't find a channel called "${parsed.value}".`);
  return id;
}

interface YtThumbs { maxres?: { url: string }; high?: { url: string }; medium?: { url: string }; default?: { url: string } }
const bestThumb = (t?: YtThumbs) => t?.maxres?.url || t?.high?.url || t?.medium?.url || t?.default?.url || '';

export async function fetchChannel(channelId: string): Promise<{ channel: Channel; videos: Video[] }> {
  const ch = await yt('channels', { part: 'snippet,statistics,contentDetails', id: channelId });
  const c = ch.items?.[0];
  if (!c) throw new Error('Channel not found.');

  const uploads: string | undefined = c.contentDetails?.relatedPlaylists?.uploads;
  const pl = uploads
    ? await yt('playlistItems', { part: 'snippet', playlistId: uploads, maxResults: '12' })
    : { items: [] };

  const ids: string[] = (pl.items || [])
    .map((i: { snippet?: { resourceId?: { videoId?: string } } }) => i.snippet?.resourceId?.videoId)
    .filter(Boolean);

  const views = new Map<string, number>();
  const lengths = new Map<string, number>();
  if (ids.length) {
    const st = await yt('videos', { part: 'statistics,contentDetails', id: ids.join(',') });
    for (const v of st.items || []) {
      views.set(v.id, Number(v.statistics?.viewCount || 0));
      lengths.set(v.id, isoSeconds(v.contentDetails?.duration));
    }
  }

  const videos: Video[] = (pl.items || []).map((i: { snippet: { title: string; publishedAt: string; resourceId: { videoId: string }; thumbnails: YtThumbs } }) => ({
    id: i.snippet.resourceId.videoId,
    title: i.snippet.title,
    publishedAt: i.snippet.publishedAt,
    thumbnail: bestThumb(i.snippet.thumbnails),
    views: views.get(i.snippet.resourceId.videoId) || 0,
    seconds: lengths.get(i.snippet.resourceId.videoId) || 0,
  })).filter((v: Video) => v.id && v.title !== 'Private video' && v.title !== 'Deleted video');

  return {
    channel: {
      id: channelId,
      name: c.snippet?.title || 'Unknown channel',
      handle: c.snippet?.customUrl || '',
      description: (c.snippet?.description || '').slice(0, 500),
      avatar: bestThumb(c.snippet?.thumbnails),
      subscribers: Number(c.statistics?.subscriberCount || 0),
    },
    videos,
  };
}

export interface NicheVideo {
  id: string; title: string; channel: string; channelId: string; publishedAt: string;
  views: number; subs: number; multiple: number; thumbnail: string; seconds: number;
}

/**
 * Breakout videos in the niche over the last 30 days: the ones that got far more
 * views than their channel's subscriber count would predict. Ranked by that
 * multiple, so a 40k-subscriber channel with 1M views beats a 20M-subscriber
 * channel with 2M views. Costs 100 quota units per search term, plus 2.
 */
const words = (t: string) => new Set(t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(w => w.length > 2));
const squash = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** A copy of the channel's own work: names the channel, or reuses most of one of its titles (reuploads, dubs, compilations). */
function isCopy(title: string, owner: { name: string; titles: string[] }): boolean {
  const name = squash(owner.name);
  if (name.length >= 4 && squash(title).includes(name)) return true;
  const w = words(title);
  return owner.titles.some(t => {
    const o = words(t);
    if (o.size < 3) return false;
    let shared = 0;
    for (const x of o) if (w.has(x)) shared++;
    return shared / o.size >= 0.6;
  });
}

export async function fetchNicheVideos(
  terms: string[],
  excludeChannelId: string,
  owner: { name: string; titles: string[] } = { name: '', titles: [] },
  limit = 8,
): Promise<NicheVideo[]> {
  const after = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  type Hit = { id: { videoId: string }; snippet: { title: string; channelTitle: string; channelId: string; publishedAt: string; thumbnails: YtThumbs } };
  const found = new Map<string, Omit<NicheVideo, 'views' | 'subs' | 'multiple' | 'seconds'>>();

  await Promise.all(terms.slice(0, 2).map(async q => {
    const d = await yt('search', {
      part: 'snippet', type: 'video', order: 'viewCount', maxResults: '20',
      publishedAfter: after, q, safeSearch: 'moderate',
    }).catch(() => ({ items: [] }));
    for (const h of (d.items || []) as Hit[]) {
      if (!h.id?.videoId || h.snippet.channelId === excludeChannelId) continue;
      if (isCopy(h.snippet.title, owner)) continue;
      found.set(h.id.videoId, {
        id: h.id.videoId,
        title: h.snippet.title.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
        channel: h.snippet.channelTitle,
        channelId: h.snippet.channelId,
        publishedAt: h.snippet.publishedAt,
        thumbnail: bestThumb(h.snippet.thumbnails),
      });
    }
  }));
  if (!found.size) return [];

  const ids = [...found.keys()].slice(0, 50);
  const channelIds = [...new Set(ids.map(id => found.get(id)!.channelId))].slice(0, 50);
  const [st, ch] = await Promise.all([
    yt('videos', { part: 'statistics,contentDetails', id: ids.join(',') }).catch(() => ({ items: [] })),
    yt('channels', { part: 'statistics', id: channelIds.join(',') }).catch(() => ({ items: [] })),
  ]);
  type VidStat = { id: string; statistics?: { viewCount?: string }; contentDetails?: { duration?: string } };
  const views = new Map<string, number>((st.items || []).map((v: VidStat) => [v.id, Number(v.statistics?.viewCount || 0)]));
  const lengths = new Map<string, number>((st.items || []).map((v: VidStat) => [v.id, isoSeconds(v.contentDetails?.duration)]));
  const subs = new Map<string, number>((ch.items || []).map((c: { id: string; statistics?: { subscriberCount?: string; hiddenSubscriberCount?: boolean } }) =>
    [c.id, c.statistics?.hiddenSubscriberCount ? 0 : Number(c.statistics?.subscriberCount || 0)]));

  return ids
    .map(id => {
      const v = found.get(id)!;
      const n = views.get(id) || 0;
      const s = subs.get(v.channelId) || 0;
      // Floor at 10,000 subscribers so tiny channels don't produce absurd multiples
      return { ...v, views: n, subs: s, multiple: s ? n / Math.max(s, 10_000) : 0, seconds: lengths.get(id) || 0 };
    })
    // Long-form only: Shorts spread through a different feed and don't predict long-form performance
    // Real channels only: under 5,000 subscribers a "breakout" is usually a reupload or spam
    .filter(v => !isShort(v.title, v.seconds) && v.subs >= 5_000 && v.views >= 10_000 && v.multiple >= 1.5)
    .sort((a, b) => b.multiple - a.multiple)
    .slice(0, limit);
}

/**
 * Putting a real person's face into generated thumbnails is only allowed for channels listed in
 * PRESENTER_CHANNELS (comma-separated channel IDs, e.g. your own channel and clients who have agreed).
 */
export function presenterAllowed(channelId: string): boolean {
  const list = (process.env.PRESENTER_CHANNELS || '').split(',').map(s => s.trim()).filter(Boolean);
  return !!channelId && list.includes(channelId);
}

/** True only if every thumbnail URL belongs to a video uploaded by this channel. Costs 1 quota unit. */
export async function thumbsBelongTo(channelId: string, urls: string[]): Promise<boolean> {
  const ids = urls.map(u => u.match(/\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\//)?.[1]);
  if (!ids.length || ids.some(id => !id)) return false;
  const d = await yt('videos', { part: 'snippet', id: ids.join(',') }).catch(() => null);
  const items: { snippet?: { channelId?: string } }[] = d?.items || [];
  return items.length === ids.length && items.every(v => v.snippet?.channelId === channelId);
}