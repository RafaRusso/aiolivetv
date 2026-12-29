import type { ParsedStream } from '../db/schemas.js';
import { ERROR_STREAM_TYPE } from '../utils/constants.js';
import { decodeHtmlEntities } from '../utils/text.js';

// Sources are not trusted: a channel name is short and near the top, and
// normalising very long text would block the server.
const MAX_LABEL_LENGTH = 500;
const MAX_LINES = 20;

const QUALITY_MARKS =
  /(?<![\p{L}\p{N}])(?:full\s+hd|fhd|uhd|hd|sd|4k|2160p|1080p|720p)(?![\p{L}\p{N}])/gu;

/**
 * Normalises a label for equality only. Unlike `normalizeChannelName`, it keeps
 * the country prefix and every word or number that tells two channels apart.
 *
 * Known limits: quality marks are dropped, so HD and FHD of a channel are the
 * same name; and so are labels that differ only by a symbol or emoji, such as
 * "Sky 🅰" and "Sky 🅱", or "-1" and "1".
 */
export function normalizeStreamLabel(label: string): string {
  return (
    decodeHtmlEntities(label)
      // A flag names a country, so it stays as its letters (BR, MX).
      .replace(
        /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu,
        (_, ...pair: string[]) =>
          ` ${pair
            .slice(0, 2)
            .map((c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 97))
            .join('')} `
      )
      .replace(/\p{Extended_Pictographic}/gu, ' ')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f\u200b-\u200d\u20e3\ufe0e\ufe0f]/g, '')
      .toLowerCase()
      // "ESPN+", "ESPN +1" and "A&E" are not "ESPN" and "A E".
      .replace(/[+&]/g, ' $& ')
      .replace(/[^\p{L}\p{M}\p{N}+&]+/gu, ' ')
      .replace(QUALITY_MARKS, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

function readLabels(texts: (string | undefined)[]): string[] {
  return texts
    .filter((text) => text && text.length <= MAX_LABEL_LENGTH)
    .map((text) => normalizeStreamLabel(text!));
}

/**
 * Keeps the streams with a line equal to one of the accepted names, in the
 * order of those names. Errors pass through so they are still reported.
 */
export function selectMatchingStreams(
  streams: ParsedStream[],
  match: string[] | undefined
): ParsedStream[] {
  if (!match?.length) return streams;
  const ranks = new Map<string, number>();
  for (const name of readLabels(match))
    if (name && !ranks.has(name)) ranks.set(name, ranks.size);
  const errors: ParsedStream[] = [];
  const ranked: { stream: ParsedStream; matchRank: number }[] = [];
  for (const stream of streams) {
    if (stream.type === ERROR_STREAM_TYPE) {
      errors.push(stream);
      continue;
    }
    const labels = readLabels(
      [
        stream.originalName,
        stream.originalTitle,
        stream.originalDescription,
      ].flatMap((text) => text?.split(/[\r\n]+/, MAX_LINES) ?? [])
    );
    const matchRank = Math.min(
      ...labels.map((label) => ranks.get(label) ?? Infinity)
    );
    if (matchRank < Infinity) ranked.push({ stream, matchRank });
  }
  ranked.sort((left, right) => left.matchRank - right.matchRank);
  return [
    ...ranked.map(({ stream, matchRank }) => ({
      ...stream,
      live: { ...stream.live, matchRank },
    })),
    ...errors,
  ];
}

/**
 * The user's sorting decides which places a link gets among the other links;
 * within those places its streams follow the order of its accepted names.
 */
export function restoreMatchOrder(streams: ParsedStream[]): ParsedStream[] {
  const placesByLink = new Map<string, number[]>();
  streams.forEach(({ addon, live }, index) => {
    if (live?.matchRank === undefined) return;
    const link = JSON.stringify([
      addon.instanceId,
      live.channelId,
      live.sourceChannelId,
    ]);
    const places = placesByLink.get(link);
    if (places) places.push(index);
    else placesByLink.set(link, [index]);
  });
  if (!placesByLink.size) return streams;
  const ordered = [...streams];
  for (const places of placesByLink.values()) {
    places
      .map((index) => streams[index])
      .sort((left, right) => left.live!.matchRank! - right.live!.matchRank!)
      .forEach((stream, position) => {
        ordered[places[position]] = stream;
      });
  }
  return ordered;
}
