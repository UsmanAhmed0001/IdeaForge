import type { Trend } from './buzz';
export type { Trend };
// Shared between the API route and the client.

export type PlatformId = 'youtube' | 'instagram' | 'tiktok' | 'linkedin' | 'facebook';

export const PLATFORM_IDS: PlatformId[] = ['youtube', 'instagram', 'tiktok', 'linkedin', 'facebook'];

export interface Channel {
  id: string;
  name: string;
  handle: string;
  description: string;
  avatar: string;
  subscribers: number;
}

export interface Video {
  /** Length in seconds (0 if unknown). Videos of 3 minutes or less are treated as Shorts. */
  seconds: number;
  id: string;
  title: string;
  publishedAt: string;
  thumbnail: string;
  views: number;
}

export interface Profile {
  topics: string[];
  searchTerms: string[];
  /** Subjects across the niche, measured for buzz each week */
  candidates?: string[];
  titleFormula: string;
  voice: string;
  audience: string;
  format: string;
  angle: string;
}

/** A real, linkable item the ideas are allowed to cite. id is N1.., R1.. or Y1.. */
export interface Source {
  id: string;
  kind: 'news' | 'reddit' | 'youtube';
  views?: number;
  /** YouTube only: subscriber count of the uploading channel */
  subs?: number;
  /** YouTube only: views ÷ subscribers. 10 means 10× more views than the channel has subscribers. */
  multiple?: number;
  /** YouTube only */
  thumbnail?: string;
  title: string;
  outlet: string;
  subreddit?: string;
  url: string;
  date?: string;
  score?: number;
  comments?: number;
}

interface Cited {
  why: string;
  sources: string[];
}

/** One piece of real evidence behind a prediction, shown to the creator with a link. */
export interface Basis {
  /** Overrides the default tag shown for this kind */
  label?: string;
  kind: 'own' | 'breakout' | 'news' | 'reddit' | 'searches' | 'hn' | 'bluesky' | 'google';
  title: string;
  url: string;
  thumbnail?: string;
  /** e.g. "2.4M views on a 180K-subscriber channel, 13× its size" */
  stat: string;
  /** e.g. "Health Insider, 6 days ago" */
  meta: string;
}

export interface ViralScore {
  score: number;
  label: 'High' | 'Medium' | 'Low';
  /** One encouraging, honest line for the creator */
  headline: string;
  evidence: string;
  basis: Basis[];
  /** Predicted first-month views: typical × lift, with a low–high range */
  predicted?: { low: number; high: number; expected: number; typical: number; lift: number; confidence?: 'High' | 'Medium' | 'Low'; signals?: number };
}

export interface YouTubeIdea extends Cited {
  title: string;
  thumbnailText: string;
  concept: string;
  /** The breakout pattern this idea borrows, in one sentence */
  pattern: string;
  /** Id (O1..) of the creator's own best performer this builds on, if any */
  ownHit: string;
  /** 1 to 4 word English search phrase for the topic, used to measure buzz */
  topic: string;
  /** The one image the thumbnail shows, described accurately */
  visual: string;
  /** Server signature: proves this idea came from a brief, so it may be turned into a paid thumbnail */
  sig?: string;
  /** The title states something about the creator's life; they should check it's true */
  personal?: boolean;
  /** The title states something as fact; the creator should check a source backs it */
  claim?: boolean;
  viral?: ViralScore;
}

export interface InstagramIdea extends Cited {
  hook: string;
  coverText: string;
  caption: string;
  hashtags: string[];
  shot: string;
}

export interface TikTokIdea extends Cited {
  hook: string;
  onScreenText: string;
  beats: string[];
  sound: string;
}

export interface LinkedInIdea extends Cited {
  opener: string;
  body: string;
  question: string;
}

export interface FacebookIdea extends Cited {
  opener: string;
  body: string;
  question: string;
}

export interface PlatformIdeas {
  youtube: YouTubeIdea[];
  instagram: InstagramIdea[];
  tiktok: TikTokIdea[];
  linkedin: LinkedInIdea[];
  facebook: FacebookIdea[];
}

/** One line of the NDJSON stream the API sends. */
export type StreamEvent =
  | { type: 'log'; text: string }
  | { type: 'channel'; channel: Channel; videos: Video[]; presenterAllowed?: boolean }
  | { type: 'profile'; profile: Profile }
  | { type: 'sources'; sources: Source[] }
  | { type: 'trends'; trends: Trend[] }
  | { type: 'platform'; platform: PlatformId; items: PlatformIdeas[PlatformId] }
  | { type: 'platform_error'; platform: PlatformId; message: string }
  | { type: 'done'; cached: boolean }
  | { type: 'error'; message: string };