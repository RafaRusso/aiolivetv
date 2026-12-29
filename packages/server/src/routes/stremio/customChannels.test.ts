import express from 'express';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';

vi.hoisted(() => {
  process.env.BASE_URL = 'http://127.0.0.1:3000';
});

vi.mock('../../../../core/src/utils/cache.js', () => {
  const caches = new Map<string, Map<string, unknown>>();
  return {
    Cache: {
      getInstance: (name: string) => {
        let store = caches.get(name);
        if (!store) {
          store = new Map();
          caches.set(name, store);
        }
        return {
          get: async (key: string) => store!.get(key),
          set: async (key: string, value: unknown) => {
            store!.set(key, value);
          },
          delete: async (key: string) => store!.delete(key),
          clear: async () => store!.clear(),
        };
      },
    },
  };
});

vi.mock('../../../../core/src/db/repositories/settings.js', () => ({
  SettingsRepository: {
    getVersion: async () => 1,
    getAll: async () => [],
  },
}));

vi.mock('@aiolivetv/core', async () => {
  const identity = await import('../../../../core/src/utils/identity.js');
  const constants = await import('../../../../core/src/utils/constants.js');
  const channelMappings =
    await import('../../../../core/src/main/channelMappings.js');
  const { AIOStreams } = await import('../../../../core/src/main/index.js');
  const { StremioTransformer } =
    await import('../../../../core/src/transformers/stremio.js');
  const { config, settingsStore } =
    await import('../../../../core/src/config/index.js');
  const { UserDataSchema } = await import('../../../../core/src/db/schemas.js');
  return {
    ...identity,
    ...channelMappings,
    constants,
    APIError: constants.APIError,
    AIOStreams,
    StremioTransformer,
    config,
    settingsStore,
    UserDataSchema,
    createLogger: () => ({
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
    }),
  };
});

vi.mock('../../middlewares/cors.js', () => ({
  corsMiddleware: (_req: unknown, _res: unknown, next: () => void) => next(),
}));
vi.mock('../../middlewares/ratelimit.js', () => ({
  stremioManifestRateLimiter: (_req: unknown, _res: unknown, next: () => void) =>
    next(),
  stremioCatalogRateLimiter: (_req: unknown, _res: unknown, next: () => void) =>
    next(),
  stremioMetaRateLimiter: (_req: unknown, _res: unknown, next: () => void) =>
    next(),
  stremioStreamRateLimiter: (_req: unknown, _res: unknown, next: () => void) =>
    next(),
}));
vi.mock('../../middlewares/analytics.js', () => ({
  trackResource: () => (_req: unknown, _res: unknown, next: () => void) =>
    next(),
}));

import {
  CHANNEL_ID_PREFIX,
  CUSTOM_CHANNEL_ID_PREFIX,
  LIVE_TV_MERGED_CATALOG_ID,
  MANUAL_STREAM_ADDON_ID,
  UserDataSchema,
  settingsStore,
} from '@aiolivetv/core';
import manifestRouter from './manifest.js';
import catalogRouter from './catalog.js';
import metaRouter from './meta.js';
import streamRouter from './stream.js';

let server: Server | undefined;

beforeAll(async () => {
  await settingsStore.initialise();
});

afterEach(async () => {
  if (server) {
    await new Promise<void>((resolve, reject) =>
      server!.close((err) => (err ? reject(err) : resolve()))
    );
    server = undefined;
  }
});

describe('Stremio endpoints with zero presets and custom channel', () => {
  it('serves /manifest.json, /catalog, /meta and /stream for a custom channel', async () => {
    const customId = `${CUSTOM_CHANNEL_ID_PREFIX}caze`;
    const userData = UserDataSchema.parse({
      uuid: '00000000-0000-4000-8000-000000000002',
      presets: [],
      sortCriteria: { global: [] },
      formatter: { id: 'gdrive' },
      channelMappings: [
        {
          id: customId,
          custom: true,
          canonicalAddonId: MANUAL_STREAM_ADDON_ID,
          name: 'CazéTV',
          poster: 'https://cdn.example/caze.png',
          group: 'Esportes',
          streams: [
            {
              addonId: MANUAL_STREAM_ADDON_ID,
              channelId: 'manual:caze',
              url: 'https://live.example/caze.m3u8',
              name: 'CazéTV FHD',
            },
          ],
        },
      ],
    });

    const app = express();
    app.use((req, _res, next) => {
      req.userData = userData;
      next();
    });
    app.use('/manifest.json', manifestRouter);
    app.use('/catalog', catalogRouter);
    app.use('/meta', metaRouter);
    app.use('/stream', streamRouter);

    server = app.listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server!.once('listening', resolve));
    const { port } = server.address() as { port: number };
    const base = `http://127.0.0.1:${port}`;

    const manifestRes = await fetch(`${base}/manifest.json`);
    expect(manifestRes.status).toBe(200);
    const manifest = (await manifestRes.json()) as {
      catalogs: unknown[];
      resources: unknown[];
    };
    expect(manifest.catalogs).toContainEqual(
      expect.objectContaining({
        id: LIVE_TV_MERGED_CATALOG_ID,
        type: 'tv',
        extra: expect.arrayContaining([
          expect.objectContaining({ name: 'skip' }),
          expect.objectContaining({ name: 'search' }),
          expect.objectContaining({ name: 'genre', options: ['Esportes'] }),
        ]),
      })
    );
    for (const resource of ['catalog', 'meta', 'stream']) {
      expect(manifest.resources).toContainEqual({
        name: resource,
        types: ['tv'],
        idPrefixes: [CHANNEL_ID_PREFIX],
      });
    }

    const catalogRes = await fetch(
      `${base}/catalog/tv/${LIVE_TV_MERGED_CATALOG_ID}.json`
    );
    expect(catalogRes.status).toBe(200);
    const catalog = (await catalogRes.json()) as {
      metas: Array<Record<string, unknown>>;
    };
    expect(catalog.metas).toHaveLength(1);
    expect(catalog.metas[0]).toMatchObject({
      id: customId,
      type: 'tv',
      name: 'CazéTV',
      poster: 'https://cdn.example/caze.png',
      logo: 'https://cdn.example/caze.png',
      genres: ['Esportes'],
    });

    const genreRes = await fetch(
      `${base}/catalog/tv/${LIVE_TV_MERGED_CATALOG_ID}/genre=Esportes.json`
    );
    expect(genreRes.status).toBe(200);
    const genreBody = (await genreRes.json()) as {
      metas: Array<{ id: string }>;
    };
    expect(genreBody.metas.map((m) => m.id)).toEqual([customId]);

    const searchRes = await fetch(
      `${base}/catalog/tv/${LIVE_TV_MERGED_CATALOG_ID}/search=caz%C3%A9.json`
    );
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as {
      metas: Array<{ id: string }>;
    };
    expect(searchBody.metas.map((m) => m.id)).toEqual([customId]);

    const metaRes = await fetch(
      `${base}/meta/tv/${encodeURIComponent(customId)}.json`
    );
    expect(metaRes.status).toBe(200);
    const metaBody = (await metaRes.json()) as {
      meta: Record<string, unknown>;
    };
    expect(metaBody.meta).toMatchObject({
      id: customId,
      type: 'tv',
      name: 'CazéTV',
      poster: 'https://cdn.example/caze.png',
      logo: 'https://cdn.example/caze.png',
      genres: ['Esportes'],
      videos: [],
    });

    const streamRes = await fetch(
      `${base}/stream/tv/${encodeURIComponent(customId)}.json`
    );
    expect(streamRes.status).toBe(200);
    const streamBody = (await streamRes.json()) as {
      streams: Array<{ url?: string }>;
    };
    expect(streamBody.streams).toHaveLength(1);
    expect(streamBody.streams[0].url).toBe('https://live.example/caze.m3u8');
  });
});
