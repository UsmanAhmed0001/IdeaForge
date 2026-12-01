// What people are paying attention to right now, per subject.
// Free, public sources only:
//   Wikipedia      – readers this week vs the three weeks before
//   News           – stories in the last 7 days (Google News)
//   Reddit         – threads in the last 7 days: official API with keys, else Reddit's public search, else Google News
//   Bluesky        – public posts in the last 7 days (the open social network; no key needed)
//   Google Trends  – whether the subject is in today's trending searches in major markets
//   Hacker News    – stories in the last 7 days (mostly matters for tech channels)
// TikTok, Instagram, X and Facebook have no free public search, so they can't be read directly.
// Topics that blow up there show up in Google searches, Wikipedia and the news within days.

import { googleNews, type RssItem } from './rss';

// Words that describe a topic without being the topic, so they don't count as a match
const GENERIC = new Set(('persistent severe chronic sudden early late common rare best worst home natural quick fast easy tips remedies remedy relief ' +
  'benefits signs symptoms causes cause treatment cure risk risks facts myths guide test tests diet foods food challenge survival day days week ' +
  'how what why when with without your from that this they them their about after before during into over under more most less than very').split(' '));

/** The words a title must mention to be about this topic (first 6 letters, so plurals match). */
function coreWords(topic: string): string[] {
  return [...new Set(topic.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !GENERIC.has(w)).map(w => w.slice(0, 6)))];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * True when the text is really about the topic: every core word must appear at the start of a word
 * ("James Maynard" needs both names; "independent business" doesn't match "The Independent").
 * Four or more core words allow one to be missing.
 */
export function mentions(text: string, topic: string): boolean {
  const core = coreWords(topic);
  if (!core.length) return true;
  const t = text.toLowerCase();
  const need = core.length >= 4 ? core.length - 1 : core.length;
  return core.filter(w => new RegExp(`(^|[^\\p{L}\\p{N}])${escape(w)}`, 'u').test(t)).length >= need;
}

/** Multi-word subjects are searched as an exact phrase, so search engines match the whole name. */
const phrase = (topic: string) => (/\s/.test(topic.trim()) ? `"${topic.trim()}"` : topic.trim());

function onTopic<T extends { title: string }>(items: T[], topic: string): T[] {
  return items.filter(i => mentions(i.title, topic));
}

export type BuzzKind = 'searches' | 'news' | 'reddit' | 'bluesky' | 'google' | 'hn';

export interface BuzzSignal {
  kind: BuzzKind;
  label?: string;      // tag on the card, when the default doesn't fit
  items?: RssItem[];   // the matching stories or threads, best first
  title: string;       // what the card shows as the headline
  url: string;
  stat: string;        // the number that matters, in plain words
  meta: string;        // where it came from
  lift: number;        // how much it raises the prediction (1 = no change)
  count: number;       // stories, threads, posts, markets or weekly readers
  ratio?: number;      // Wikipedia: this week vs usual
  wikiTitle?: string;  // Wikipedia: the article matched
  wikiExact?: boolean; // Wikipedia: an article or redirect has exactly this name
  where?: string[];    // Google Trends: markets where it's trending
}

const UA = { 'User-Agent': 'IdeaForge/2.0 (https://idea-forge-liart.vercel.app)' };
const compact = (n: number) => new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const weekAgo = () => new Date(Date.now() - 7 * 86_400_000);
const memo = new Map<string, Promise<BuzzSignal[]>>();
export { coreWords };

async function getJSON(url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, headers: { ...UA, ...(init.headers || {}) }, signal: AbortSignal.timeout(6_000) });
  if (!res.ok) throw new Error(`${res.status} ${url.split('?')[0]}`);
  return res.json();
}

// ── Wikipedia ────────────────────────────────────────────────────────────────

async function wikipedia(topic: string): Promise<BuzzSignal | null> {
  // An article or redirect with exactly this name means it's an established subject ("Black seed oil" → Nigella sativa).
  // Otherwise fall back to the best search match.
  const name = topic.charAt(0).toUpperCase() + topic.slice(1);
  const [exact, s] = await Promise.all([
    getJSON(`https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(name)}&redirects=1&format=json&origin=*`).catch(() => null),
    getJSON(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&srlimit=1&format=json&origin=*`),
  ]);
  const page = Object.values(exact?.query?.pages || {})[0] as { title?: string; missing?: string; pageid?: number } | undefined;
  const exactTitle = page && page.missing === undefined && page.pageid ? page.title : undefined;
  const found: string | undefined = s?.query?.search?.[0]?.title;
  // A search hit only counts when its title is about the subject ("The Independent" isn't "independent business")
  const title = exactTitle || (found && mentions(found, topic) ? found : undefined);
  if (!title) return null;

  const end = new Date(Date.now() - 86_400_000);          // yesterday is the last complete day
  const start = new Date(end.getTime() - 27 * 86_400_000);
  const article = encodeURIComponent(title.replace(/ /g, '_'));
  const pv = await getJSON(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${article}/daily/${ymd(start)}/${ymd(end)}`);
  const days: number[] = (pv?.items || []).map((i: { views: number }) => i.views);
  if (days.length < 14) return null;

  const week = days.slice(-7).reduce((a, b) => a + b, 0);
  const before = days.slice(0, -7);
  const usualWeek = (before.reduce((a, b) => a + b, 0) / before.length) * 7;
  if (week < 1_000) return null;
  const ratio = usualWeek ? week / usualWeek : 1;

  const rising = ratio >= 1.25;
  return {
    kind: 'searches',
    count: week,
    ratio,
    wikiTitle: title,
    wikiExact: !!exactTitle,
    label: rising ? 'Rising interest' : 'Ongoing interest',
    title: `People reading about "${title}"`,
    url: `https://en.wikipedia.org/wiki/${article}`,
    stat: rising
      ? `${compact(week)} readers this week, up ${ratio.toFixed(1)}× on usual`
      : `${compact(week)} readers this week, steady interest`,
    meta: 'Wikipedia, last 7 days',
    lift: rising ? Math.min(1.6, 1 + 0.35 * Math.log2(ratio)) : week >= 50_000 ? 1.05 : 1,
  };
}

// ── News ─────────────────────────────────────────────────────────────────────

async function news(topic: string): Promise<BuzzSignal | null> {
  const items = onTopic(await googleNews(`${phrase(topic)} when:7d`, 100), topic);
  if (items.length < 2) return null;
  const n = items.length;
  return {
    kind: 'news',
    count: n,
    title: items[0].title,
    url: items[0].url,
    stat: `${n >= 100 ? '100+' : n} news stories this week`,
    meta: `Latest: ${items[0].outlet}`,
    items: items.slice(0, 3),
    lift: n >= 30 ? 1.2 : n >= 10 ? 1.12 : n >= 4 ? 1.06 : 1.02,
  };
}

// ── Reddit ───────────────────────────────────────────────────────────────────

interface Post { title: string; subreddit: string; permalink: string; num_comments: number; score: number; created_utc: number; over_18: boolean }

let redditToken: { value: string; expires: number } | null = null;
async function redditAuth(): Promise<string | null> {
  const id = process.env.REDDIT_CLIENT_ID, secret = process.env.REDDIT_CLIENT_SECRET;
  if (!id || !secret) return null;
  if (redditToken && redditToken.expires > Date.now() + 60_000) return redditToken.value;
  const res = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded', ...UA },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(6_000),
  });
  if (!res.ok) return null;
  const d = await res.json();
  redditToken = { value: d.access_token, expires: Date.now() + d.expires_in * 1000 };
  return redditToken.value;
}

/** Real Reddit search results with comment counts: the official API with keys, else Reddit's public search. */
async function redditSearch(topic: string): Promise<{ posts: Post[]; via: string } | null> {
  const q = `q=${encodeURIComponent(phrase(topic))}&sort=relevance&t=week&limit=100&type=link`;
  const token = await redditAuth().catch(() => null);
  const attempts: [string, RequestInit, string][] = [
    ...(token ? [[`https://oauth.reddit.com/search?${q}`, { headers: { Authorization: `Bearer ${token}` } }, 'Reddit API'] as [string, RequestInit, string]] : []),
    [`https://www.reddit.com/search.json?${q}`, {}, 'Reddit search'],
  ];
  for (const [url, init, via] of attempts) {
    try {
      const d = await getJSON(url, init);
      const posts: Post[] = (d?.data?.children || []).map((c: { data: Post }) => c.data).filter((p: Post) => !p.over_18);
      return { posts, via };
    } catch { /* try the next route */ }
  }
  return null;
}

async function reddit(topic: string): Promise<BuzzSignal | null> {
  const direct = await redditSearch(topic);
  if (direct) {
    const posts = onTopic(direct.posts, topic).sort((a, b) => b.num_comments - a.num_comments);
    if (posts.length < 2) return null;
    const n = posts.length;
    const comments = posts.reduce((a, p) => a + p.num_comments, 0);
    const items = posts.slice(0, 3).map(p => ({
      title: p.title, outlet: `r/${p.subreddit}`, url: `https://www.reddit.com${p.permalink}`,
      date: new Date(p.created_utc * 1000).toISOString(),
    }));
    return {
      kind: 'reddit',
      count: n,
      title: posts[0].title,
      url: items[0].url,
      stat: `${n >= 100 ? '100+' : n} Reddit threads, ${compact(comments)} comments this week`,
      meta: `Busiest: r/${posts[0].subreddit}, ${compact(posts[0].num_comments)} comments`,
      items,
      lift: n >= 25 || comments >= 2_000 ? 1.18 : n >= 10 ? 1.12 : n >= 4 ? 1.06 : 1.03,
    };
  }
  // Fallback: Reddit threads that Google News has indexed (titles only)
  const items = onTopic(await googleNews(`${topic} site:reddit.com when:7d`, 50), topic);
  if (items.length < 2) return null;
  const n = items.length;
  return {
    kind: 'reddit',
    count: n,
    title: items[0].title,
    url: items[0].url,
    stat: `${n >= 50 ? '50+' : n} Reddit threads this week`,
    meta: 'Reddit, last 7 days',
    items: items.slice(0, 3),
    lift: n >= 10 ? 1.15 : n >= 4 ? 1.08 : 1.03,
  };
}

// ── Bluesky ──────────────────────────────────────────────────────────────────

let bskySession: { jwt: string; expires: number } | null = null;
async function bskyAuth(): Promise<string | null> {
  const id = process.env.BSKY_HANDLE, pw = process.env.BSKY_APP_PASSWORD;
  if (!id || !pw) return null;
  if (bskySession && bskySession.expires > Date.now()) return bskySession.jwt;
  const d = await getJSON('https://bsky.social/xrpc/com.atproto.server.createSession', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: id, password: pw }),
  });
  bskySession = { jwt: d.accessJwt, expires: Date.now() + 60 * 60_000 };
  return bskySession.jwt;
}

interface BskyPost { uri: string; author: { handle: string }; record: { text?: string }; likeCount?: number; repostCount?: number; replyCount?: number }

async function bluesky(topic: string): Promise<BuzzSignal | null> {
  const q = `q=${encodeURIComponent(phrase(topic))}&since=${weekAgo().toISOString()}&limit=100&sort=top`;
  const jwt = await bskyAuth().catch(() => null);
  const d = jwt
    ? await getJSON(`https://bsky.social/xrpc/app.bsky.feed.searchPosts?${q}`, { headers: { Authorization: `Bearer ${jwt}` } })
    : await getJSON(`https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts?${q}`);
  const posts: BskyPost[] = (d?.posts || []).filter((p: BskyPost) => mentions(p.record?.text || '', topic));
  if (posts.length < 3) return null;
  const n = posts.length;
  const engagement = posts.reduce((a, p) => a + (p.likeCount || 0) + (p.repostCount || 0) + (p.replyCount || 0), 0);
  const top = [...posts].sort((a, b) => (b.likeCount || 0) - (a.likeCount || 0))[0];
  const text = (top.record.text || '').replace(/\s+/g, ' ').trim();
  return {
    kind: 'bluesky',
    count: n,
    title: text.length > 110 ? text.slice(0, 107) + '...' : text,
    url: `https://bsky.app/profile/${top.author.handle}/post/${top.uri.split('/').pop()}`,
    stat: `${n >= 100 ? '100+' : n} posts, ${compact(engagement)} likes and reposts this week`,
    meta: `Bluesky, top post by @${top.author.handle}`,
    lift: n >= 60 || engagement >= 5_000 ? 1.12 : n >= 20 ? 1.07 : 1.03,
  };
}

// ── Google Trends: today's trending searches in major markets ────────────────

const MARKETS: Record<string, string> = { US: 'US', GB: 'UK', IN: 'India', CA: 'Canada', AU: 'Australia', PK: 'Pakistan', NG: 'Nigeria', PH: 'Philippines' };
interface Trending { title: string; traffic: string; related: string; market: string }
let trendingCache: { at: number; list: Promise<Trending[]> } | null = null;

function trendingNow(): Promise<Trending[]> {
  if (trendingCache && Date.now() - trendingCache.at < 30 * 60_000) return trendingCache.list;
  const list = Promise.all(Object.entries(MARKETS).map(async ([geo, market]) => {
    const res = await fetch(`https://trends.google.com/trending/rss?geo=${geo}`, { headers: UA, signal: AbortSignal.timeout(6_000) });
    if (!res.ok) return [];
    const xml = await res.text();
    return (xml.match(/<item>[\s\S]*?<\/item>/g) || []).map(b => {
      const pick = (tag: string) => [...b.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => m[1].replace(/<!\[CDATA\[|\]\]>/g, '').trim());
      return { title: pick('title')[0] || '', traffic: pick('ht:approx_traffic')[0] || '', related: pick('ht:news_item_title').join(' '), market };
    });
  }).map(p => p.catch(() => [] as Trending[]))).then(all => all.flat());
  trendingCache = { at: Date.now(), list };
  return list;
}

async function googleTrending(topic: string): Promise<BuzzSignal | null> {
  const hits = (await trendingNow()).filter(t => mentions(`${t.title} ${t.related}`, topic));
  if (!hits.length) return null;
  const where = [...new Set(hits.map(h => h.market))];
  return {
    kind: 'google',
    count: where.length,
    where,
    title: `"${hits[0].title}" is trending on Google`,
    url: `https://trends.google.com/trending?geo=${Object.keys(MARKETS).find(k => MARKETS[k] === where[0]) || 'US'}`,
    stat: `Trending in Google searches today in ${where.slice(0, 3).join(', ')}${where.length > 3 ? ` and ${where.length - 3} more` : ''}`,
    meta: hits[0].traffic ? `${hits[0].traffic} searches in ${hits[0].market}` : 'Google Trends, today',
    lift: Math.min(1.3, 1.15 + 0.05 * (where.length - 1)),
  };
}

// ── Hacker News ──────────────────────────────────────────────────────────────

async function hackerNews(topic: string): Promise<BuzzSignal | null> {
  const since = Math.floor(Date.now() / 1000) - 7 * 86_400;
  const d = await getJSON(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(phrase(topic))}&tags=story&numericFilters=created_at_i>${since}`);
  type Hit = { title?: string; objectID?: string };
  const hits = onTopic(((d?.hits || []) as Hit[]).map(h => ({ title: h.title || '', id: h.objectID || '' })), topic);
  if (hits.length < 3) return null;
  return {
    kind: 'hn',
    count: hits.length,
    title: hits[0].title,
    url: `https://news.ycombinator.com/item?id=${hits[0].id}`,
    stat: `${hits.length} Hacker News stories this week`,
    meta: 'Hacker News, last 7 days',
    lift: hits.length >= 15 ? 1.1 : 1.04,
  };
}

// ── Putting it together ──────────────────────────────────────────────────────

const SOURCES: Record<BuzzKind, (topic: string) => Promise<BuzzSignal | null>> = {
  searches: wikipedia, news, reddit, bluesky, google: googleTrending, hn: hackerNews,
};

/** Every signal we could find for one topic. Never throws; a source that fails is skipped. */
export function topicBuzz(topic: string): Promise<BuzzSignal[]> {
  const key = topic.toLowerCase().trim();
  if (!key) return Promise.resolve([]);
  const hit = memo.get(key);
  if (hit) return hit;

  const p = Promise.all(Object.values(SOURCES).map(f => f(key).catch(() => null)))
    .then(list => list.filter((s): s is BuzzSignal => !!s));
  if (memo.size > 500) memo.delete(memo.keys().next().value as string);
  memo.set(key, p);
  return p;
}

/** Which sources answer from this server right now, for the diagnostics page. */
export async function sourceHealth(topic = 'climate change') {
  const out: Record<string, string> = {};
  await Promise.all(Object.entries(SOURCES).map(async ([k, f]) => {
    const t0 = Date.now();
    try {
      const s = await f(topic);
      out[k] = s ? `ok, ${s.stat} (${Date.now() - t0}ms)` : `reachable, nothing matched (${Date.now() - t0}ms)`;
    } catch (e) {
      out[k] = `failed: ${e instanceof Error ? e.message : e}`;
    }
  }));
  const direct = await redditSearch(topic).catch(() => null);
  out.redditRoute = direct ? `${direct.via}, ${direct.posts.length} posts` : 'Google News fallback (Reddit blocked this server)';
  out.googleTrendsItems = String((await trendingNow()).length);
  return out;
}

// ── Ranking a niche's subjects by how much people are talking about them now ──

export interface Trend {
  topic: string;
  heat: number;        // 0 to 100
  news: number;        // stories in the last 7 days
  reddit: number;      // threads in the last 7 days
  bluesky: number;     // posts in the last 7 days
  readers: number;     // Wikipedia readers in the last 7 days
  rising: number;      // Wikipedia this week vs usual (1 = flat)
  trendingIn: string[];// markets where it's a trending Google search today
  link?: { title: string; url: string; outlet: string };
  /** Example headlines and threads, checked before one is shown */
  candidates?: { title: string; url: string; outlet: string }[];
}

/**
 * Heat, 0 to 100, from volume and momentum:
 *   news stories      up to 25  (100 stories in a week = 25)
 *   Reddit threads    up to 20  (50 threads = 20)
 *   Bluesky posts     up to 15  (100 posts = 15)
 *   Google trending   up to 10  (trending in 3+ markets today = 10)
 *   rising interest   up to 15  (Wikipedia at 4x its usual week = 15)
 *   readers           up to 10  (300k Wikipedia readers in a week = 10)
 *   Hacker News       up to 5
 */
export function heatOf(signals: BuzzSignal[]): number {
  const n = (k: BuzzKind) => signals.find(s => s.kind === k)?.count || 0;
  const wiki = signals.find(s => s.kind === 'searches');
  const h =
    25 * Math.min(1, Math.log10(1 + n('news')) / 2) +
    20 * Math.min(1, Math.log10(1 + n('reddit')) / 1.7) +
    15 * Math.min(1, Math.log10(1 + n('bluesky')) / 2) +
    10 * Math.min(1, n('google') / 3) +
    15 * Math.min(1, Math.max(0, Math.log2(wiki?.ratio || 1)) / 2) +
    10 * Math.min(1, Math.log10(1 + (wiki?.count || 0)) / 5.5) +
    5 * Math.min(1, n('hn') / 15);
  return Math.round(h);
}

/**
 * A loose lowercase phrase ("large cash prizes", "driving luxury cars") isn't a subject people
 * talk about. Names, acronyms and numbers pass; plain phrases need a matching Wikipedia article.
 */
function concrete(topic: string, signals: BuzzSignal[]): boolean {
  if (/[A-Z]|\d/.test(topic) || coreWords(topic).length < 2) return true;
  const wiki = signals.find(s => s.kind === 'searches');
  return !!wiki && (!!wiki.wikiExact || mentions(wiki.wikiTitle || '', topic));
}

/** Measures every candidate subject and returns them hottest first. */
export async function rankTopics(topics: string[]): Promise<Trend[]> {
  // "Rubik cube" and "Rubik's Cube" are the same subject: compare letters and digits only, ignoring a possessive 's
  const key = (t: string) => t.toLowerCase().replace(/'s\b/g, '').replace(/[^\p{L}\p{N}]/gu, '');
  const unique = [...new Map(topics.filter(t => t.trim()).map(t => [key(t), t.trim()])).values()].slice(0, 14);
  const measured = await Promise.all(unique.map(async topic => {
    const s = await topicBuzz(topic).catch(() => []);
    if (!concrete(topic, s)) return null;
    const get = (k: BuzzKind) => s.find(x => x.kind === k);
    // The trend links to live coverage of the subject rather than one article that might only share a word with it
    const lead = { title: `This week's coverage of ${topic}`, url: `https://news.google.com/search?q=${encodeURIComponent(phrase(topic))}%20when%3A7d`, outlet: 'Google News' };
    return {
      topic,
      heat: heatOf(s),
      news: get('news')?.count || 0,
      reddit: get('reddit')?.count || 0,
      bluesky: get('bluesky')?.count || 0,
      readers: get('searches')?.count || 0,
      rising: Math.round((get('searches')?.ratio || 1) * 10) / 10,
      trendingIn: get('google')?.where || [],
      link: lead,
      candidates: [...(get('news')?.items || []), ...(get('reddit')?.items || [])].slice(0, 5).map(i => ({ title: i.title, url: i.url, outlet: i.outlet })),
    } as Trend;
  }));
  return measured.filter((t): t is Trend => !!t && t.heat > 0).sort((a, b) => b.heat - a.heat);
}