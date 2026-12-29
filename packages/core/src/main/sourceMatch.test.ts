import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIOStreamsContext } from './types.js';

const fixture = vi.hoisted(() => {
  process.env.BASE_URL = 'http://127.0.0.1:3000';
  process.env.STREAM_CACHE_TTL = '300';
  return {
    makeRequest: vi.fn(),
    caches: new Map<string, Map<string, unknown>>(),
  };
});

vi.mock('../db/repositories/settings.js', () => ({
  SettingsRepository: { getVersion: async () => 1, getAll: async () => [] },
}));
vi.mock('../utils/cache.js', () => ({
  Cache: {
    getInstance: (name: string) => {
      const store = fixture.caches.get(name) ?? new Map<string, unknown>();
      fixture.caches.set(name, store);
      return {
        get: async (key: string) => store.get(key),
        set: async (key: string, value: unknown) => void store.set(key, value),
        delete: async (key: string) => store.delete(key),
        clear: async () => store.clear(),
      };
    },
  },
}));
vi.mock('../utils/http.js', async (original) => ({
  ...(await original<typeof import('../utils/http.js')>()),
  makeRequest: fixture.makeRequest,
}));

import { AIOStreams } from './index.js';
import { getStreams } from './resources.js';
import { buildResources } from './setup.js';
import { settingsStore } from '../config/index.js';
import { UserDataSchema, type UserData } from '../db/schemas.js';
import { CUSTOM_CHANNEL_ID_PREFIX } from '../utils/identity.js';

const CHANNEL = `${CUSTOM_CHANNEL_ID_PREFIX}espn`;
type Links = NonNullable<
  NonNullable<UserData['channelMappings']>[number]['streams']
>;

/** 115 streams shaped like the real source, foreign channels first. */
const NAMES = Array.from({ length: 115 }, (_, i) => `UK┃ SKY SPORTS ${i + 1}`);
NAMES[4] = 'BR: ESPN4';
NAMES[41] = 'BR┃ ESPN HD';
NAMES[46] = 'BR (DTV) ESPN (D)';
NAMES[107] = 'BR┃ ESPN EXTRA HD';
NAMES[108] = 'BR┃ ESPN BRASIL HD';
NAMES[109] = 'BR┃ ESPN 2 HD';
NAMES[110] = 'MX┃ ESPN HD';
NAMES[111] = 'BR | ESPN FHD';

function context(links: Links, extra: Partial<UserData> = {}) {
  const userData = UserDataSchema.parse({
    uuid: '00000000-0000-4000-8000-000000000001',
    presets: [],
    sortCriteria: { global: [] },
    formatter: { id: 'gdrive' },
    channelMappings: [
      {
        id: CHANNEL,
        custom: true,
        canonicalAddonId: 'manual',
        name: 'ESPN',
        streams: links,
      },
    ],
    ...extra,
  });
  const ctx = (
    new AIOStreams(userData) as unknown as { ctx: AIOStreamsContext }
  ).ctx;
  ctx.addons = ['many', 'other'].map((id) => ({
    instanceId: id,
    name: id,
    manifestUrl: `https://${id}.test/manifest.json`,
    enabled: true,
    timeout: 5000,
    preset: { id, type: 'custom', options: {} },
  }));
  ctx.manifests = Object.fromEntries(
    ['many', 'other'].map((id) => [
      id,
      {
        id,
        name: id,
        version: '1.0.0',
        types: ['tv'],
        resources: ['stream'],
        catalogs: [],
      },
    ])
  );
  buildResources(ctx);
  ctx.isInitialised = true;
  return ctx;
}

async function names(links: Links, extra?: Partial<UserData>) {
  const response = await getStreams(context(links, extra), CHANNEL, 'tv');
  expect(response.success).toBe(true);
  return response.data.streams.map(
    (stream) =>
      stream.originalDescription?.match(/🍿 (.*)/u)?.[1] ?? stream.originalName
  );
}

const link = (match?: string[], channelId = 'espn') => ({
  addonId: 'many',
  channelId,
  ...(match ? { match } : {}),
});
const OTHER = { addonId: 'other', channelId: 'espn' };

beforeAll(() => settingsStore.initialise());
beforeEach(() => {
  for (const store of fixture.caches.values()) store.clear();
  fixture.makeRequest.mockReset();
  fixture.makeRequest.mockImplementation(async (url: string) =>
    Response.json({
      streams: url.includes('other.test')
        ? [{ name: 'Other source', url: 'https://other.test/live.m3u8' }]
        : NAMES.map((name, index) => ({
            name: '🐧 PenguPlay',
            description: `🐧 720p • PenguTV\n🍿 ${name}\n🎞️ 720p • 685 kbps • HLS • Live\n🛰️ Source: PenguTV`,
            url: `https://many.test/${index}.m3u8`,
          })),
    })
  );
});

describe('accepted names on a channel link', () => {
  it('finds the right stream behind dozens of others, past the result limit', async () => {
    expect(
      await names([link(['BR | ESPN'])], { resultLimits: { global: 1 } })
    ).toEqual(['BR┃ ESPN HD']);
    expect(await names([link(['BR | ESPN'])])).toEqual([
      'BR┃ ESPN HD',
      'BR | ESPN FHD',
    ]);
    expect(await names([link(['BR: ESPN4'])])).toEqual(['BR: ESPN4']);
  });

  it('returns the streams in the order of the accepted names', async () => {
    expect(
      await names([link(['BR ESPN BRASIL', 'BR (DTV) ESPN (D)', 'BR: ESPN4'])])
    ).toEqual(['BR┃ ESPN BRASIL HD', 'BR (DTV) ESPN (D)', 'BR: ESPN4']);
  });

  // The site's default sorting, which used to put the 1080p stream first.
  const siteDefaults: Partial<UserData> = {
    sortCriteria: {
      global: [
        { key: 'addon', direction: 'desc' },
        { key: 'resolution', direction: 'desc' },
      ],
    },
    preferredResolutions: ['1080p', '720p', 'Unknown'],
  };
  it('keeps the order of the accepted names through the default sorting and a limit of one', async () => {
    fixture.makeRequest.mockImplementation(async () =>
      Response.json({
        streams: [
          ['1080p', 'BR┃ ESPN HD'],
          ['720p', 'BR┃ ESPN BRASIL HD'],
        ].map(([resolution, name]) => ({
          name: '🐧 PenguPlay',
          description: `🐧 ${resolution} • PenguTV\n🍿 ${name}`,
          url: `https://many.test/${resolution}.m3u8`,
        })),
      })
    );
    const links = [link(['BR ESPN BRASIL', 'BR ESPN'])];
    // Without accepted names, the resolution still decides.
    expect(await names([link()], siteDefaults)).toEqual([
      'BR┃ ESPN HD',
      'BR┃ ESPN BRASIL HD',
    ]);
    expect(await names(links, siteDefaults)).toEqual([
      'BR┃ ESPN BRASIL HD',
      'BR┃ ESPN HD',
    ]);
    expect(
      await names(links, { ...siteDefaults, resultLimits: { global: 1 } })
    ).toEqual(['BR┃ ESPN BRASIL HD']);
  });

  it('gives nothing from a link without a match and keeps the other links', async () => {
    expect(await names([link(['BR ESPN 9'])])).toEqual([]);
    expect(await names([link(['BR ESPN 9']), OTHER])).toEqual(['Other source']);
  });

  it('applies to each link of the same source on its own', async () => {
    expect(
      await names([link(['BR: ESPN4'], 'one'), link(['MX ESPN'], 'two')])
    ).toEqual(['BR: ESPN4', 'MX┃ ESPN HD']);
  });

  it('leaves links without accepted names as they were', async () => {
    expect(await names([link()])).toEqual(NAMES);
  });

  it('applies the current names to a cached response', async () => {
    expect(await names([link(['BR: ESPN4'])])).toEqual(['BR: ESPN4']);
    expect(await names([link(['MX ESPN'])])).toEqual(['MX┃ ESPN HD']);
    expect(await names([link()])).toHaveLength(115);
    expect(fixture.makeRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    { name: 'BR┃ ESPN HD', description: 'Live' },
    { name: 'Pengu', title: '720p\n🍿 BR┃ ESPN HD' },
    { name: 'Pengu', title: '🍿 BR┃ ESPN HD', description: '720p' },
  ])('reads the name, title and description: %j', async (stream) => {
    fixture.makeRequest.mockImplementation(async () =>
      Response.json({
        streams: [{ ...stream, url: 'https://many.test/live.m3u8' }],
      })
    );
    expect(await names([link(['BR ESPN'])])).toHaveLength(1);
    expect(await names([link(['BR ESPN 2'])])).toHaveLength(0);
  });
});
