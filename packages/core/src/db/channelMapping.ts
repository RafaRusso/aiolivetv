import { z } from 'zod';

function isHttpUrl(value: string): boolean {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export const ChannelStreamSource = z.object({
  addonId: z.string().min(1),
  channelId: z.string().min(1),
  url: z
    .string()
    .refine(isHttpUrl, 'Stream URL must use http:// or https://')
    .optional(),
  name: z.string().min(1).optional(),
  /**
   * Stream labels this link accepts, by priority. Without it, all are kept.
   * If the same source channel is linked twice here, only the first list counts.
   */
  match: z.array(z.string().min(1).max(200)).max(50).optional(),
  confidence: z.number().min(0).max(1).optional(),
  enabled: z.boolean().optional(),
  headers: z.record(z.string().min(1), z.string().min(1)).optional(),
  resolution: z.string().min(1).optional(),
  encode: z.string().min(1).optional(),
  quality: z.string().min(1).optional(),
  languages: z.array(z.string().min(1)).optional(),
  audioChannels: z.array(z.string().min(1)).optional(),
  visualTags: z.array(z.string().min(1)).optional(),
});

export const ChannelMapping = z.object({
  id: z.string().min(1),
  custom: z.boolean().optional(),
  canonicalAddonId: z.string().min(1).optional(),
  epgSource: z
    .object({
      addonId: z.string().min(1),
      channelId: z.string().min(1),
    })
    .optional(),
  enabled: z.boolean().optional(),
  name: z.string().min(1).optional(),
  poster: z
    .string()
    .refine(
      (value) => value.trim() === '' || isHttpUrl(value.trim()),
      'Poster URL must use http:// or https://'
    )
    .optional(),
  epgMode: z.enum(['strict', 'fallback', 'merge']).optional(),
  epgFallbackSources: z
    .array(
      z.object({
        addonId: z.string().min(1),
        channelId: z.string().min(1),
      })
    )
    .max(3)
    .optional(),
  group: z.string().min(1).optional(),
  hidden: z.boolean().optional(),
  streams: z.array(ChannelStreamSource).optional(),
  rejectedStreams: z
    .array(
      z.object({
        addonId: z.string().min(1),
        channelId: z.string().min(1),
      })
    )
    .optional(),
});

export type ChannelStreamSource = z.infer<typeof ChannelStreamSource>;
export type ChannelMapping = z.infer<typeof ChannelMapping>;
