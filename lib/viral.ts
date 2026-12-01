// Viral potential and predicted views.
//
// An estimate from evidence, never a guarantee. The formula:
//
//   predicted views = typical × lift
//
//   typical = median views of this channel's recent long-form uploads
//   lift    = proof × demand
//   proof   = geometric mean of the evidence lifts behind the idea (own hits, breakouts)
//   demand  = this week's buzz (Wikipedia readers, news, Reddit, Hacker News), at least 1 + 0.8 × heat/100,
//             × 1.25 / 1.12 / 1.05 for the niche's #1 / #2 / #3 subject this week, max 2
//
// Evidence lifts:
//   own hit   = √(that upload's views ÷ typical), max 3       (proven with this audience; follow-ups rarely match the original)
//   breakout  = 1 + 0.45 × log₂(breakout's views ÷ its subscribers), max 3
//               (2× → 1.45, 4× → 1.9, 8× → 2.35, 16× → 2.8; another channel's result, so it's damped)
// Evidence shared by k ideas only counts 1/k of its extra lift for each, so one lucky
// video can't make every idea look like a hit.
//
//   range = typical × max(0.5, 0.6 × lift)  to  typical × 1.6 × lift
//   score = 30 + 26 × log₂(lift), capped at 95   (lift 1 → 30, 2 → 56, 3 → 71, 5 → 90)

import type { Basis, Source, Video, ViralScore } from './types';
import { heatOf, type BuzzSignal } from './buzz';

const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const isShort = (v: Video) => (v.seconds > 0 && v.seconds <= 180) || /#shorts?\b/i.test(v.title);
const ageDays = (iso?: string) => (iso ? (Date.now() - new Date(iso).getTime()) / 86_400_000 : 99);
const x = (n: number) => (n >= 10 ? Math.round(n).toString() : n.toFixed(1).replace(/\.0$/, ''));
const compact = (n: number) => new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

/** Recent long-form uploads, which is what a new long-form idea is measured against. */
function longForm(videos: Video[]) {
  const lf = videos.filter(v => !isShort(v) && v.views > 0);
  return lf.length >= 3 ? lf : videos.filter(v => v.views > 0);
}

/** Median views of the channel's recent long-form uploads. */
export function typicalViews(videos: Video[]): number {
  return median(longForm(videos).map(v => v.views));
}

/** Uploads that did at least 1.8× the channel's typical views, best first. */
export function ownBreakouts(videos: Video[]): { video: Video; multiple: number }[] {
  const typical = typicalViews(videos);
  if (!typical) return [];
  return longForm(videos)
    .map(video => ({ video, multiple: video.views / typical }))
    .filter(o => o.multiple >= 1.8)
    .sort((a, b) => b.multiple - a.multiple);
}

export interface IdeaEvidence {
  sources: string[];                                   // ids the idea cites
  ownHit: { video: Video; multiple: number } | null;  // the creator's own upload it builds on
  ownShare: number;                                    // how many ideas cite that same own hit
}

const ago = (iso?: string) => {
  const d = Math.round(ageDays(iso));
  return !iso ? '' : d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
};

export function predict(
  e: IdeaEvidence,
  all: Source[],
  usage: Map<string, number>,
  typical: number,
  buzz: BuzzSignal[] = [],
  rank = 0,        // where this idea's subject sits in this week's niche ranking (1 = hottest, 0 = not ranked)
  ranked = 0,
): ViralScore {
  const used = e.sources.map(id => all.find(s => s.id === id)).filter((s): s is Source => !!s);
  const breakouts = used.filter(s => s.kind === 'youtube' && (s.multiple ?? 0) > 0);
  const cited = used.filter(s => s.kind === 'news' || s.kind === 'reddit');

  const lifts: number[] = [];
  const reasons: string[] = [];
  const basis: Basis[] = [];

  // ── 1. Proof that this kind of video works (own hits and breakouts) ──
  if (e.ownHit && e.ownHit.multiple > 1) {
    const { video, multiple } = e.ownHit;
    const raw = Math.min(3, Math.sqrt(multiple)); // follow-ups rarely match the original hit
    lifts.push(1 + (raw - 1) / Math.max(1, e.ownShare));
    reasons.push(`builds on your upload that got ${x(multiple)}× your usual views`);
    basis.push({
      kind: 'own',
      title: video.title,
      url: `https://www.youtube.com/watch?v=${video.id}`,
      thumbnail: video.thumbnail,
      stat: `${compact(video.views)} views, ${x(multiple)}× your usual`,
      meta: `Your video${video.publishedAt ? `, ${ago(video.publishedAt)}` : ''}`,
    });
  }

  for (const b of breakouts) {
    const raw = Math.min(3, 1 + 0.45 * Math.log2(Math.max(1, b.multiple!)));
    const share = usage.get(b.id) || 1;
    const fresh = ageDays(b.date) <= 14 ? 1 : 0.85; // older trends may have cooled
    lifts.push(1 + ((raw - 1) * fresh) / share);
    basis.push({
      kind: 'breakout',
      title: b.title,
      url: b.url,
      thumbnail: b.thumbnail,
      stat: `${compact(b.views || 0)} views on a ${compact(b.subs || 0)}-subscriber channel, ${x(b.multiple!)}× its size`,
      meta: [b.outlet, ago(b.date)].filter(Boolean).join(', '),
    });
  }
  if (breakouts.length) {
    const m = median(breakouts.map(b => b.multiple!));
    reasons.push(breakouts.length === 1
      ? `borrows the pattern of a breakout that got ${x(m)}× its channel's subscribers`
      : `borrows a pattern shared by ${breakouts.length} breakouts averaging ${x(m)}× their channel's subscribers`);
  }

  const proof = lifts.length ? Math.exp(lifts.reduce((a, l) => a + Math.log(l), 0) / lifts.length) : 1;

  // ── 2. Demand right now: what people are reading and talking about this week ──
  let demand = buzz.reduce((a, b) => a * b.lift, 1);
  for (const b of buzz) basis.push({ kind: b.kind, label: b.label, title: b.title, url: b.url, stat: b.stat, meta: b.meta });
  // Stories the idea was written from, when the buzz check didn't already cover them
  for (const s of cited) {
    if (buzz.some(b => b.kind === s.kind)) continue;
    demand *= 1.06;
    basis.push({
      kind: s.kind as 'news' | 'reddit',
      title: s.title,
      url: s.url,
      stat: s.kind === 'reddit' && s.comments ? `${s.comments.toLocaleString('en-GB')} comments` : 'In the news this week',
      meta: [s.kind === 'reddit' ? (s.subreddit ? `r/${s.subreddit}` : 'Reddit') : s.outlet, ago(s.date)].filter(Boolean).join(', '),
    });
  }
  // How hot the subject is overall (0 to 100) sets a floor: heat 50 → at least 1.4×
  demand = Math.max(demand, 1 + 0.8 * heatOf(buzz) / 100);
  // Being one of the most talked-about subjects in the niche this week is the core of "viral"
  if (rank >= 1 && rank <= 3 && ranked >= 3) demand *= [1.25, 1.12, 1.05][rank - 1];
  demand = Math.min(2, demand);
  if (demand > 1.01) reasons.push('people are reading and talking about this topic this week');

  const lift = Math.min(5, proof * demand);
  const score = Math.round(Math.min(95, Math.max(5, 30 + 26 * Math.log2(lift))));
  const label: ViralScore['label'] = score >= 70 ? 'High' : score >= 45 ? 'Medium' : 'Low';
  const expected = typical * lift;

  // ── 3. Lead with the strongest piece of evidence ──
  const searches = buzz.find(b => b.kind === 'searches' && b.lift > 1.1);
  const talk = buzz.filter(b => b.kind === 'news' || b.kind === 'reddit' || b.kind === 'bluesky')
    .map(b => b.kind === 'news' ? `${b.count >= 100 ? '100+' : b.count} news stories` : b.kind === 'reddit' ? `${b.count >= 100 ? '100+' : b.count} Reddit threads` : `${b.count >= 100 ? '100+' : b.count} Bluesky posts`);
  const googleHit = buzz.find(b => b.kind === 'google');
  const where = rank >= 1 && rank <= 3 && ranked >= 3
    ? `The #${rank} most talked-about subject in your niche this week${talk.length ? ` (${talk.join(', ')})` : ''}.`
    : '';
  const lead = where || (
    breakouts.length && proof >= 1.4 ? 'Videos built like this are beating their channels\' size right now.'
    : e.ownHit && proof >= 1.4 ? 'A follow-up to something your audience already loved.'
    : googleHit ? `${googleHit.stat}.`
    : searches ? `Interest is climbing: ${searches.stat.replace(' readers', ' people read about it')}.`
    : talk.length ? `People are talking about this: ${talk.join(' and ')} this week.`
    : basis.length ? 'There\'s some evidence behind this one.'
    : 'A fresh angle with no track record yet, so it could surprise you.');
  const expect = lift >= 1.15
    ? `Expect around ${compact(expected)} views, ${x(lift)}× your usual.`
    : `Expect around your usual ${compact(typical)} views.`;
  const headline = `${lead} ${expect}`;

  const evidence = reasons.length
    ? reasons.join(', ').replace(/^./, c => c.toUpperCase()) + '.'
    : 'No breakout, past hit or buzz backs this angle yet, so expect about your usual views.';

  return {
    score,
    label,
    headline,
    evidence,
    basis: basis.slice(0, 6),
    predicted: typical
      ? {
          expected: Math.round(expected),
          typical: Math.round(typical),
          lift: Math.round(lift * 10) / 10,
          low: Math.round(typical * Math.max(0.5, 0.6 * lift)),
          high: Math.round(typical * 1.6 * lift),
        }
      : undefined,
  };
}

export const formatViews = compact;