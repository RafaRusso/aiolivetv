import { describe, expect, it } from 'vitest';
import type { ChannelInfo } from '@/lib/api';
import {
  CUSTOM_CHANNEL_ID_PREFIX,
  MANUAL_STREAM_ADDON_ID,
  acceptAllSuggestionsInView,
  addPrimariesToChannelIds,
  asChannelsResponse,
  buildVisibleChannelMappings,
  bulkSetChannelsEnabled,
  bulkSetSourceStreamsEnabled,
  bulkUnlinkSourceStreams,
  clearAutomaticChannelMappings,
  compareChannelScans,
  countActiveChannelStreams,
  createChannelSourceResolver,
  createCustomChannelId,
  findDuplicateChannelGroups,
  findOrphanSourceChannels,
  formatChannelSourceOption,
  getChannelSourceLabel,
  getKnownChannelSources,
  getRemovedChannels,
  hideChannelMappings,
  isCustomChannelId,
  isValidPosterUrl,
  matchesChannelFilters,
  mergeDuplicateChannels,
  parseChannelNameForDedup,
  summarizeOrphansBySource,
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

describe('auto-deduplicate channels', () => {
  const dedupKey = (name: string) => parseChannelNameForDedup(name).key;

  it('normalizes prefixes, emojis, quality tags and accents, and reports the region apart', () => {
    for (const name of [
      'ESPN',
      '📺 BR | ESPN HD',
      'ESPN FHD',
      'BR: ESPN 4K H265 [1]',
      '[BR] ESPN (1) HEVC',
      'US | ESPN UHD',
      'PT | ESPN SD',
    ]) {
      expect(dedupKey(name)).toBe('espn');
    }
    expect(dedupKey('Globo São Paulo HD')).toBe(
      dedupKey('🇧🇷 BR | Globo Sao Paulo 4K')
    );

    const regions = (name: string) => parseChannelNameForDedup(name).regions;
    expect(regions('ESPN HD')).toEqual([]);
    expect(regions('HD | ESPN')).toEqual([]);
    expect(regions('🇧🇷 BR | ESPN')).toEqual(['br']);
    expect(regions('[USA] ESPN')).toEqual(['us']);
    expect(regions('ESPN 🇬🇧')).toEqual(['uk']);
    expect(regions('🏴󠁧󠁢󠁥󠁮󠁧󠁿 ESPN')).toEqual(['uk']);

    // Distinct numbered or regional variants must stay distinct
    expect(dedupKey('ESPN 2 HD')).toBe('espn 2');
    expect(dedupKey('ESPN (2)')).not.toBe(dedupKey('ESPN'));
    expect(dedupKey('ESPN (2)')).not.toBe(dedupKey('ESPN 2'));
    expect(dedupKey('HBO+ HD')).toBe('hbo+');
    expect(dedupKey('Globo SP HD')).not.toBe(dedupKey('Globo RJ HD'));
  });

  const groupedIds = (
    ...entries: Array<
      [id: string, name: string, overrides?: Partial<ChannelInfo>]
    >
  ) =>
    findDuplicateChannelGroups(
      entries.map(([id, name, overrides]) =>
        makeChannel({ id, name, ...overrides })
      )
    ).map((group) => [...group.channelIds].sort());

  it('B4: never merges channels from different countries', () => {
    expect(groupedIds(['br', 'BR | ESPN'], ['us', 'US | ESPN'])).toEqual([]);
    expect(
      groupedIds(['us', 'US: Fox News'], ['uk', 'UK: Fox News'])
    ).toEqual([]);
    expect(groupedIds(['br', 'BR | TNT'], ['pt', 'PT | TNT'])).toEqual([]);
    expect(groupedIds(['br', '🇧🇷 TNT'], ['us', '🇺🇸 TNT'])).toEqual([]);
    // The source metadata counts when the name says nothing.
    expect(
      groupedIds(
        ['br', 'ESPN', { country: 'BR' }],
        ['us', 'US | ESPN'],
        ['br2', '[BR] ESPN 4K']
      )
    ).toEqual([['br', 'br2']]);
  });

  it('B4: joins a channel without a country only when there is a single candidate country', () => {
    expect(
      groupedIds(['none', 'ESPN'], ['br', 'BR | ESPN HD'], ['br2', 'BRA: ESPN'])
    ).toEqual([['br', 'br2', 'none']]);
    expect(
      groupedIds(
        ['none', 'ESPN'],
        ['none2', 'ESPN HD'],
        ['br', 'BR | ESPN'],
        ['us', 'US | ESPN'],
        ['us2', 'US | ESPN HD']
      )
    ).toEqual([['us', 'us2']]);
  });

  it('B4: keeps numbered copies and non-Latin names apart, and still joins HD with 4K', () => {
    expect(groupedIds(['a', 'ESPN'], ['b', 'ESPN (2)'])).toEqual([]);
    expect(groupedIds(['a', 'ESPN 2'], ['b', 'ESPN (2)'])).toEqual([]);
    expect(groupedIds(['a', 'Матч 24'], ['b', 'Россия 24'])).toEqual([]);
    expect(groupedIds(['a', 'Матч 24 HD'], ['b', 'Матч 24'])).toEqual([
      ['a', 'b'],
    ]);

    const merged = mergeDuplicateChannels([
      makeChannel({
        id: 'hd',
        name: 'ESPN HD',
        mappings: [
          makeStream({ addonId: 'a', addonName: 'A', channelId: 'hd' }),
        ],
      }),
      makeChannel({
        id: '4k',
        name: 'ESPN 4K',
        mappings: [
          makeStream({ addonId: 'a', addonName: 'A', channelId: '4k' }),
        ],
      }),
    ]);
    expect(merged.channels).toHaveLength(1);
    expect(merged.channels[0].mappings.map((m) => m.channelId)).toEqual([
      'hd',
      '4k',
    ]);
  });

  it('B5: stays enabled when any merged channel was enabled', () => {
    const merged = (primaryEnabled: boolean, duplicateEnabled: boolean) =>
      mergeDuplicateChannels([
        makeChannel({
          id: 'guide',
          name: 'ESPN',
          epgProvider: true,
          enabled: primaryEnabled,
        }),
        makeChannel({
          id: 'dup',
          name: 'ESPN HD',
          enabled: duplicateEnabled,
        }),
      ]).channels[0];
    expect(merged(false, true)).toMatchObject({ id: 'guide', enabled: true });
    expect(merged(true, false).enabled).toBe(true);
    expect(merged(false, false).enabled).toBe(false);
  });

  it('B5: keeps the active version of a stream and links to unavailable sources', () => {
    const stream = (
      channelId: string,
      overrides: Partial<ChannelInfo['mappings'][number]> = {}
    ) =>
      makeStream({ addonId: 'a', addonName: 'A', channelId, ...overrides });
    const [channel] = mergeDuplicateChannels([
      makeChannel({
        id: 'guide',
        name: 'ESPN',
        epgProvider: true,
        mappings: [
          stream('off', { enabled: false }),
          stream('suggested', { confidence: 0.8 }),
          stream('on'),
        ],
      }),
      makeChannel({
        id: 'dup',
        name: 'ESPN HD',
        mappings: [
          stream('off'),
          stream('suggested'),
          stream('on', { enabled: false }),
          stream('source-down', { canStream: false }),
          stream('guide-only', { canStream: false, epgProvider: true }),
        ],
      }),
    ]).channels;
    expect(
      channel.mappings.map((m) => [m.channelId, m.enabled, m.confidence])
    ).toEqual([
      ['off', true, 1],
      ['suggested', true, 1],
      ['on', true, 1],
      ['source-down', true, 1],
    ]);
  });

  it('B5: keeps merged channels listed in saved orders and catalogs', () => {
    const groups = findDuplicateChannelGroups([
      makeChannel({ id: 'guide', name: 'ESPN', epgProvider: true }),
      makeChannel({ id: 'dup', name: 'ESPN HD' }),
    ]);
    expect(addPrimariesToChannelIds(['x', 'dup', 'y'], groups)).toEqual([
      'x',
      'guide',
      'dup',
      'y',
    ]);
    const complete = ['dup', 'guide'];
    expect(addPrimariesToChannelIds(complete, groups)).toBe(complete);
  });

  it('R1: hands logo, group and chosen guide to a primary that has none, and saves them', () => {
    const epgSource = { addonId: 'epg', channelId: 'espn' };
    const primary = makeChannel({
      id: 'guide',
      name: 'ESPN',
      epgProvider: true,
    });
    const duplicate = makeChannel({
      id: 'dup',
      name: 'ESPN HD',
      poster: 'https://example.com/dup.png',
      group: 'Sports',
      epgProvider: true,
      epgSource,
      epgMode: 'fallback',
    });
    const inherited = {
      poster: 'https://example.com/dup.png',
      group: 'Sports',
      epgSource,
      epgMode: 'fallback',
    };
    const merged = mergeDuplicateChannels([primary, duplicate]);
    expect(merged.channels[0]).toMatchObject({ id: 'guide', ...inherited });
    expect(
      buildVisibleChannelMappings(
        merged.channels,
        [],
        new Set(merged.customizedIds),
        new WeakMap()
      )[0]
    ).toMatchObject({ id: 'guide', ...inherited });

    const own = {
      poster: 'https://example.com/own.png',
      group: 'News',
      epgSource: { addonId: 'epg', channelId: 'own' },
    };
    const kept = mergeDuplicateChannels([{ ...primary, ...own }, duplicate]);
    expect(kept.channels[0]).toMatchObject(own);
    expect(kept.customizedIds).toEqual([]);

    // A chosen guide that is down must not replace one that works.
    expect(
      mergeDuplicateChannels([primary, { ...duplicate, epgProvider: false }])
        .channels[0].epgSource
    ).toBeUndefined();
  });

  it('R2: preserves rejections from every merged channel', () => {
    const suggestion = (channelId: string) =>
      makeStream({ addonId: 'a', addonName: 'A', channelId, confidence: 0.8 });
    const [channel] = mergeDuplicateChannels([
      makeChannel({
        id: 'guide',
        name: 'ESPN',
        epgProvider: true,
        mappings: [suggestion('no-2')],
        rejectedStreams: [{ addonId: 'a', channelId: 'no-1' }],
      }),
      makeChannel({
        id: 'dup',
        name: 'ESPN HD',
        mappings: [suggestion('no-1'), suggestion('maybe')],
        rejectedStreams: [{ addonId: 'a', channelId: 'no-2' }],
      }),
    ]).channels;
    expect(channel.mappings.map((m) => m.channelId)).toEqual(['maybe']);
    expect(channel.rejectedStreams).toEqual([
      { addonId: 'a', channelId: 'no-1' },
      { addonId: 'a', channelId: 'no-2' },
    ]);

    // Unlinking the other channel's own stream means "not the same channel".
    expect(
      findDuplicateChannelGroups([
        makeChannel({
          id: 'guide',
          name: 'ESPN',
          epgProvider: true,
          rejectedStreams: [{ addonId: 'a', channelId: 'dup' }],
        }),
        makeChannel({
          id: 'dup',
          name: 'ESPN HD',
          mappings: [
            makeStream({ addonId: 'a', addonName: 'A', channelId: 'dup' }),
          ],
        }),
      ])
    ).toEqual([]);
  });

  it('merges Pengu/NTC duplicates into canonical Vivo TV guide channel, deduplicates streams, preserves manual streams and WeakMap refs', () => {
    const cache: ChannelMappingProjectionCache = new WeakMap();
    const vivoStream = makeStream({
      addonId: 'vivo-stream',
      addonName: 'Vivo Stream',
      channelId: 'vivo:espn-1',
    });
    const penguStream = makeStream({
      addonId: 'pengu',
      addonName: 'Pengu',
      channelId: 'pengu:espn-hd',
    });
    const ntcStream = makeStream({
      addonId: 'ntc',
      addonName: 'NTC TV',
      channelId: 'ntc:espn-fhd',
    });
    const manualHls = makeStream({
      addonId: MANUAL_STREAM_ADDON_ID,
      addonName: 'Manual HLS',
      channelId: 'manual:https%3A%2F%2Fcdn.example.com%2Fespn.m3u8',
      name: 'Backup HLS',
      confidence: 0,
      url: 'https://cdn.example.com/espn.m3u8',
      headers: { Referer: 'https://cdn.example.com/' },
    });

    const penguEspn = makeChannel({
      id: 'pengu:espn-hd',
      name: '📺 BR | ESPN HD',
      canonicalAddonId: 'pengu',
      sourceName: 'Pengu',
      epgProvider: false,
      mappings: [penguStream, manualHls],
    });
    const vivoEspn = makeChannel({
      id: 'vivo:espn',
      name: 'ESPN',
      canonicalAddonId: 'vivo',
      sourceName: 'Vivo TV',
      epgProvider: true,
      mappings: [vivoStream],
    });
    const ntcEspn = makeChannel({
      id: 'ntc:espn-fhd',
      name: 'ESPN FHD',
      canonicalAddonId: 'ntc',
      sourceName: 'NTC TV',
      epgProvider: false,
      // Contains a duplicate of penguStream + a duplicate manual URL + its own unique ntcStream
      mappings: [
        penguStream,
        {
          ...manualHls,
          id: 'manual:dup',
          channelId: 'manual:dup',
        },
        ntcStream,
      ],
    });
    const unaffectedSbt = makeChannel({
      id: 'vivo:sbt',
      name: 'SBT',
      canonicalAddonId: 'vivo',
      sourceName: 'Vivo TV',
      epgProvider: true,
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:sbt',
        }),
      ],
    });

    const initial = [penguEspn, vivoEspn, ntcEspn, unaffectedSbt];
    const initialMappings = buildVisibleChannelMappings(
      initial,
      [],
      new Set(),
      cache
    );

    const groups = findDuplicateChannelGroups(initial);
    expect(groups).toEqual([
      {
        key: 'espn',
        name: 'ESPN',
        primaryId: 'vivo:espn',
        duplicateIds: ['pengu:espn-hd', 'ntc:espn-fhd'],
        channelIds: ['vivo:espn', 'pengu:espn-hd', 'ntc:espn-fhd'],
      },
    ]);

    const merged = mergeDuplicateChannels(initial);
    expect(merged.mergedCount).toBe(2);
    expect(merged.channels.map((c) => c.id)).toEqual(['vivo:espn', 'vivo:sbt']);

    // Primary channel now has all 4 unique streams (vivo + pengu + manual HLS + ntc) without duplicates
    const mergedEspn = merged.channels[0];
    expect(mergedEspn.mappings.map((m) => `${m.addonId}:${m.channelId}`)).toEqual(
      [
        'vivo-stream:vivo:espn-1',
        'pengu:pengu:espn-hd',
        'manual:manual:https%3A%2F%2Fcdn.example.com%2Fespn.m3u8',
        'ntc:ntc:espn-fhd',
      ]
    );
    expect(mergedEspn.mappings[2]).toMatchObject({
      url: 'https://cdn.example.com/espn.m3u8',
      headers: { Referer: 'https://cdn.example.com/' },
    });

    // Extra duplicates are returned as hidden: true, enabled: false
    expect(merged.hiddenChannels).toEqual([
      {
        id: 'pengu:espn-hd',
        canonicalAddonId: 'pengu',
        name: '📺 BR | ESPN HD',
        poster: undefined,
        sourceName: 'Pengu',
        hidden: true,
        enabled: false,
      },
      {
        id: 'ntc:espn-fhd',
        canonicalAddonId: 'ntc',
        name: 'ESPN FHD',
        poster: undefined,
        sourceName: 'NTC TV',
        hidden: true,
        enabled: false,
      },
    ]);

    // Unaffected channel keeps exact reference and WeakMap cache hit
    expect(merged.channels[1]).toBe(unaffectedSbt);
    const updatedMappings = buildVisibleChannelMappings(
      merged.channels,
      initialMappings,
      new Set(),
      cache
    );
    expect(updatedMappings.find((m) => m.id === 'vivo:sbt')).toBe(
      initialMappings.find((m) => m.id === 'vivo:sbt')
    );

    // Re-running on deduplicated list is a referential no-op
    const secondPass = mergeDuplicateChannels(merged.channels);
    expect(secondPass.mergedCount).toBe(0);
    expect(secondPass.channels).toBe(merged.channels);
  });

  it('prefers cleaner name over noisy name, then more active streams, then original order, and ignores hidden channels', () => {
    const noisyManyStreams = makeChannel({
      id: 'pengu:cnn',
      name: '📺 BR | CNN HD',
      epgProvider: false,
      mappings: [
        makeStream({ addonId: 'pengu', addonName: 'Pengu', channelId: 'p1' }),
        makeStream({ addonId: 'pengu', addonName: 'Pengu', channelId: 'p2' }),
      ],
    });
    const cleanNoStreams = makeChannel({
      id: 'clean:cnn',
      name: 'CNN',
      epgProvider: false,
      mappings: [],
    });
    const hiddenDup = {
      ...makeChannel({
        id: 'hidden:cnn',
        name: 'CNN 4K',
        epgProvider: true,
      }),
      hidden: true,
    };

    const [group] = findDuplicateChannelGroups([
      noisyManyStreams,
      cleanNoStreams,
      hiddenDup,
    ]);
    expect(group.primaryId).toBe('clean:cnn');
    expect(group.duplicateIds).toEqual(['pengu:cnn']);

    // Same guide + same cleanliness -> more active streams wins
    const oneStream = makeChannel({
      id: 's1:band',
      name: 'Band',
      mappings: [
        makeStream({ addonId: 'a', addonName: 'A', channelId: 'a1' }),
      ],
    });
    const twoStreams = makeChannel({
      id: 's2:band',
      name: 'Band',
      mappings: [
        makeStream({ addonId: 'a', addonName: 'A', channelId: 'a1' }),
        makeStream({ addonId: 'b', addonName: 'B', channelId: 'b1' }),
      ],
    });
    expect(findDuplicateChannelGroups([oneStream, twoStreams])[0].primaryId).toBe(
      's2:band'
    );
  });
});

describe('orphan source channels', () => {
  type Presets = Parameters<typeof createChannelSourceResolver>[0]['presets'];
  const preset = (instanceId: string, enabled: boolean, name?: string) => ({
    type: 'm3u',
    instanceId,
    enabled,
    options: name ? { name } : {},
  });
  const resolver = (
    presets: ReturnType<typeof preset>[],
    options: Partial<Parameters<typeof createChannelSourceResolver>[0]> = {}
  ) =>
    createChannelSourceResolver({
      sources: [],
      presets: presets as Presets,
      ...options,
    });
  const channelFrom = (
    canonicalAddonId: string,
    overrides: Partial<ChannelInfo> = {}
  ) =>
    makeChannel({
      id: `${canonicalAddonId}:espn`,
      name: 'ESPN',
      canonicalAddonId,
      ...overrides,
    });

  it('flags disabled and missing sources, never custom or hidden channels', () => {
    const resolve = resolver([
      preset('a1b', true),
      preset('c2d', false, 'NTC TV'),
    ]);
    const orphans = findOrphanSourceChannels(
      [
        channelFrom('a1b0f9e'),
        channelFrom('c2d0f9e'),
        channelFrom('c2d1111'),
        channelFrom('fff0f9e', { sourceName: 'Mi.tv' }),
        channelFrom(MANUAL_STREAM_ADDON_ID),
        channelFrom('fff0f9e', { id: 'legacy-custom', custom: true }),
        { ...channelFrom('fff0f9e', { id: 'hidden' }), hidden: true },
      ],
      resolve
    );
    expect(orphans.map((channel) => channel.id)).toEqual([
      'c2d0f9e:espn',
      'c2d1111:espn',
      'fff0f9e:espn',
    ]);
    // B1: the confirmation separates "turned off" from "gone", per source.
    expect(summarizeOrphansBySource(orphans, resolve)).toEqual([
      { key: 'c2d', label: 'NTC TV', status: 'disabled', count: 2 },
      { key: 'fff0f9e', label: 'Mi.tv', status: 'missing', count: 1 },
    ]);
  });

  it('B1: hides orphans with everything needed to restore them', () => {
    const saved = {
      id: 'c2d0f9e:espn',
      canonicalAddonId: 'c2d0f9e',
      enabled: true,
      name: 'My ESPN',
      poster: 'https://example.com/espn.png',
      group: 'Sports',
      epgSource: { addonId: 'epg', channelId: 'espn' },
      epgMode: 'fallback' as const,
      streams: [{ addonId: 'a1b0f9e', channelId: 'x', confidence: 1 }],
      rejectedStreams: [{ addonId: 'a1b0f9e', channelId: 'y' }],
    };
    const other = { id: 'other', canonicalAddonId: 'a1b0f9e', enabled: true };
    const orphans = findOrphanSourceChannels(
      [saved, other],
      resolver([preset('a1b', true), preset('c2d', false)])
    );
    expect(orphans).toEqual([saved]);

    const next = hideChannelMappings(
      [saved, other],
      [saved, other],
      new Set(orphans.map((channel) => channel.id)),
      []
    );
    expect(next).toEqual([other, { ...saved, hidden: true, enabled: false }]);
    expect(getRemovedChannels(next)).toEqual([
      expect.objectContaining({ id: saved.id, name: 'My ESPN' }),
    ]);
  });

  it('B1: keeps links of a hidden channel that was never saved', () => {
    const channel = channelFrom('a1b0f9e', {
      mappings: [
        makeStream({ addonId: 'a1b0f9e', addonName: 'A', channelId: 'x' }),
      ],
      rejectedStreams: [{ addonId: 'a1b0f9e', channelId: 'y' }],
    });
    expect(
      hideChannelMappings([], [], new Set([channel.id]), [channel])
    ).toEqual([
      expect.objectContaining({
        id: channel.id,
        hidden: true,
        name: 'ESPN',
        streams: [
          { addonId: 'a1b0f9e', channelId: 'x', confidence: 1, enabled: true },
        ],
        rejectedStreams: [{ addonId: 'a1b0f9e', channelId: 'y' }],
      }),
    ]);
  });

  it('B2: follows the server and keeps channels with a manual stream or a live link to their own ID', () => {
    const resolve = resolver([preset('a1b', true), preset('c2d', false)]);
    const url = 'https://example.com/espn.m3u8';
    const manual = makeStream({
      addonId: MANUAL_STREAM_ADDON_ID,
      addonName: 'Manual HLS',
      channelId: 'manual:1',
      url,
      enabled: false,
    });
    const saved = (id: string, streams: object[]) => ({
      id,
      canonicalAddonId: 'c2d0f9e',
      streams: streams as { addonId: string; channelId: string }[],
    });
    expect(
      findOrphanSourceChannels(
        [channelFrom('c2d0f9e', { mappings: [manual] })],
        resolve
      )
    ).toEqual([]);
    expect(
      findOrphanSourceChannels(
        [
          saved('manual', [{ addonId: 'manual', channelId: 'manual:1', url }]),
          saved('live', [{ addonId: 'a1b0f9e', channelId: 'live' }]),
          saved('dead', [{ addonId: 'c2d0f9e', channelId: 'dead' }]),
          saved('elsewhere', [{ addonId: 'a1b0f9e', channelId: 'x' }]),
        ],
        resolve
      ).map((channel) => channel.id)
    ).toEqual(['dead', 'elsewhere']);
  });

  it('B3: an enabled source that failed or is still loading never produces orphans', () => {
    const channel = channelFrom('a1b0f9e');
    // No diagnostics at all: only the preset, whose ID lacks the addon hash.
    expect(
      findOrphanSourceChannels([channel], resolver([preset('a1b', true)]))
    ).toEqual([]);
    // A preset ID that is merely a prefix does not own the channel.
    expect(
      findOrphanSourceChannels([channel], resolver([preset('a1', true)]))
    ).toEqual([channel]);
    // Reported by the server, even if this config does not list its preset.
    expect(
      findOrphanSourceChannels(
        [channel],
        resolver([], { sources: [{ instanceId: 'a1b0f9e' }] })
      )
    ).toEqual([]);
  });

  it('B3: channels of a source that stopped responding are neither missing nor orphans and keep their saved mapping', () => {
    const lost = channelFrom('a1b0f9e');
    const kept = channelFrom('c2d0f9e');
    const source = (instanceId: string) => ({
      instanceId,
      name: instanceId,
      contributesChannels: true,
      canStream: false,
      epgProvider: false,
      ok: true,
      durationMs: 1,
      fetchedAt: '2026-12-29T00:00:00.000Z',
      channelCount: 1,
      streamCount: 0,
    });
    const before = {
      ...asChannelsResponse([lost, kept]),
      sources: [source('a1b0f9e'), source('c2d0f9e')],
    };
    const after = {
      ...asChannelsResponse([kept]),
      sources: [
        { ...source('a1b0f9e'), ok: false, truncated: true, issue: 'timeout' as const },
        source('c2d0f9e'),
      ],
      scan: { durationMs: 7000, budgetMs: null, truncated: true },
    };
    expect(compareChannelScans(before, after)).toMatchObject({
      removed: [],
      incomplete: true,
    });
    const saved = {
      id: lost.id,
      canonicalAddonId: 'a1b0f9e',
      enabled: true,
      streams: [{ addonId: 'a1b0f9e', channelId: lost.id, confidence: 1 }],
    };
    expect(
      buildVisibleChannelMappings(
        after.channels,
        [saved],
        new Set(),
        new WeakMap()
      )
    ).toContainEqual(saved);
    expect(
      findOrphanSourceChannels(
        [saved],
        resolver([preset('a1b', true), preset('c2d', true)], {
          sources: after.sources,
        })
      )
    ).toEqual([]);
  });

  it('B3: sources that may come from a parent config are left alone', () => {
    const channel = channelFrom('fff0f9e');
    const parent = (presets: 'inherit' | 'extend' | 'override') =>
      ({
        uuid: '00000000-0000-4000-8000-000000000000',
        password: 'x',
        mergeStrategies: { presets },
      }) as Parameters<typeof createChannelSourceResolver>[0]['parentConfig'];
    for (const strategy of ['inherit', 'extend'] as const) {
      expect(
        findOrphanSourceChannels(
          [channel],
          resolver([], { parentConfig: parent(strategy) })
        )
      ).toEqual([]);
    }
    expect(
      findOrphanSourceChannels(
        [channel],
        resolver([], { parentConfig: parent('override') })
      )
    ).toEqual([channel]);
  });
});

describe('acceptAllSuggestionsInView and countActiveChannelStreams', () => {
  it('accepts visible suggestions only for filtered channels while preserving untouched channel references', () => {
    const cache: ChannelMappingProjectionCache = new WeakMap();
    const inViewWithSuggestion = makeChannel({
      id: 'vivo:1',
      name: 'Globo',
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:globo',
          confidence: 0.85,
        }),
        makeStream({
          addonId: 'low',
          addonName: 'Low',
          channelId: 'low:globo',
          confidence: 0.6,
        }),
        makeStream({
          addonId: MANUAL_STREAM_ADDON_ID,
          addonName: 'Manual HLS',
          channelId: 'manual:1',
          confidence: 0,
          url: 'https://example.com/globo.m3u8',
        }),
      ],
    });
    const inViewNoSuggestion = makeChannel({
      id: 'vivo:2',
      name: 'SBT',
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:sbt',
          confidence: 1,
        }),
      ],
    });
    const outOfViewWithSuggestion = makeChannel({
      id: 'vivo:3',
      name: 'Band',
      mappings: [
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'pengu:band',
          confidence: 0.82,
        }),
      ],
    });

    const initial = [
      inViewWithSuggestion,
      inViewNoSuggestion,
      outOfViewWithSuggestion,
    ];
    const initialMappings = buildVisibleChannelMappings(
      initial,
      [],
      new Set(),
      cache
    );

    const updated = acceptAllSuggestionsInView(
      initial,
      new Set(['vivo:1', 'vivo:2'])
    );

    expect(updated[0]).not.toBe(inViewWithSuggestion);
    expect(updated[0].mappings[0].confidence).toBe(1);
    // Low-confidence hidden suggestion stays untouched
    expect(updated[0].mappings[1].confidence).toBe(0.6);
    // Manual stream stays confidence 0
    expect(updated[0].mappings[2].confidence).toBe(0);

    // Untouched channels keep exact references & WeakMap cache hits
    expect(updated[1]).toBe(inViewNoSuggestion);
    expect(updated[2]).toBe(outOfViewWithSuggestion);
    expect(updated[2].mappings[0].confidence).toBe(0.82);

    const updatedMappings = buildVisibleChannelMappings(
      updated,
      initialMappings,
      new Set(),
      cache
    );
    expect(updatedMappings.find((m) => m.id === 'vivo:2')).toBe(
      initialMappings.find((m) => m.id === 'vivo:2')
    );

    // No-op returns exact same array reference
    expect(acceptAllSuggestionsInView(updated, new Set(['vivo:1', 'vivo:2']))).toBe(
      updated
    );
  });

  it('counts only enabled playable non-suggestion streams', () => {
    const channel = makeChannel({
      id: 'vivo:1',
      name: 'Test',
      mappings: [
        makeStream({
          addonId: 'epg',
          addonName: 'EPG',
          channelId: 'epg:1',
          canStream: false,
          epgProvider: true,
        }),
        makeStream({
          addonId: 'disabled',
          addonName: 'Disabled',
          channelId: 'd:1',
          enabled: false,
        }),
        makeStream({
          addonId: 'sugg',
          addonName: 'Suggested',
          channelId: 's:1',
          confidence: 0.85,
        }),
      ],
    });
    expect(countActiveChannelStreams(channel)).toBe(0);

    const withActive = {
      ...channel,
      mappings: [
        ...channel.mappings,
        makeStream({
          addonId: 'pengu',
          addonName: 'Pengu',
          channelId: 'p:1',
          confidence: 1,
        }),
      ],
    };
    expect(countActiveChannelStreams(withActive)).toBe(1);
  });
});
