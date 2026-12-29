import { describe, expect, it } from 'vitest';
import type { ChannelInfo, ChannelsResponse } from '@/lib/api';
import {
  buildVisibleChannelMappings,
  clearAutomaticChannelMappings,
  linkChannelStream,
  mergeDuplicateChannels,
  restoreIncompleteSourceMappings,
  unlinkChannelStream,
} from '../utils';

const match = ['BR┃ ESPN HD', 'BR: ESPN'];
const saved = (names: string[] | null = match) => [
  {
    id: 'espn',
    canonicalAddonId: 'guide',
    enabled: true,
    streams: [
      {
        addonId: 'pengu',
        channelId: 'br-espn',
        ...(names ? { match: names } : {}),
        confidence: 1,
        enabled: true,
      },
    ],
  },
];
const scanned = (names?: string[]): ChannelInfo => ({
  id: 'espn',
  name: 'ESPN',
  canonicalAddonId: 'guide',
  enabled: true,
  mappings: [
    {
      id: 'br-espn',
      addonId: 'pengu',
      addonName: 'Pengu',
      channelId: 'br-espn',
      name: 'BR | ESPN HD',
      confidence: 1,
      enabled: true,
      epgProvider: false,
      canStream: true,
      ...(names ? { match: names } : {}),
    },
  ],
});
const build = (
  channel: ChannelInfo,
  current: Parameters<typeof buildVisibleChannelMappings>[1],
  cache: Parameters<typeof buildVisibleChannelMappings>[3] = new WeakMap()
) => buildVisibleChannelMappings([channel], current, new Set(), cache)[0];

describe('accepted names of a linked stream', () => {
  it('survive opening and editing the channel', () => {
    const current = saved();
    expect(build(scanned(match), current)).toBe(current[0]);
    const edited = build({ ...scanned(match), enabled: false }, current);
    expect(edited.enabled).toBe(false);
    expect(edited.streams?.[0].match).toEqual(match);
  });

  it('move with the stream to a channel that was not saved yet', () => {
    expect(build(scanned(match), []).streams?.[0].match).toEqual(match);
  });

  it('follow a config imported after the channels were loaded', () => {
    const cache = new WeakMap();
    const channel = scanned();
    expect(build(channel, saved(null), cache).streams?.[0]).not.toHaveProperty(
      'match'
    );
    const imported = saved(['BR: ESPN4']);
    expect(build(channel, imported, cache)).toBe(imported[0]);
    const removed = saved(null);
    expect(build(scanned(match), removed)).toBe(removed[0]);
  });

  it('survive "Clear and rematch", also when the source could not be read', () => {
    expect(clearAutomaticChannelMappings(saved())[0].streams).toEqual(
      saved()[0].streams
    );
    const { response, mappings } = restoreIncompleteSourceMappings(saved(), {
      channels: [scanned()],
      sources: [],
    } as unknown as ChannelsResponse);
    expect(build(response.channels[0], mappings).streams?.[0].match).toEqual(
      match
    );
  });

  it('come back when the stream is unlinked and linked again', () => {
    const current = saved();
    const unlinked = unlinkChannelStream(scanned(match), 'pengu', 'br-espn');
    const afterUnlink = [build(unlinked, current)];
    expect(afterUnlink[0].streams).toEqual([]);
    const linked = linkChannelStream(
      unlinked,
      unlinked.availableStreamSources![0]
    );
    const again = build(linked, afterUnlink);
    expect(again.streams).toMatchObject([{ channelId: 'br-espn', match }]);
    expect(again.rejectedStreams).toBeUndefined();
  });

  it.each([null, ['OLD NAME']])(
    'come from the version kept when merging duplicates (primary had %j)',
    (primaryNames) => {
      const [stream] = scanned(match).mappings;
      const primary: ChannelInfo = {
        ...scanned(primaryNames ?? undefined),
        epgProvider: true,
      };
      primary.mappings = [{ ...primary.mappings[0], enabled: false }];
      const duplicate: ChannelInfo = {
        ...scanned(),
        id: 'copy',
        name: 'ESPN HD',
        mappings: [stream],
      };
      const current = saved(primaryNames);
      current[0].streams[0].enabled = false;
      const merged = mergeDuplicateChannels([primary, duplicate]);
      expect(merged.groups[0].primaryId).toBe('espn');
      const cache = new WeakMap();
      const result = buildVisibleChannelMappings(
        merged.channels,
        current,
        new Set(),
        cache,
        new Set(merged.groups.map((group) => group.primaryId))
      );
      expect(result[0].streams).toMatchObject([{ enabled: true, match }]);
      // Later edits read the saved result and must agree with it.
      expect(build(merged.channels[0], result, cache)).toBe(result[0]);
    }
  );
});
