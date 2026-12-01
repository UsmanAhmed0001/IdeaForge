import { NextRequest } from 'next/server';
import { askJSON, hasAIKey } from '@/lib/ai';
import { resolveChannelId, fetchChannel, fetchNicheVideos, presenterAllowed } from '@/lib/youtube';
import { topicBuzz, rankTopics, coreWords } from '@/lib/buzz';
import { googleNews } from '@/lib/rss';
import { readJSON, saveJSON, signIdea } from '@/lib/store';
import { claimsBuzz } from '@/lib/clean';
import { fetchNews } from '@/lib/news';
import { fetchReddit } from '@/lib/reddit';
import { getCached, setCached, rateLimit, dailyBudgetLeft, rememberedChannel, rememberChannel } from '@/lib/cache';
import { SYSTEM, contextBlock, profilePrompt, validateProfile, platformPrompt, validatorFor, relevancePrompt, validateKeep, evidencePrompt, validateEvidence, trendPrompt, validateTrends } from '@/lib/prompts';
import { PLATFORM_IDS, type Source, type StreamEvent, type YouTubeIdea } from '@/lib/types';
import { ownBreakouts, predict, typicalViews } from '@/lib/viral';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const NAMES = { youtube: 'YouTube', instagram: 'Instagram', tiktok: 'TikTok', linkedin: 'LinkedIn', facebook: 'Facebook' } as const;

// Breakout searches cost 200 YouTube units per channel, so each channel's are kept for the day
async function nicheForToday<T>(channelId: string, fetcher: () => Promise<T[]>): Promise<T[]> {
  const key = `niche/${new Date().toISOString().slice(0, 10)}/${channelId}.json`;
  const saved = await readJSON<T[]>(key).catch(() => null);
  if (saved) return saved;
  const fresh = await fetcher().catch(() => [] as T[]);
  if (fresh.length) await saveJSON(key, fresh).catch(() => {});
  return fresh;
}

export async function POST(req: NextRequest) {
  const { query } = await req.json().catch(() => ({ query: '' }));
  const raw = typeof query === 'string' ? query.trim() : '';
  if (raw.length > 200) return Response.json({ error: 'That\'s too long for a channel name or link. Paste just the channel name, @handle or URL.' }, { status: 400 });
  const input = raw;

  const missing = [
    ...(process.env.YOUTUBE_API_KEY ? [] : ['YOUTUBE_API_KEY']),
    ...(hasAIKey() ? [] : ['GEMINI_API_KEY']),
  ];
  if (missing.length) return Response.json({ error: `Server is missing ${missing.join(', ')}.` }, { status: 500 });
  if (!input) return Response.json({ error: 'Type a channel name or paste a channel link.' }, { status: 400 });

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
  const wait = await rateLimit(ip, 'lookup');
  if (wait) return Response.json({ error: `Too many requests. Try again in ${Math.ceil(wait / 60)} min.` }, { status: 429 });

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const sent: StreamEvent[] = [];
      const send = (e: StreamEvent) => {
        if (e.type !== 'log') sent.push(e);
        controller.enqueue(encoder.encode(JSON.stringify(e) + '\n'));
      };

      try {
        // 1. Channel
        send({ type: 'log', text: `Looking up "${input}"` });
        // Anything not already known spends YouTube quota (lookup and analysis), so it has a tighter limit per visitor
        const knownId = rememberedChannel(input);
        if (!knownId) {
          const waitNew = await rateLimit(ip, 'brief');
          if (waitNew) {
            send({ type: 'error', message: `You've looked up several new channels in a short time. Try another in ${waitNew > 90 ? `${Math.ceil(waitNew / 60)} minutes` : `${waitNew} seconds`}.` });
            controller.close();
            return;
          }
        }
        const channelId = knownId || await resolveChannelId(input);
        rememberChannel(input, channelId);

        const cached = await getCached(channelId);
        if (cached) {
          send({ type: 'log', text: 'Using this channel\'s brief from earlier today' });
          for (const e of cached) send(e);
          send({ type: 'done', cached: true });
          controller.close();
          return;
        }

        if (!(await dailyBudgetLeft())) {
          send({ type: 'error', message: 'IdeaForge has hit today\'s limit for new channels. Channels already looked at today still work. Try again tomorrow.' });
          controller.close();
          return;
        }

        const { channel, videos } = await fetchChannel(channelId);
        send({ type: 'channel', channel, videos, presenterAllowed: presenterAllowed(channel.id) });
        send({ type: 'log', text: `Found ${channel.name}, read ${videos.length} recent uploads` });

        // 2. Profile
        const profile = await askJSON(SYSTEM, profilePrompt(channel, videos), validateProfile, 0.4);
        send({ type: 'profile', profile });
        send({ type: 'log', text: `Searching this week for: ${profile.searchTerms.join(', ')}` });

        // 3. Sources
        const recent = videos.filter(v => Date.now() - new Date(v.publishedAt).getTime() < 30 * 86_400_000).map(v => v.title.toLowerCase());
        // One plain everyday word ("house", "trees", "well") matches thousands of unrelated stories
        // and category words ("projects", "challenges") describe a format, not something people talk about
        const FORMAT = /\b(projects?|challenges?|ideas?|tips|stunts?|videos?|content|experiments?|activities|giveaways?|contests?|plans?)\b/i;
        const squashName = channel.name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').slice(0, 12);
        const specific = (raw: string) => {
          const t = raw.trim();
          if (FORMAT.test(t)) return false;
          // The channel's own name is buzz the channel created, not a subject to make a video about
          if (squashName && t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '').includes(squashName)) return false;
          if (/\s/.test(t)) return true;
          // One word: a long word, an acronym, or a name with a number or inner capital (GLP-1, iPhone, NASA)
          return t.length >= 7 || /\d|[a-z][A-Z]|^[A-Z]{2,}/.test(t);
        };
        const coveredRecently = (topic: string) => {
          const core = coreWords(topic);
          return core.length > 0 && recent.some(t => core.every(w => t.includes(w)));
        };
        send({ type: 'log', text: 'Reading this week\'s headlines and threads across the niche' });
        // A wide sweep of this week's headlines and Reddit threads across everything the niche covers.
        // The subjects people are actually discussing are pulled out of these, not guessed.
        const sweepTerms = [...new Set([...profile.topics, ...(profile.candidates || []).slice(0, 6)])].slice(0, 10);
        const [news, threads, niche, sweep] = await Promise.all([
          fetchNews(profile.searchTerms).catch(() => []),
          fetchReddit(profile.searchTerms).catch(() => []),
          nicheForToday(channelId, () => fetchNicheVideos(profile.searchTerms, channelId, { name: channel.name, titles: videos.map(v => v.title) })),
          Promise.all(sweepTerms.flatMap(t => [
            googleNews(`${t} when:7d`, 8).catch(() => []),
            googleNews(`${t} site:reddit.com when:7d`, 6).catch(() => []),
          ])).then(lists => [...new Map(lists.flat().map(i => [i.title, i])).values()].slice(0, 90)),
        ]);
        const found: Source[] = [
          ...news.map((n, i) => ({ id: `N${i + 1}`, kind: 'news' as const, title: n.title, outlet: n.outlet, url: n.url, date: n.date })),
          ...threads.map((t, i) => ({
            id: `R${i + 1}`, kind: 'reddit' as const, title: t.title, outlet: 'Reddit', subreddit: t.subreddit,
            url: t.url, date: t.date, score: t.score, comments: t.comments,
          })),
          ...niche.map((v, i) => ({
            id: `Y${i + 1}`, kind: 'youtube' as const, title: v.title, outlet: v.channel,
            url: `https://www.youtube.com/watch?v=${v.id}`, date: v.publishedAt, views: v.views,
            subs: v.subs, multiple: Math.round(v.multiple * 10) / 10, thumbnail: v.thumbnail,
          })),
        ];

        // Drop anything this audience wouldn't care about before it can steer the ideas
        send({ type: 'log', text: `Found ${found.length} items from the last 7 days, checking which fit ${channel.name}` });
        let sources = found;
        const judged = await askJSON(SYSTEM, relevancePrompt(channel, profile, found, sweep.map(i => i.title)), validateKeep(new Set(found.map(s => s.id))), 0.2)
          .catch(() => null);
        if (judged && found.length) sources = found.filter(s => judged.keep.includes(s.id));

        // Rank subjects by measured buzz: the ones found in this week's items first, the profile's guesses after.
        // Subjects the channel covered in the last 30 days are skipped: their buzz is partly the channel's own video.
        send({ type: 'log', text: 'Measuring what people in this niche are talking about most this week' });
        const measured = await rankTopics(
          [...(judged?.subjects || []), ...(profile.candidates || []), ...profile.topics].filter(t => !coveredRecently(t) && specific(t)),
        ).catch(() => []);
        // Keep only subjects that fit this channel, each with a headline that's really about it
        const fit = measured.length
          ? await askJSON(SYSTEM, trendPrompt(channel, profile, videos, measured.slice(0, 10)), validateTrends, 0.1).catch(() => null)
          : null;
        // Every candidate headline already names the subject in full (strict matching in lib/buzz), so the
        // first one is shown by default. The check can drop a subject, pick a better headline, or reject them all.
        const trends = measured.slice(0, 10).flatMap((t, i) => {
          const v = fit?.[i + 1];
          if (v && !v.fits) return [];
          const k = Number(v?.headline.split('.')[1]);
          const picked = v?.headline.startsWith(`${i + 1}.`) && Number.isFinite(k) ? t.candidates?.[k] : undefined;
          const rejectedAll = v !== undefined && v.headline === '' && v.rejected;
          return [{ ...t, link: rejectedAll ? undefined : picked || t.candidates?.[0], candidates: undefined }];
        });
        send({ type: 'log', text: fit ? `Checked ${measured.length} subjects, kept ${trends.length} that fit ${channel.name}` : 'Subject check unavailable, showing measured subjects' });
        send({ type: 'trends', trends });
        if (trends[0]) send({ type: 'log', text: `Hottest this week: ${trends.slice(0, 3).map(t => t.topic).join(', ')}` });
        send({ type: 'sources', sources });
        const count = (k: Source['kind']) => sources.filter(s => s.kind === k).length;
        send({ type: 'log', text: `Kept ${count('youtube')} breakout videos, ${count('news')} headlines and ${count('reddit')} Reddit threads` });

        // 4. All five platforms in parallel, each sent the moment it's ready
        const context = contextBlock(channel, videos, profile, sources, trends);
        const known = new Set(sources.map(s => s.id));

        await Promise.all(PLATFORM_IDS.map(async platform => {
          try {
            let items = await askJSON(SYSTEM, platformPrompt(platform, context), validatorFor(platform, known));
            if (platform === 'youtube') {
              const ideas = items as YouTubeIdea[];
              // A breakout can back at most 2 ideas; later citations of it are dropped
              const breakoutUse = new Map<string, number>();
              for (const i of ideas) {
                i.sources = i.sources.filter(id => {
                  if (!id.startsWith('Y')) return true;
                  const k = (breakoutUse.get(id) || 0) + 1;
                  breakoutUse.set(id, k);
                  return k <= 2;
                });
              }
              const own = ownBreakouts(videos).slice(0, 4);
              const typical = typicalViews(videos);
              // How many ideas lean on each piece of evidence, so shared evidence is split
              const usage = new Map<string, number>();
              for (const i of ideas) for (const id of i.sources) usage.set(id, (usage.get(id) || 0) + 1);
              const ownUse = new Map<string, number>();
              for (const i of ideas) if (i.ownHit) ownUse.set(i.ownHit, (ownUse.get(i.ownHit) || 0) + 1);

              send({ type: 'log', text: 'Checking what people are reading and talking about this week' });
              let buzz = await Promise.all(ideas.map(i => topicBuzz(i.topic).catch(() => [])));

              // Evidence only counts when it's about THIS idea, not just its broad subject
              // ("Why I left medicine" isn't backed by a novel reaching the NYT bestseller list).
              send({ type: 'log', text: 'Checking each piece of evidence actually supports its idea' });
              const verdict = await askJSON(SYSTEM, evidencePrompt(ideas, buzz, sources), validateEvidence, 0.1).catch(() => null);
              if (verdict) {
                ideas.forEach((idea, n) => {
                  const ok = new Set(verdict[n + 1] || []);
                  idea.sources = idea.sources.filter(id => ok.has(`${n + 1}.${id}`));
                  buzz[n] = buzz[n].filter((_, k) => ok.has(`${n + 1}.b${k}`));
                });
                buzz = [...buzz];
                usage.clear();
                for (const i of ideas) for (const id of i.sources) usage.set(id, (usage.get(id) || 0) + 1);
              }

              // Threads and stories found for the ideas also go in the sidebar, so it shows what people are discussing
              const seen = new Set(sources.map(s => s.url));
              const top = (p: string) => Math.max(0, ...sources.filter(s => s.id.startsWith(p)).map(s => Number(s.id.slice(1)) || 0));
              let r = top('R');
              let nn = top('N');
              const startR = r, startN = nn;
              const extra: Source[] = [];
              // Only each signal's lead item was checked against its idea, so only that one goes in the sidebar
              for (const list of buzz) for (const b of list) for (const it of (b.items || []).slice(0, 1)) {
                if (seen.has(it.url) || (b.kind !== 'reddit' && b.kind !== 'news')) continue;
                seen.add(it.url);
                const reddit = b.kind === 'reddit';
                if (reddit ? r - startR >= 5 : nn - startN >= 4) continue;
                const sub = reddit ? it.url.match(/reddit\.com\/r\/([^/]+)/i)?.[1] : undefined;
                extra.push({
                  id: reddit ? `R${++r}` : `N${++nn}`,
                  kind: b.kind,
                  title: it.title,
                  outlet: reddit ? 'Reddit' : it.outlet,
                  ...(sub ? { subreddit: sub } : {}),
                  url: it.url,
                  date: it.date,
                });
              }
              if (extra.length) {
                sources.push(...extra);
                send({ type: 'sources', sources: [...sources] });
              }

              items = ideas
                .map((idea, n) => {
                  const hit = idea.ownHit ? own[Number(idea.ownHit.slice(1)) - 1] : undefined;
                  const viral = predict(
                    { sources: idea.sources, ownHit: hit ?? null, ownShare: ownUse.get(idea.ownHit) || 1 },
                    sources, usage, typical, buzz[n],
                    trends.findIndex(t => t.topic.toLowerCase() === idea.topic.toLowerCase()) + 1, trends.length,
                  );
                  return { ...idea, ownHit: hit ? idea.ownHit : '', viral, sig: signIdea(idea.title, idea.thumbnailText) };
                })
                .sort((a, b) => b.viral.score - a.viral.score);
            }
            // A "why" that says the idea is trending or in the news must have something behind it
            items = (items as { why: string; sources: string[]; viral?: { basis: unknown[] } }[]).map(i =>
              claimsBuzz(i.why) && !i.sources.length && !(i.viral?.basis?.length)
                ? { ...i, why: 'A fresh angle on what your audience already watches. Nothing outside your channel backs it this week, so treat it as an experiment.' }
                : i) as typeof items;
            send({ type: 'platform', platform, items });
            send({ type: 'log', text: `${NAMES[platform]} drafts ready` });
          } catch (err) {
            const message = err instanceof Error ? err.message : 'Failed';
            send({ type: 'platform_error', platform, message });
            send({ type: 'log', text: `${NAMES[platform]} failed: ${message}` });
          }
        }));

        if (!sent.some(e => e.type === 'platform_error')) await setCached(channelId, sent);
        send({ type: 'done', cached: false });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Something went wrong.';
        console.error('[analyze]', message);
        send({ type: 'error', message });
      } finally {
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    },
  });
}