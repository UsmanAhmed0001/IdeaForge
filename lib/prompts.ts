import { str, strArr, objArr } from './ai';
import { tidy, tidyHashtags, validSources, flagPersonal, personalTitle, claimTitle } from './clean';
import { ownBreakouts } from './viral';
import type { BuzzSignal } from './buzz';
import type { Trend,
  Channel, Video, Profile, Source, PlatformId,
  YouTubeIdea, InstagramIdea, TikTokIdea, LinkedInIdea, FacebookIdea,
} from './types';

// ── House style, shared by every call ─────────────────────────────────────────

export const SYSTEM = `You are a senior content strategist who has run channels for working creators.
You reply with one JSON object and nothing else.

How you write:
- Like a creator talking to their audience, never like a marketer or an assistant.
- Plain words, short sentences, concrete details: names, numbers, places, objects.
- Never use em dashes or en dashes. Use commas or full stops.
- Never use these words or phrases: delve, unlock, unleash, elevate, empower, game-changer, seamless, robust, cutting-edge, landscape, journey, navigate, realm, tapestry, testament, "in today's", "ever wondered", "let's dive", "here's the thing", "buckle up", "not just X but Y", "whether you're", "look no further", "the secret to".
- No emoji at the start of a line. No exclamation marks unless the creator's own titles use them.
- Never mention AI, algorithms you can't verify, or "content".
- Never invent statistics, quotes, studies or events. Only use facts that appear in the sources you are given. If a source gives no number, don't make one up.

Honesty about the creator (this matters more than style):
- You don't know this creator's life. Never write a personal experience, result, purchase, habit, feeling or number as if it happened to them ("I sold my camera", "it saved me ten hours a week", "I lost 5kg"). When a draft needs one, write a placeholder in square brackets for them to fill in, e.g. "[how many hours it actually saved you]" or "[your own example]".
- Never name a real person as a guest, collaborator, interviewee or someone the creator knows, unless that person already appears in the creator's own upload titles. Talking about a public figure's public work is fine.
- Never turn someone else's article or story into the creator's own story.
- A title must never state something as a fact about the world (what experts believe, that something was wrong, solved, halved or proven) unless a source you cite in "sources" says exactly that. When you're not sure, make the title a question. Every claim-style title will be shown to the creator with a warning, so prefer questions and curiosity over verdicts.
- No title may claim more than the sources show. Never write "scientists are convinced", "proven", "everyone agrees", "finally solved", "debunked" or similar unless a cited source says exactly that. Ask the question instead ("Are Scientists Closer to Finding Alien Life?").
- Titles follow the same rule. Don't title a video around something that happened to the creator ("Why I Switched Back to X", "I Quit My Job") or refer to a past video, comment or event of theirs unless it appears in their upload titles. "How I would..." or "I tried X for 30 days" is fine only as a plan for a video they could actually make.`;

// ── Shared context block ──────────────────────────────────────────────────────

function fmtDate(iso?: string) {
  return iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'this week';
}

export function contextBlock(channel: Channel, videos: Video[], profile: Profile, sources: Source[], trends: Trend[] = []): string {
  const hot = trends.slice(0, 8).map((t, i) =>
    `${i + 1}. "${t.topic}" heat ${t.heat}/100: ${t.trendingIn?.length ? `trending on Google today in ${t.trendingIn.join(', ')}; ` : ''}${t.news} news stories, ${t.reddit} Reddit threads, ${t.bluesky || 0} Bluesky posts, ${t.readers.toLocaleString('en-GB')} Wikipedia readers${t.rising >= 1.25 ? ` (up ${t.rising}x on usual)` : ''} in the last 7 days`).join('\n');
  const today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const uploads = videos.slice(0, 12).map(v => `- "${v.title}" (${v.views.toLocaleString('en-GB')} views)`).join('\n');
  const src = sources.length
    ? sources.filter(s => s.kind !== 'youtube').map(s => `${s.id}: ${s.title} (${s.kind === 'reddit' ? `r/${s.subreddit || 'reddit'}` : s.outlet}, ${fmtDate(s.date)})`).join('\n') || 'Nothing relevant this week.'
    : 'Nothing relevant this week.';
  const breakouts = sources.filter(s => s.kind === 'youtube');
  const brk = breakouts.length
    ? breakouts.map(s => `${s.id}: "${s.title}" by ${s.outlet}, ${(s.views || 0).toLocaleString('en-GB')} views from ${(s.subs || 0).toLocaleString('en-GB')} subscribers (${(s.multiple || 0).toFixed(1)}x), ${fmtDate(s.date)}`).join('\n')
    : 'None found in the last 30 days.';
  const own = ownBreakouts(videos);
  const ownList = own.length
    ? own.slice(0, 4).map((o, i) => `O${i + 1}: "${o.video.title}" (${o.multiple.toFixed(1)}x this channel's usual views)`).join('\n')
    : 'None stand out.';
  const best = [...videos].sort((a, b) => b.views - a.views).slice(0, 3).map(v => `"${v.title}"`).join(', ');

  return `Today is ${today}.

CHANNEL: ${channel.name}
WHAT IT COVERS: ${profile.topics.join('; ')}
TITLE PATTERN: ${profile.titleFormula}
VOICE: ${profile.voice}
AUDIENCE: ${profile.audience}
FORMAT: ${profile.format}
GAP IT FILLS: ${profile.angle}

ALREADY PUBLISHED (do not repeat these topics; higher views show what lands):
${uploads}

THEIR BEST PERFORMERS: ${best}

THIS CHANNEL'S OWN BREAKOUTS (well above its usual views):
${ownList}

BREAKOUT VIDEOS IN THIS NICHE, LAST 30 DAYS (views far above the uploader's subscriber count, the strongest signal of what this audience will click right now):
${brk}

WHAT PEOPLE IN THIS NICHE ARE TALKING ABOUT MOST THIS WEEK (measured, hottest first):
${hot || 'Not measured.'}

THIS WEEK'S NEWS AND DISCUSSION (N = news, R = Reddit):
${src}

Rules for every idea:
- Every idea must sit squarely inside what this channel covers and what its audience comes for. A creator who makes these videos would say "yes, that's one of mine".
- Use a source only when it genuinely fits the channel. Never build an idea around a source just because it's on the list. An idea with no source is fine; put [] in "sources".
- Viral means the subject people are talking about most right now, but only subjects that fit this channel count. Skip any measured subject this creator wouldn't plausibly cover given their uploads and format; never move them into a new kind of video they don't make (a productivity channel doesn't suddenly build games).
- From the measured subjects that fit, build at least 3 of the 5 ideas on the top 5, including the #1 that fits. Each idea must be about a different subject: no subject in more than 2 of the 5 drafts. The rest can be new angles on their best performers.
- Where breakout videos exist, work out WHY they broke out (the promise, the curiosity gap, the format, the stakes) and reuse that underlying pattern for this creator's own topic. Never copy a breakout's topic or title.
- A new angle must answer a clearly different question from the existing upload. "Hiccup remedies" after "How to get rid of hiccups" is a repeat; "Why hiccups won't stop for days and when to see a doctor" is a new angle.
- Never write source ids inside the text.
- "why" is one plain, honest sentence a creator would say out loud about why this is worth making now. If there is no news hook, say what makes it likely to land instead.
- Each idea must be filmable by this creator with the setup their uploads already show.
- Write in the same language and mix the channel uses in its titles.
- Viewers watch with captions from anywhere, so don't assume a country unless the channel does.
- Five ideas, all different from each other.`;
}

// ── Channel profile ───────────────────────────────────────────────────────────

export function profilePrompt(channel: Channel, videos: Video[]): string {
  const list = videos.map(v => `- "${v.title}" (${v.views.toLocaleString('en-GB')} views)`).join('\n');
  return `Read this YouTube channel and describe it precisely.

CHANNEL: ${channel.name}
DESCRIPTION: ${channel.description || '(none)'}
RECENT UPLOADS:
${list}

Return:
{
  "topics": [4 to 6 specific subjects it covers, e.g. "dengue fever symptoms" not "health"],
  "searchTerms": [3 search phrases (2 to 4 words) built from the specific topics above, the kind of phrase a news headline or a YouTube video about that exact subject would contain, e.g. "dengue outbreak" or "heartburn medication recall", never generic phrases like "health tips" or "home remedies"],
  "candidates": [14 concrete subjects this audience could be talking about right now, each 1 to 4 plain English words exactly as someone types into Google or Wikipedia. Use real named things: conditions, foods, products, people, places, films, games, events, brands (e.g. "dengue fever", "black seed oil", "Hunger Games", "Lamborghini", "Magnus Carlsen"). Never activity categories or formats such as "survival tests", "celebrity guests", "challenges", "tips", "vlogs", never single everyday words like "house", "trees" or "water", and never whole countries or continents. Cover the whole niche, including subjects the channel hasn't made yet. No channel names],
  "titleFormula": "the pattern their titles follow, with one real example from the list",
  "voice": "how they talk: tone, pacing, how they open videos, any language mix",
  "audience": "who watches, described by the problem they're trying to solve, not by country or language",
  "format": "what a typical upload looks like, e.g. 8-minute talking-head explainer with on-screen diagrams",
  "angle": "the gap this channel fills that bigger channels don't"
}`;
}

export function validateProfile(raw: unknown): Profile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const topics = strArr(r.topics, 6, 80);
  if (!topics.length) return null;
  return {
    topics,
    searchTerms: strArr(r.searchTerms, 3, 60).length ? strArr(r.searchTerms, 3, 60) : topics.slice(0, 3),
    candidates: strArr(r.candidates, 12, 50).map(c => c.replace(/["#]/g, '')),
    titleFormula: tidy(str(r.titleFormula, 300)),
    voice: tidy(str(r.voice, 300)),
    audience: tidy(str(r.audience, 300)),
    format: tidy(str(r.format, 200)),
    angle: tidy(str(r.angle, 300)),
  };
}

// ── Source filter: keep only what this channel's audience would care about ────

export function relevancePrompt(channel: Channel, profile: Profile, sources: Source[], sweep: string[] = []): string {
  return `Channel: ${channel.name}
Covers: ${profile.topics.join('; ')}
Audience: ${profile.audience}

Here are this week's news stories, Reddit threads and trending YouTube videos:
${sources.map(s => `${s.id}: ${s.title}`).join('\n') || '(none)'}

And a wider sweep of this week's headlines and Reddit threads across the niche:
${sweep.map(t => `- ${t}`).join('\n') || '(none)'}

1. "keep": the ids above (not the sweep) this channel's viewers would genuinely care about AND that this creator could credibly make a video about. Be strict: drop anything off-topic, only loosely related, or that merely shares a keyword. Also drop anything whose title is in a language this channel's audience wouldn't read.
2. "subjects": up to 12 specific subjects that people are actually discussing in ALL of these items and that fit this channel. Each 1 to 4 words exactly as typed into Google, a real named thing: a condition, food, product, person, film, game, event, place or brand (e.g. "prostate cancer", "Hunger Games", "Ozempic"). Never generic everyday words (house, trees, water, money), whole countries or continents, or formats like challenges or tips. Only subjects this creator would make a video about given their uploads: a company, product or person counts only if it sits inside the channel's own subject area (a maths channel covers a proof or a mathematician, not a chip maker's share price). Most-discussed first.
Return {"keep": ["ids"], "subjects": ["..."]}`;
}

export function validateKeep(known: Set<string>) {
  return (raw: unknown): { keep: string[]; subjects: string[] } | null => {
    if (!raw || typeof raw !== 'object') return null;
    const r = raw as Record<string, unknown>;
    if (!Array.isArray(r.keep) && !Array.isArray(r.subjects)) return null;
    return {
      keep: (Array.isArray(r.keep) ? r.keep : []).map(k => String(k).toUpperCase().trim()).filter(k => known.has(k)),
      subjects: strArr(r.subjects, 12, 50).map(s => s.replace(/["#]/g, '')),
    };
  };
}

// ── Per-platform briefs ───────────────────────────────────────────────────────

const BRIEFS: Record<PlatformId, string> = {
  youtube: `Write 5 YouTube video ideas.
- "title": indistinguishable from the channel's own titles: same pattern, length, capitalisation and language mix.
- "thumbnailText": the 2 to 4 words printed on the thumbnail. Different from the title.
- "concept": 3 to 4 sentences. What the first 15 seconds say, what's shown, and the moment people will remember.
- If breakout videos are listed, borrow their patterns in at least 3 of the 5 ideas (put their Y ids in "sources"). Only cite a breakout when its pattern genuinely fits the idea, and use any one breakout for at most 2 ideas.
- Only set "ownHit" when the idea is a clear follow-up to that specific upload, and use each one for at most 2 ideas.
- "pattern": one plain sentence naming the pattern borrowed, e.g. "A doctor reacting to a viral health myth, with a clear verdict in the title". Empty if none.
- "ownHit": the O id of this channel's own breakout that the idea builds on, or "" if none.
- "visual": the single image the thumbnail is built around, in one concrete sentence an illustrator could draw. Be factually exact: for health topics name the correct body part and where it is (hiccups = spasms of the diaphragm, the dome-shaped muscle under the lungs; heartburn = acid rising from the stomach into the oesophagus). Never a generic organ.
- "topic": if the idea is built on a subject from the measured list, copy that subject exactly. Otherwise the subject in 1 to 4 plain English words, as people would type it into a search box, e.g. "persistent hiccups" or "lamborghini". No channel names, no formats like "challenge" or "vlog".
Return {"items":[{"title":"","thumbnailText":"","concept":"","pattern":"","ownHit":"","topic":"","visual":"","why":"","sources":[]}]}`,

  instagram: `Write 5 Instagram Reels.
- "hook": the first line spoken or shown, under 12 words.
- "coverText": 2 to 5 words for the Reel cover.
- "caption": 40 to 90 words, first-person, ends with a reason to save or share. At most 2 emoji, never at a line start.
- "hashtags": 5 to 8 specific tags, no generic ones like #viral or #fyp.
- "shot": what to film, in one or two sentences: location, framing, what's on screen.
Return {"items":[{"hook":"","coverText":"","caption":"","hashtags":[],"shot":"","why":"","sources":[]}]}`,

  tiktok: `Write 5 TikToks.
- "hook": the first 2 seconds, under 10 words, spoken to camera.
- "onScreenText": the text overlay for the opening frame, under 8 words.
- "beats": 3 to 5 short lines, the video in order, each one a cut.
- "sound": original voice, a specific type of trending sound, or none, with one reason.
Return {"items":[{"hook":"","onScreenText":"","beats":[],"sound":"","why":"","sources":[]}]}`,

  linkedin: `Write 5 LinkedIn posts the creator would publish as themselves.
- "opener": the line shown before "see more", under 20 words. A specific claim or observation, not a question.
- "body": 80 to 150 words, short paragraphs separated by blank lines, one practical takeaway. No hashtag walls.
- "question": one closing question people in the field will have a real answer to.
Return {"items":[{"opener":"","body":"","question":"","why":"","sources":[]}]}`,

  facebook: `Write 5 Facebook posts for the creator's page.
- "opener": first line, warm and plain, under 15 words.
- "body": 50 to 110 words, conversational, like telling a friend something useful you just learned.
- "question": a specific question people will want to answer in the comments.
Return {"items":[{"opener":"","body":"","question":"","why":"","sources":[]}]}`,
};

export function platformPrompt(platform: PlatformId, context: string): string {
  return `${context}\n\n${BRIEFS[platform]}`;
}

// ── Validators: coerce, clean, drop anything unusable ─────────────────────────

function items(raw: unknown) {
  if (!raw || typeof raw !== 'object') return [];
  const r = raw as Record<string, unknown>;
  return objArr(Array.isArray(raw) ? raw : r.items).slice(0, 5);
}

const cite = (o: Record<string, unknown>, known: Set<string>) => ({
  why: tidy(str(o.why, 300)),
  sources: validSources(strArr(o.sources, 4, 6), known),
});

type AnyIdeas = YouTubeIdea[] | InstagramIdea[] | TikTokIdea[] | LinkedInIdea[] | FacebookIdea[];

export function validatorFor(platform: PlatformId, known: Set<string>): (raw: unknown) => AnyIdeas | null {
  const need = <T>(list: T[]) => (list.length >= 3 ? list : null);

  switch (platform) {
    case 'youtube':
      return (raw: unknown) => need<YouTubeIdea>(items(raw).map(o => ({
        title: tidy(str(o.title, 140)),
        thumbnailText: tidy(str(o.thumbnailText, 40)),
        concept: flagPersonal(tidy(str(o.concept, 900))),
        pattern: tidy(str(o.pattern, 240)),
        ownHit: /^O[1-4]$/i.test(str(o.ownHit, 4)) ? str(o.ownHit, 4).toUpperCase() : '',
        topic: str(o.topic, 60).replace(/["#]/g, ''),
        visual: tidy(str(o.visual, 300)),
        personal: personalTitle(str(o.title, 140)),
        claim: claimTitle(str(o.title, 140)),
        ...cite(o, known),
      })).filter(i => i.title && i.concept));

    case 'instagram':
      return (raw: unknown) => need<InstagramIdea>(items(raw).map(o => ({
        hook: flagPersonal(tidy(str(o.hook, 140))),
        coverText: tidy(str(o.coverText, 50)),
        caption: flagPersonal(tidy(str(o.caption, 900))),
        hashtags: tidyHashtags(strArr(o.hashtags, 12, 40)),
        shot: flagPersonal(tidy(str(o.shot, 400))),
        ...cite(o, known),
      })).filter(i => i.hook && i.caption));

    case 'tiktok':
      return (raw: unknown) => need<TikTokIdea>(items(raw).map(o => ({
        hook: flagPersonal(tidy(str(o.hook, 120))),
        onScreenText: tidy(str(o.onScreenText, 60)),
        beats: strArr(o.beats, 6, 160).map(b => flagPersonal(tidy(b))),
        sound: tidy(str(o.sound, 200)),
        ...cite(o, known),
      })).filter(i => i.hook && i.beats.length));

    case 'linkedin':
      return (raw: unknown) => need<LinkedInIdea>(items(raw).map(o => ({
        opener: flagPersonal(tidy(str(o.opener, 200))),
        body: flagPersonal(tidy(str(o.body, 1400))),
        question: tidy(str(o.question, 200)),
        ...cite(o, known),
      })).filter(i => i.opener && i.body));

    case 'facebook':
      return (raw: unknown) => need<FacebookIdea>(items(raw).map(o => ({
        opener: flagPersonal(tidy(str(o.opener, 160))),
        body: flagPersonal(tidy(str(o.body, 1000))),
        question: tidy(str(o.question, 200)),
        ...cite(o, known),
      })).filter(i => i.opener && i.body));
  }
}

// ── Evidence check: does each piece of evidence really support its idea? ─────

export function evidencePrompt(ideas: YouTubeIdea[], buzz: BuzzSignal[][], sources: Source[]): string {
  const blocks = ideas.map((idea, n) => {
    const lines = [
      ...idea.sources.map(id => {
        const s = sources.find(x => x.id === id);
        return s ? `${n + 1}.${id} [${s.kind === 'youtube' ? 'similar video' : s.kind}] ${s.title}` : '';
      }),
      ...buzz[n].map((b, k) => `${n + 1}.b${k} [${b.kind === 'searches' ? `Wikipedia article "${b.wikiTitle || ''}"` : b.kind}] ${b.title}`),
    ].filter(Boolean);
    return `IDEA ${n + 1}: "${idea.title}"\n${idea.concept.slice(0, 300)}\nEvidence:\n${lines.join('\n') || '(none)'}`;
  }).join('\n\n');
  return `For each video idea below, decide which pieces of evidence genuinely support it.

Keep an item only if:
- it is about the same specific thing, person, event or problem the idea is about (not just a shared word or a broad category), or
- for a [similar video], the idea clearly borrows that video's format or hook.
Drop anything that only shares a keyword, a loose theme, or is about a different thing with a similar name (e.g. "The Independent" newspaper for an idea about running an independent business, a novel on a bestseller list for an idea about leaving medicine).

${blocks}

Return {"keep": {"1": ["1.N2", "1.b0"], "2": [], ...}} using the exact ids above.`;
}

export function validateEvidence(raw: unknown): Record<number, string[]> | null {
  const keep = (raw as { keep?: unknown })?.keep;
  if (!keep || typeof keep !== 'object') return null;
  const out: Record<number, string[]> = {};
  for (const [k, v] of Object.entries(keep as Record<string, unknown>)) {
    const n = Number(k);
    if (Number.isFinite(n)) out[n] = Array.isArray(v) ? v.map(x => String(x).trim()) : [];
  }
  return out;
}

// ── Trend check: does each trending subject fit the channel, and which headline really shows it? ──

export function trendPrompt(channel: Channel, profile: Profile, videos: Video[], trends: Trend[]): string {
  const list = trends.map((t, i) => {
    const heads = (t.candidates || []).map((c, k) => `   ${i + 1}.${k}: ${c.title}`).join('\n');
    return `${i + 1}. "${t.topic}"\n${heads || '   (no headlines)'}`;
  }).join('\n');
  return `Channel: ${channel.name}
Covers: ${profile.topics.join('; ')}
Recent uploads: ${videos.slice(0, 8).map(v => `"${v.title}"`).join(', ')}

These subjects were measured as busy this week. For each one decide:
- "fits": would this creator make a video about it, given their uploads? A film, company, celebrity or news story only fits if it sits inside the channel's own subject area. A name that merely shares a word with the niche doesn't fit (a film called "The Social Network" is not about networks or engineering).
- "headline": the id of the one headline below that is genuinely about this subject, or "" if none is. Reject headlines that only share a word (a football results simulator is not about permutations; an article comparing politics to a Rubik's Cube is not about Rubik's Cubes).

${list}

Return {"trends": {"1": {"fits": true, "headline": "1.0"}, "2": {"fits": false, "headline": ""}}}`;
}

/** Accepts the shapes models actually return: {"trends": {"1": {...}}}, {"1": {...}}, or a list in order. */
export function validateTrends(raw: unknown): Record<number, { fits: boolean; headline: string; rejected?: boolean }> | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const t = r.trends ?? r.subjects ?? r.results ?? raw;
  const entries: [number, unknown][] = Array.isArray(t)
    ? t.map((v, i) => [Number((v as { id?: unknown; n?: unknown })?.id ?? (v as { n?: unknown })?.n ?? i + 1), v])
    : Object.entries(t as Record<string, unknown>).map(([k, v]) => [Number(String(k).replace(/\D/g, '')), v]);
  const out: Record<number, { fits: boolean; headline: string; rejected?: boolean }> = {};
  for (const [n, v] of entries) {
    if (!Number.isFinite(n) || n < 1 || !v || typeof v !== 'object') continue;
    const o = v as { fits?: unknown; headline?: unknown };
    const fits = o.fits === false || o.fits === 'false' || o.fits === 'no' ? false : true;
    const h = o.headline === null || o.headline === undefined ? '' : String(o.headline);
    // "3" or 3 means headline 3 of this subject; "2.3" is already in full form
    // An explicit "" or -1 means every headline was rejected; a missing field means the model didn't say
    const rejected = o.headline === '' || o.headline === -1 || o.headline === '-1' || o.headline === 'none';
    out[n] = { fits, headline: h === '' || h === '-1' || h === 'none' ? '' : h.includes('.') ? h : `${n}.${h}`, rejected };
  }
  return Object.keys(out).length ? out : null;
}