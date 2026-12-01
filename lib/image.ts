// Thumbnail backgrounds from Gemini's image models.
// The image has no text on purpose: the headline is laid over it in the UI,
// because image models often misspell words.

const MODELS = () => [...new Set([
  process.env.IMAGE_MODEL?.trim() || 'gemini-3.1-flash-lite-image',
  'gemini-nano-banana-2.1',
])];

export interface ThumbBrief {
  title: string;
  thumbnailText: string;
  concept: string;
  /** The focal image, already described accurately by the writer */
  visual?: string;
  channelFormat?: string;
  /** One of the channel's own thumbnails, used so the same presenter appears in the new one */
  presenter?: { data: string; mime: string }[];
}

/** Only YouTube's own thumbnail host, so the server never fetches arbitrary URLs. */
export function isYouTubeThumb(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && /^i\d?\.ytimg\.com$/.test(u.hostname);
  } catch {
    return false;
  }
}

export async function loadPresenter(url: string): Promise<{ data: string; mime: string } | undefined> {
  if (!isYouTubeThumb(url)) return undefined;
  const res = await fetch(url, { signal: AbortSignal.timeout(8_000) });
  if (!res.ok) return undefined;
  const buf = Buffer.from(await res.arrayBuffer());
  return { data: buf.toString('base64'), mime: res.headers.get('content-type') || 'image/jpeg' };
}

export function imagePrompt(b: ThumbBrief): string {
  if (b.presenter?.length) {
    const n = b.presenter.length;
    return `The ${n === 1 ? 'attached image is one' : `${n} attached images are`} of this channel's own recent YouTube thumbnails. Create a NEW 16:9 thumbnail for their next video, titled "${b.title}".
What the video is about: ${b.concept}${b.visual ? `\nThe focal image, drawn exactly as described: ${b.visual}` : ''}\nAnything anatomical, scientific or technical must be accurate: the right organ in the right place, correct proportions, nothing invented.

The host is the person who appears in ${n === 1 ? 'the attached thumbnail' : 'most of the attached thumbnails'}. Show only the host, no one else from the references.
Keep the host's identity exactly: the same face, gender, age, skin tone, hair, facial hair and glasses.
Clothing: if the host wears the same outfit in every reference (for example a doctor's white coat), keep it. Otherwise dress them in ordinary, modest clothes that fit this video's topic. Never copy costumes, swimwear, gym or sports clothing, or props from a single thumbnail.
Place the host on the right third of the frame, chest up, facing the viewer, with an expressive reaction that fits this video's topic.
Replace everything else with a new scene that shows this video's topic clearly: the focal image on the left or centre, strong contrast, saturated colour, clean background.
Keep the left third darker and uncluttered, because a large headline will be added there later.
Do not copy any text from the references. Do not include any text, letters, numbers, logos, watermarks or captions anywhere.`;
  }
  return `A YouTube thumbnail image, 16:9, for a video titled "${b.title}".
What the video is about: ${b.concept}${b.visual ? `\nThe focal image, drawn exactly as described: ${b.visual}` : ''}\nAnything anatomical, scientific or technical must be accurate: the right organ in the right place, correct proportions, nothing invented.
${b.channelFormat ? `The channel's usual format: ${b.channelFormat}\n` : ''}
Make it look like a real, high-performing YouTube thumbnail: one bold, instantly readable focal subject, strong contrast, saturated colour, dramatic lighting, shallow depth of field, shot like a photo.
Keep the left third of the frame darker and uncluttered, because a large headline will be placed there.
Do not include any text, letters, numbers, logos, watermarks or captions anywhere in the image.
Do not depict any real, identifiable person. If a person fits the idea, show an anonymous one or show only their hands.`;
}

export async function generateThumbnail(b: ThumbBrief): Promise<{ data: Buffer; mime: string; model: string }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY is not set, so thumbnails can\'t be generated.');

  let lastError = 'No image returned';
  for (const model of MODELS()) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          contents: [{
            role: 'user',
            parts: [
              ...(b.presenter || []).map(p => ({ inline_data: { mime_type: p.mime, data: p.data } })),
              { text: imagePrompt(b) },
            ],
          }],
          generationConfig: {
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio: '16:9' },
          },
        }),
        signal: AbortSignal.timeout(50_000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastError = data?.error?.message || `Image request failed (${res.status})`;
        continue;
      }
      type Part = { inlineData?: { data: string; mimeType: string }; inline_data?: { data: string; mime_type: string } };
      const parts: Part[] = data?.candidates?.[0]?.content?.parts || [];
      for (const p of parts) {
        const inline = p.inlineData
          ? { data: p.inlineData.data, mime: p.inlineData.mimeType }
          : p.inline_data ? { data: p.inline_data.data, mime: p.inline_data.mime_type } : null;
        if (inline?.data) return { data: Buffer.from(inline.data, 'base64'), mime: inline.mime || 'image/png', model };
      }
      lastError = data?.candidates?.[0]?.finishReason
        ? `The model declined this image (${data.candidates[0].finishReason}).`
        : 'The model returned no image.';
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }
  throw new Error(lastError);
}