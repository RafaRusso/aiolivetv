import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserData } from '../db/schemas.js';
import type { AIOStreamsContext } from './types.js';

const fixture = vi.hoisted(() => {
  process.env.BASE_URL = 'http://127.0.0.1:3000';
  process.env.EXPORT_ENABLED = 'true';
  return {
    getCatalog: vi.fn(),
    getCatalogResponse: vi.fn(),
    getMeta: vi.fn(),
    getStreams: vi.fn(),
    caches: new Map<string, Map<string, unknown>>(),
  };
});

vi.mock('../db/repositories/settings.js', () => ({
  SettingsRepository: {
    getVersion: async () => 1,
    getAll: async () => [],
  },
}));

vi.mock('../utils/cache.js', () => ({
  Cache: {
    getInstance: (name: string) => {
      let store = fixture.caches.get(name);
      if (!store) {
        store = new Map();
        fixture.caches.set(name, store);
      }
      return {
        get: async (key: string) => store!.get(key),
        set: async (key: string, value: unknown) => {
          store!.set(key, value);
        },
        delete: async (key: string) => store!.delete(key),
        clear: async () => store!.clear(),
        wrap: async <T>(
          fn: (...args: unknown[]) => Promise<T>,
          key: string
        ) => {
          if (store!.has(key)) return store!.get(key) as T;
          const result = await fn();
          store!.set(key, result);
          return result;
        },
      };
    },
  },
}));

vi.mock('./wrapper.js', () => ({
  Wrapper: class {
    constructor(private addon: { instanceId?: string; name?: string }) {}
    getCatalog(...args: unknown[]) {
      return fixture.getCatalog(this.addon.instanceId, ...args);
    }
    getCatalogResponse(...args: unknown[]) {
      return fixture.getCatalogResponse(this.addon.instanceId, ...args);
    }
    getMeta(...args: unknown[]) {
      return fixture.getMeta(this.addon.instanceId, ...args);
    }
    getStreams(...args: unknown[]) {
      return fixture.getStreams(this.addon.instanceId, ...args);
    }
  },
}));

import { AIOStreams } from './index.js';
import { settingsStore } from '../config/index.js';
import { UserDataSchema } from '../db/schemas.js';
import { getCatalog, getMergedCatalog } from './catalog.js';
import { getMeta, getStreams } from './resources.js';
import { buildResources } from './setup.js';
import {
  LIVE_TV_MERGED_CATALOG_ID,
  CHANNEL_ID_PREFIX,
  CUSTOM_CHANNEL_ID_PREFIX,
} from '../utils/identity.js';
import { MANUAL_STREAM_ADDON_ID } from './channelMappings.js';
import { buildM3uForUser, buildXmltvForUser } from '../export/service.js';
import { mergedCatalogCache } from './caches.js';

function makeCustomOnlyUserData(
  overrides: Partial<UserData> = {}
): UserData {
  return UserDataSchema.parse({
    uuid: '00000000-0000-4000-8000-000000000001',
    presets: [],
    sortCriteria: { global: [] },
    formatter: { id: 'gdrive' },
    channelMappings: [
      {
        id: `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
        custom: true,
        canonicalAddonId: MANUAL_STREAM_ADDON_ID,
        name: 'CazéTV',
        poster: 'https://cdn.example/caze.png',
        group: 'Esportes',
        streams: [
          {
            addonId: MANUAL_STREAM_ADDON_ID,
            channelId: 'manual:caze-1',
            url: 'https://live.example/caze.m3u8',
            name: 'CazéTV FHD',
          },
        ],
      },
    ],
    ...overrides,
  });
}

beforeAll(async () => {
  await settingsStore.initialise();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await mergedCatalogCache.clear();
});

describe('custom channels with zero presets', () => {
  it('exposes merged live-tv catalog and catalog/meta/stream resources in manifest', async () => {
    const aio = await new AIOStreams(makeCustomOnlyUserData()).initialise();

    const resources = aio.getResources();
    for (const name of ['catalog', 'meta', 'stream'] as const) {
      expect(resources).toContainEqual({
        name,
        types: ['tv'],
        idPrefixes: [CHANNEL_ID_PREFIX],
      });
    }

    const catalogs = aio.getCatalogs();
    const merged = catalogs.find((c) => c.id === LIVE_TV_MERGED_CATALOG_ID);
    expect(merged).toBeDefined();
    expect(merged?.type).toBe('tv');
    expect(merged?.extra).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'skip' }),
        expect.objectContaining({ name: 'search' }),
        expect.objectContaining({ name: 'genre', options: ['Esportes'] }),
      ])
    );
  });

  it('does not create merged catalog or resources when all custom channels are hidden or disabled', async () => {
    const aio = await new AIOStreams(
      makeCustomOnlyUserData({
        channelMappings: [
          {
            id: `${CUSTOM_CHANNEL_ID_PREFIX}off`,
            custom: true,
            enabled: false,
            name: 'Off',
          },
          {
            id: `${CUSTOM_CHANNEL_ID_PREFIX}hid`,
            custom: true,
            hidden: true,
            name: 'Hidden',
          },
        ],
      })
    ).initialise();

    expect(aio.getCatalogs()).toEqual([]);
    expect(aio.getResources()).toEqual([]);
  });

  it('serves custom channels in catalog browse, genre, search, group merge, collections and date guide', async () => {
    const userData = makeCustomOnlyUserData({
      channelMappings: [
        ...makeCustomOnlyUserData().channelMappings!,
        {
          id: `${CUSTOM_CHANNEL_ID_PREFIX}news`,
          custom: true,
          canonicalAddonId: MANUAL_STREAM_ADDON_ID,
          name: 'Jornal Local',
          group: 'Noticias',
          streams: [
            {
              addonId: MANUAL_STREAM_ADDON_ID,
              channelId: 'manual:news-1',
              url: 'https://live.example/news.m3u8',
            },
          ],
        },
        {
          id: `${CUSTOM_CHANNEL_ID_PREFIX}hidden`,
          custom: true,
          hidden: true,
          name: 'Hidden Channel',
        },
      ],
      channelOrder: [
        `${CUSTOM_CHANNEL_ID_PREFIX}news`,
        `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
      ],
    });
    const aio = await new AIOStreams(userData).initialise();

    const browse = await aio.getCatalog('tv', LIVE_TV_MERGED_CATALOG_ID);
    expect(browse.success).toBe(true);
    expect(browse.data.map((i) => i.id)).toEqual([
      `${CUSTOM_CHANNEL_ID_PREFIX}news`,
      `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
    ]);
    expect(browse.data[1]).toMatchObject({
      id: `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
      type: 'tv',
      name: 'CazéTV',
      poster: 'https://cdn.example/caze.png',
      logo: 'https://cdn.example/caze.png',
      genres: ['Esportes'],
    });

    const byGenre = await aio.getCatalog(
      'tv',
      LIVE_TV_MERGED_CATALOG_ID,
      'genre=Esportes'
    );
    expect(byGenre.data.map((i) => i.id)).toEqual([
      `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
    ]);

    const byNameSearch = await aio.getCatalog(
      'tv',
      LIVE_TV_MERGED_CATALOG_ID,
      'search=caz%C3%A9'
    );
    expect(byNameSearch.data.map((i) => i.id)).toEqual([
      `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
    ]);

    const byGroupSearch = await aio.getCatalog(
      'tv',
      LIVE_TV_MERGED_CATALOG_ID,
      'search=NOTIC'
    );
    expect(byGroupSearch.data.map((i) => i.id)).toEqual([
      `${CUSTOM_CHANNEL_ID_PREFIX}news`,
    ]);

    const noMatchSearch = await aio.getCatalog(
      'tv',
      LIVE_TV_MERGED_CATALOG_ID,
      'search=inexistente'
    );
    expect(noMatchSearch.success).toBe(true);
    expect(noMatchSearch.data).toEqual([]);

    const guide = await aio.getCatalog(
      'tv',
      LIVE_TV_MERGED_CATALOG_ID,
      'date=2026-10-07'
    );
    expect(guide.success).toBe(true);
    expect(guide.metasDetailed?.map((i) => i.id)).toEqual([
      `${CUSTOM_CHANNEL_ID_PREFIX}news`,
      `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
    ]);
    expect(guide.metasDetailed?.[0].videos).toEqual([]);
  });

  it('returns synthetic meta with type=tv and logo, and returns manual stream with zero presets', async () => {
    const aio = await new AIOStreams(makeCustomOnlyUserData()).initialise();

    const meta = await aio.getMeta('tv', `${CUSTOM_CHANNEL_ID_PREFIX}caze`);
    expect(meta.success).toBe(true);
    expect(meta.data).toEqual({
      id: `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
      type: 'tv',
      name: 'CazéTV',
      poster: 'https://cdn.example/caze.png',
      logo: 'https://cdn.example/caze.png',
      genres: ['Esportes'],
      videos: [],
      behaviorHints: {
        defaultVideoId: `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
        hasScheduledVideos: false,
      },
    });

    const streamRes = await aio.getStreams(
      `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
      'tv'
    );
    expect(streamRes.success).toBe(true);
    expect(streamRes.data.streams).toHaveLength(1);
    expect(streamRes.data.streams[0].url).toBe(
      'https://live.example/caze.m3u8'
    );
    expect(fixture.getMeta).not.toHaveBeenCalled();
    expect(fixture.getCatalog).not.toHaveBeenCalled();
    expect(fixture.getStreams).not.toHaveBeenCalled();
  });

  it('includes custom channel in M3U and XMLTV exports', async () => {
    const userData = makeCustomOnlyUserData();

    const m3u = await buildM3uForUser('export-tok', userData);
    expect(m3u.body).toContain('#EXTM3U');
    expect(m3u.body).toContain(`tvg-id="${CUSTOM_CHANNEL_ID_PREFIX}caze"`);
    expect(m3u.body).toContain('tvg-name="CazéTV"');
    expect(m3u.body).toContain('tvg-logo="https://cdn.example/caze.png"');
    expect(m3u.body).toContain('group-title="Esportes"');
    expect(m3u.body).toContain(
      encodeURIComponent(`${CUSTOM_CHANNEL_ID_PREFIX}caze`)
    );

    const xmltv = await buildXmltvForUser('export-tok', userData);
    expect(xmltv.body).toContain(`<channel id="${CUSTOM_CHANNEL_ID_PREFIX}caze">`);
    expect(xmltv.body).toContain('<display-name>CazéTV</display-name>');
    expect(xmltv.body).toContain(
      '<icon src="https://cdn.example/caze.png" />'
    );
  });
});

describe('custom channels alongside external addons', () => {
  function buildContextWithExternalAddons(
    userData: UserData
  ): AIOStreamsContext {
    const aio = new AIOStreams(userData);
    const ctx = (aio as unknown as { ctx: AIOStreamsContext }).ctx;
    ctx.addons = [
      {
        instanceId: 'ext-stream',
        name: 'External Streams',
        manifestUrl: 'https://ext-stream.test/manifest.json',
        enabled: true,
        timeout: 5000,
        preset: { id: 'ext-stream-preset', type: 'm3u', options: {} },
      },
      {
        instanceId: 'epg-guide',
        name: 'EPG Guide',
        manifestUrl: 'https://epg.test/manifest.json',
        enabled: true,
        timeout: 5000,
        preset: { id: 'epg-preset', type: 'xmltv', options: {} },
      },
    ];
    ctx.manifests = {
      'ext-stream': {
        id: 'ext.stream',
        name: 'External Streams',
        version: '1.0.0',
        description: 'External',
        types: ['tv'],
        resources: ['catalog', 'meta', 'stream'],
        idPrefixes: [CHANNEL_ID_PREFIX],
        catalogs: [
          {
            id: 'channels',
            type: 'tv',
            name: 'External',
            extra: [{ name: 'skip' }, { name: 'search' }],
          },
        ],
      },
      'epg-guide': {
        id: 'epg.guide',
        name: 'EPG Guide',
        version: '1.0.0',
        description: 'Guide',
        types: ['tv'],
        resources: ['catalog', 'meta'],
        idPrefixes: [CHANNEL_ID_PREFIX],
        behaviorHints: { epgProvider: true },
        catalogs: [
          {
            id: 'guide',
            type: 'tv',
            name: 'Guide',
            extra: [{ name: 'skip' }, { name: 'date' }],
          },
        ],
      },
    };
    buildResources(ctx);
    ctx.isInitialised = true;
    return ctx;
  }

  it('never scans external stream or meta addons for a custom channel without explicit bindings', async () => {
    const userData = makeCustomOnlyUserData({
      channelMappings: [
        {
          id: `${CUSTOM_CHANNEL_ID_PREFIX}bbc`,
          custom: true,
          canonicalAddonId: MANUAL_STREAM_ADDON_ID,
          name: 'BBC News',
          poster: 'https://cdn.example/bbc.png',
          group: 'News',
          streams: [
            {
              addonId: MANUAL_STREAM_ADDON_ID,
              channelId: 'manual:bbc',
              url: 'https://live.example/bbc.m3u8',
              name: 'BBC Manual',
            },
          ],
        },
      ],
    });
    const ctx = buildContextWithExternalAddons(userData);

    const meta = await getMeta(ctx, 'tv', `${CUSTOM_CHANNEL_ID_PREFIX}bbc`);
    expect(meta.success).toBe(true);
    expect(meta.data?.name).toBe('BBC News');
    expect(fixture.getMeta).not.toHaveBeenCalled();

    const streamRes = await getStreams(
      ctx,
      `${CUSTOM_CHANNEL_ID_PREFIX}bbc`,
      'tv'
    );
    expect(streamRes.success).toBe(true);
    expect(streamRes.data.streams).toHaveLength(1);
    expect(streamRes.data.streams[0].url).toBe('https://live.example/bbc.m3u8');
    expect(fixture.getCatalog).not.toHaveBeenCalled();
    expect(fixture.getStreams).not.toHaveBeenCalled();
    expect(fixture.getMeta).not.toHaveBeenCalled();
  });

  it('uses epgSource only when configured and overrides name, poster, logo and group', async () => {
    const start = '2026-10-07T12:00:00.000Z';
    const end = '2026-10-07T13:00:00.000Z';
    fixture.getMeta.mockResolvedValue({
      id: 'aiolivetv:epg-bbc',
      type: 'tv',
      name: 'EPG Original Name',
      poster: 'https://epg.test/old.png',
      genres: ['Original Group'],
      videos: [
        {
          id: 'prog-1',
          title: 'Evening News',
          startTime: start,
          endTime: end,
        },
      ],
    });

    const userData = makeCustomOnlyUserData({
      channelMappings: [
        {
          id: `${CUSTOM_CHANNEL_ID_PREFIX}bbc`,
          custom: true,
          canonicalAddonId: MANUAL_STREAM_ADDON_ID,
          name: 'My BBC',
          poster: 'https://cdn.example/my-bbc.png',
          group: 'Custom News',
          epgSource: {
            addonId: 'epg-guide',
            channelId: 'aiolivetv:epg-bbc',
          },
          streams: [
            {
              addonId: MANUAL_STREAM_ADDON_ID,
              channelId: 'manual:bbc',
              url: 'https://live.example/bbc.m3u8',
            },
          ],
        },
      ],
    });
    const ctx = buildContextWithExternalAddons(userData);

    const meta = await getMeta(ctx, 'tv', `${CUSTOM_CHANNEL_ID_PREFIX}bbc`);
    expect(meta.success).toBe(true);
    expect(fixture.getMeta).toHaveBeenCalledTimes(1);
    expect(fixture.getMeta).toHaveBeenCalledWith(
      'epg-guide',
      'tv',
      'aiolivetv:epg-bbc'
    );
    expect(meta.data).toMatchObject({
      id: `${CUSTOM_CHANNEL_ID_PREFIX}bbc`,
      type: 'tv',
      name: 'My BBC',
      poster: 'https://cdn.example/my-bbc.png',
      logo: 'https://cdn.example/my-bbc.png',
      genres: ['Custom News'],
      videos: [
        expect.objectContaining({
          id: `${CUSTOM_CHANNEL_ID_PREFIX}bbc:epg:${start}`,
          title: 'Evening News',
        }),
      ],
    });
  });

  it('does not abort search or browse on allFailed when custom channels match', async () => {
    fixture.getCatalogResponse.mockRejectedValue(
      new Error('Upstream unreachable')
    );

    const ctx = buildContextWithExternalAddons(makeCustomOnlyUserData());
    const search = await getMergedCatalog(
      ctx,
      'tv',
      LIVE_TV_MERGED_CATALOG_ID,
      'search=caz%C3%A9'
    );
    expect(search.success).toBe(true);
    expect(search.cacheable).toBe(false);
    expect(search.data.map((item) => item.id)).toEqual([
      `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
    ]);
    expect(search.errors.length).toBeGreaterThan(0);

    const browse = await getCatalog(ctx, 'tv', LIVE_TV_MERGED_CATALOG_ID);
    expect(browse.success).toBe(true);
    expect(browse.data.map((item) => item.id)).toEqual([
      `${CUSTOM_CHANNEL_ID_PREFIX}caze`,
    ]);
  });

  it('uses only explicitly linked external streams plus manual streams in saved order', async () => {
    const userData = makeCustomOnlyUserData({
      channelMappings: [
        {
          id: `${CUSTOM_CHANNEL_ID_PREFIX}combo`,
          custom: true,
          canonicalAddonId: MANUAL_STREAM_ADDON_ID,
          name: 'Combo Channel',
          streams: [
            {
              addonId: MANUAL_STREAM_ADDON_ID,
              channelId: 'manual:combo-1',
              url: 'https://live.example/manual-first.m3u8',
              name: 'Manual First',
            },
            {
              addonId: 'ext-stream',
              channelId: 'aiolivetv:ext-ch',
              name: 'External Second',
            },
          ],
        },
      ],
    });
    const ctx = buildContextWithExternalAddons(userData);
    fixture.getStreams.mockResolvedValue([
      {
        id: 'ext-stream-1',
        type: 'live',
        filename: 'External Stream',
        originalName: 'External Stream',
        url: 'https://ext.example/stream.m3u8',
        addon: ctx.addons[0],
        live: { sourceChannelId: 'aiolivetv:ext-ch' },
      },
    ]);

    const streamRes = await getStreams(
      ctx,
      `${CUSTOM_CHANNEL_ID_PREFIX}combo`,
      'tv'
    );
    expect(streamRes.success).toBe(true);
    expect(fixture.getCatalog).not.toHaveBeenCalled();
    expect(fixture.getStreams).toHaveBeenCalledTimes(1);
    expect(fixture.getStreams).toHaveBeenCalledWith(
      'ext-stream',
      'tv',
      'aiolivetv:ext-ch'
    );
    expect(streamRes.data.streams.map((s) => s.url)).toEqual([
      'https://live.example/manual-first.m3u8',
      'https://ext.example/stream.m3u8',
    ]);
  });
});
