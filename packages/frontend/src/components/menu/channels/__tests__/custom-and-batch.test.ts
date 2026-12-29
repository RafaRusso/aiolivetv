import { describe, expect, it } from 'vitest';
import type { ChannelInfo } from '@/lib/api';
import {
  CUSTOM_CHANNEL_ID_PREFIX,
  MANUAL_STREAM_ADDON_ID,
  buildVisibleChannelMappings,
  bulkSetChannelsEnabled,
  bulkSetSourceStreamsEnabled,
  bulkUnlinkSourceStreams,
  clearAutomaticChannelMappings,
  createCustomChannelId,
  formatChannelSourceOption,
  getChannelSourceLabel,
  getKnownChannelSources,
  isCustomChannelId,
  isValidPosterUrl,
  matchesChannelFilters,
  type ChannelMappingProjectionCache,
} from '../utils';

function makeChannel(
  overrides: Partial<ChannelInfo> & Pick<ChannelInfo, 'id' | 'name'>
): ChannelInfo {
  return {
    canonicalAddonId: 'vivo',
    sourceName: 'Vivo TV',
    enabled: true,
    mappings: [],
    ...overrides,
  };
}

function makeStream(
  overrides: Partial<ChannelInfo['mappings'][number]> &
    Pick<ChannelInfo['mappings'][number], 'addonId' | 'addonName' | 'channelId'>
): ChannelInfo['mappings'][number] {
  return {
    id: overrides.channelId,
    name: overrides.channelId,
    confidence: 1,
    enabled: true,
    epgProvider: false,
    canStream: true,
    ...overrides,
  };
}

describe('custom channels', () => {
  it('generates safe unique custom channel IDs with the canonical prefix', () => {
    const first = createCustomChannelId();
    expect(first.startsWith(CUSTOM_CHANNEL_ID_PREFIX)).toBe(true);
    expect(isCustomChannelId(first)).toBe(true);

    const existing = new Set([first]);
    const second = createCustomChannelId(existing);
    expect(isCustomChannelId(second)).toBe(true);
    expect(second).not.toBe(first);
  });

  it('validates http and https poster URLs and rejects unsafe schemes', () => {
    expect(isValidPosterUrl('https://example.com/logo.png')).toBe(true);
    expect(isValidPosterUrl('  http://cdn.example.com/icon.svg  ')).toBe(true);
    expect(isValidPosterUrl('javascript:alert(1)')).toBe(false);
    expect(isValidPosterUrl('data:image/png;base64,AAAA')).toBe(false);
    expect(isValidPosterUrl('file:///etc/passwd')).toBe(false);
    expect(isValidPosterUrl('ftp://example.com/logo.png')).toBe(false);
    expect(isValidPosterUrl('/relative/logo.png')).toBe(false);
    expect(isValidPosterUrl('not a url')).toBe(false);
    expect(isValidPosterUrl('')).toBe(false);
  });

  it('preserves custom: true and never omits an enabled custom channel with 0 streams', () => {
    const customChannel = makeChannel({
      id: `${CUSTOM_CHANNEL_ID_PREFIX}abc12345`,
      custom: true,
      canonicalAddonId: MANUAL_STREAM_ADDON_ID,
      sourceName: 'Custom',
      name: 'My News',
      poster: 'https://example.com/news.png',
      group: 'News',
      enabled: true,
      mappings: [],
    });

    const mappings = buildVisibleChannelMappings(
      [customChannel],
      [],
      new Set(),
      new WeakMap()
    );

    expect(mappings).toHaveLength(1);
    expect(mappings[0]).toEqual({
      id: customChannel.id,
      custom: true,
      canonicalAddonId: MANUAL_STREAM_ADDON_ID,
      enabled: true,
      name: 'My News',
      poster: 'https://example.com/news.png',
      group: 'News',
      streams: [],
    });
  });

  it('persists manual HLS streams, headers, and EPG on custom channels', () => {
    const customChannel = makeChannel({
      id: `${CUSTOM_CHANNEL_ID_PREFIX}live01`,
      custom: true,
      canonicalAddonId: MANUAL_STREAM_ADDON_ID,
      sourceName: 'Custom',
      name: 'Custom Sports',
      epgSource: { addonId: 'xmltv', channelId: 'espn' },
      epgMode: 'strict',
      mappings: [
        makeStream({
          addonId: MANUAL_STREAM_ADDON_ID,
          addonName: 'Manual HLS',
          channelId: 'manual:https%3A%2F%2Fexample.com%2Flive.m3u8',
          name: 'Main FHD',
          confidence: 0,
          url: 'https://example.com/live.m3u8',
          headers: { Referer: 'https://example.com/' },
        }),
      ],
    });

    const [saved] = buildVisibleChannelMappings(
      [customChannel],
      [],
      new Set(),
      new WeakMap()
    );

    expect(saved).toMatchObject({
      id: customChannel.id,
      custom: true,
      canonicalAddonId: MANUAL_STREAM_ADDON_ID,
      name: 'Custom Sports',
      epgSource: { addonId: 'xmltv', channelId: 'espn' },
      epgMode: 'strict',
      streams: [
        {
          addonId: MANUAL_STREAM_ADDON_ID,
          channelId: 'manual:https%3A%2F%2Fexample.com%2Flive.m3u8',
          url: 'https://example.com/live.m3u8',
          name: 'Main FHD',
          headers: { Referer: 'https://example.com/' },
          confidence: 0,
          enabled: true,
        },
      ],
    });
    expect(getChannelSourceLabel(customChannel)).toBe('Custom');
  });

  it('preserves custom channels and their manual streams in clearAutomaticChannelMappings', () => {
    const manualStream = {
      addonId: MANUAL_STREAM_ADDON_ID,
      channelId: 'manual:https%3A%2F%2Fexample.com%2Flive.m3u8',
      url: 'https://example.com/live.m3u8',
      name: 'Main HLS',
      confidence: 0,
      enabled: true,
    };
    const manualLink = {
      addonId: 'pengu',
      channelId: 'pengu:1',
      confidence: 0,
      enabled: true,
    };
    const autoStream = {
      addonId: 'pengu',
      channelId: 'pengu:auto',
      confidence: 0.95,
      enabled: true,
    };

    const cleared = clearAutomaticChannelMappings([
      {
        id: `${CUSTOM_CHANNEL_ID_PREFIX}ch1`,
        custom: true,
        canonicalAddonId: MANUAL_STREAM_ADDON_ID,
        name: 'Custom One',
        poster: 'https://example.com/one.png',
        group: 'Movies',
        enabled: true,
        streams: [manualStream, manualLink, autoStream],
        rejectedStreams: [{ addonId: 'pengu', channelId: 'pengu:rejected' }],
      },
      {
        id: `${CUSTOM_CHANNEL_ID_PREFIX}empty`,
        custom: true,
        canonicalAddonId: MANUAL_STREAM_ADDON_ID,
        name: 'Custom Empty',
        enabled: true,
        streams: [],
      },
    ]);

    expect(cleared).toEqual([
      {
        id: `${CUSTOM_CHANNEL_ID_PREFIX}ch1`,
        custom: true,
        canonicalAddonId: MANUAL_STREAM_ADDON_ID,
        name: 'Custom One',
        poster: 'https://example.com/one.png',
        group: 'Movies',
        enabled: true,
        streams: [manualStream, manualLink],
        rejectedStreams: undefined,
      },
      {
        id: `${CUSTOM_CHANNEL_ID_PREFIX}empty`,
        custom: true,
        canonicalAddonId: MANUAL_STREAM_ADDON_ID,
        name: 'Custom Empty',
        enabled: true,
        streams: [],
        rejectedStreams: undefined,
      },
    ]);
  });
});

describe('source filtering and getKnownChannelSources', () => {
  const vivoChannel = makeChannel({
    id: 'vivo:1',
    name: 'Globo',
    canonicalAddonId: 'vivo',
    sourceName: 'Vivo TV',
    group: 'Open',
    country: 'BR',
    language: 'pt',
    mappings: [
      makeStream({
        addonId: 'pengu',
        addonName: 'Pengu',
        channelId: 'pengu:globo',
      }),
      makeStream({
        addonId: 'ntc',
        addonName: 'NTC TV',
        channelId: 'ntc:globo',
      }),
    ],
  });
  const ntcChannel = makeChannel({
    id: 'ntc:2',
    name: 'ESPN',
    canonicalAddonId: 'ntc',
    sourceName: 'NTC TV',
    group: 'Sports',
    mappings: [
      makeStream({
        addonId: 'ntc',
        addonName: 'NTC TV',
        channelId: 'ntc:2',
      }),
      makeStream({
        addonId: 'pengu',
        addonName: 'Pengu',
        channelId: 'pengu:espn',
      }),
      makeStream({
        addonId: 'hidden-sugg',
        addonName: 'LowConf',
        channelId: 'low:1',
        confidence: 0.6,
      }),
    ],
  });
  const customChannel = makeChannel({
    id: `${CUSTOM_CHANNEL_ID_PREFIX}c1`,
    custom: true,
    canonicalAddonId: MANUAL_STREAM_ADDON_ID,
    sourceName: 'Custom',
    name: 'My Custom',
    mappings: [],
  });

  it('matches canonical and stream-only sources in matchesChannelFilters', () => {
    expect(
      matchesChannelFilters(vivoChannel, {
        group: '',
        country: '',
        language: '',
        source: 'vivo',
      })
    ).toBe(true);
    expect(
      matchesChannelFilters(vivoChannel, {
        group: '',
        country: '',
        language: '',
        source: 'pengu',
      })
    ).toBe(true);
    expect(
      matchesChannelFilters(vivoChannel, {
        group: 'Sports',
        country: '',
        language: '',
        source: 'pengu',
      })
    ).toBe(false);
    expect(
      matchesChannelFilters(ntcChannel, {
        group: '',
        country: '',
        language: '',
        source: 'vivo',
      })
    ).toBe(false);
    expect(
      matchesChannelFilters(customChannel, {
        group: '',
        country: '',
        language: '',
        source: MANUAL_STREAM_ADDON_ID,
      })
    ).toBe(true);
    // Hidden suggestions (confidence <= 0.75) are discarded consistently with getKnownChannelSources
    expect(
      matchesChannelFilters(ntcChannel, {
        group: '',
        country: '',
        language: '',
        source: 'hidden-sugg',
      })
    ).toBe(false);
    const boundaryChannel = makeChannel({
      id: 'vivo:boundary',
      name: 'Boundary',
      mappings: [
        makeStream({
          addonId: 'threshold-hidden',
          addonName: 'Hidden',
          channelId: 'th:1',
          confidence: 0.75,
        }),
        makeStream({
          addonId: 'visible-sugg',
          addonName: 'Visible',
          channelId: 'vs:1',
          confidence: 0.85,
        }),
        makeStream({
          addonId: 'manual-link',
          addonName: 'Linked',
          channelId: 'ml:1',
          confidence: 0,
        }),
      ],
    });
    expect(
      matchesChannelFilters(boundaryChannel, {
        group: '',
        country: '',
        language: '',
        source: 'threshold-hidden',
      })
    ).toBe(false);
    expect(
      matchesChannelFilters(boundaryChannel, {
        group: '',
        country: '',
        language: '',
        source: 'visible-sugg',
      })
    ).toBe(true);
    expect(
      matchesChannelFilters(boundaryChannel, {
        group: '',
        country: '',
        language: '',
        source: 'manual-link',
      })
    ).toBe(true);
  });

  it('summarizes canonical, hybrid, stream-only, and custom sources with counts', () => {
    const known = getKnownChannelSources([
      vivoChannel,
      ntcChannel,
      customChannel,
    ]);

    expect(known).toEqual([
      {
        id: MANUAL_STREAM_ADDON_ID,
        label: 'Custom',
        channelCount: 1,
        streamCount: 0,
        isCustom: true,
      },
      {
        id: 'ntc',
        label: 'NTC TV',
        channelCount: 1,
        streamCount: 2,
        isCustom: false,
      },
      {
        id: 'pengu',
        label: 'Pengu',
        channelCount: 0,
        streamCount: 2,
        isCustom: false,
      },
      {
        id: 'vivo',
        label: 'Vivo TV',
        channelCount: 1,
        streamCount: 0,
        isCustom: false,
      },
    ]);

    expect(known.map(formatChannelSourceOption)).toEqual([
      'Custom (1 ch)',
      'NTC TV (1 ch · 2 streams)',
      'Pengu (2 streams)',
      'Vivo TV (1 ch)',
    ]);
  });
});

describe('bulk channel and source stream helpers', () => {
  it('bulkSetChannelsEnabled preserves object references and WeakMap cache for unchanged channels', () => {
    const cache: ChannelMappingProjectionCache = new WeakMap();
    const ch1 = makeChannel({ id: 'a', name: 'A', enabled: true });
    const ch2 = makeChannel({ id: 'b', name: 'B', enabled: false });
    const ch3 = makeChannel({ id: 'c', name: 'C', enabled: false });
    const initialChannels = [ch1, ch2, ch3];
    const initialMappings = buildVisibleChannelMappings(
      initialChannels,
      [],
      new Set(),
      cache
    );

    const updated = bulkSetChannelsEnabled(
      initialChannels,
      new Set(['a', 'b']),
      false
    );

    expect(updated[0]).not.toBe(ch1);
    expect(updated[0].enabled).toBe(false);
    // Already disabled: exact same reference preserved
    expect(updated[1]).toBe(ch2);
    // Not in target set: exact same reference preserved
    expect(updated[2]).toBe(ch3);

    // WeakMap cache hit keeps exact same mapping references for unchanged channels
    const updatedMappings = buildVisibleChannelMappings(
      updated,
      initialMappings,
      new Set(),
      cache
    );
    expect(updatedMappings.find((m) => m.id === 'b')).toBe(
      initialMappings.find((m) => m.id === 'b')
    );
    expect(updatedMappings.find((m) => m.id === 'c')).toBe(
      initialMappings.find((m) => m.id === 'c')
    );

    // No-op returns exact same array reference
    expect(bulkSetChannelsEnabled(updated, new Set(['a', 'b']), false)).toBe(
      updated
    );
  });

  it('bulkSetSourceStreamsEnabled updates only matching playable non-suggestion streams and preserves unchanged refs', () => {
    const cache: ChannelMappingProjectionCache = new WeakMap();
    const ch1 = makeChannel({
      id: 'vivo:1',
      name: 'Globo',
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:1',
          enabled: true,
        }),
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:sugg',
          confidence: 0.85,
          enabled: true,
        }),
        makeStream({
          addonId: 'ntc',
          addonName: 'NTC TV',
          channelId: 'ntc:1',
          enabled: true,
        }),
      ],
    });
    const ch2 = makeChannel({
      id: 'vivo:2',
      name: 'SBT',
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:2',
          enabled: false,
        }),
      ],
    });
    const ch3 = makeChannel({
      id: 'vivo:3',
      name: 'Band',
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:3',
          enabled: true,
        }),
      ],
    });
    const initial = [ch1, ch2, ch3];
    const initialMappings = buildVisibleChannelMappings(
      initial,
      [],
      new Set(),
      cache
    );

    // Scope to ch1 and ch2 only
    const updated = bulkSetSourceStreamsEnabled(
      initial,
      'pengu',
      false,
      new Set(['vivo:1', 'vivo:2'])
    );

    expect(updated[0]).not.toBe(ch1);
    expect(updated[0].mappings[0].enabled).toBe(false);
    // Suggestion left untouched
    expect(updated[0].mappings[1].enabled).toBe(true);
    // Other addon left untouched
    expect(updated[0].mappings[2].enabled).toBe(true);
    // Already disabled -> exact same reference
    expect(updated[1]).toBe(ch2);
    // Outside channelIds scope -> exact same reference
    expect(updated[2]).toBe(ch3);

    const updatedMappings = buildVisibleChannelMappings(
      updated,
      initialMappings,
      new Set(),
      cache
    );
    expect(updatedMappings.find((m) => m.id === 'vivo:2')).toBe(
      initialMappings.find((m) => m.id === 'vivo:2')
    );
    expect(updatedMappings.find((m) => m.id === 'vivo:3')).toBe(
      initialMappings.find((m) => m.id === 'vivo:3')
    );
  });

  it('bulkUnlinkSourceStreams records rejectedStreams via unlinkChannelStream and preserves unchanged refs', () => {
    const cache: ChannelMappingProjectionCache = new WeakMap();
    const linked = makeChannel({
      id: 'vivo:1',
      name: 'Globo',
      canonicalAddonId: 'vivo',
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:hd',
        }),
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:sd',
        }),
        makeStream({
          addonId: 'ntc',
          addonName: 'NTC TV',
          channelId: 'ntc:1',
        }),
      ],
    });
    const ownBinding = makeChannel({
      id: 'pengu:own',
      name: 'Pengu Own',
      canonicalAddonId: 'pengu',
      sourceName: 'Pengu',
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:own',
        }),
      ],
    });
    const unaffected = makeChannel({
      id: 'vivo:2',
      name: 'SBT',
      canonicalAddonId: 'vivo',
      mappings: [
        makeStream({
          addonId: 'ntc',
          addonName: 'NTC TV',
          channelId: 'ntc:2',
        }),
      ],
    });
    const initial = [linked, ownBinding, unaffected];
    const initialMappings = buildVisibleChannelMappings(
      initial,
      [],
      new Set(),
      cache
    );

    const updated = bulkUnlinkSourceStreams(initial, 'pengu');

    expect(updated[0]).not.toBe(linked);
    expect(updated[0].mappings.map((m) => m.channelId)).toEqual(['ntc:1']);
    expect(updated[0].rejectedStreams).toEqual([
      { addonId: 'pengu', channelId: 'pengu:hd' },
      { addonId: 'pengu', channelId: 'pengu:sd' },
    ]);
    expect(
      updated[0].availableStreamSources?.map((source) => source.channelId)
    ).toEqual(['pengu:sd', 'pengu:hd']);

    // Own canonical binding cannot be unlinked -> exact same reference
    expect(updated[1]).toBe(ownBinding);
    // No pengu streams -> exact same reference
    expect(updated[2]).toBe(unaffected);

    const updatedMappings = buildVisibleChannelMappings(
      updated,
      initialMappings,
      new Set(),
      cache
    );
    expect(updatedMappings.find((m) => m.id === 'pengu:own')).toBe(
      initialMappings.find((m) => m.id === 'pengu:own')
    );
    expect(updatedMappings.find((m) => m.id === 'vivo:2')).toBe(
      initialMappings.find((m) => m.id === 'vivo:2')
    );
    expect(
      updatedMappings.find((m) => m.id === 'vivo:1')?.rejectedStreams
    ).toEqual([
      { addonId: 'pengu', channelId: 'pengu:hd' },
      { addonId: 'pengu', channelId: 'pengu:sd' },
    ]);
  });
});
