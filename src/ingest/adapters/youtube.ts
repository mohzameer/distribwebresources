import { decode } from 'html-entities';

/**
 * YouTube's Atom carries each video's description in `<media:group><media:description>`,
 * which the feed parser does not expose. This reads them straight from the XML, keyed by
 * the video id in the watch URL the parser does give us.
 */
export function videoDescriptions(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const id = entry!.match(/<yt:videoId>([\w-]+)<\/yt:videoId>/)?.[1];
    const text = entry!.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1];
    if (id && text) out.set(id, decode(text));
  }
  return out;
}

export function videoId(url: string): string | null {
  try {
    return new URL(url).searchParams.get('v');
  } catch {
    return null;
  }
}

/**
 * A sentence about the channel rather than the video: sponsor reads, merch, socials,
 * "pre-order my book", thanks and credits. Sponsors that read without a link are named,
 * because "Take your personal data back with Incogni!" has nothing else to give it away.
 */
const PROMO = new RegExp(
  [
    String.raw`https?://`, String.raw`www\.`, String.raw`\.(?:com|co|ly|gg)\b`,
    String.raw`\bsponsor`, String.raw`\bpatreon`, String.raw`\bpatrons?\b`, String.raw`\bpromo`,
    String.raw`\bcode\b`, String.raw`\bdiscount`, '% off', String.raw`\bmerch`, String.raw`\bsubscrib`,
    String.raw`\bpre-?order`, String.raw`\bkickstarter`, String.raw`\bsign up`, String.raw`\bnewsletter`,
    String.raw`\bshop\b`, String.raw`\bcheck (?:out|them out)`, String.raw`\baffiliate`, String.raw`\bad-free`,
    'instagram', 'twitter', 'tiktok', 'discord', 'facebook',
    String.raw`\bincogni\b`, String.raw`\bbabbel\b`, String.raw`\bnordvpn\b`, String.raw`\bsquarespace\b`,
    String.raw`\bbrilliant\.org`, String.raw`\bskillshare\b`, String.raw`\baudible\b`, String.raw`\bkiwico\b`,
    String.raw`\bmade possible`, String.raw`\bgrant (?:by|from)\b`, String.raw`\bapply\b`, String.raw`\bplushie`,
    String.raw`\bsupport (?:us|me|the channel)`, String.raw`\bform of support`, String.raw`\bshare (?:the|this) video`,
    String.raw`\bthanks? (?:to|you)\b`, String.raw`\bgrateful\b`, String.raw`\bfor helping\b`, String.raw`\bshout ?outs?\b`, String.raw`\bfor (?:their|his|her|your) (?:expertise|help|time|assistance|support)`, String.raw`\bis a channel about`, String.raw`\bthis channel\b`,
    String.raw`\bdescription below`, String.raw`\bclick (?:here|below)`, String.raw`\bmore links\b`,
    '►', '↓', '⇊', String.raw`#\w`,
  ].join('|'),
  'i',
);

/** Paragraphs that open like this are credits, chapter lists or a mailing address. */
const NOT_A_SUMMARY =
  /^(?:thanks|thank you|sources|further reading|references|music|ambiance|send mail|chapters|timestamps|correction|past videos|these animations|warm regards|how can you support|written by|animation by|edited by|credits|links)\b/i;

/** "0:00 Introduction": a chapter list, which reads as a summary but is not one. */
const TIMESTAMP = /\b\d{1,2}:\d{2}\b/;

/**
 * The video's own summary: the first paragraph of the description that is about the video.
 *
 * Only the first four paragraphs are looked at. Sentences are judged one at a time, because a channel will put "Tom Crawford on animals
 * with spots and stripes" and "More links & stuff below" in the same paragraph. A paragraph
 * that is mostly promotion is passed over even if a clean sentence survives, since that
 * sentence is usually the hook of a sponsor read. Returns null when nothing qualifies,
 * which is an honest "no summary" rather than a merch list.
 */
export function videoSummary(description: string): string | null {
  // A summary comes near the top. Past the first few paragraphs a description is credits,
  // references and thanks, which read like prose but are not about the video.
  for (const paragraph of description.split(/\n\s*\n/).slice(0, 4)) {
    const lines = paragraph
      .split(/\n+/)
      .map((line) => line.trim())
      // Rules of dashes, tildes or block characters separate sections and say nothing.
      .filter((line) => /\p{L}/u.test(line));
    const opening = lines[0] ?? '';
    if (!opening || NOT_A_SUMMARY.test(opening) || TIMESTAMP.test(paragraph)) continue;

    const sentences = lines.flatMap((line) => line.split(/(?<=[.?!])\s+(?=[\p{Lu}"“‘'])/u));
    const kept = sentences.filter((sentence) => !PROMO.test(sentence));
    const text = kept.join(' ').replace(/\s+/g, ' ').trim();
    const promo = sentences.join(' ').length - text.length;

    if (text.length >= 60 && promo < text.length) return text;
  }
  return null;
}
