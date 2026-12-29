import type {
  ChannelInfo,
  ChannelSourceDiagnostic,
  ChannelStreamSource,
  ChannelsResponse,
  RemovedChannelInfo,
} from '@/lib/api';
import { CUSTOM_CHANNEL_ID_PREFIX, isCustomChannelId } from '@/lib/identity';
import type { UserData } from '@aiolivetv/core';
import equal from 'fast-deep-equal';

export { CUSTOM_CHANNEL_ID_PREFIX, isCustomChannelId };

type ChannelMapping = NonNullable<UserData['channelMappings']>[number];

export const sourceActions: Record<
  NonNullable<ChannelSourceDiagnostic['issue']>,
  string
> = {
  url: 'Invalid URL. Check the source address in Addons.',
  credentials:
    'Access denied. Check your credentials and subscription in Addons.',
  network:
    'Network policy blocked this source. Use an address reachable from this instance.',
  dns: 'DNS lookup failed. Check the hostname and the server’s DNS settings.',
  tls: 'TLS verification failed. Check the provider’s certificate and hostname.',
  timeout: 'Request timed out. Retry or choose a smaller regional list.',
  rate_limit: 'Provider rate limit reached. Wait before retrying.',
  format: 'Unsupported or incomplete data. Check the source format in Addons.',
  limit: 'Scan limit reached. Select fewer groups or a smaller playlist.',
  no_epg:
    'No usable schedule. Check programme dates and channel IDs in your guide.',
  unavailable: 'Source unavailable. Test again or check the provider’s status.',
};

// Construct a new report, never redact or serialize the draft or raw errors.
export function channelDiagnosticReport(response: ChannelsResponse) {
  const scan = response.scan;
  const version = (value?: string) =>
    value && /^v?\d+\.\d+\.\d+$/.test(value) ? value : undefined;
  const count = (n?: number) => (Number.isFinite(n) ? n : undefined);
  return JSON.stringify(
    {
      version: version(scan?.version),
      node: version(scan?.runtime),
      scanId:
        scan?.scanId &&
        /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(scan.scanId)
          ? scan.scanId
          : undefined,
      channels: response.channels.length,
      durationMs: count(scan?.durationMs),
      preparationMs: count(scan?.preparationMs),
      inventoryMs: count(scan?.inventoryMs),
      processingMs: count(scan?.processingMs),
      partial: !!(scan?.truncated || scan?.matchingTruncated),
      sources: response.sources.map((s, index) => ({
        source: index + 1,
        stage: s.stage === 'manifest' ? 'manifest' : 'catalog',
        issue:
          s.issue && Object.hasOwn(sourceActions, s.issue)
            ? s.issue
            : s.ok
              ? undefined
              : 'unavailable',
        ok: !!s.ok,
        cached: !!s.cached,
        truncated: !!s.truncated,
        epg: !!s.epgProvider,
        channels: count(s.channelCount),
        streams: count(s.streamCount),
        programmes: count(s.programCount),
        skipped: s.skippedCatalogs?.length ?? 0,
        durationMs: count(s.durationMs),
        manifestMs: count(s.manifestMs),
      })),
    },
    null,
    2
  );
}

function hasSkippedCatalogs(source: ChannelSourceDiagnostic) {
  return source.skippedCatalogs?.some(
    (catalog) => !catalog.endsWith(' (one-off events)')
  );
}

export function unreadCatalogsNote(source: ChannelSourceDiagnostic) {
  if (!source.unreadCatalogs || !source.catalogCount) return undefined;
  return `${source.unreadCatalogs} of ${source.catalogCount} catalog${source.catalogCount === 1 ? '' : 's'} not fully read`;
}

export function compareChannelScans(
  previous: ChannelsResponse,
  next: ChannelsResponse
) {
  const before = new Map(
    previous.channels.map((channel) => [channel.id, channel])
  );
  const after = new Map(next.channels.map((channel) => [channel.id, channel]));
  const complete = (scan: ChannelsResponse, addonId: string) =>
    !scan.scan?.truncated &&
    scan.sources.some(
      (source) =>
        source.instanceId === addonId &&
        source.ok &&
        !source.truncated &&
        !hasSkippedCatalogs(source)
    );
  const changed = next.channels.filter((channel) => {
    const old = before.get(channel.id);
    return (
      old &&
      complete(previous, old.canonicalAddonId) &&
      complete(next, channel.canonicalAddonId) &&
      !equal(
        [old.name, old.poster, old.sourceGroup, old.country, old.language],
        [
          channel.name,
          channel.poster,
          channel.sourceGroup,
          channel.country,
          channel.language,
        ]
      )
    );
  });
  return {
    added: next.channels.filter(
      (channel) =>
        !before.has(channel.id) && complete(previous, channel.canonicalAddonId)
    ),
    removed: previous.channels.filter(
      (channel) =>
        !after.has(channel.id) && complete(next, channel.canonicalAddonId)
    ),
    changed,
    incomplete: Boolean(
      next.scan?.truncated ||
      next.sources.some(
        (source) => !source.ok || source.truncated || hasSkippedCatalogs(source)
      )
    ),
  };
}

export function isCustomChannel(
  channel: Pick<ChannelInfo, 'id' | 'custom'>
) {
  return Boolean(channel.custom || isCustomChannelId(channel.id));
}

export function createCustomChannelId(existingIds?: ReadonlySet<string>) {
  const generateSuffix = () => {
    if (
      typeof globalThis.crypto !== 'undefined' &&
      typeof globalThis.crypto.randomUUID === 'function'
    ) {
      return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    }
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(
      -8
    );
  };
  let candidate = `${CUSTOM_CHANNEL_ID_PREFIX}${generateSuffix()}`;
  while (existingIds?.has(candidate)) {
    candidate = `${CUSTOM_CHANNEL_ID_PREFIX}${generateSuffix()}`;
  }
  return candidate;
}

export function matchesChannelFilters(
  channel: ChannelInfo,
  filters: {
    group: string;
    country: string;
    language: string;
    source?: string;
  }
) {
  return (
    (!filters.group || channel.group === filters.group) &&
    (!filters.country || channel.country === filters.country) &&
    (!filters.language || channel.language === filters.language) &&
    (!filters.source ||
      channel.canonicalAddonId === filters.source ||
      channel.mappings.some(
        (mapping) =>
          mapping.addonId === filters.source &&
          (!isChannelSuggestion(mapping.confidence) ||
            isVisibleChannelSuggestion(mapping.confidence))
      ))
  );
}

export function clearAutomaticChannelMappings(
  mappings: UserData['channelMappings']
): ChannelMapping[] {
  return (mappings ?? []).map((mapping) => ({
    ...mapping,
    rejectedStreams: undefined,
    streams: mapping.streams?.filter(
      (stream) =>
        isManualStreamMapping(stream) ||
        // Accepted names are written by hand; a new match would not have them.
        Boolean(stream.match) ||
        (stream.confidence ?? 0) === 0 ||
        // A catalog's own playback binding is not a match to another channel.
        (stream.addonId === mapping.canonicalAddonId &&
          stream.channelId === mapping.id)
    ),
  }));
}

type SavedStream = NonNullable<ChannelMapping['streams']>[number];

// Same encoding as `publicChannelId` in core, which needs Node's Buffer. Saved
// drafts may still hold the provider's raw ID.
function publicStreamKey(addonId: string, channelId: string) {
  if (channelId.startsWith('aiolivetv:'))
    return streamSourceKey(addonId, channelId);
  const bytes = new TextEncoder().encode(JSON.stringify([addonId, channelId]));
  const encoded = btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return streamSourceKey(addonId, `aiolivetv:ext:${encoded}`);
}

/**
 * Finishes "Clear and rematch" once the scan is known. A source that was not
 * read completely cannot be rematched, so whatever the draft held for it goes
 * back exactly as it was: links, accepted suggestions and rejections.
 */
export function restoreIncompleteSourceMappings(
  saved: UserData['channelMappings'],
  response: ChannelsResponse
): {
  response: ChannelsResponse;
  mappings: ChannelMapping[];
  keptSourceIds: string[];
} {
  // Diagnostics carry the addon ID stored in the mappings (preset + hash).
  const completeIds = new Set(
    response.sources
      // A catalog skipped for needing a search or genre is not a failure.
      .filter((source) => source.ok && !source.truncated)
      .map((source) => source.instanceId)
  );
  const isIncomplete = (addonId: string) =>
    addonId !== MANUAL_STREAM_ADDON_ID && !completeIds.has(addonId);
  const listedIds = new Set(response.channels.map((channel) => channel.id));
  const sourceNames = new Map(
    response.sources.map((source) => [source.instanceId, source])
  );
  const keptSources = new Set<string>();

  const cleared = clearAutomaticChannelMappings(saved);
  const mappings = (saved ?? []).map((mapping, index): ChannelMapping => {
    const { canonicalAddonId } = mapping;
    // The channel itself was not (reliably) listed, so nothing could be matched
    // to it, not even by the sources that were read completely.
    const unlisted =
      !isCustomChannel(mapping) &&
      (!canonicalAddonId || isIncomplete(canonicalAddonId)) &&
      (!listedIds.has(mapping.id) ||
        Boolean(mapping.streams?.some(isManualStreamMapping)));
    const untouched = new Set(cleared[index].streams);
    const keeps = ({ addonId }: { addonId: string }) => {
      if (isIncomplete(addonId)) keptSources.add(addonId);
      else if (unlisted) keptSources.add(canonicalAddonId ?? addonId);
      else return false;
      return true;
    };
    const rejectedStreams = mapping.rejectedStreams?.filter(keeps);
    return {
      ...cleared[index],
      streams: mapping.streams?.filter(
        (stream) => untouched.has(stream) || keeps(stream)
      ),
      rejectedStreams: rejectedStreams?.length ? rejectedStreams : undefined,
    };
  });
  if (keptSources.size === 0) return { response, mappings, keptSourceIds: [] };

  const keyOf = (stream: { addonId: string; channelId: string }) =>
    publicStreamKey(stream.addonId, stream.channelId);
  const savedById = new Map((saved ?? []).map((item) => [item.id, item]));
  const restoredById = new Map(mappings.map((item) => [item.id, item]));
  const scanned = new Map<string, ChannelInfo['mappings'][number]>();
  for (const channel of response.channels)
    for (const mapping of channel.mappings)
      if (!scanned.has(keyOf(mapping))) scanned.set(keyOf(mapping), mapping);
  // Streams already linked to a listed channel stay there instead of moving.
  const linked = new Set(
    mappings.flatMap((mapping) =>
      listedIds.has(mapping.id) && !mapping.hidden
        ? (mapping.streams ?? [])
            .filter((stream) => isIncomplete(stream.addonId))
            .map(keyOf)
        : []
    )
  );

  const channels = response.channels.map((channel): ChannelInfo => {
    const restored = restoredById.get(channel.id);
    const kept = new Map(
      (restored?.streams ?? [])
        .filter((stream) => !isManualStreamMapping(stream))
        .map((stream) => [keyOf(stream), stream])
    );
    const rejected = new Set((restored?.rejectedStreams ?? []).map(keyOf));
    const matched = new Map(
      channel.mappings
        .filter((mapping) => {
          const key = keyOf(mapping);
          return (
            isManualStreamMapping(mapping) ||
            kept.has(key) ||
            (!rejected.has(key) && !linked.has(key))
          );
        })
        .map((mapping) => [keyOf(mapping), mapping])
    );
    const fromSaved = (stream: SavedStream) => {
      const known = scanned.get(keyOf(stream));
      const name = stream.name ?? stream.channelId;
      return {
        ...(known ?? {
          id: stream.channelId,
          addonId: stream.addonId,
          addonName: sourceNames.get(stream.addonId)?.name ?? stream.addonId,
          name,
          poster: null,
          epgProvider: false,
          canStream: false,
          declared: null,
        }),
        channelId: stream.channelId,
        confidence: stream.confidence ?? 0,
        matchReasons: undefined,
        match: stream.match,
        enabled: stream.enabled !== false,
      };
    };
    // Follow the saved priority, then whatever this scan newly matched.
    const ordered: ChannelInfo['mappings'] = [];
    for (const stream of savedById.get(channel.id)?.streams ?? []) {
      const key = keyOf(stream);
      const current = matched.get(key);
      if (kept.has(key)) ordered.push(fromSaved(stream));
      else if (current) ordered.push(current);
      matched.delete(key);
    }
    ordered.push(...matched.values());
    return {
      ...channel,
      mappings: ordered,
      rejectedStreams: restored?.rejectedStreams ?? channel.rejectedStreams,
    };
  });
  return {
    response: { ...response, channels },
    mappings,
    keptSourceIds: [...keptSources],
  };
}

export type ChannelMappingProjectionCache = WeakMap<
  ChannelInfo,
  { customized: boolean; custom?: boolean; mapping: ChannelMapping | undefined }
>;

/**
 * The config can change the accepted names after the scan, so a saved link
 * decides them, not the channel on screen.
 */
export function withSavedMatches(
  channel: ChannelInfo,
  saved: ChannelMapping | undefined
): ChannelInfo {
  if (
    !saved?.streams ||
    ![...saved.streams, ...channel.mappings].some((stream) => stream.match)
  )
    return channel;
  const savedStreams = new Map(
    saved.streams.map((stream) => [
      publicStreamKey(stream.addonId, stream.channelId),
      stream,
    ])
  );
  let changed = false;
  const mappings = channel.mappings.map((mapping) => {
    const stream = savedStreams.get(
      publicStreamKey(mapping.addonId, mapping.channelId)
    );
    if (!stream || equal(stream.match, mapping.match)) return mapping;
    changed = true;
    return { ...mapping, match: stream.match };
  });
  return changed ? { ...channel, mappings } : channel;
}

export function buildVisibleChannelMappings(
  channels: ChannelInfo[],
  currentMappings: UserData['channelMappings'],
  customizedIds: ReadonlySet<string>,
  cache: ChannelMappingProjectionCache,
  /** Just merged: their links may come from another channel's saved mapping. */
  mergedIds?: ReadonlySet<string>
): ChannelMapping[] {
  const byId = new Map((currentMappings ?? []).map((item) => [item.id, item]));
  const visibleIds = new Set(channels.map((channel) => channel.id));
  const result: ChannelMapping[] = [];
  for (const scanned of channels) {
    const existing = byId.get(scanned.id);
    const channel = mergedIds?.has(scanned.id)
      ? scanned
      : withSavedMatches(scanned, existing);
    const isCustom = Boolean(
      channel.custom || existing?.custom || isCustomChannelId(channel.id)
    );
    const customized = Boolean(
      isCustom ||
      customizedIds.has(channel.id) ||
      existing?.name ||
      existing?.poster ||
      existing?.group ||
      (channel.group && channel.group !== channel.sourceGroup)
    );
    let projection = cache.get(channel);
    if (
      !projection ||
      projection.customized !== customized ||
      Boolean(projection.custom) !== isCustom
    ) {
      const streams = channel.mappings
        .filter((mapping) => !isChannelSuggestion(mapping.confidence))
        .map((mapping) => ({
          addonId: mapping.addonId,
          channelId: mapping.channelId,
          ...(mapping.match ? { match: mapping.match } : {}),
          confidence: mapping.confidence,
          enabled: mapping.enabled,
          ...(mapping.url
            ? persistableManualStreamFields({ ...mapping, url: mapping.url })
            : {}),
        }));
      const rejectedStreams = channel.rejectedStreams?.length
        ? channel.rejectedStreams
        : undefined;
      projection = {
        customized,
        custom: isCustom,
        mapping:
          !isCustom &&
          channel.enabled &&
          streams.length === 0 &&
          !rejectedStreams &&
          !channel.epgSource &&
          !customized
            ? undefined
            : {
                id: channel.id,
                ...(isCustom ? { custom: true as const } : {}),
                canonicalAddonId: isCustom
                  ? MANUAL_STREAM_ADDON_ID
                  : channel.canonicalAddonId,
                ...(channel.epgSource ? { epgSource: channel.epgSource } : {}),
                ...(channel.epgSource && channel.epgMode
                  ? {
                      epgMode: channel.epgMode,
                      epgFallbackSources: channel.epgFallbackSources,
                    }
                  : {}),
                enabled: channel.enabled,
                ...(customized
                  ? {
                      name: channel.name,
                      ...(channel.poster ? { poster: channel.poster } : {}),
                      ...(channel.group && channel.group !== channel.sourceGroup
                        ? { group: channel.group }
                        : {}),
                    }
                  : {}),
                ...(rejectedStreams ? { rejectedStreams } : {}),
                streams,
              },
      };
      cache.set(channel, projection);
    }
    if (projection.mapping) {
      const mapping =
        existing && equal(existing, projection.mapping)
          ? existing
          : projection.mapping;
      projection.mapping = mapping;
      result.push(mapping);
    }
  }
  // A missing source channel is not an instruction to delete its saved edits.
  for (const mapping of currentMappings ?? []) {
    if (!mapping.hidden && !visibleIds.has(mapping.id)) result.push(mapping);
  }
  return result;
}

export function isChannelSuggestion(confidence: number) {
  return confidence > 0 && confidence < 0.9;
}

export function isVisibleChannelSuggestion(confidence: number) {
  return confidence > 0.75 && isChannelSuggestion(confidence);
}

export function canUnlinkChannelStream(
  channel: ChannelInfo,
  mapping: ChannelInfo['mappings'][number]
) {
  return (
    !isManualStreamMapping(mapping) &&
    !isChannelSuggestion(mapping.confidence) &&
    (mapping.addonId !== channel.canonicalAddonId ||
      mapping.channelId !== channel.id)
  );
}

export function unlinkChannelStream(
  channel: ChannelInfo,
  addonId: string,
  channelId: string
): ChannelInfo {
  const matches = (source: { addonId: string; channelId: string }) =>
    source.addonId === addonId && source.channelId === channelId;
  const mapping = channel.mappings.find(matches);
  if (!mapping || !canUnlinkChannelStream(channel, mapping)) return channel;

  return {
    ...channel,
    mappings: channel.mappings.filter((source) => !matches(source)),
    rejectedStreams: [
      ...(channel.rejectedStreams ?? []).filter((source) => !matches(source)),
      { addonId, channelId },
    ],
    availableStreamSources: [
      {
        addonId,
        addonName: mapping.addonName,
        channelId,
        name: mapping.name,
        poster: mapping.poster,
        confidence: mapping.confidence,
        ...(mapping.match ? { match: mapping.match } : {}),
      },
      ...(channel.availableStreamSources ?? []).filter(
        (source) => !matches(source)
      ),
    ],
  };
}

export function linkChannelStream(
  channel: ChannelInfo,
  source: ChannelStreamSource
): ChannelInfo {
  const isOther = (item: { addonId: string; channelId: string }) =>
    item.addonId !== source.addonId || item.channelId !== source.channelId;
  return {
    ...channel,
    mappings: [
      ...channel.mappings,
      {
        id: source.channelId,
        addonId: source.addonId,
        addonName: source.addonName,
        channelId: source.channelId,
        name: source.name,
        poster: source.poster,
        ...(source.match ? { match: source.match } : {}),
        confidence: 0,
        enabled: true,
        epgProvider: false,
        canStream: true,
      },
    ],
    rejectedStreams: channel.rejectedStreams?.filter(isOther),
    availableStreamSources: channel.availableStreamSources?.filter(isOther),
  };
}

export {
  normalizeChannelGroup,
  resolveChannelGroup,
} from '../../../../../core/src/utils/channelName';

export function countSuggestions(channels: ChannelInfo[]) {
  return channels.reduce(
    (total, channel) =>
      total +
      channel.mappings.filter((mapping) =>
        isVisibleChannelSuggestion(mapping.confidence)
      ).length,
    0
  );
}

export function getMappingStats(channel: ChannelInfo) {
  const total = channel.mappings.filter(
    (mapping) =>
      !isChannelSuggestion(mapping.confidence) ||
      isVisibleChannelSuggestion(mapping.confidence)
  ).length;
  const pending = channel.mappings.filter((mapping) =>
    isVisibleChannelSuggestion(mapping.confidence)
  ).length;
  const accepted = total - pending;
  return { accepted, pending, total };
}

export function getChannelSourceLabel(channel: ChannelInfo) {
  if (isCustomChannel(channel)) return 'Custom';
  if (channel.sourceName?.trim()) return channel.sourceName.trim();
  const canonical = channel.mappings.find(
    (mapping) => mapping.addonId === channel.canonicalAddonId
  );
  return canonical?.addonName ?? channel.mappings[0]?.addonName ?? 'Other';
}

export type KnownChannelSource = {
  id: string;
  label: string;
  channelCount: number;
  streamCount: number;
  isCustom: boolean;
};

export function getKnownChannelSources(
  channels: ChannelInfo[],
  sources?: ChannelSourceDiagnostic[]
): KnownChannelSource[] {
  const diagnosticNames = new Map(
    (sources ?? []).map((source) => [source.instanceId, source.name])
  );
  const byId = new Map<string, KnownChannelSource>();
  const ensure = (id: string, label: string, isCustom = false) => {
    const existing = byId.get(id);
    if (existing) {
      if (isCustom) {
        existing.isCustom = true;
        existing.label = 'Custom';
      } else if (
        (!existing.label || existing.label === id || existing.label === 'Other') &&
        label
      ) {
        existing.label = label;
      }
      return existing;
    }
    const created: KnownChannelSource = {
      id,
      label: isCustom ? 'Custom' : label || id,
      channelCount: 0,
      streamCount: 0,
      isCustom,
    };
    byId.set(id, created);
    return created;
  };

  for (const channel of channels) {
    const custom = isCustomChannel(channel);
    const canonicalId = custom
      ? MANUAL_STREAM_ADDON_ID
      : channel.canonicalAddonId;
    if (canonicalId) {
      const canonicalLabel = custom
        ? 'Custom'
        : channel.sourceName?.trim() ||
          diagnosticNames.get(canonicalId) ||
          getChannelSourceLabel(channel);
      const entry = ensure(canonicalId, canonicalLabel, custom);
      entry.channelCount += 1;
    }
    for (const mapping of channel.mappings) {
      if (
        isChannelSuggestion(mapping.confidence) &&
        !isVisibleChannelSuggestion(mapping.confidence)
      ) {
        continue;
      }
      const mappingLabel =
        mapping.addonId === MANUAL_STREAM_ADDON_ID
          ? mapping.addonName || 'Manual HLS'
          : mapping.addonName ||
            diagnosticNames.get(mapping.addonId) ||
            mapping.addonId;
      const entry = ensure(mapping.addonId, mappingLabel);
      if (mapping.canStream && !isChannelSuggestion(mapping.confidence)) {
        entry.streamCount += 1;
      }
    }
  }

  return [...byId.values()].sort((left, right) =>
    left.label.localeCompare(right.label, undefined, { sensitivity: 'base' })
  );
}

export function formatChannelSourceOption(source: KnownChannelSource) {
  const parts: string[] = [];
  if (source.channelCount > 0) {
    parts.push(`${source.channelCount} ch`);
  }
  if (source.streamCount > 0) {
    parts.push(
      `${source.streamCount} ${source.streamCount === 1 ? 'stream' : 'streams'}`
    );
  }
  return parts.length > 0 ? `${source.label} (${parts.join(' · ')})` : source.label;
}

export function bulkSetChannelsEnabled(
  channels: ChannelInfo[],
  channelIds: ReadonlySet<string>,
  enabled: boolean
): ChannelInfo[] {
  if (channelIds.size === 0) return channels;
  let changed = false;
  const next = channels.map((channel) => {
    if (!channelIds.has(channel.id) || channel.enabled === enabled) {
      return channel;
    }
    changed = true;
    return { ...channel, enabled };
  });
  return changed ? next : channels;
}

export function bulkSetSourceStreamsEnabled(
  channels: ChannelInfo[],
  addonId: string,
  enabled: boolean,
  channelIds?: ReadonlySet<string>
): ChannelInfo[] {
  if (!addonId || (channelIds && channelIds.size === 0)) return channels;
  let anyChanged = false;
  const next = channels.map((channel) => {
    if (channelIds && !channelIds.has(channel.id)) return channel;
    let channelChanged = false;
    const nextMappings = channel.mappings.map((mapping) => {
      if (
        mapping.addonId !== addonId ||
        !mapping.canStream ||
        isChannelSuggestion(mapping.confidence) ||
        mapping.enabled === enabled
      ) {
        return mapping;
      }
      channelChanged = true;
      return { ...mapping, enabled };
    });
    if (!channelChanged) return channel;
    anyChanged = true;
    return { ...channel, mappings: nextMappings };
  });
  return anyChanged ? next : channels;
}

export function bulkUnlinkSourceStreams(
  channels: ChannelInfo[],
  addonId: string,
  channelIds?: ReadonlySet<string>
): ChannelInfo[] {
  if (!addonId || (channelIds && channelIds.size === 0)) return channels;
  let anyChanged = false;
  const next = channels.map((channel) => {
    if (channelIds && !channelIds.has(channel.id)) return channel;
    const targets = channel.mappings.filter(
      (mapping) =>
        mapping.addonId === addonId && canUnlinkChannelStream(channel, mapping)
    );
    if (targets.length === 0) return channel;
    let updated = channel;
    for (const target of targets) {
      updated = unlinkChannelStream(updated, target.addonId, target.channelId);
    }
    if (updated === channel) return channel;
    anyChanged = true;
    return updated;
  });
  return anyChanged ? next : channels;
}

export type ChannelSortMode = 'alphabetical' | 'source' | 'number';

export const MANUAL_STREAM_ADDON_ID = 'manual';

const STREAM_SOURCE_KEY_SEP = '\0';

export function streamSourceKey(addonId: string, channelId: string) {
  return `${addonId}${STREAM_SOURCE_KEY_SEP}${channelId}`;
}

export function parseStreamSourceKey(key: string) {
  const sep = key.indexOf(STREAM_SOURCE_KEY_SEP);
  if (sep <= 0 || sep === key.length - 1) return undefined;
  return {
    addonId: key.slice(0, sep),
    streamChannelId: key.slice(sep + 1),
  };
}

export type ManualHlsDetails = {
  url: string;
  name: string;
  headers?: Record<string, string>;
  resolution?: string;
  encode?: string;
  quality?: string;
  languages?: string[];
  audioChannels?: string[];
  visualTags?: string[];
};

export function buildManualStreamChannelId(url: string) {
  return `manual:${encodeURIComponent(url)}`;
}

export function persistableManualStreamFields(details: ManualHlsDetails) {
  return {
    url: details.url,
    name: details.name,
    ...(details.headers && Object.keys(details.headers).length
      ? { headers: details.headers }
      : {}),
    ...(details.resolution ? { resolution: details.resolution } : {}),
    ...(details.encode ? { encode: details.encode } : {}),
    ...(details.quality ? { quality: details.quality } : {}),
    ...(details.languages?.length ? { languages: details.languages } : {}),
    ...(details.audioChannels?.length
      ? { audioChannels: details.audioChannels }
      : {}),
    ...(details.visualTags?.length ? { visualTags: details.visualTags } : {}),
  };
}

export function declaredFromManualDetails(
  details: ManualHlsDetails
): ChannelInfo['mappings'][number]['declared'] {
  const parsedFile = {
    resolution: details.resolution,
    quality: details.quality,
    encode: details.encode,
    audioChannels: details.audioChannels ?? [],
    audioTags: [] as string[],
    visualTags: details.visualTags ?? [],
    languages: details.languages ?? [],
  };
  if (
    !parsedFile.resolution &&
    !parsedFile.encode &&
    !parsedFile.quality &&
    !parsedFile.languages.length &&
    !parsedFile.audioChannels.length &&
    !parsedFile.visualTags.length
  ) {
    return null;
  }
  return {
    parsedFile,
    source: 'name',
    label: details.name,
  };
}

export function isManualStreamMapping(mapping: {
  addonId: string;
  url?: string | null;
}) {
  return Boolean(mapping.url) || mapping.addonId === MANUAL_STREAM_ADDON_ID;
}

export function isValidHttpUrl(url: string) {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isValidStreamUrl(url: string) {
  return isValidHttpUrl(url);
}

export function isValidPosterUrl(url: string) {
  return isValidHttpUrl(url);
}

function compareChannelsByNumber(a: ChannelInfo, b: ChannelInfo) {
  const left = a.channelNumber ?? Infinity;
  const right = b.channelNumber ?? Infinity;
  return left === right
    ? a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    : left - right;
}

export function sortChannels(
  channels: ChannelInfo[],
  mode: ChannelSortMode,
  channelOrder?: readonly string[]
): ChannelInfo[] {
  if (mode === 'alphabetical') {
    return [...channels].sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    );
  }
  if (mode === 'number') {
    const order = new Map(channelOrder?.map((id, index) => [id, index]));
    return [...channels].sort((a, b) => {
      const left = order.get(a.id) ?? Infinity;
      const right = order.get(b.id) ?? Infinity;
      return left === right ? compareChannelsByNumber(a, b) : left - right;
    });
  }
  return [...channels].sort((a, b) => {
    const sourceCompare = getChannelSourceLabel(a).localeCompare(
      getChannelSourceLabel(b),
      undefined,
      { sensitivity: 'base' }
    );
    if (sourceCompare !== 0) return sourceCompare;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

/** Reorder the visible channels in their existing slots, preserving absent IDs. */
export function moveChannelInOrder(
  channelOrder: readonly string[],
  visibleIds: readonly string[],
  from: number,
  to: number
): string[] {
  const reordered = [...visibleIds];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved);
  const visible = new Set(visibleIds);
  let index = 0;
  return channelOrder.map((id) => (visible.has(id) ? reordered[index++] : id));
}

export function groupChannelsBySource(channels: ChannelInfo[]) {
  const groups = new Map<string, ChannelInfo[]>();
  for (const channel of channels) {
    const label = getChannelSourceLabel(channel);
    const list = groups.get(label) ?? [];
    list.push(channel);
    groups.set(label, list);
  }
  return [...groups.entries()].sort(([a], [b]) =>
    a.localeCompare(b, undefined, { sensitivity: 'base' })
  );
}

export function getRemovedChannels(
  mappings:
    | Array<{
        id: string;
        hidden?: boolean;
        name?: string;
        poster?: string;
      }>
    | undefined,
  catalogRemoved: RemovedChannelInfo[] = []
) {
  const fromCatalog = new Map(
    catalogRemoved.map((channel) => [channel.id, channel])
  );
  return (mappings ?? [])
    .filter((mapping) => mapping.hidden)
    .map((mapping) => {
      const snapshot = fromCatalog.get(mapping.id);
      return {
        id: mapping.id,
        name: mapping.name?.trim() || snapshot?.name?.trim() || mapping.id,
        poster: mapping.poster || snapshot?.poster || undefined,
        sourceName: snapshot?.sourceName,
      };
    })
    .sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    );
}

export function emptyChannelsResponse(): ChannelsResponse {
  return {
    channels: [],
    sources: [],
    unmatchedStreams: [],
    unavailableStreams: [],
    duplicates: [],
    removedChannels: [],
  };
}

export function asChannelsResponse(
  data: ChannelsResponse | ChannelInfo[] | undefined
): ChannelsResponse {
  if (!data) return emptyChannelsResponse();
  if (Array.isArray(data)) {
    return { ...emptyChannelsResponse(), channels: data };
  }
  return {
    channels: data.channels ?? [],
    sources: data.sources ?? [],
    unmatchedStreams: data.unmatchedStreams ?? [],
    unavailableStreams: data.unavailableStreams ?? [],
    duplicates: data.duplicates ?? [],
    removedChannels: data.removedChannels ?? [],
    scan: data.scan,
  };
}

export function channelHasPlayableStream(channel: ChannelInfo) {
  return channel.mappings.some(
    (mapping) =>
      mapping.canStream &&
      mapping.enabled &&
      !isChannelSuggestion(mapping.confidence)
  );
}

export function countActiveChannelStreams(channel: ChannelInfo) {
  return channel.mappings.filter(
    (mapping) =>
      mapping.canStream &&
      mapping.enabled &&
      !isChannelSuggestion(mapping.confidence)
  ).length;
}

export function channelHasSchedule(channel: ChannelInfo) {
  return (
    channel.epgProvider === true ||
    channel.mappings.some((mapping) => mapping.epgProvider)
  );
}

export type ChannelReviewFilter =
  | 'all'
  | 'no-stream'
  | 'suggestions'
  | 'duplicates'
  | 'no-schedule';

export function compactChannelLabel(name: string) {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(hd|fhd|uhd|4k|sd|tv|channel|canal|rede|live)\b/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

const DEDUP_LEADING_SYMBOLS_RE =
  /^[\s\p{Extended_Pictographic}\p{Regional_Indicator}\p{So}\p{Sk}\uFE0E\uFE0F\u200D\-–—|:·•/\\~*]+/u;

const DEDUP_REGION_CODES =
  'br|us|uk|gb|pt|es|fr|de|it|ca|au|nz|mx|ar|cl|co|pe|uy|py|bo|ec|ve|cr|pa|do|pr|gt|hn|sv|ni|cu|la|lat|latam|int|intl|eu|nl|be|ch|at|se|no|dk|fi|ie|pl|cz|sk|hu|ro|bg|gr|tr|ru|ua|il|ae|sa|in|jp|kr|cn|tw|hk|sg|ph|id|my|th|vn|za|ng|eg|bra|usa|por|esp|eng|ger|fra|ita|can|mex|arg|col|chi|per|uru|par|bol|ecu|ven|gbr|pt-br|en-us|en-gb|es-es|es-la|es-mx|fr-ca|hd|fhd|uhd|4k|sd';

const DEDUP_COUNTRY_PREFIX_BRACKETED_RE = new RegExp(
  String.raw`^[\[(]\s*(${DEDUP_REGION_CODES})\s*[\])]\s*(?:[-–—|:·•/]+\s*)?`,
  'i'
);

const DEDUP_COUNTRY_PREFIX_SEP_RE = new RegExp(
  String.raw`^(${DEDUP_REGION_CODES})\s*(?:\||:|·|•|\s+-\s+|\s+\/\s+)\s*`,
  'i'
);

const DEDUP_BRACKETED_TAG_PATTERN = String.raw`\s*[\[(]\s*(?:0*1|4k|uhd|full\s*hd|fhd2?|hd2?|sd2?|h\.?26[456]|x26[45]|hevc|1080p?|720p?|2160p?|raw|alt|bkp|backup)\s*[\])]`;
const DEDUP_BRACKETED_TAG_TEST_RE = new RegExp(
  DEDUP_BRACKETED_TAG_PATTERN,
  'i'
);
const DEDUP_BRACKETED_TAG_REPLACE_RE = new RegExp(
  DEDUP_BRACKETED_TAG_PATTERN,
  'gi'
);

const DEDUP_QUALITY_TOKEN_PATTERN = String.raw`\b(?:4k|uhd|full\s+hd|fhd2?|hd2?|sd2?|h\.?26[456]|x26[45]|hevc|1080p|720p|2160p)\b`;
const DEDUP_QUALITY_TOKEN_TEST_RE = new RegExp(
  DEDUP_QUALITY_TOKEN_PATTERN,
  'i'
);
const DEDUP_QUALITY_TOKEN_REPLACE_RE = new RegExp(
  DEDUP_QUALITY_TOKEN_PATTERN,
  'gi'
);

const DEDUP_NUMBERED_TAG_RE = /[[(]\s*(\d+)\s*[\])]/g;
const DEDUP_FLAG_RE = /([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/gu;
/** Subdivision flags (England, Scotland, Wales) are a black flag plus tags. */
const DEDUP_UK_NATION_FLAG_RE = /\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}/gu;
const DEDUP_QUALITY_PREFIXES = new Set(['hd', 'fhd', 'uhd', '4k', 'sd']);

const DEDUP_REGION_ALIASES: Record<string, string> = {
  bra: 'br',
  'pt-br': 'br',
  usa: 'us',
  'en-us': 'us',
  gb: 'uk',
  gbr: 'uk',
  'en-gb': 'uk',
  por: 'pt',
  esp: 'es',
  'es-es': 'es',
  ger: 'de',
  fra: 'fr',
  ita: 'it',
  can: 'ca',
  'fr-ca': 'ca',
  mex: 'mx',
  'es-mx': 'mx',
  arg: 'ar',
  chi: 'cl',
  col: 'co',
  per: 'pe',
  uru: 'uy',
  par: 'py',
  bol: 'bo',
  ecu: 'ec',
  ven: 've',
  'es-la': 'latam',
  lat: 'latam',
  la: 'latam',
  intl: 'int',
};

function normalizeDedupRegion(region: string) {
  const code = region.trim().toLowerCase();
  return DEDUP_REGION_ALIASES[code] ?? code;
}

/**
 * Split a channel name into the text that identifies it for deduplication and
 * the regions it declares (`BR | `, `[US]`, flag emojis). Quality/codec tags, a
 * `(1)` copy index, leading symbols and Latin accents are dropped from the key.
 * Other indexes such as `(2)` and non-Latin letters stay, because they may be
 * all that tells two channels apart.
 */
export function parseChannelNameForDedup(name: string): {
  key: string;
  regions: string[];
} {
  const regions = new Set<string>();
  let value = (name ?? '')
    .replace(DEDUP_UK_NATION_FLAG_RE, () => {
      regions.add('uk');
      return ' ';
    })
    .replace(DEDUP_FLAG_RE, (_flag, first: string, second: string) => {
      const letters = [first, second].map((symbol) =>
        String.fromCharCode(symbol.codePointAt(0)! - 0x1f1e6 + 97)
      );
      regions.add(normalizeDedupRegion(letters.join('')));
      return ' ';
    })
    .normalize('NFD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1');

  const stripRegion = (_prefix: string, code: string) => {
    const region = normalizeDedupRegion(code);
    if (!DEDUP_QUALITY_PREFIXES.has(region)) regions.add(region);
    return '';
  };
  // Repeatedly strip leading emojis/symbols and country/region prefixes until stable.
  let previous: string;
  do {
    previous = value;
    value = value.replace(DEDUP_LEADING_SYMBOLS_RE, '');
    value = value.replace(DEDUP_COUNTRY_PREFIX_BRACKETED_RE, stripRegion);
    value = value.replace(DEDUP_COUNTRY_PREFIX_SEP_RE, stripRegion);
  } while (value !== previous);

  value = value.replace(DEDUP_BRACKETED_TAG_REPLACE_RE, ' ');
  value = value.replace(DEDUP_QUALITY_TOKEN_REPLACE_RE, ' ');
  const indexes: string[] = [];
  value = value.replace(DEDUP_NUMBERED_TAG_RE, (_tag, index: string) => {
    indexes.push(`(${Number(index)})`);
    return ' ';
  });
  value = value
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}+]+/gu, ' ')
    .trim()
    .normalize('NFC');

  return {
    // An index alone does not identify a channel.
    key: value ? [value, ...indexes].join(' ') : '',
    regions: [...regions].sort(),
  };
}

/** Name prefix and source metadata together; a conflict is its own region. */
function getChannelDedupRegion(
  channel: ChannelInfo,
  nameRegions: readonly string[]
): string | undefined {
  const regions = new Set(nameRegions);
  if (channel.country?.trim()) {
    regions.add(normalizeDedupRegion(channel.country));
  }
  return regions.size > 0 ? [...regions].sort().join('+') : undefined;
}

function getChannelNameCleanlinessScore(name: string): number {
  const trimmed = name.trim();
  const withoutDiacritics = trimmed
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  let score = 0;
  if (!DEDUP_LEADING_SYMBOLS_RE.test(trimmed)) score += 1;
  const withoutSymbols = withoutDiacritics.replace(
    DEDUP_LEADING_SYMBOLS_RE,
    ''
  );
  if (
    !DEDUP_COUNTRY_PREFIX_BRACKETED_RE.test(withoutSymbols) &&
    !DEDUP_COUNTRY_PREFIX_SEP_RE.test(withoutSymbols)
  ) {
    score += 1;
  }
  if (
    !DEDUP_BRACKETED_TAG_TEST_RE.test(withoutSymbols) &&
    !DEDUP_QUALITY_TOKEN_TEST_RE.test(withoutSymbols)
  ) {
    score += 1;
  }
  return score;
}

function isBetterPrimaryChannel(
  candidate: ChannelInfo,
  candidateIndex: number,
  currentBest: ChannelInfo,
  currentBestIndex: number
): boolean {
  const candidateHasGuide =
    channelHasSchedule(candidate) || Boolean(candidate.epgSource);
  const bestHasGuide =
    channelHasSchedule(currentBest) || Boolean(currentBest.epgSource);
  if (candidateHasGuide !== bestHasGuide) return candidateHasGuide;

  const candidateClean = getChannelNameCleanlinessScore(candidate.name);
  const bestClean = getChannelNameCleanlinessScore(currentBest.name);
  if (candidateClean !== bestClean) return candidateClean > bestClean;

  const candidateStreams = countActiveChannelStreams(candidate);
  const bestStreams = countActiveChannelStreams(currentBest);
  if (candidateStreams !== bestStreams) return candidateStreams > bestStreams;

  if (candidate.enabled !== currentBest.enabled) return candidate.enabled;

  return candidateIndex < currentBestIndex;
}

export type DuplicateChannelMergeGroup = {
  key: string;
  name: string;
  primaryId: string;
  duplicateIds: string[];
  channelIds: string[];
};

type DedupEntry = {
  channel: ChannelInfo;
  index: number;
  region: string | undefined;
};

/**
 * Channels of different countries are different channels. A channel without a
 * country only joins the others when they all agree on a single country.
 */
function splitDedupEntriesByRegion(entries: DedupEntry[]): DedupEntry[][] {
  const byRegion = new Map<string, DedupEntry[]>();
  for (const entry of entries) {
    if (entry.region === undefined) continue;
    const list = byRegion.get(entry.region);
    if (list) list.push(entry);
    else byRegion.set(entry.region, [entry]);
  }
  return byRegion.size <= 1 ? [entries] : [...byRegion.values()];
}

/** The user already said this channel must not play a stream the other one has. */
function rejectsLinkedStream(channel: ChannelInfo, other: ChannelInfo) {
  if (!channel.rejectedStreams?.length) return false;
  const rejected = new Set(
    channel.rejectedStreams.map((item) =>
      streamSourceKey(item.addonId, item.channelId)
    )
  );
  return other.mappings.some(
    (mapping) =>
      !isChannelSuggestion(mapping.confidence) &&
      rejected.has(streamSourceKey(mapping.addonId, mapping.channelId))
  );
}

export function findDuplicateChannelGroups(
  channels: ReadonlyArray<ChannelInfo & { hidden?: boolean }>
): DuplicateChannelMergeGroup[] {
  const buckets = new Map<string, DedupEntry[]>();

  channels.forEach((channel, index) => {
    if (channel.hidden) return;
    const { key, regions } = parseChannelNameForDedup(channel.name);
    if (key.length < 2) return;
    const entry = {
      channel,
      index,
      region: getChannelDedupRegion(channel, regions),
    };
    const list = buckets.get(key);
    if (list) list.push(entry);
    else buckets.set(key, [entry]);
  });

  const groups: DuplicateChannelMergeGroup[] = [];
  for (const [key, bucket] of buckets) {
    if (bucket.length < 2) continue;
    for (const entries of splitDedupEntriesByRegion(bucket)) {
      let best = entries[0];
      for (const entry of entries.slice(1)) {
        if (
          isBetterPrimaryChannel(
            entry.channel,
            entry.index,
            best.channel,
            best.index
          )
        ) {
          best = entry;
        }
      }
      const duplicateIds = entries
        .filter(
          (entry) =>
            entry.channel.id !== best.channel.id &&
            !rejectsLinkedStream(best.channel, entry.channel)
        )
        .map((entry) => entry.channel.id);
      if (duplicateIds.length === 0) continue;
      groups.push({
        key,
        name: best.channel.name,
        primaryId: best.channel.id,
        duplicateIds,
        channelIds: [best.channel.id, ...duplicateIds],
      });
    }
  }
  return groups;
}

function mergedStreamDedupKeys(
  mapping: ChannelInfo['mappings'][number]
): string[] {
  const keys = [`${mapping.addonId}\0${mapping.channelId || mapping.id}`];
  if (isManualStreamMapping(mapping) && mapping.url?.trim()) {
    keys.push(`${MANUAL_STREAM_ADDON_ID}\0url:${mapping.url.trim()}`);
  }
  return keys;
}

/** Between versions of one stream: playing > linked > disabled > suggested. */
function streamVersionRank(mapping: ChannelInfo['mappings'][number]) {
  if (isChannelSuggestion(mapping.confidence)) return 0;
  if (!mapping.enabled) return 1;
  return mapping.canStream || isManualStreamMapping(mapping) ? 3 : 2;
}

function mergeChannelStreams(
  primary: ChannelInfo,
  duplicates: ChannelInfo[]
): Pick<
  ChannelInfo,
  'mappings' | 'rejectedStreams' | 'availableStreamSources'
> {
  const mappings = [...primary.mappings];
  const indexByKey = new Map<string, number>();
  mappings.forEach((mapping, index) => {
    for (const key of mergedStreamDedupKeys(mapping)) {
      if (!indexByKey.has(key)) indexByKey.set(key, index);
    }
  });

  for (const mapping of duplicates.flatMap((channel) => channel.mappings)) {
    const isSuggestion = isChannelSuggestion(mapping.confidence);
    if (isSuggestion && !isVisibleChannelSuggestion(mapping.confidence)) {
      continue;
    }
    // Guide-only bindings are not streams. A linked stream whose source is
    // unavailable right now also reports canStream: false, so keep that one.
    if (
      !mapping.canStream &&
      !isManualStreamMapping(mapping) &&
      (mapping.epgProvider || isSuggestion)
    ) {
      continue;
    }
    const keys = mergedStreamDedupKeys(mapping);
    let index = keys
      .map((key) => indexByKey.get(key))
      .find((found) => found !== undefined);
    if (index === undefined) {
      index = mappings.push(mapping) - 1;
    } else if (
      streamVersionRank(mapping) > streamVersionRank(mappings[index])
    ) {
      mappings[index] = mapping;
    }
    for (const key of keys) {
      if (!indexByKey.has(key)) indexByKey.set(key, index);
    }
  }

  const sourceKey = (item: { addonId: string; channelId: string }) =>
    streamSourceKey(item.addonId, item.channelId);
  const linkedKeys = new Set(
    mappings
      .filter((mapping) => !isChannelSuggestion(mapping.confidence))
      .map(sourceKey)
  );
  const rejected = new Map(
    [primary, ...duplicates]
      .flatMap((channel) => channel.rejectedStreams ?? [])
      .filter((item) => !linkedKeys.has(sourceKey(item)))
      .map((item) => [sourceKey(item), item])
  );
  const nextMappings = mappings.filter(
    (mapping) =>
      !isChannelSuggestion(mapping.confidence) ||
      !rejected.has(sourceKey(mapping))
  );
  const usedKeys = new Set(nextMappings.map(sourceKey));

  return {
    mappings: nextMappings,
    ...(primary.rejectedStreams !== undefined || rejected.size > 0
      ? { rejectedStreams: [...rejected.values()] }
      : {}),
    ...(primary.availableStreamSources !== undefined
      ? {
          availableStreamSources: primary.availableStreamSources.filter(
            (item) => !usedKeys.has(sourceKey(item))
          ),
        }
      : {}),
  };
}

export type HiddenDuplicateChannel = {
  id: string;
  custom?: true;
  canonicalAddonId?: string;
  name?: string;
  poster?: string;
  sourceName?: string;
  hidden: true;
  enabled: false;
};

export type MergeDuplicateChannelsResult = {
  channels: ChannelInfo[];
  hiddenChannels: HiddenDuplicateChannel[];
  groups: DuplicateChannelMergeGroup[];
  mergedCount: number;
  /** Primaries that took a logo or group and must be saved as customized. */
  customizedIds: string[];
};

export function mergeDuplicateChannels(
  channels: ChannelInfo[]
): MergeDuplicateChannelsResult {
  const groups = findDuplicateChannelGroups(channels);
  if (groups.length === 0) {
    return {
      channels,
      hiddenChannels: [],
      groups: [],
      mergedCount: 0,
      customizedIds: [],
    };
  }

  const byId = new Map(channels.map((channel) => [channel.id, channel]));
  const hiddenIds = new Set<string>();
  const hiddenChannels: HiddenDuplicateChannel[] = [];
  const mergedPrimaries = new Map<string, ChannelInfo>();
  const customizedIds: string[] = [];

  for (const group of groups) {
    const primary = byId.get(group.primaryId);
    if (!primary) continue;

    const duplicates = group.duplicateIds.flatMap((id) => {
      const duplicate = byId.get(id);
      return duplicate ? [duplicate] : [];
    });
    for (const duplicate of duplicates) {
      hiddenIds.add(duplicate.id);
      hiddenChannels.push({
        id: duplicate.id,
        ...(isCustomChannel(duplicate) ? { custom: true as const } : {}),
        canonicalAddonId: duplicate.canonicalAddonId,
        name: duplicate.name,
        poster: duplicate.poster ?? undefined,
        sourceName: duplicate.sourceName,
        hidden: true,
        enabled: false,
      });
    }

    const poster = primary.poster
      ? undefined
      : duplicates.find((channel) => channel.poster)?.poster;
    const inheritedGroup = primary.group
      ? undefined
      : duplicates.find((channel) => channel.group)?.group;
    // Never replace a working guide with a chosen one that is not responding.
    const guide = primary.epgSource
      ? undefined
      : duplicates.find(
          (channel) =>
            channel.epgSource &&
            (channelHasSchedule(channel) || !channelHasSchedule(primary))
        );
    if (poster || inheritedGroup) customizedIds.push(primary.id);
    mergedPrimaries.set(primary.id, {
      ...primary,
      ...mergeChannelStreams(primary, duplicates),
      enabled:
        primary.enabled || duplicates.some((channel) => channel.enabled),
      ...(poster ? { poster } : {}),
      ...(inheritedGroup ? { group: inheritedGroup } : {}),
      ...(guide
        ? {
            epgSource: guide.epgSource,
            epgMode: guide.epgMode,
            epgFallbackSources: guide.epgFallbackSources,
            epgProvider:
              channelHasSchedule(primary) || channelHasSchedule(guide),
          }
        : {}),
    });
  }

  const nextChannels: ChannelInfo[] = [];
  for (const channel of channels) {
    if (hiddenIds.has(channel.id)) continue;
    nextChannels.push(mergedPrimaries.get(channel.id) ?? channel);
  }

  return {
    channels: nextChannels,
    hiddenChannels,
    groups,
    mergedCount: hiddenChannels.length,
    customizedIds,
  };
}

/**
 * Saved channel lists (custom order, merged catalogs) may only know a merged
 * duplicate. Put its primary in the same slot so the channel stays listed; the
 * duplicate ID remains, so restoring it brings its place back.
 */
export function addPrimariesToChannelIds(
  channelIds: string[],
  groups: readonly DuplicateChannelMergeGroup[]
): string[] {
  const primaryByDuplicate = new Map(
    groups.flatMap((group) =>
      group.duplicateIds.map((id) => [id, group.primaryId] as const)
    )
  );
  const present = new Set(channelIds);
  const next = channelIds.flatMap((id) => {
    const primaryId = primaryByDuplicate.get(id);
    if (!primaryId || present.has(primaryId)) return [id];
    present.add(primaryId);
    return [primaryId, id];
  });
  return next.length === channelIds.length ? channelIds : next;
}

/**
 * Move channels to Removed channels, keeping everything needed to restore them:
 * name, logo, group, guide, links and rejections. `channels` supplies edits
 * that were never saved; IDs known only from saved mappings work as well.
 */
export function hideChannelMappings(
  currentMappings: UserData['channelMappings'],
  visibleMappings: ChannelMapping[],
  hiddenIds: ReadonlySet<string>,
  channels: readonly ChannelInfo[]
): ChannelMapping[] {
  const current = currentMappings ?? [];
  const savedById = new Map(
    current
      .filter((mapping) => hiddenIds.has(mapping.id))
      .map((mapping) => [mapping.id, mapping])
  );
  const channelsById = new Map(
    channels
      .filter((channel) => hiddenIds.has(channel.id))
      .map((channel) => [channel.id, channel])
  );
  const projectedById = new Map(
    buildVisibleChannelMappings(
      [...channelsById.values()],
      [...savedById.values()],
      new Set(),
      new WeakMap()
    ).map((mapping) => [mapping.id, mapping])
  );
  return [
    ...visibleMappings.filter((mapping) => !hiddenIds.has(mapping.id)),
    ...current.filter(
      (mapping) => mapping.hidden && !hiddenIds.has(mapping.id)
    ),
    ...[...hiddenIds].map((id) => {
      const saved = savedById.get(id);
      const channel = channelsById.get(id);
      return {
        ...saved,
        ...projectedById.get(id),
        id,
        ...(channel?.custom || saved?.custom ? { custom: true as const } : {}),
        hidden: true as const,
        enabled: false,
        name: channel?.name ?? saved?.name,
        poster: channel?.poster ?? saved?.poster ?? undefined,
        canonicalAddonId: channel?.canonicalAddonId ?? saved?.canonicalAddonId,
      };
    }),
  ];
}

export function acceptAllSuggestionsInView(
  channels: ChannelInfo[],
  channelIds?: ReadonlySet<string>
): ChannelInfo[] {
  if (channelIds && channelIds.size === 0) return channels;
  let anyChanged = false;
  const next = channels.map((channel) => {
    if (channelIds && !channelIds.has(channel.id)) return channel;
    const hasPending = channel.mappings.some((mapping) =>
      isVisibleChannelSuggestion(mapping.confidence)
    );
    if (!hasPending) return channel;
    anyChanged = true;
    return {
      ...channel,
      mappings: channel.mappings.map((mapping) =>
        isVisibleChannelSuggestion(mapping.confidence)
          ? { ...mapping, confidence: 1 }
          : mapping
      ),
    };
  });
  return anyChanged ? next : channels;
}

export type ChannelSourceState = {
  /** `unknown` sources cannot be judged from this config, so they are kept. */
  status: 'active' | 'disabled' | 'missing' | 'unknown';
  key: string;
  label?: string;
};

// The engine names each addon `${preset.instanceId}${4 hex digits of a hash}`.
const ADDON_INSTANCE_HASH_RE = /^[0-9a-f]{4}$/;

export function createChannelSourceResolver({
  sources,
  presets,
  parentConfig,
}: {
  sources: ReadonlyArray<
    Pick<ChannelSourceDiagnostic, 'instanceId' | 'presetId'>
  >;
  presets: UserData['presets'] | undefined;
  parentConfig?: UserData['parentConfig'];
}): (addonId: string) => ChannelSourceState {
  const reported = new Set(sources.map((source) => source.instanceId));
  // Presets inherited from a parent config are not listed in this one.
  const hasInheritedPresets =
    Boolean(parentConfig) &&
    parentConfig?.mergeStrategies?.presets !== 'override';
  const cache = new Map<string, ChannelSourceState>();

  const resolve = (addonId: string): ChannelSourceState => {
    const owners = (presets ?? []).filter(
      ({ instanceId }) =>
        instanceId &&
        addonId.startsWith(instanceId) &&
        (addonId.length === instanceId.length ||
          ADDON_INSTANCE_HASH_RE.test(addonId.slice(instanceId.length)))
    );
    if (reported.has(addonId) || owners.some((preset) => preset.enabled)) {
      return { status: 'active', key: addonId };
    }
    if (hasInheritedPresets) return { status: 'unknown', key: addonId };
    const [disabled] = owners;
    if (!disabled) return { status: 'missing', key: addonId };
    const name: unknown = disabled.options?.name;
    return {
      status: 'disabled',
      key: disabled.instanceId,
      label: typeof name === 'string' && name.trim() ? name : disabled.type,
    };
  };

  return (addonId) => {
    let state = cache.get(addonId);
    if (!state) {
      state = resolve(addonId);
      cache.set(addonId, state);
    }
    return state;
  };
}

type OrphanCandidate = Pick<ChannelInfo, 'id' | 'custom'> & {
  canonicalAddonId?: string;
  hidden?: boolean;
  sourceName?: string;
  mappings?: ReadonlyArray<{
    addonId: string;
    channelId?: string;
    url?: string | null;
  }>;
  streams?: ReadonlyArray<{
    addonId: string;
    channelId?: string;
    url?: string | null;
  }>;
};

/**
 * Channels the server no longer lists because their source is disabled or gone.
 * Mirrors the server: a custom channel, any manual stream, or a link to the
 * channel's own ID in a live source keeps it visible.
 */
export function findOrphanSourceChannels<T extends OrphanCandidate>(
  channels: ReadonlyArray<T>,
  resolveSource: (addonId: string) => ChannelSourceState
): T[] {
  const isOrphanSource = (addonId: string) => {
    const { status } = resolveSource(addonId);
    return status === 'disabled' || status === 'missing';
  };
  return channels.filter((channel) => {
    if (channel.hidden || isCustomChannel(channel)) return false;
    if (
      channel.canonicalAddonId === undefined ||
      channel.canonicalAddonId === MANUAL_STREAM_ADDON_ID ||
      !isOrphanSource(channel.canonicalAddonId)
    ) {
      return false;
    }
    return ![...(channel.mappings ?? []), ...(channel.streams ?? [])].some(
      (stream) =>
        isManualStreamMapping(stream) ||
        (stream.channelId === channel.id && !isOrphanSource(stream.addonId))
    );
  });
}

export type OrphanSourceSummary = {
  key: string;
  label: string;
  status: 'disabled' | 'missing';
  count: number;
};

export function summarizeOrphansBySource(
  orphans: ReadonlyArray<OrphanCandidate>,
  resolveSource: (addonId: string) => ChannelSourceState
): OrphanSourceSummary[] {
  const bySource = new Map<string, OrphanSourceSummary>();
  for (const channel of orphans) {
    if (!channel.canonicalAddonId) continue;
    const { key, label, status } = resolveSource(channel.canonicalAddonId);
    if (status !== 'disabled' && status !== 'missing') continue;
    const current = bySource.get(key);
    if (current) {
      current.count += 1;
      continue;
    }
    bySource.set(key, {
      key,
      label: label ?? (channel.sourceName?.trim() || `Source ${key}`),
      status,
      count: 1,
    });
  }
  return [...bySource.values()].sort((a, b) => b.count - a.count);
}

export function findDuplicateGroups(channels: ChannelInfo[]) {
  const groups = new Map<string, { name: string; channelIds: string[] }>();
  for (const channel of channels) {
    if (!channel.enabled) continue;
    const key = compactChannelLabel(channel.name);
    if (key.length < 2) continue;
    const group = groups.get(key);
    if (group) {
      group.channelIds.push(channel.id);
    } else {
      groups.set(key, { name: channel.name, channelIds: [channel.id] });
    }
  }
  return [...groups.values()].filter((group) => group.channelIds.length > 1);
}

export function filterChannelsByReview(
  channels: ChannelInfo[],
  filter: ChannelReviewFilter,
  duplicateIds: Set<string>
) {
  switch (filter) {
    case 'no-stream':
      return channels.filter(
        (channel) => channel.enabled && !channelHasPlayableStream(channel)
      );
    case 'suggestions':
      return channels.filter((channel) =>
        channel.mappings.some((mapping) =>
          isVisibleChannelSuggestion(mapping.confidence)
        )
      );
    case 'duplicates':
      return channels.filter((channel) => duplicateIds.has(channel.id));
    case 'no-schedule':
      return channels.filter(
        (channel) => channel.enabled && !channelHasSchedule(channel)
      );
    default:
      return channels;
  }
}
