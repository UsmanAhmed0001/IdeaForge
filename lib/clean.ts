// Post-processing for model output. Removes the habits that make text read
// as machine-written, and any citation markers that leaked into prose.

const LEADING_EMOJI = /^[\p{Extended_Pictographic}️‍\s]+/u;
const CITATION = /\s*\[?\b(?:NEWS|REDDIT|N|R)\s?\d\b\]?:?/g;

export function tidy(text: string): string {
  if (!text) return '';
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')        // markdown bold
    .replace(/\s+[—–]\s+/g, ', ')            // spaced em/en dash → comma
    .replace(/[—–]/g, ', ')                  // unspaced em/en dash → comma
    .replace(/,\s*,/g, ',')
    .replace(CITATION, '')                   // stray [NEWS 1] / R2 markers
    .split('\n')
    .map(line => line.replace(LEADING_EMOJI, '').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/ {2,}/g, ' ')
    .trim();
}

export function tidyHashtags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const tag = '#' + t.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
    const key = tag.toLowerCase();
    if (tag.length > 2 && !seen.has(key)) { seen.add(key); out.push(tag); }
  }
  return out.slice(0, 10);
}

/** Keep only source ids that actually exist. */
export function validSources(ids: string[], known: Set<string>): string[] {
  return [...new Set(ids.map(s => s.toUpperCase().replace(/[^NRY0-9]/g, '')))].filter(id => known.has(id)).slice(0, 3);
}

// ── Personal claims ──────────────────────────────────────────────────────────
// The writer doesn't know the creator's life. A sentence where the creator describes something that
// happened to them ("I sold my favourite camera", "My first videos were terrible") is marked so they
// check it before posting, instead of publishing a story that may not be true.

const PERSONAL = new RegExp([
  String.raw`\b(I|I've|I'd|I had|we)\s+(finally\s+|actually\s+|once\s+|just\s+)?(sold|quit|left|lost|gained|made|earned|bought|tried|tested|spent|saved|built|started|moved|switched|stopped|launched|failed|learned|learnt|realised|realized|discovered|decided|grew|wasted|turned down|said no|went|took|used to|had to|got)\b`,
  String.raw`\bmy (first|last|old|biggest|worst|best)\b`,
  String.raw`\b(saved|cost|made|earned|lost) me\b`,
  String.raw`\bwhen I (was|first|started|got|had)\b`,
].join('|'), 'i');

const TAG = '[If true for you] ';

/** Marks each sentence that states a personal experience as something to check. */
export function flagPersonal(text: string): string {
  if (!text || !PERSONAL.test(text)) return text;
  return text
    .split('\n')
    .map(line => line
      .split(/(?<=[.!?])\s+/)
      .map(s => (PERSONAL.test(s) && !s.includes(TAG.trim()) && !/^\[/.test(s) ? TAG + s : s))
      .join(' '))
    .join('\n');
}

// Titles can't carry a tag, so a title that states something about the creator's life or past
// ("Why I Switched Back to WordPress", "Responding to comments on my degree video") is flagged in the UI.
const PERSONAL_TITLE = new RegExp([
  PERSONAL.source,
  String.raw`\b(I|I've|we)\s+(switched|went|moved|came|got)\s+back\b`,
  String.raw`\bwhy I\s+(left|quit|stopped|switched|moved|sold|gave up|turned down|changed)\b`,
  String.raw`\b(responding|replying|reacting) to (comments|your comments|my)\b`,
  String.raw`\bmy\s+[\w\s-]{0,30}\b(video|series|episode|course|book|degree|job|career|business|company)\b`,
].join('|'), 'i');

export const personalTitle = (title: string) => PERSONAL_TITLE.test(title);

// ── Factual claims in titles ─────────────────────────────────────────────────
// "Why Most Experts Now Believe Aliens Exist", "The Golden Ratio Was Wrong", "Synthetic Diamonds Have
// Halved the Price of Gems": statements of fact a creator would need a source for. Questions are fine.

const CLAIM = new RegExp([
  String.raw`\b(most |many |all |top )?(experts?|scientists?|physicists?|doctors?|researchers?|mathematicians?|economists?|studies|science)\s+(now\s+|finally\s+|suddenly\s+|have\s+|are\s+)*(believe|agree|say|think|admit|confirm|prove[ds]?|found|discovered|convinced|using|warn)\b`,
  String.raw`\b(was|were|is|are)\s+(all\s+)?(wrong|a lie|a myth|fake|dead|over|finished|solved|debunked)\b`,
  String.raw`\b(finally\s+)?(solved|cured|proved|proven|debunked|confirmed|disproved)\b`,
  String.raw`\b(halved|doubled|tripled|collapsed|crashed|skyrocketed|exploded|destroyed|killed)\b`,
  String.raw`\b(just|finally)\s+(solved|cracked|broke|beat|changed)\b`,
  String.raw`\bthe (truth|real reason|secret)\b`,
].join('|'), 'i');

/** A title that states something as fact (and isn't phrased as a question). */
export const claimTitle = (title: string) => !/\?\s*$/.test(title.split('|')[0].trim()) && CLAIM.test(title);

// "why" lines that say the idea is trending or in the news need something to back them up
const BUZZ_CLAIM = /\b(trend|trending|search(es|ed)?|in the news|headline|reddit|everyone('s| is) talking|going viral|this week|right now|spik)/i;
export const claimsBuzz = (why: string) => BUZZ_CLAIM.test(why);