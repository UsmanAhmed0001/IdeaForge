// Viral potential: an evidence-based estimate, not a guarantee.
//
// An "outlier" (breakout) is a video that got far more views than its own
// channel's size would predict. If several recent outliers in a niche share a
// pattern, a new video built on that pattern has a better than usual chance
// of breaking out too. The score below rewards:
//   - how hard the borrowed pattern broke out   (median views ÷ subscribers)
//   - how many breakouts back the same pattern  (1 is luck, 3 is a pattern)
//   - how recent they are                       (the trend may still be rising)
//   - a news or Reddit hook this week           (built-in reason to watch now)
//   - whether it's this creator's own best topic (proven with their audience)

import type { Source, Video, ViralScore } from './types';

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const ageDays = (iso?: string) => (iso ? (Date.now() - new Date(iso).getTime()) / 86_400_000 : 99);

const fmtX = (x: number) => (x >= 10 ? Math.round(x).toString() : x.toFixed(1).replace(/\.0$/, ''));

/** Videos on this channel that did at least 1.8× its typical (median) views. */
export function ownBreakouts(videos: Video[]): { video: Video; multiple: number }[] {
  const typical = median(videos.map(v => v.views).filter(v => v > 0));
  if (!typical) return [];
  return videos
    .map(video => ({ video, multiple: video.views / typical }))
    .filter(o => o.multiple >= 1.8)
    .sort((a, b) => b.multiple - a.multiple);
}

export function scoreIdea(cited: string[], sources: Source[], borrowsOwnHit: boolean): ViralScore {
  const used = cited.map(id => sources.find(s => s.id === id)).filter((s): s is Source => !!s);
  const breakouts = used.filter(s => s.kind === 'youtube' && (s.multiple ?? 0) > 0);
  const hook = used.find(s => s.kind === 'news' || s.kind === 'reddit');

  let score = 0;
  const reasons: string[] = [];

  if (breakouts.length) {
    const m = median(breakouts.map(b => b.multiple!));
    score += Math.max(8, Math.min(50, 25 * Math.log10(m) + 12));
    score += Math.min(20, 8 * breakouts.length);
    const newest = Math.min(...breakouts.map(b => ageDays(b.date)));
    score += newest <= 7 ? 15 : newest <= 14 ? 10 : 5;
    reasons.push(
      breakouts.length === 1
        ? `Modeled on a video that got ${fmtX(m)}× its channel's subscribers in views`
        : `Modeled on ${breakouts.length} breakouts averaging ${fmtX(m)}× their channel's subscribers`,
    );
  } else {
    score += 18;
  }

  if (borrowsOwnHit) {
    score += 25; // proven with this exact audience
    reasons.push('builds on one of your own best performers');
  }
  if (hook) {
    score += 10;
    reasons.push('has a news hook this week');
  }

  score = Math.round(Math.min(95, score)); // never 100: nothing is certain
  const label: ViralScore['label'] = score >= 70 ? 'High' : score >= 45 ? 'Medium' : 'Low';
  const evidence = reasons.length
    ? reasons.join(', ').replace(/^./, c => c.toUpperCase()) + '.'
    : 'No breakout videos back this pattern yet. It fits your channel, but it is an untested angle.';

  return { score, label, evidence };
}
