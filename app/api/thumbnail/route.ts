import { NextRequest } from 'next/server';
import { generateThumbnail, isYouTubeThumb, loadPresenter } from '@/lib/image';
import { presenterAllowed, thumbsBelongTo } from '@/lib/youtube';
import { fingerprint, saveFile, storedUrl, validIdeaSig } from '@/lib/store';
import { rateLimit, dailyImagesLeft } from '@/lib/cache';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Same idea → same file. Kept in memory too for when no Blob store is connected.
const memory = new Map<string, string>();

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({}));
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 200) : '';
  const thumbnailText = typeof body.thumbnailText === 'string' ? body.thumbnailText.trim().slice(0, 60) : '';
  const concept = typeof body.concept === 'string' ? body.concept.trim().slice(0, 900) : '';
  const channelFormat = typeof body.channelFormat === 'string' ? body.channelFormat.trim().slice(0, 200) : '';
  const visual = typeof body.visual === 'string' ? body.visual.trim().slice(0, 300) : '';
  const peek = body.peek === true;
  // The channel's own thumbnail to copy the presenter from. Only sent when the user has
  // confirmed it's their channel (or they have permission), and only from YouTube's image host.
  const asked: unknown[] = Array.isArray(body.presenterUrls) ? body.presenterUrls : typeof body.presenterUrl === 'string' ? [body.presenterUrl] : [];
  const channelId = typeof body.channelId === 'string' ? body.channelId.trim().slice(0, 40) : '';
  let presenterUrls = asked.filter((u): u is string => typeof u === 'string' && isYouTubeThumb(u)).slice(0, 3);
  // A real person's face is only copied for allowlisted channels, from thumbnails that channel really uploaded
  if (presenterUrls.length && !presenterAllowed(channelId)) {
    return Response.json({ error: 'Using a presenter\'s face is only available for channels that have given permission.' }, { status: 403 });
  }

  if (!title) return Response.json({ error: 'Missing the video title.' }, { status: 400 });

  const id = fingerprint(title.toLowerCase(), thumbnailText.toLowerCase(), presenterUrls.join(' '), 'p3');
  const pathname = `thumbs/${id}.png`;

  // 1. Already made? Free.
  const known = memory.get(id) || (await storedUrl(pathname));
  if (known) {
    memory.set(id, known);
    return Response.json({ url: known, cached: true });
  }
  if (peek) return Response.json({ url: null });

  // 2. Otherwise generate once, then keep it. Only for ideas this server wrote, within the limits.
  if (!validIdeaSig(title, thumbnailText, body.sig)) {
    return Response.json({ error: 'Thumbnails can only be made for ideas from a brief. Run the channel again.' }, { status: 403 });
  }
  if (!(await dailyImagesLeft())) {
    return Response.json({ error: 'IdeaForge has made today\'s quota of thumbnails. Try again tomorrow.' }, { status: 429 });
  }
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const wait = await rateLimit(ip, 'image');
  if (wait) return Response.json({ error: `Thumbnail limit reached. Try again in ${Math.ceil(wait / 60)} min.` }, { status: 429 });

  try {
    if (presenterUrls.length && !(await thumbsBelongTo(channelId, presenterUrls))) presenterUrls = [];
    const presenter = (await Promise.all(presenterUrls.map(u => loadPresenter(u).catch(() => undefined))))
      .filter((p): p is { data: string; mime: string } => !!p);
    const img = await generateThumbnail({ title, thumbnailText, concept, visual, channelFormat, presenter: presenter.length ? presenter : undefined });
    const url = (await saveFile(pathname, img.data, img.mime)) || `data:${img.mime};base64,${img.data.toString('base64')}`;
    if (memory.size > 300) memory.delete(memory.keys().next().value as string);
    memory.set(id, url);
    return Response.json({ url, cached: false });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Thumbnail failed.';
    console.error('[thumbnail]', message);
    return Response.json({ error: message }, { status: 502 });
  }
}