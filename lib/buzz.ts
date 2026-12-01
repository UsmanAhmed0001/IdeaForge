// What people are paying attention to right now, per idea topic.
// Free, public sources only:
//   Wikipedia  – how many people read about the topic this week vs the three weeks before
//   News       – how many stories mention it in the last 7 days (Google News)
//   Reddit     – how many threads discuss it in the last 7 days (Google News, site:reddit.com)
//   Hacker News – stories in the last 7 days (mostly matters for tech channels)
// TikTok, Instagram, X and Facebook have no free public search, so they aren't read directly;
// Wikipedia and news pick up topics that blow up there within days.

import { googleNews } from './rss';

export interface BuzzSignal {
  kind: 'searches' | 'news' | 'reddit' | 'hn';
  title: string;   // what the card shows as the headline
  url: string;
  stat: string;    // the number that matters, in plain words
  meta: string;    // where it came from
  lift: number;    // how much it raises the prediction (1 = no change)
}

const UA = { 'User-Agent': 'IdeaForge/2.0 (https://idea-forge-liart.vercel.app)' };
const compact = (n: number) => new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const memo = new Map<string, Promise<BuzzSignal[]>>();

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
  const items = await googleNews(`"${topic}" when:7d`, 100);
  if (items.length < 2) return null;
  const n = items.length;
  return {
    kind: 'news',
    title: items[0].title,
    url: items[0].url,
    stat: `${n >= 100 ? '100+' : n} news stories this week`,
    meta: `Latest: ${items[0].outlet}`,
    lift: n >= 30 ? 1.2 : n >= 10 ? 1.12 : n >= 4 ? 1.06 : 1.02,
  };
}

async function reddit(topic: string): Promise<BuzzSignal | null> {
  const items = await googleNews(`${topic} site:reddit.com when:7d`, 50);
  if (items.length < 2) return null;
  const n = items.length;
  return {
    kind: 'reddit',
    title: items[0].title,
    url: items[0].url,
    stat: `${n >= 50 ? '50+' : n} Reddit threads this week`,
    meta: 'Reddit, last 7 days',
    lift: n >= 10 ? 1.15 : n >= 4 ? 1.08 : 1.03,
  };
}

async function hackerNews(topic: string): Promise<BuzzSignal | null> {
  const since = Math.floor(Date.now() / 1000) - 7 * 86_400;
  const d = await getJSON(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(topic)}&tags=story&numericFilters=created_at_i>${since}`);
  const n: number = d?.nbHits || 0;
  if (n < 3) return null;
  const top = d.hits?.[0];
  return {
    kind: 'hn',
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
