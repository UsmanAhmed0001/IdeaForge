// Viral potential and predicted views.
//
// An estimate from evidence, never a guarantee. The formula:
//
//   predicted views = typical × lift
//
//   typical = median views of this channel's recent long-form uploads
//   lift    = geometric mean of the evidence lifts behind the idea, × 1.15 with a news hook
//
// Evidence lifts:
//   own hit   = √(that upload's views ÷ typical), max 3       (proven with this audience; follow-ups rarely match the original)
//   breakout  = √(breakout's views-per-subscriber ÷ this channel's views-per-subscriber), max 3
//               (another channel's result, so it's damped by the square root and capped)
// Evidence shared by k ideas only counts 1/k of its extra lift for each, so one lucky
// video can't make every idea look like a hit.
//
//   range = typical × max(0.5, 0.6 × lift)  to  typical × 1.6 × lift
//   score = 30 + 26 × log₂(lift), capped at 95   (lift 1 → 30, 2 → 56, 3 → 71, 5 → 90)

import type { Source, Video, ViralScore } from './types';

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
  sources: string[];          // ids the idea cites
  ownMultiple: number | null; // own hit it builds on, as a multiple of typical
  ownShare: number;           // how many ideas cite that same own hit
}

export function predict(
  e: IdeaEvidence,
  all: Source[],
  usage: Map<string, number>,
  typical: number,
  subscribers: number,
): ViralScore {
  const used = e.sources.map(id => all.find(s => s.id === id)).filter((s): s is Source => !!s);
  const breakouts = used.filter(s => s.kind === 'youtube' && (s.multiple ?? 0) > 0);
  const hook = used.some(s => s.kind === 'news' || s.kind === 'reddit');

  // This channel's own views-per-subscriber, the yardstick for other channels' breakouts
  const ownRatio = Math.max(typical / Math.max(subscribers, 10_000), 0.02);

  const lifts: number[] = [];
  const reasons: string[] = [];

  if (e.ownMultiple && e.ownMultiple > 1) {
    const raw = Math.min(3, Math.sqrt(e.ownMultiple)); // follow-ups rarely match the original hit
    lifts.push(1 + (raw - 1) / Math.max(1, e.ownShare));
    reasons.push(`builds on your upload that got ${x(e.ownMultiple)}× your usual views`);
  }

  for (const b of breakouts) {
    const raw = Math.min(3, Math.max(1, Math.sqrt(b.multiple! / ownRatio)));
    const share = usage.get(b.id) || 1;
    const fresh = ageDays(b.date) <= 14 ? 1 : 0.85; // older trends may have cooled
    lifts.push(1 + ((raw - 1) * fresh) / share);
  }
  if (breakouts.length) {
    const m = median(breakouts.map(b => b.multiple!));
    reasons.push(breakouts.length === 1
      ? `borrows the pattern of a breakout that got ${x(m)}× its channel's subscribers`
      : `borrows a pattern shared by ${breakouts.length} breakouts averaging ${x(m)}× their channel's subscribers`);
  }

  let lift = lifts.length ? Math.exp(lifts.reduce((a, l) => a + Math.log(l), 0) / lifts.length) : 1;
  if (hook) {
    lift *= 1.15;
    reasons.push('has a news hook this week');
  }
  lift = Math.min(5, lift);

  const score = Math.round(Math.min(95, Math.max(5, 30 + 26 * Math.log2(lift))));
  const label: ViralScore['label'] = score >= 70 ? 'High' : score >= 45 ? 'Medium' : 'Low';

  const evidence = reasons.length
    ? reasons.join(', ').replace(/^./, c => c.toUpperCase()) + '.'
    : 'No breakout or past hit backs this angle, so expect about your usual views.';

  return {
    score,
    label,
    evidence,
    predicted: typical
      ? {
          typical: Math.round(typical),
          lift: Math.round(lift * 10) / 10,
          low: Math.round(typical * Math.max(0.5, 0.6 * lift)),
          high: Math.round(typical * 1.6 * lift),
        }
      : undefined,
  };
}

export const formatViews = compact;