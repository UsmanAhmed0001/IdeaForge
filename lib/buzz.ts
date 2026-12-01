// What people are paying attention to right now, per idea topic.
// Free, public sources only:
//   Wikipedia  – how many people read about the topic this week vs the three weeks before
//   News       – how many stories mention it in the last 7 days (Google News)
//   Reddit     – how many threads discuss it in the last 7 days (Google News, site:reddit.com)
//   Hacker News – stories in the last 7 days (mostly matters for tech channels)
// TikTok, Instagram, X and Facebook have no free public search, so they aren't read directly;
// Wikipedia and news pick up topics that blow up there within days.

import { googleNews, type RssItem } from './rss';

// Words that describe a topic without being the topic, so they don't count as a match
const GENERIC = new Set(('persistent severe chronic sudden early late common rare best worst home natural quick fast easy tips remedies remedy relief ' +
  'benefits signs symptoms causes cause treatment cure risk risks facts myths guide test tests diet foods food challenge survival day days week ' +
  'how what why when with without your from that this they them their about after before during into over under more most less than very').split(' '));

/** The words a title must mention to be about this topic (first 6 letters, so plurals match). */
function coreWords(topic: string): string[] {
  return [...new Set(topic.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 2 && !GENERIC.has(w)).map(w => w.slice(0, 6)))];
}

/** Keeps only items whose title is really about the topic. */
function onTopic(items: RssItem[], topic: string): RssItem[] {
  const core = coreWords(topic);
  if (!core.length) return items;
  const need = core.length >= 3 ? core.length - 1 : core.length;
  return items.filter(i => {
    const t = i.title.toLowerCase();
    return core.filter(w => t.includes(w)).length >= need;
  });
}

export interface BuzzSignal {
  kind: 'searches' | 'news' | 'reddit' | 'hn';
  label?: string;  // tag on the card, when the default doesn't fit
  items?: RssItem[]; // the matching stories or threads, best first
  title: string;   // what the card shows as the headline
  url: string;
  stat: string;    // the number that matters, in plain words
  meta: string;    // where it came from
  lift: number;    // how much it raises the prediction (1 = no change)
  count: number;   // stories, threads, or weekly readers
  ratio?: number;  // Wikipedia: this week vs usual
}

const UA = { 'User-Agent': 'IdeaForge/2.0 (https://idea-forge-liart.vercel.app)' };
const compact = (n: number) => new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const memo = new Map<string, Promise<BuzzSignal[]>>();
export { coreWords };

async function getJSON(url: string) {
  const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(6_000) });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** Wikipedia readers this week, and how that compares with the three weeks before. */
async function wikipedia(topic: string): Promise<BuzzSignal | null> {
  const s = await getJSON(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&srlimit=1&format=json&origin=*`);
  const title: string | undefined = s?.query?.search?.[0]?.title;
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
    label: rising ? 'Rising interest' : 'Ongoing interest',
    title: `People reading about "${title}"`,
    url: `https://en.wikipedia.org/wiki/${article}`,
    stat: rising
      ? `${compact(week)} readers this week, up ${ratio.toFixed(1)}× on usual`
      : `${compact(week)} readers this week, steady interest`,
    meta: 'Wikipedia, last 7 days',
    // Rising interest is the strong signal; a big steady audience is a small one
    lift: rising
      ? Math.min(1.6, 1 + 0.35 * Math.log2(ratio))
      : week >= 50_000 ? 1.05 : 1,
  };
}

async function news(topic: string): Promise<BuzzSignal | null> {
  const items = onTopic(await googleNews(`${topic} when:7d`, 100), topic);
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

async function reddit(topic: string): Promise<BuzzSignal | null> {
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

async function hackerNews(topic: string): Promise<BuzzSignal | null> {
  const since = Math.floor(Date.now() / 1000) - 7 * 86_400;
  const d = await getJSON(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(topic)}&tags=story&numericFilters=created_at_i>${since}`);
  // Algolia matches loosely (any word, anywhere in the text), so keep only stories whose title is about the topic
  type Hit = { title?: string; objectID?: string };
  const hits = onTopic(((d?.hits || []) as Hit[]).map(h => ({ title: h.title || '', url: h.objectID || '', outlet: 'Hacker News' })), topic);
  const n = hits.length;
  if (n < 3) return null;
  const top = { title: hits[0].title, objectID: hits[0].url };
  return {
    kind: 'hn',
    count: n,
    title: top?.title || topic,
    url: top?.objectID ? `https://news.ycombinator.com/item?id=${top.objectID}` : 'https://news.ycombinator.com',
    stat: `${n} Hacker News stories this week`,
    meta: 'Hacker News, last 7 days',
    lift: n >= 15 ? 1.1 : 1.04,
  };
}

/** Every signal we could find for one topic. Never throws; a source that fails is skipped. */
export function topicBuzz(topic: string): Promise<BuzzSignal[]> {
  const key = topic.toLowerCase().trim();
  if (!key) return Promise.resolve([]);
  const hit = memo.get(key);
  if (hit) return hit;

  const p = Promise.all([wikipedia(key), news(key), reddit(key), hackerNews(key)].map(x => x.catch(() => null)))
    .then(list => list.filter((s): s is BuzzSignal => !!s));
  if (memo.size > 500) memo.delete(memo.keys().next().value as string);
  memo.set(key, p);
  return p;
}

// ── Ranking a niche's topics by how much people are talking about them now ──

export interface Trend {
  topic: string;
  heat: number;        // 0 to 100
  news: number;        // stories in the last 7 days
  reddit: number;      // threads in the last 7 days
  readers: number;     // Wikipedia readers in the last 7 days
  rising: number;      // Wikipedia this week vs usual (1 = flat)
  link?: { title: string; url: string; outlet: string };
}

/**
 * Heat, 0 to 100, from volume and momentum:
 *   news stories    up to 30  (100 stories in a week = 30)
 *   Reddit threads  up to 30  (50 threads = 30)
 *   readers         up to 15  (300k Wikipedia readers in a week = 15)
 *   rising interest up to 20  (4x the usual week = 20)
 *   Hacker News     up to 5
 */
export function heatOf(signals: BuzzSignal[]): number {
  const get = (k: BuzzSignal['kind']) => signals.find(s => s.kind === k);
  const news = get('news')?.count || 0, reddit = get('reddit')?.count || 0, hn = get('hn')?.count || 0;
  const wiki = get('searches');
  const h =
    30 * Math.min(1, Math.log10(1 + news) / 2) +
    30 * Math.min(1, Math.log10(1 + reddit) / 1.7) +
    15 * Math.min(1, Math.log10(1 + (wiki?.count || 0)) / 5.5) +
    20 * Math.min(1, Math.max(0, Math.log2(wiki?.ratio || 1)) / 2) +
    5 * Math.min(1, hn / 15);
  return Math.round(h);
}

/** Measures every candidate topic and returns them hottest first. */
export async function rankTopics(topics: string[]): Promise<Trend[]> {
  const unique = [...new Map(topics.map(t => [t.toLowerCase().trim(), t.trim()])).values()].filter(Boolean).slice(0, 14);
  const measured = await Promise.all(unique.map(async topic => {
    const s = await topicBuzz(topic).catch(() => []);
    const get = (k: BuzzSignal['kind']) => s.find(x => x.kind === k);
    const lead = get('reddit')?.items?.[0] || get('news')?.items?.[0];
    return {
      topic,
      heat: heatOf(s),
      news: get('news')?.count || 0,
      reddit: get('reddit')?.count || 0,
      readers: get('searches')?.count || 0,
      rising: Math.round((get('searches')?.ratio || 1) * 10) / 10,
      ...(lead ? { link: { title: lead.title, url: lead.url, outlet: lead.outlet } } : {}),
    } satisfies Trend;
  }));
  return measured.filter(t => t.heat > 0).sort((a, b) => b.heat - a.heat);
}