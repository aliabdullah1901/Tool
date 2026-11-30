import type { BrainScores, ClipCandidate } from '../shared/types';

export const BOT_IGNORE_USERS = [
  'nightbot',
  'streamelements',
  'moobot',
  'fossabot',
  'wizebot',
  'streamlabs',
  'soundalerts',
  'sery_bot',
] as const;

export const BRAIN_DIMENSIONS: Array<{ key: keyof BrainScores; label: string }> = [
  { key: 'scroll_stop', label: 'Scroll-Stop' },
  { key: 'emotion', label: 'Emotion' },
  { key: 'surprise', label: 'Surprise' },
  { key: 'humor', label: 'Humor' },
  { key: 'clarity', label: 'Clarity' },
  { key: 'payoff', label: 'Payoff' },
  { key: 'talkability', label: 'Talkability' },
  { key: 'shareability', label: 'Shareability' },
  { key: 'rewatch', label: 'Rewatch' },
];

export interface SocialCaptionPack {
  youtubeTitle: string;
  youtubeDescription: string;
  youtubeTags: string[];
  igCaption: string;
  igHashtags: string[];
  fullTxt: string;
}

export function computeBrainAverage(brain?: BrainScores): number | null {
  if (!brain) return null;
  const vals = BRAIN_DIMENSIONS.map((d) => Number(brain[d.key] || 0));
  if (vals.every((v) => v <= 0)) return null;
  const avg = vals.reduce((acc, v) => acc + v, 0) / vals.length;
  return Number(avg.toFixed(1));
}

export function parseHighlightSegments(raw: string): Array<{ text: string; highlight: boolean }> {
  const input = String(raw || '');
  if (!input) return [];
  const out: Array<{ text: string; highlight: boolean }> = [];
  const regex = /\*([^*]+)\*/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(input)) !== null) {
    if (m.index > lastIdx) {
      out.push({ text: input.slice(lastIdx, m.index), highlight: false });
    }
    if (m[1]) {
      out.push({ text: m[1], highlight: true });
    }
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < input.length) {
    out.push({ text: input.slice(lastIdx), highlight: false });
  }
  return out;
}

export function stripHighlightMarkers(raw: string): string {
  return String(raw || '').replace(/\*([^*]+)\*/g, '$1');
}

function cleanHashtag(tag: string): string {
  const cleaned = tag.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
  return cleaned ? `#${cleaned}` : '';
}

export function formatSocialCaptionPack(clip: ClipCandidate): SocialCaptionPack {
  const plainTitle = stripHighlightMarkers(clip.title || clip.headline || 'Viral Stream Highlight').trim();
  const youtubeTitle = plainTitle.slice(0, 100);

  const baseHashtags = (
    clip.hashtags && clip.hashtags.length > 0
      ? clip.hashtags
      : [clip.category || 'gaming', 'shorts', 'twitch', 'clips']
  )
    .map(cleanHashtag)
    .filter(Boolean);

  const ytTagsNormalized = Array.from(
    new Set(baseHashtags.includes('#shorts') ? baseHashtags : [...baseHashtags, '#shorts'])
  ).slice(0, 8);

  const rawDescription = (clip.description || '').trim();
  const fallbackDesc = `${stripHighlightMarkers(clip.premise || clip.why || clip.hook_line || plainTitle).trim()}\n\n${ytTagsNormalized.join(' ')}`.trim();
  const youtubeDescription = rawDescription
    ? rawDescription.includes('#')
      ? rawDescription
      : `${rawDescription}\n\n${ytTagsNormalized.join(' ')}`
    : fallbackDesc;

  const youtubeTags = Array.from(
    new Set(
      (clip.tags && clip.tags.length > 0
        ? clip.tags
        : [
            clip.category || 'gaming',
            'shorts',
            'livestream highlights',
            'viral clip',
            ...(clip.theme ? [clip.theme] : []),
          ]
      )
        .map((t) => String(t).trim())
        .filter(Boolean)
    )
  ).slice(0, 15);

  const rawIg = stripHighlightMarkers(clip.social_caption || clip.hook_line || plainTitle).trim();
  const igCaption = rawIg.length <= 90 ? rawIg : `${rawIg.slice(0, 87).trimEnd()}...`;

  // Swap #shorts -> #reels / #tiktok for IG & TikTok exports
  const igHashtags = Array.from(
    new Set(
      baseHashtags.flatMap((h) => (h === '#shorts' ? ['#reels', '#fyp'] : [h]))
    )
  ).slice(0, 8);
  if (!igHashtags.includes('#reels')) {
    igHashtags.unshift('#reels');
  }

  const lines: string[] = [
    `=== CLIPFORGE SOCIAL EXPORT PACK ===`,
    `Clip #${clip.index}: ${plainTitle} (${clip.range})`,
    `Score: ${clip.final.toFixed(1)} | LLM: ${clip.llm_score}/10${clip.banger ? ' | BANGER' : ''}`,
    ``,
    `--- YOUTUBE SHORTS ---`,
    `Title: ${youtubeTitle}`,
    `Description:`,
    youtubeDescription,
    ``,
    `Tags:`,
    youtubeTags.join(', '),
    ``,
    `--- INSTAGRAM REELS / TIKTOK ---`,
    `Caption: ${igCaption}`,
    `Hashtags: ${igHashtags.join(' ')}`,
  ];

  if (clip.sensitive) {
    lines.push(
      ``,
      `[SENSITIVE REVIEW FLAG] ${clip.sensitive_reason || 'Check platform guidelines before auto-posting.'}`
    );
  }

  return {
    youtubeTitle,
    youtubeDescription,
    youtubeTags,
    igCaption,
    igHashtags,
    fullTxt: lines.join('\n') + '\n',
  };
}
