'use client';
import { useEffect, useState } from 'react';
import { YouTubeCard, ReelFrame, TikTokFrame, LinkedInPost, FacebookPost, type Who } from './Frames';
import type {
  PlatformId, PlatformIdeas, Source,
  YouTubeIdea, InstagramIdea, TikTokIdea, LinkedInIdea, FacebookIdea, Trend,
} from '@/lib/types';

export const PLATFORMS: { id: PlatformId; name: string }[] = [
  { id: 'youtube', name: 'YouTube' },
  { id: 'instagram', name: 'Instagram' },
  { id: 'tiktok', name: 'TikTok' },
  { id: 'linkedin', name: 'LinkedIn' },
  { id: 'facebook', name: 'Facebook' },
];

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="copy"
      data-done={done}
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1600);
      }}
    >
      {done ? 'Copied' : label}
    </button>
  );
}

function fmtDate(iso?: string) {
  return iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
}

function sourceLine(s: Source) {
  if (s.kind === 'youtube') {
    const c = (n: number) => new Intl.NumberFormat('en-GB', { notation: 'compact' }).format(n);
    return [
      s.outlet,
      s.views ? `${c(s.views)} views` : '',
      s.subs ? `${c(s.subs)} subs` : '',
      fmtDate(s.date),
    ].filter(Boolean).join(', ');
  }
  if (s.kind === 'reddit') {
    const bits = [s.subreddit ? `r/${s.subreddit}` : 'Reddit'];
    if (s.comments) bits.push(`${s.comments.toLocaleString('en-GB')} comments`);
    if (s.date) bits.push(fmtDate(s.date));
    return bits.join(', ');
  }
  return [s.outlet, fmtDate(s.date)].filter(Boolean).join(', ');
}

/** "Why this week" with the sources it was built from, linked. */
function Why({ why, ids, sources }: { why: string; ids: string[]; sources: Source[] }) {
  const used = ids.map(id => sources.find(s => s.id === id)).filter((s): s is Source => !!s);
  return (
    <>
      {why && (
        <div className="why">
          <span className="label">Why this week</span>
          <p><span className="mark">{why}</span></p>
        </div>
      )}
      {used.length > 0 && (
        <div className="based">
          <span>Based on</span>
          {used.map(s => (
            <a key={s.id} href={s.url} target="_blank" rel="noopener noreferrer">
              {s.title} <span style={{ color: 'var(--graphite)' }}>({sourceLine(s)})</span>
            </a>
          ))}
        </div>
      )}
    </>
  );
}

// ── Viral potential ───────────────────────────────────────────────────────────

const compactViews = (n: number) => new Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(n);

function ViralMeter({ v, pattern }: { v: NonNullable<YouTubeIdea['viral']>; pattern: string }) {
  const kindLabel = { own: 'Your hit', breakout: 'Breakout', news: 'News', reddit: 'Reddit', searches: 'Rising interest', hn: 'Hacker News', bluesky: 'Bluesky', google: 'Google Trends' } as const;
  const icon = { news: 'N', reddit: 'R', searches: 'W', hn: 'HN', bluesky: 'B', google: 'G', own: '', breakout: '' } as const;
  const level = { High: 'Breakout potential', Medium: 'Good bet', Low: 'Steady pick' } as const;
  return (
    <div className="viral" data-level={v.label.toLowerCase()}>
      <div className="viral-top">
        <span className="viral-label">{level[v.label]}</span>
        <span className="viral-score">{v.score}<small>/100</small></span>
      </div>
      <div className="viral-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={v.score} aria-label="Viral potential">
        <span style={{ width: `${v.score}%` }} />
      </div>
      <p className="viral-headline">{v.headline}</p>

      {v.predicted && (
        <div className="viral-sum" aria-label="How the prediction is worked out">
          <div><b>{compactViews(v.predicted.typical)}</b><span>your usual views</span></div>
          <i aria-hidden="true">×</i>
          <div><b>{v.predicted.lift}</b><span>lift from the evidence</span></div>
          <i aria-hidden="true">→</i>
          <div className="viral-sum-total"><b>{compactViews(v.predicted.low)}–{compactViews(v.predicted.high)}</b><span>{v.predicted.confidence ? `${v.predicted.confidence.toLowerCase()} confidence, ${v.predicted.signals} independent signal${v.predicted.signals === 1 ? '' : 's'}` : 'likely range'}</span></div>
        </div>
      )}

      {v.basis?.length > 0 && (
        <div className="viral-basis">
          <span className="label">Why we think so</span>
          <ul>
            {v.basis.map((b, i) => (
              <li key={i}>
                <a href={b.url} target="_blank" rel="noopener noreferrer" className="basis" data-kind={b.kind}>
                  {b.thumbnail
                    ? <img src={b.thumbnail} alt="" loading="lazy" />
                    : <span className="basis-icon" aria-hidden="true">{icon[b.kind]}</span>}
                  <span className="basis-text">
                    <span className="basis-kind">{b.label || kindLabel[b.kind]}</span>
                    <strong>{b.stat}</strong>
                    <span className="basis-title">{b.title}</span>
                    <span className="basis-meta">{b.meta}</span>
                  </span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
      {pattern && <p className="viral-pattern"><span className="label">The pattern we borrowed</span>{pattern}</p>}
      <p className="viral-note">A range, not a promise. It's based on how similar videos did in the last 30 days and what people are discussing this week. Confidence rises only when several independent sources agree. Your thumbnail, title and first 30 seconds still decide it.</p>
    </div>
  );
}

// ── One row per idea, per platform ────────────────────────────────────────────

function YouTubeRow({ idea, who, index, sources, channelFormat, presenterUrls, channelId }: {
  idea: YouTubeIdea; who: Who; index: number; sources: Source[]; channelFormat: string; presenterUrls: string[]; channelId: string;
}) {
  const [thumb, setThumb] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle');
  const [error, setError] = useState('');
  const body = { channelId, sig: idea.sig, title: idea.title, thumbnailText: idea.thumbnailText, concept: idea.concept, visual: idea.visual || '', channelFormat, ...(presenterUrls.length ? { presenterUrls } : {}) };

  // Show a thumbnail that was already made for this idea (no generation, no cost)
  useEffect(() => {
    let live = true;
    setThumb(null);
    fetch('/api/thumbnail', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, peek: true }) })
      .then(r => r.json()).then(d => { if (live && d.url) setThumb(d.url); }).catch(() => {});
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idea.title, idea.thumbnailText, presenterUrls.join(' ')]);

  const generate = async () => {
    setState('busy'); setError('');
    try {
      const res = await fetch('/api/thumbnail', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json();
      if (!res.ok || !d.url) throw new Error(d.error || 'Thumbnail failed.');
      setThumb(d.url); setState('idle');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Thumbnail failed.'); setState('error');
    }
  };

  return (
    <article className="idea">
      <div>
        <YouTubeCard who={who} title={idea.title} thumbnailText={idea.thumbnailText} image={thumb || undefined} tint={index} busy={state === 'busy'} />
        {idea.personal && <p className="personal-note">This title says something about your own life or past videos. Only use it if it&apos;s true for you.</p>}
        {idea.claim && !idea.personal && (
          <p className="personal-note">
            This title states something as fact. {idea.sources.length ? 'Check the source below supports it' : 'No source here backs it, so check before posting'}, or turn it into a question.
          </p>
        )}
        <div className="thumb-actions">
          {!thumb && <button className="copy" onClick={generate} disabled={state === 'busy'}>{state === 'busy' ? 'Generating…' : 'Generate thumbnail'}</button>}
          {thumb && <a className="copy" href={thumb} target="_blank" rel="noopener noreferrer" download>Open image</a>}
          {state === 'error' && <p className="thumb-error">{error}</p>}
        </div>
      </div>
      <div className="notes">
        {idea.viral && <ViralMeter v={idea.viral} pattern={idea.pattern} />}
        <div><span className="label">What happens</span><p>{idea.concept}</p></div>
        <Why why={idea.why} ids={idea.sources} sources={sources} />
        <div className="actions">
          <CopyButton text={idea.title} label="Copy title" />
          <CopyButton text={`${idea.title}\n\nThumbnail: ${idea.thumbnailText}\n\n${idea.concept}`} label="Copy all" />
        </div>
      </div>
    </article>
  );
}

function InstagramRow({ idea, who, index, sources }: { idea: InstagramIdea; who: Who; index: number; sources: Source[] }) {
  const tags = idea.hashtags.join(' ');
  return (
    <article className="idea">
      <ReelFrame who={who} coverText={idea.coverText} caption={idea.caption} tint={index + 1} />
      <div className="notes">
        <h3>{idea.hook}</h3>
        <div><span className="label">What to film</span><p>{idea.shot}</p></div>
        <div><span className="label">Caption</span><p style={{ whiteSpace: 'pre-line' }}>{idea.caption}</p></div>
        {tags && <p className="tags">{tags}</p>}
        <Why why={idea.why} ids={idea.sources} sources={sources} />
        <div className="actions">
          <CopyButton text={`${idea.caption}\n\n${tags}`} label="Copy caption" />
        </div>
      </div>
    </article>
  );
}

function TikTokRow({ idea, who, index, sources }: { idea: TikTokIdea; who: Who; index: number; sources: Source[] }) {
  return (
    <article className="idea">
      <TikTokFrame who={who} onScreenText={idea.onScreenText} hook={idea.hook} sound={idea.sound} tint={index + 2} />
      <div className="notes">
        <h3>{idea.hook}</h3>
        <div>
          <span className="label">Cut by cut</span>
          <ol>{idea.beats.map((b, i) => <li key={i}>{b}</li>)}</ol>
        </div>
        {idea.sound && <div><span className="label">Sound</span><p>{idea.sound}</p></div>}
        <Why why={idea.why} ids={idea.sources} sources={sources} />
        <div className="actions">
          <CopyButton text={`${idea.hook}\n\nOn screen: ${idea.onScreenText}\n\n${idea.beats.map((b, i) => `${i + 1}. ${b}`).join('\n')}`} label="Copy script" />
        </div>
      </div>
    </article>
  );
}

function LinkedInRow({ idea, who, sources }: { idea: LinkedInIdea; who: Who; sources: Source[] }) {
  const full = `${idea.opener}\n\n${idea.body}\n\n${idea.question}`;
  return (
    <article className="idea wide">
      <LinkedInPost who={who} opener={idea.opener} body={`${idea.body}\n\n${idea.question}`} />
      <div className="notes">
        <Why why={idea.why} ids={idea.sources} sources={sources} />
        <div className="actions"><CopyButton text={full} label="Copy post" /></div>
      </div>
    </article>
  );
}

function FacebookRow({ idea, who, sources }: { idea: FacebookIdea; who: Who; sources: Source[] }) {
  const full = `${idea.opener}\n\n${idea.body}\n\n${idea.question}`;
  return (
    <article className="idea wide">
      <FacebookPost who={who} opener={idea.opener} body={idea.body} question={idea.question} />
      <div className="notes">
        <Why why={idea.why} ids={idea.sources} sources={sources} />
        <div className="actions"><CopyButton text={full} label="Copy post" /></div>
      </div>
    </article>
  );
}

// ── The desk ──────────────────────────────────────────────────────────────────

export function Desk({
  who, channelId, channelFormat, presenterRefs, trends, platforms, failed, sources, sourcesReady, active, setActive,
}: {
  who: Who;
  channelId: string;
  channelFormat: string;
  /** A few of the channel's recent thumbnails; the person in most of them is the presenter */
  presenterRefs: string[];
  /** This week's most talked-about subjects, hottest first; null while measuring */
  trends: Trend[] | null;
  platforms: Partial<PlatformIdeas>;
  failed: Partial<Record<PlatformId, string>>;
  sources: Source[];
  sourcesReady: boolean;
  active: PlatformId;
  setActive: (p: PlatformId) => void;
}) {
  const list = platforms[active];
  const news = sources.filter(s => s.kind === 'news');
  const threads = sources.filter(s => s.kind === 'reddit');
  const trending = sources.filter(s => s.kind === 'youtube');

  // Opt-in, remembered per channel: put the channel's presenter into generated thumbnails
  const faceKey = `ideaforge:face:${channelId}`;
  const [useFace, setUseFace] = useState(false);
  useEffect(() => {
    try { setUseFace(localStorage.getItem(faceKey) === '1'); } catch { /* storage unavailable */ }
  }, [faceKey]);
  const toggleFace = (on: boolean) => {
    setUseFace(on);
    try { localStorage.setItem(faceKey, on ? '1' : '0'); } catch { /* storage unavailable */ }
  };

  return (
    <section className="desk">
      <div>
        <div className="tabs" role="tablist" aria-label="Platforms">
          {PLATFORMS.map((p, i) => (
            <button
              key={p.id}
              role="tab"
              aria-selected={active === p.id}
              className="tab"
              data-p={p.id}
              onClick={() => setActive(p.id)}
              title={`Shortcut: ${i + 1}`}
            >
              {p.name}
              {platforms[p.id] && <small>{platforms[p.id]!.length}</small>}
            </button>
          ))}
        </div>

        <div className="ideas" role="tabpanel">
          {failed[active] && !list && (
            <p className="failed">The {PLATFORMS.find(p => p.id === active)?.name} drafts didn&apos;t come through ({failed[active]}). Run the channel again to retry.</p>
          )}
          {!failed[active] && !list && <p className="pending">Writing {PLATFORMS.find(p => p.id === active)?.name} drafts</p>}

          {active === 'youtube' && presenterRefs.length > 0 && list && (
            <label className="presenter">
              <input type="checkbox" checked={useFace} onChange={e => toggleFace(e.target.checked)} />
              <span className="presenter-refs" aria-hidden="true">
                {presenterRefs.map(u => <img key={u} src={u} alt="" />)}
              </span>
              <span className="presenter-copy">
                <strong>Put the presenter from my thumbnails in generated ones</strong>
                <span>We find the person who appears across these thumbnails and put them in each new one, so your face stays your brand. This channel has given permission for its presenter to be used.</span>
              </span>
            </label>
          )}
          {active === 'youtube' && (list as YouTubeIdea[] | undefined)?.map((idea, i) =>
            <YouTubeRow key={idea.title} idea={idea} who={who} index={i} sources={sources} channelFormat={channelFormat} presenterUrls={useFace ? presenterRefs : []} channelId={channelId} />)}
          {active === 'instagram' && (list as InstagramIdea[] | undefined)?.map((idea, i) =>
            <InstagramRow key={i} idea={idea} who={who} index={i} sources={sources} />)}
          {active === 'tiktok' && (list as TikTokIdea[] | undefined)?.map((idea, i) =>
            <TikTokRow key={i} idea={idea} who={who} index={i} sources={sources} />)}
          {active === 'linkedin' && (list as LinkedInIdea[] | undefined)?.map((idea, i) =>
            <LinkedInRow key={i} idea={idea} who={who} sources={sources} />)}
          {active === 'facebook' && (list as FacebookIdea[] | undefined)?.map((idea, i) =>
            <FacebookRow key={i} idea={idea} who={who} sources={sources} />)}
        </div>
      </div>

      <aside className="side">
        <h2>Most talked about this week</h2>
        <p className="side-note">Subjects in your niche, ranked by Google trending searches, news, Reddit, Bluesky and Wikipedia readers in the last 7 days.</p>
        {trends === null ? <p className="empty" style={{ marginBottom: 24 }}>Measuring</p> : trends.length ? (
          <ol className="heat">{trends.slice(0, 6).map((t, i) => (
            <li key={t.topic}>
              <a className="src" href={t.link?.url || `https://news.google.com/search?q=${encodeURIComponent(`"${t.topic}" when:7d`)}`} target="_blank" rel="noopener noreferrer">
                <span className="heat-row">
                  <b className="heat-rank">{i + 1}</b>
                  <strong>{t.topic}</strong>
                  <em>{t.heat}</em>
                </span>
                <span className="heat-bar" aria-hidden="true"><i style={{ width: `${t.heat}%` }} /></span>
                <span>{[
                  t.trendingIn?.length && `trending on Google in ${t.trendingIn.slice(0, 2).join(', ')}`,
                  t.news && `${t.news >= 100 ? '100+' : t.news} stories`,
                  t.reddit && `${t.reddit >= 100 ? '100+' : t.reddit} Reddit threads`,
                  t.bluesky && `${t.bluesky >= 100 ? '100+' : t.bluesky} Bluesky posts`,
                  t.readers && `${compactViews(t.readers)} readers${t.rising >= 1.25 ? `, up ${t.rising}×` : ''}`,
                ].filter(Boolean).join(', ')}</span>
                {t.link && <span className="heat-head">e.g. {t.link.title}</span>}
              </a>
            </li>
          ))}</ol>
        ) : <p className="empty" style={{ marginBottom: 24 }}>Couldn&apos;t measure this week&apos;s buzz. Try again shortly.</p>}

        <h2>Breakouts in your niche</h2>
        <p className="side-note">Long-form videos from the last 30 days that got far more views than their channel has subscribers.</p>
        {!sourcesReady ? <p className="empty">Searching</p> : trending.length ? (
          <ol>{trending.map(s => (
            <li key={s.id}>
              <a className="src" href={s.url} target="_blank" rel="noopener noreferrer">
                {s.multiple ? <b className="multiple">{s.multiple >= 10 ? Math.round(s.multiple) : s.multiple}× subs</b> : null}
                {s.title}<span>{sourceLine(s)}</span>
              </a>
            </li>
          ))}</ol>
        ) : <p className="empty" style={{ marginBottom: 24 }}>No breakout videos on these topics in the last 30 days.</p>}

        <h2>In the news this week</h2>
        {!sourcesReady ? <p className="empty">Searching</p> : news.length ? (
          <ol>{news.map(s => (
            <li key={s.id}><a className="src" href={s.url} target="_blank" rel="noopener noreferrer">{s.title}<span>{sourceLine(s)}</span></a></li>
          ))}</ol>
        ) : <p className="empty" style={{ marginBottom: 24 }}>No matching headlines from the last 7 days.</p>}

        <h2>On Reddit this week</h2>
        {!sourcesReady ? <p className="empty">Searching</p> : threads.length ? (
          <ol>{threads.map(s => (
            <li key={s.id}><a className="src" href={s.url} target="_blank" rel="noopener noreferrer">{s.title}<span>{sourceLine(s)}</span></a></li>
          ))}</ol>
        ) : <p className="empty">No matching threads from the last 7 days.</p>}
      </aside>
    </section>
  );
}