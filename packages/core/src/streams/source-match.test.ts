import { describe, expect, it } from 'vitest';
import { ChannelStreamSource } from '../db/channelMapping.js';
import type { ParsedStream } from '../db/schemas.js';
import {
  normalizeStreamLabel,
  restoreMatchOrder,
  selectMatchingStreams,
} from './source-match.js';

describe('stream label equality', () => {
  it.each([
    '🍿 BR┃ ESPN HD',
    'BR | ESPN FHD',
    'BR: ESPN SD',
    'br espn 4K',
    'BR┃ ESPN ᴴᴰ',
    '🇧🇷 ESPN [1080p]',
  ])('treats %s as BR ESPN', (label) => {
    expect(normalizeStreamLabel(label)).toBe('br espn');
  });

  it.each([
    'BR┃ ESPN EXTRA HD',
    'BR┃ ESPN 2 HD',
    'BR: ESPN4',
    'BR ESPN+',
    'BR ESPN +1',
    'BR (DTV) ESPN (D)',
    'MX┃ ESPN HD',
    '🇲🇽 ESPN HD',
    'ESPN HD',
    'BR┃ ESPN BRASIL HD',
  ])('keeps %s apart from BR ESPN', (label) => {
    expect(normalizeStreamLabel(label)).not.toBe('br espn');
  });

  it('never matches blank labels and still reports source errors', () => {
    const streams = [
      { type: 'live', originalName: '🍿 HD', originalDescription: '' },
      { type: 'error', error: { title: 'Down', description: 'Offline' } },
    ] as ParsedStream[];
    expect(selectMatchingStreams(streams, ['HD', '🍿'])).toEqual([streams[1]]);
  });
});

describe('order of accepted names after sorting', () => {
  const stream = (addon: string, channel: string, matchRank?: number) =>
    ({
      id: `${addon}/${channel}/${matchRank}`,
      addon: { instanceId: addon },
      live: { channelId: 'espn', sourceChannelId: channel, matchRank },
    }) as ParsedStream;

  it('reorders each link within its own places and leaves the rest alone', () => {
    const [a1, plain, b1, a0, b0] = [
      stream('a', 'one', 1),
      stream('c', 'x'),
      stream('a', 'two', 1),
      stream('a', 'one', 0),
      stream('a', 'two', 0),
    ];
    expect(restoreMatchOrder([a1, plain, b1, a0, b0])).toEqual([
      a0,
      plain,
      b0,
      a1,
      b1,
    ]);
  });
});

describe('limits on accepted names', () => {
  const link = (match: string[]) =>
    ChannelStreamSource.safeParse({ addonId: 'a', channelId: 'c', match })
      .success;

  it('accepts up to 50 names of 200 characters in the config', () => {
    expect(link(Array(50).fill('x'.repeat(200)))).toBe(true);
    expect(link(Array(51).fill('x'))).toBe(false);
    expect(link(['x'.repeat(201)])).toBe(false);
    expect(link([''])).toBe(false);
  });

  it('skips oversized source lines instead of blocking on them', () => {
    // Alternating combining marks make Unicode normalisation quadratic.
    const huge = 'e' + '\u0301\u0316'.repeat(80_000);
    const streams = [
      { type: 'live', originalName: huge, originalDescription: huge },
      { type: 'live', originalDescription: `${huge}\n🍿 BR┃ ESPN HD` },
    ] as ParsedStream[];
    const start = performance.now();
    const result = selectMatchingStreams(streams, [huge, 'BR ESPN']);
    expect(performance.now() - start).toBeLessThan(500);
    expect(result).toMatchObject([
      { originalDescription: streams[1].originalDescription },
    ]);
  });
});
