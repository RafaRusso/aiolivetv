import React from 'react';
import { BiPlus, BiRefresh, BiReset, BiUndo } from 'react-icons/bi';
import {
  LuArrowDownAZ,
  LuCheck,
  LuGitMerge,
  LuHash,
  LuLayers,
  LuPower,
  LuPowerOff,
  LuSquareCheck,
  LuTrash2,
  LuUnlink,
} from 'react-icons/lu';
import { SearchIcon } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PageControls } from '@/components/shared/page-controls';
import { PRODUCT_DOCS_URL } from '@/constants/branding';
import { PageWrapper } from '@/components/shared/page-wrapper';
import { MergedCatalogsCard } from '../addons/_components/merged-catalogs';
import { SettingsCard } from '@/components/shared/settings-card';
import {
  ConfirmationDialog,
  useConfirmationDialog,
} from '@/components/shared/confirmation-dialog';
import { Button, IconButton } from '@/components/ui/button';
import { LoadingSpinner, Spinner } from '@/components/ui/loading-spinner';
import { Modal } from '@/components/ui/modal';
import { TextInput } from '@/components/ui/text-input';
import { Select } from '@/components/ui/select';
import { StaticTabs } from '@/components/ui/tabs';
import { useUserData } from '@/context/userData';
import { useDisclosure } from '@/hooks/disclosure';
import { channelsQuery, channelAlternativesQuery } from '@/lib/queries';
import {
  fetchChannels,
  type ChannelInfo,
  type ChannelsResponse,
} from '@/lib/api';
import { BatchPreviewModal } from './_components/batch-preview-modal';
import { ChannelEditModal } from './_components/channel-edit-modal';
import {
  ChannelListItem,
  type ChannelListItemProps,
} from './_components/channel-list-item';
import { ChannelList } from './_components/channel-list';
import { ChannelMappingModal } from './_components/channel-mapping-modal';
import {
  CustomChannelModal,
  type CustomChannelDraft,
} from './_components/custom-channel-modal';
import { ManualHlsModal } from './_components/manual-hls-modal';
import { NeedsReviewCard } from './_components/needs-review';
import { RemovedChannelsCard } from './_components/removed-channels';
import {
  type ChannelReviewFilter,
  type ChannelSortMode,
  countSuggestions,
  asChannelsResponse,
  moveChannelInOrder,
  buildVisibleChannelMappings,
  clearAutomaticChannelMappings,
  restoreIncompleteSourceMappings,
  unreadCatalogsNote,
  unlinkChannelStream,
  canUnlinkChannelStream,
  type ChannelMappingProjectionCache,
  filterChannelsByReview,
  findDuplicateChannelGroups,
  mergeDuplicateChannels,
  acceptAllSuggestionsInView,
  addPrimariesToChannelIds,
  createChannelSourceResolver,
  findOrphanSourceChannels,
  hideChannelMappings,
  summarizeOrphansBySource,
  getRemovedChannels,
  getChannelSourceLabel,
  getKnownChannelSources,
  formatChannelSourceOption,
  bulkSetChannelsEnabled,
  bulkSetSourceStreamsEnabled,
  bulkUnlinkSourceStreams,
  createCustomChannelId,
  isChannelSuggestion,
  isVisibleChannelSuggestion,
  isManualStreamMapping,
  buildManualStreamChannelId,
  persistableManualStreamFields,
  declaredFromManualDetails,
  type ManualHlsDetails,
  sortChannels,
  groupChannelsBySource,
  channelHasPlayableStream,
  channelHasSchedule,
  MANUAL_STREAM_ADDON_ID,
  normalizeChannelGroup,
  resolveChannelGroup,
  parseStreamSourceKey,
  streamSourceKey,
  compareChannelScans,
  channelDiagnosticReport,
  sourceActions,
  matchesChannelFilters,
} from './utils';

export function ChannelsMenu() {
  const { userData, setUserData } = useUserData();
  const [search, setSearch] = React.useState('');
  const [groupFilter, setGroupFilter] = React.useState('');
  const [sourceFilter, setSourceFilter] = React.useState('');
  const [groupToMerge, setGroupToMerge] = React.useState('');
  const [groupToKeep, setGroupToKeep] = React.useState('');
  const groupMerges = userData.channelGroupMerges;
  const [countryFilter, setCountryFilter] = React.useState('');
  const [languageFilter, setLanguageFilter] = React.useState('');
  const [scanChanges, setScanChanges] = React.useState<ReturnType<
    typeof compareChannelScans
  > | null>(null);
  const [preferredSortMode, setSortMode] = React.useState<ChannelSortMode>();
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [sourceRemoveTarget, setSourceRemoveTarget] = React.useState<{
    label: string;
    channelIds: string[];
  } | null>(null);
  const [linkStreamTargets, setLinkStreamTargets] = React.useState<
    Record<string, string>
  >({});
  const [customizedIds, setCustomizedIds] = React.useState<Set<string>>(
    () =>
      new Set(
        (userData.channelMappings ?? [])
          .filter(
            (mapping) =>
              mapping.custom || mapping.name || mapping.poster || mapping.group
          )
          .map((mapping) => mapping.id)
      )
  );
  const [mappingChannelId, setMappingChannelId] = React.useState<string | null>(
    null
  );
  const [focusStreamSearch, setFocusStreamSearch] = React.useState(false);
  const [editChannelId, setEditChannelId] = React.useState<string | null>(null);
  const [isMatchingStreams, setIsMatchingStreams] = React.useState(false);
  const [reviewFilter, setReviewFilter] =
    React.useState<ChannelReviewFilter>('all');
  const [channelsTab, setChannelsTab] = React.useState<'my' | 'removed'>('my');
  const mappingModal = useDisclosure(false);
  const editModal = useDisclosure(false);
  const manualHlsModal = useDisclosure(false);
  const customChannelModal = useDisclosure(false);
  const [editingManualStream, setEditingManualStream] = React.useState<
    ChannelInfo['mappings'][number] | null
  >(null);
  const queryClient = useQueryClient();
  const userDataRef = React.useRef(userData);
  userDataRef.current = userData;
  const channelsConfigKey = React.useMemo(
    () =>
      JSON.stringify({
        presets: userData.presets,
        services: userData.services,
        parentConfig: userData.parentConfig,
      }),
    [userData.presets, userData.services, userData.parentConfig]
  );
  const queryOptions = channelsQuery(
    channelsConfigKey,
    () => userDataRef.current
  );
  const queryKey = queryOptions.queryKey;
  const query = useQuery(queryOptions);
  const [refreshError, setRefreshError] = React.useState<string | null>(null);
  const [keptSources, setKeptSources] = React.useState<string[]>([]);
  const [sourceTest, setSourceTest] = React.useState<ChannelsResponse>();
  const [copyStatus, setCopyStatus] = React.useState('');
  const activeScan = React.useRef<AbortController | null>(null);
  React.useEffect(() => {
    setSourceTest(undefined);
    setRefreshError(null);
    setKeptSources([]);
    setScanChanges(null);
    return () => activeScan.current?.abort();
  }, [channelsConfigKey]);
  const channelsResponse = React.useMemo(
    () => asChannelsResponse(query.data),
    [query.data]
  );
  const channels = channelsResponse.channels;
  const removedChannels = React.useMemo(
    () =>
      getRemovedChannels(
        userData.channelMappings,
        channelsResponse.removedChannels
      ),
    [userData.channelMappings, channelsResponse.removedChannels]
  );
  const isInitialLoading = query.isPending && channels.length === 0;
  const sourceProblems = React.useMemo(
    () =>
      channelsResponse.sources.filter(
        (source) => !source.ok || source.truncated
      ),
    [channelsResponse.sources]
  );
  const sourcesWithSkippedCatalogs = React.useMemo(
    () =>
      channelsResponse.sources.filter(
        (source) => (source.skippedCatalogs?.length ?? 0) > 0
      ),
    [channelsResponse.sources]
  );
  const unavailableBySource = React.useMemo(() => {
    const bySource = new Map<
      string,
      { addonId: string; addonName: string; count: number }
    >();
    for (const item of channelsResponse.unavailableStreams) {
      const current = bySource.get(item.addonId);
      if (current) {
        current.count += 1;
      } else {
        bySource.set(item.addonId, {
          addonId: item.addonId,
          addonName: item.addonName,
          count: 1,
        });
      }
    }
    return [...bySource.values()].sort((a, b) => b.count - a.count);
  }, [channelsResponse.unavailableStreams]);
  const failedSourceIds = React.useMemo(
    () => new Set(sourceProblems.map((source) => source.instanceId)),
    [sourceProblems]
  );
  // Streams missing from a source that already reported an error are covered
  // by the source warning; only surface the rest as a compact per-source note.
  const missingStreamsBySource = unavailableBySource.filter(
    (source) => !failedSourceIds.has(source.addonId)
  );
  const suggestionCount = React.useMemo(
    () => countSuggestions(channels),
    [channels]
  );
  const duplicateGroups = React.useMemo(
    () => findDuplicateChannelGroups(channels),
    [channels]
  );
  const duplicateExtraCount = React.useMemo(
    () =>
      duplicateGroups.reduce(
        (total, group) => total + group.duplicateIds.length,
        0
      ),
    [duplicateGroups]
  );
  const duplicateIds = React.useMemo(
    () => new Set(duplicateGroups.flatMap((group) => group.channelIds)),
    [duplicateGroups]
  );
  const hasActiveSourceInventory =
    !isInitialLoading &&
    !query.isError &&
    (channelsResponse.sources.length > 0 || (userData.presets?.length ?? 0) > 0);
  const resolveChannelSource = React.useMemo(
    () =>
      createChannelSourceResolver({
        sources: channelsResponse.sources,
        presets: userData.presets,
        parentConfig: userData.parentConfig,
      }),
    [channelsResponse.sources, userData.presets, userData.parentConfig]
  );
  const orphanChannels = React.useMemo(() => {
    if (!hasActiveSourceInventory) return [];
    const visibleSet = new Set(channels.map((channel) => channel.id));
    return [
      ...findOrphanSourceChannels(channels, resolveChannelSource),
      ...findOrphanSourceChannels(
        (userData.channelMappings ?? []).filter(
          (mapping) => !visibleSet.has(mapping.id)
        ),
        resolveChannelSource
      ),
    ];
  }, [
    hasActiveSourceInventory,
    channels,
    userData.channelMappings,
    resolveChannelSource,
  ]);
  const orphanSources = React.useMemo(
    () => summarizeOrphansBySource(orphanChannels, resolveChannelSource),
    [orphanChannels, resolveChannelSource]
  );
  const totalOrphanCount = orphanChannels.length;
  const noStreamCount = React.useMemo(
    () =>
      channels.filter(
        (channel) => channel.enabled && !channelHasPlayableStream(channel)
      ).length,
    [channels]
  );
  const noScheduleCount = React.useMemo(
    () =>
      channels.filter(
        (channel) => channel.enabled && !channelHasSchedule(channel)
      ).length,
    [channels]
  );

  const mappingProjectionCache = React.useRef<ChannelMappingProjectionCache>(
    new WeakMap()
  );
  const buildVisibleMappings = React.useCallback(
    (
      nextChannels: ChannelInfo[],
      currentMappings: typeof userData.channelMappings,
      extraCustomizedIds?: Iterable<string>
    ) => {
      const customized = new Set(customizedIds);
      for (const id of extraCustomizedIds ?? []) customized.add(id);

      return buildVisibleChannelMappings(
        nextChannels,
        currentMappings,
        customized,
        mappingProjectionCache.current
      );
    },
    [customizedIds]
  );

  const persistChannels = React.useCallback(
    (nextChannels: ChannelInfo[], extraCustomizedIds?: Iterable<string>) => {
      setUserData((current) => {
        const visibleMappings = buildVisibleMappings(
          nextChannels,
          current.channelMappings,
          extraCustomizedIds
        );
        const visibleIds = new Set(visibleMappings.map((item) => item.id));
        const hidden = (current.channelMappings ?? []).filter(
          (mapping) => mapping.hidden && !visibleIds.has(mapping.id)
        );
        const channelMappings = [...visibleMappings, ...hidden];
        if (
          (current.channelMappings ?? []).length === channelMappings.length &&
          channelMappings.every(
            (mapping, index) => mapping === current.channelMappings?.[index]
          )
        ) {
          return current;
        }
        return { ...current, channelMappings };
      });
    },
    [buildVisibleMappings, setUserData]
  );

  const refreshStreamMappings = React.useCallback(
    async (reset = false, refreshPresets?: string[], testOnly = false) => {
      if (activeScan.current) return;
      const controller = new AbortController();
      activeScan.current = controller;
      setIsMatchingStreams(true);
      setSourceTest(undefined);
      setRefreshError(null);
      try {
        await queryClient.cancelQueries({ queryKey });
        const previous = queryClient.getQueryData<ChannelsResponse>(queryKey);
        const current = userDataRef.current;
        const draft = reset
          ? {
              ...current,
              channelMappings: clearAutomaticChannelMappings(
                current.channelMappings
              ),
            }
          : current;
        let data = await fetchChannels(draft, {
          autoMatch: !testOnly,
          refresh: true,
          refreshPresets,
          inventoryId:
            refreshPresets && !testOnly
              ? previous?.scan?.inventoryId
              : undefined,
          testOnly,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (userDataRef.current !== current) {
          throw new Error(
            'Configuration changed during the scan. Refresh again to apply the latest draft.'
          );
        }
        if (testOnly) {
          setSourceTest(data);
          return;
        }
        if (previous) setScanChanges(compareChannelScans(previous, data));
        setKeptSources([]);
        if (reset) {
          const restored = restoreIncompleteSourceMappings(
            current.channelMappings,
            data
          );
          data = restored.response;
          const names = new Map(
            [...(previous?.sources ?? []), ...data.sources].map((source) => [
              source.instanceId,
              source.name,
            ])
          );
          setKeptSources([
            ...new Set(
              restored.keptSourceIds.map(
                (id) => names.get(id) ?? resolveChannelSource(id).label ?? id
              )
            ),
          ]);
          const visibleMappings = buildVisibleMappings(
            data.channels,
            restored.mappings
          );
          const visibleIds = new Set(
            visibleMappings.map((mapping) => mapping.id)
          );
          const hidden = restored.mappings.filter(
            (mapping) => mapping.hidden && !visibleIds.has(mapping.id)
          );
          setUserData((latest) => ({
            ...latest,
            channelMappings: [...visibleMappings, ...hidden],
          }));
          setSelectedIds(new Set());
          setLinkStreamTargets({});
        }
        queryClient.setQueryData(queryKey, data);
        await queryClient.invalidateQueries({
          queryKey: ['channel-alternatives'],
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        // Keep the channels already on screen; just say why the refresh failed.
        setRefreshError(
          error instanceof Error ? error.message : 'Channel refresh failed'
        );
      } finally {
        activeScan.current = null;
        setIsMatchingStreams(false);
      }
    },
    [
      buildVisibleMappings,
      queryClient,
      queryKey,
      resolveChannelSource,
      setUserData,
    ]
  );

  const resetMappingsConfirm = useConfirmationDialog({
    title: 'Clear mappings and rematch?',
    description:
      'Clear automatic mappings (including accepted suggestions) and previous rejections, then run matching again. Manual links, manual streams, channel customizations and removed channels are preserved. Sources that cannot be read completely, or are turned off, keep their current mappings and rejections. Changes stay in your draft until you click Save.',
    actionText: 'Clear and rematch',
    onConfirm: () => void refreshStreamMappings(true),
  });
  const failedPresets = [
    ...new Set(sourceProblems.flatMap((s) => (s.presetId ? [s.presetId] : []))),
  ];
  const retryFailed = useConfirmationDialog({
    title: 'Refresh failed sources?',
    description: `Refresh ${failedPresets.length} configured source(s): ${sourceProblems.map((s) => s.name).join(', ')}. Other sources reuse their inventory. Matching runs against your current draft.`,
    actionText: 'Refresh failed',
    onConfirm: () => void refreshStreamMappings(false, failedPresets),
  });

  const setChannels = (
    update: (channels: ChannelInfo[]) => ChannelInfo[],
    extraCustomizedIds?: Iterable<string>
  ) => {
    const current = asChannelsResponse(
      queryClient.getQueryData<ChannelsResponse>(queryKey)
    );
    const nextChannels = update(current.channels);
    queryClient.setQueryData(queryKey, {
      ...current,
      channels: nextChannels,
    });
    persistChannels(nextChannels, extraCustomizedIds);
  };

  const acceptSuggestion = (
    channelId: string,
    addonId: string,
    streamChannelId: string
  ) => {
    setChannels((current) =>
      current.map((channel) =>
        channel.id === channelId
          ? {
              ...channel,
              mappings: channel.mappings.map((mapping) =>
                mapping.addonId === addonId &&
                mapping.channelId === streamChannelId
                  ? { ...mapping, confidence: 1 }
                  : mapping
              ),
            }
          : channel
      )
    );
  };

  const rejectSuggestion = (
    channelId: string,
    addonId: string,
    streamChannelId: string
  ) => {
    setChannels((current) =>
      current.map((channel) => {
        if (channel.id !== channelId) return channel;
        const mapping = channel.mappings.find(
          (item) =>
            item.addonId === addonId && item.channelId === streamChannelId
        );
        if (!mapping) return channel;
        return {
          ...channel,
          mappings: channel.mappings.filter(
            (item) =>
              !(item.addonId === addonId && item.channelId === streamChannelId)
          ),
          rejectedStreams: [
            ...(channel.rejectedStreams ?? []),
            { addonId, channelId: mapping.channelId },
          ],
        };
      })
    );
  };

  const acceptAllSuggestions = (channelId: string) => {
    setChannels((current) =>
      current.map((channel) =>
        channel.id === channelId
          ? {
              ...channel,
              mappings: channel.mappings.map((mapping) =>
                isVisibleChannelSuggestion(mapping.confidence)
                  ? { ...mapping, confidence: 1 }
                  : mapping
              ),
            }
          : channel
      )
    );
  };

  const rejectAllSuggestions = (channelId: string) => {
    setChannels((current) =>
      current.map((channel) => {
        if (channel.id !== channelId) return channel;
        const suggestions = channel.mappings.filter((mapping) =>
          isVisibleChannelSuggestion(mapping.confidence)
        );
        if (suggestions.length === 0) return channel;
        const existing = new Set(
          (channel.rejectedStreams ?? []).map(
            (rejected) => `${rejected.addonId}\0${rejected.channelId}`
          )
        );
        const rejectedStreams = [
          ...(channel.rejectedStreams ?? []),
          ...suggestions
            .filter(
              (mapping) =>
                !existing.has(`${mapping.addonId}\0${mapping.channelId}`)
            )
            .map((mapping) => ({
              addonId: mapping.addonId,
              channelId: mapping.channelId,
            })),
        ];
        return {
          ...channel,
          mappings: channel.mappings.filter(
            (mapping) => !isVisibleChannelSuggestion(mapping.confidence)
          ),
          rejectedStreams,
        };
      })
    );
  };

  const splitMapping = (
    channelId: string,
    addonId: string,
    streamChannelId: string
  ) => {
    updateChannel(channelId, (channel) =>
      unlinkChannelStream(channel, addonId, streamChannelId)
    );
  };

  const linkStreamSource = (channelId: string) => {
    const sourceKey = linkStreamTargets[channelId];
    if (!sourceKey) return;
    const parsed = parseStreamSourceKey(sourceKey);
    if (!parsed) return;
    const { addonId, streamChannelId } = parsed;
    setChannels((current) =>
      current.map((channel) => {
        if (channel.id !== channelId) return channel;
        const source = mappingChannel?.availableStreamSources?.find(
          (item) =>
            item.addonId === addonId && item.channelId === streamChannelId
        );
        if (!source) return channel;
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
              confidence: 0,
              enabled: true,
              epgProvider: false,
              canStream: true,
            },
          ],
          rejectedStreams: channel.rejectedStreams?.filter(
            (item) =>
              !(item.addonId === addonId && item.channelId === streamChannelId)
          ),
          availableStreamSources: channel.availableStreamSources?.filter(
            (item) =>
              !(item.addonId === addonId && item.channelId === streamChannelId)
          ),
        };
      })
    );
    setLinkStreamTargets((current) => ({ ...current, [channelId]: '' }));
  };

  const saveManualStream = (
    channelId: string,
    details: ManualHlsDetails,
    previousChannelId?: string
  ) => {
    const streamChannelId = buildManualStreamChannelId(details.url);
    const fields = persistableManualStreamFields(details);
    setChannels((current) =>
      current.map((channel) => {
        if (channel.id !== channelId) return channel;
        const duplicate = channel.mappings.some(
          (mapping) =>
            isManualStreamMapping(mapping) &&
            mapping.url === details.url &&
            mapping.channelId !== previousChannelId
        );
        if (duplicate) return channel;
        const nextMapping = {
          id: streamChannelId,
          addonId: MANUAL_STREAM_ADDON_ID,
          addonName: 'Manual HLS',
          channelId: streamChannelId,
          poster: null as string | null,
          confidence: 0,
          enabled: true,
          epgProvider: false,
          canStream: true,
          ...fields,
          declared: declaredFromManualDetails(details),
        };
        if (previousChannelId) {
          return {
            ...channel,
            mappings: channel.mappings.map((mapping) =>
              mapping.channelId === previousChannelId
                ? {
                    ...nextMapping,
                    poster: mapping.poster ?? null,
                    enabled: mapping.enabled,
                  }
                : mapping
            ),
          };
        }
        return {
          ...channel,
          mappings: [...channel.mappings, nextMapping],
        };
      })
    );
  };

  const setCanonical = (channelId: string, addonId: string) => {
    setChannels((current) =>
      current.map((channel) => {
        if (channel.id !== channelId) return channel;
        const mapping = channel.mappings.find(
          (candidate) => candidate.addonId === addonId
        );
        return mapping
          ? {
              ...channel,
              id: mapping.channelId,
              name: mapping.name,
              poster: mapping.poster,
              canonicalAddonId: mapping.addonId,
            }
          : channel;
      })
    );
  };

  const updateChannel = (
    channelId: string,
    update: (channel: ChannelInfo) => ChannelInfo,
    extraCustomizedIds?: Iterable<string>
  ) => {
    setChannels(
      (current) =>
        current.map((channel) =>
          channel.id === channelId ? update(channel) : channel
        ),
      extraCustomizedIds
    );
  };

  const removeChannels = (channelIds: Iterable<string>) => {
    const ids = new Set(channelIds);
    const channelsById = new Map(
      channels.map((channel) => [channel.id, channel])
    );
    const nextChannels = channels.filter((channel) => !ids.has(channel.id));
    const currentResponse = asChannelsResponse(
      queryClient.getQueryData<ChannelsResponse>(queryKey)
    );
    queryClient.setQueryData(queryKey, {
      ...currentResponse,
      channels: nextChannels,
      removedChannels: [
        ...currentResponse.removedChannels.filter(
          (channel) => !ids.has(channel.id)
        ),
        ...[...ids].flatMap((id) => {
          const channel = channelsById.get(id);
          return channel
            ? [
                {
                  id,
                  name: channel.name,
                  poster: channel.poster ?? undefined,
                  sourceName: channel.sourceName,
                },
              ]
            : [];
        }),
      ],
    });
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of ids) next.delete(id);
      return next;
    });
    setUserData((current) => ({
      ...current,
      channelMappings: hideChannelMappings(
        current.channelMappings,
        buildVisibleMappings(nextChannels, current.channelMappings),
        ids,
        channels
      ),
    }));
  };

  const restoreChannels = (channelIds: Iterable<string>) => {
    const ids = new Set(channelIds);
    const nextUserData = {
      ...userData,
      channelMappings: (userData.channelMappings ?? []).map((mapping) =>
        ids.has(mapping.id)
          ? { ...mapping, hidden: false, enabled: true }
          : mapping
      ),
    };
    userDataRef.current = nextUserData;
    setUserData(() => nextUserData);
    void queryClient.invalidateQueries({ queryKey });
  };

  const removeChannel = (channelId: string) => {
    removeChannels([channelId]);
  };

  const saveChannelEdit = (
    channelId: string,
    name: string,
    poster: string,
    group: string,
    epgSource?: ChannelInfo['epgSource'],
    epgMode?: ChannelInfo['epgMode'],
    epgFallbackSources?: ChannelInfo['epgFallbackSources']
  ) => {
    setCustomizedIds((current) => new Set(current).add(channelId));
    updateChannel(
      channelId,
      (channel) => ({
        ...channel,
        name,
        poster: poster || null,
        group: normalizeChannelGroup(group) || channel.sourceGroup,
        epgSource,
        epgMode,
        epgFallbackSources,
      }),
      [channelId]
    );
  };

  const createCustomChannel = (draft: CustomChannelDraft) => {
    const existingIds = new Set([
      ...channels.map((channel) => channel.id),
      ...(userData.channelMappings ?? []).map((mapping) => mapping.id),
    ]);
    const id = createCustomChannelId(existingIds);
    const normalizedGroup = draft.group
      ? normalizeChannelGroup(draft.group)
      : undefined;
    const mappings: ChannelInfo['mappings'] = draft.streams.map((details) => {
      const streamChannelId = buildManualStreamChannelId(details.url);
      const fields = persistableManualStreamFields(details);
      return {
        id: streamChannelId,
        addonId: MANUAL_STREAM_ADDON_ID,
        addonName: 'Manual HLS',
        channelId: streamChannelId,
        poster: null,
        confidence: 0,
        enabled: true,
        epgProvider: false,
        canStream: true,
        ...fields,
        declared: declaredFromManualDetails(details),
      };
    });
    const newChannel: ChannelInfo = {
      id,
      custom: true,
      name: draft.name,
      poster: draft.poster || null,
      canonicalAddonId: MANUAL_STREAM_ADDON_ID,
      sourceName: 'Custom',
      enabled: true,
      epgProvider: Boolean(draft.epgSource),
      ...(normalizedGroup ? { group: normalizedGroup } : {}),
      ...(draft.epgSource ? { epgSource: draft.epgSource } : {}),
      ...(draft.epgSource && draft.epgMode
        ? {
            epgMode: draft.epgMode,
            epgFallbackSources: draft.epgFallbackSources,
          }
        : {}),
      mappings,
    };
    setCustomizedIds((current) => new Set(current).add(id));
    setChannels((current) => [...current, newChannel], [id]);
  };

  const inventoryEpgSources = React.useMemo(() => {
    const byKey = new Map<
      string,
      NonNullable<ChannelInfo['availableEpgSources']>[number]
    >();
    const add = (
      source: NonNullable<ChannelInfo['availableEpgSources']>[number]
    ) => {
      const key = streamSourceKey(source.addonId, source.channelId);
      if (!byKey.has(key)) byKey.set(key, source);
    };
    for (const channel of channels) {
      if (channel.epgProvider && !channel.custom) {
        add({
          addonId: channel.canonicalAddonId,
          addonName: getChannelSourceLabel(channel),
          channelId: channel.id,
          name: channel.name,
        });
      }
      for (const mapping of channel.mappings) {
        if (mapping.epgProvider) {
          add({
            addonId: mapping.addonId,
            addonName: mapping.addonName,
            channelId: mapping.channelId,
            name: mapping.name,
          });
        }
      }
      for (const source of channel.availableEpgSources ?? []) {
        add(source);
      }
    }
    return [...byKey.values()].sort((left, right) => {
      const addonCompare = left.addonName.localeCompare(
        right.addonName,
        undefined,
        { sensitivity: 'base' }
      );
      if (addonCompare !== 0) return addonCompare;
      return left.name.localeCompare(right.name, undefined, {
        sensitivity: 'base',
      });
    });
  }, [channels]);

  const reviewedChannels = React.useMemo(() => {
    const reviewed = filterChannelsByReview(
      channels,
      reviewFilter,
      duplicateIds
    );
    if (!groupMerges) return reviewed;
    return reviewed.map((channel) => {
      const group = resolveChannelGroup(channel.group, groupMerges);
      return group === channel.group ? channel : { ...channel, group };
    });
  }, [channels, reviewFilter, duplicateIds, groupMerges]);
  const knownGroups = React.useMemo(() => {
    const groups = new Set<string>();
    for (const channel of channels) {
      const group = resolveChannelGroup(channel.group, groupMerges);
      if (group) groups.add(group);
    }
    return [...groups].sort((left, right) =>
      left.localeCompare(right, undefined, { sensitivity: 'base' })
    );
  }, [channels, groupMerges]);
  const groupOptions = knownGroups.map((group) => ({
    value: group,
    label: group,
  }));
  const groupMergeEntries = Object.entries(groupMerges ?? {});

  const updateGroupMerge = (from: string, to?: string) => {
    setUserData((current) => {
      const channelGroupMerges = { ...current.channelGroupMerges };
      if (to) channelGroupMerges[from] = to;
      else delete channelGroupMerges[from];
      return {
        ...current,
        channelGroupMerges: Object.keys(channelGroupMerges).length
          ? channelGroupMerges
          : undefined,
      };
    });
    setGroupFilter('');
    setGroupToMerge('');
    setGroupToKeep('');
  };
  const searchQuery = React.useDeferredValue(search.trim().toLowerCase());
  const knownCountries = React.useMemo(
    () =>
      [
        ...new Set(
          channels.flatMap((channel) =>
            channel.country ? [channel.country] : []
          )
        ),
      ].sort(),
    [channels]
  );
  const knownLanguages = React.useMemo(
    () =>
      [
        ...new Set(
          channels.flatMap((channel) =>
            channel.language ? [channel.language] : []
          )
        ),
      ].sort(),
    [channels]
  );
  const knownSources = React.useMemo(
    () => getKnownChannelSources(channels, channelsResponse.sources),
    [channels, channelsResponse.sources]
  );
  React.useEffect(() => {
    if (sourceFilter && !knownSources.some((item) => item.id === sourceFilter)) {
      setSourceFilter('');
    }
  }, [knownSources, sourceFilter]);
  const hasSourceNumbers = React.useMemo(
    () => channels.some((channel) => channel.channelNumber !== undefined),
    [channels]
  );
  const sortMode =
    preferredSortMode ??
    (userData.channelOrder?.length || hasSourceNumbers
      ? 'number'
      : 'alphabetical');
  const filteredChannels = React.useMemo(
    () =>
      sortChannels(
        reviewedChannels.filter((channel) => {
          if (
            searchQuery &&
            !channel.name.toLowerCase().includes(searchQuery)
          ) {
            return false;
          }
          return matchesChannelFilters(channel, {
            group: groupFilter,
            country: countryFilter,
            language: languageFilter,
            source: sourceFilter,
          });
        }),
        sortMode,
        userData.channelOrder
      ),
    [
      reviewedChannels,
      searchQuery,
      groupFilter,
      countryFilter,
      languageFilter,
      sourceFilter,
      sortMode,
      userData.channelOrder,
    ]
  );
  const groupedChannels = React.useMemo(
    () =>
      sortMode === 'source' ? groupChannelsBySource(filteredChannels) : null,
    [sortMode, filteredChannels]
  );

  const visibleIds = filteredChannels.map((channel) => channel.id);
  const filteredChannelIds = React.useMemo(
    () => new Set(filteredChannels.map((channel) => channel.id)),
    [filteredChannels]
  );
  const filteredSuggestionCount = React.useMemo(
    () => countSuggestions(filteredChannels),
    [filteredChannels]
  );
  const filteredSuggestionChannelCount = React.useMemo(
    () =>
      filteredChannels.filter((channel) =>
        channel.mappings.some((mapping) =>
          isVisibleChannelSuggestion(mapping.confidence)
        )
      ).length,
    [filteredChannels]
  );
  const activeSource = React.useMemo(
    () => knownSources.find((item) => item.id === sourceFilter) ?? null,
    [knownSources, sourceFilter]
  );
  const ownedInView = React.useMemo(
    () =>
      sourceFilter
        ? filteredChannels.filter(
            (channel) => channel.canonicalAddonId === sourceFilter
          )
        : [],
    [filteredChannels, sourceFilter]
  );
  const ownedInViewIds = React.useMemo(
    () => new Set(ownedInView.map((channel) => channel.id)),
    [ownedInView]
  );
  const allOwnedInViewSelected =
    ownedInView.length > 0 &&
    ownedInView.every((channel) => selectedIds.has(channel.id));
  const sourceStreamStats = React.useMemo(() => {
    if (!sourceFilter) {
      return {
        total: 0,
        unlinkable: 0,
        hasEnabled: false,
        hasDisabled: false,
      };
    }
    let total = 0;
    let unlinkable = 0;
    let hasEnabled = false;
    let hasDisabled = false;
    for (const channel of filteredChannels) {
      for (const mapping of channel.mappings) {
        if (mapping.addonId !== sourceFilter) continue;
        if (mapping.canStream && !isChannelSuggestion(mapping.confidence)) {
          total += 1;
          if (mapping.enabled) hasEnabled = true;
          else hasDisabled = true;
        }
        if (canUnlinkChannelStream(channel, mapping)) {
          unlinkable += 1;
        }
      }
    }
    return { total, unlinkable, hasEnabled, hasDisabled };
  }, [filteredChannels, sourceFilter]);
  const streamMatchesInView = sourceStreamStats.total;
  const unlinkableStreamsInView = sourceStreamStats.unlinkable;

  const moveChannel = (from: number, to: number) => {
    if (from === to) return;
    setUserData((current) => {
      const orderedIds = sortChannels(
        channels,
        'number',
        current.channelOrder
      ).map((channel) => channel.id);
      const channelOrder = [
        ...new Set([...(current.channelOrder ?? []), ...orderedIds]),
      ];
      return {
        ...current,
        channelOrder: moveChannelInOrder(channelOrder, visibleIds, from, to),
      };
    });
  };

  const isAllSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
  const hasSelection = selectedIds.size > 0;
  const selectedChannels = channels.filter((channel) =>
    selectedIds.has(channel.id)
  );
  const anySelectedDisabled = selectedChannels.some(
    (channel) => !channel.enabled
  );
  const anySelectedEnabled = selectedChannels.some(
    (channel) => channel.enabled
  );
  const selectedMappingChannel =
    channels.find((channel) => channel.id === mappingChannelId) ?? null;
  const alternativesQuery = useQuery({
    ...channelAlternativesQuery(
      channelsConfigKey,
      mappingChannelId,
      selectedMappingChannel?.canonicalAddonId,
      () => userDataRef.current
    ),
    enabled: Boolean(selectedMappingChannel && mappingModal.isOpen),
  });
  const mappingChannel = React.useMemo(() => {
    if (!selectedMappingChannel) return null;
    const used = new Set(
      selectedMappingChannel.mappings.map(
        (mapping) => `${mapping.addonId}\0${mapping.channelId}`
      )
    );
    const sources = new Map(
      [
        ...(alternativesQuery.data?.sources ?? []),
        ...(selectedMappingChannel.availableStreamSources ?? []),
      ].map((source) => [`${source.addonId}\0${source.channelId}`, source])
    );
    return {
      ...selectedMappingChannel,
      availableStreamSources: [...sources]
        .filter(([key]) => !used.has(key))
        .map(([, source]) => source),
    };
  }, [selectedMappingChannel, alternativesQuery.data]);
  const editChannel =
    channels.find((channel) => channel.id === editChannelId) ?? null;
  const editAlternativesQuery = useQuery({
    ...channelAlternativesQuery(
      channelsConfigKey,
      editChannelId,
      editChannel?.canonicalAddonId,
      () => userDataRef.current
    ),
    enabled: Boolean(editChannel && editModal.isOpen),
  });

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds(new Set());
      return;
    }
    setSelectedIds(new Set(visibleIds));
  };

  const toggleSelection = (channelId: string) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(channelId)) next.delete(channelId);
      else next.add(channelId);
      return next;
    });
  };

  const batchSetEnabled = (enabled: boolean) => {
    setChannels((current) =>
      bulkSetChannelsEnabled(current, selectedIds, enabled)
    );
  };

  const batchRemove = () => {
    removeChannels(selectedIds);
    setSelectedIds(new Set());
  };

  const batchRemoveConfirm = useConfirmationDialog({
    title: 'Remove selected channels?',
    description: `Remove ${selectedIds.size} selected channel${selectedIds.size === 1 ? '' : 's'} from your channel list? You can restore them later from Removed channels.`,
    actionText: `Remove (${selectedIds.size})`,
    actionIntent: 'alert',
    onConfirm: batchRemove,
  });

  const sourceRemoveConfirm = useConfirmationDialog({
    title: `Remove channels from ${sourceRemoveTarget?.label ?? 'source'}?`,
    description: `Remove ${sourceRemoveTarget?.channelIds.length ?? 0} channel${sourceRemoveTarget?.channelIds.length === 1 ? '' : 's'} from "${sourceRemoveTarget?.label ?? 'this source'}"? You can restore them later from Removed channels.`,
    actionText: `Remove (${sourceRemoveTarget?.channelIds.length ?? 0})`,
    actionIntent: 'alert',
    onConfirm: () => {
      if (!sourceRemoveTarget) return;
      removeChannels(sourceRemoveTarget.channelIds);
      setSourceRemoveTarget(null);
    },
  });

  const requestRemoveSourceChannels = (label: string, ids: string[]) => {
    if (ids.length === 0) return;
    setSourceRemoveTarget({ label, channelIds: ids });
    sourceRemoveConfirm.open();
  };

  const sourceUnlinkConfirm = useConfirmationDialog({
    title: `Unlink streams from ${activeSource?.label ?? 'source'}?`,
    description: `Unlink ${unlinkableStreamsInView} stream${unlinkableStreamsInView === 1 ? '' : 's'} from "${activeSource?.label ?? sourceFilter}" in the current view? Unlinked streams are recorded as rejected so they will not be re-linked on refresh.`,
    actionText: `Unlink (${unlinkableStreamsInView})`,
    actionIntent: 'alert',
    onConfirm: () => {
      if (!sourceFilter) return;
      setChannels((current) =>
        bulkUnlinkSourceStreams(current, sourceFilter, filteredChannelIds)
      );
    },
  });

  const deduplicateChannels = () => {
    const currentResponse = asChannelsResponse(
      queryClient.getQueryData<ChannelsResponse>(queryKey)
    );
    const result = mergeDuplicateChannels(currentResponse.channels);
    if (result.mergedCount === 0) return;
    const hiddenIdSet = new Set(
      result.hiddenChannels.map((channel) => channel.id)
    );
    queryClient.setQueryData(queryKey, {
      ...currentResponse,
      channels: result.channels,
      removedChannels: [
        ...currentResponse.removedChannels.filter(
          (channel) => !hiddenIdSet.has(channel.id)
        ),
        ...result.hiddenChannels.map((channel) => ({
          id: channel.id,
          name: channel.name ?? channel.id,
          poster: channel.poster,
          sourceName: channel.sourceName,
        })),
      ],
    });
    setSelectedIds((current) => {
      const next = new Set(current);
      for (const id of hiddenIdSet) next.delete(id);
      return next;
    });
    setUserData((current) => ({
      ...current,
      channelMappings: hideChannelMappings(
        current.channelMappings,
        buildVisibleMappings(
          result.channels,
          current.channelMappings,
          result.customizedIds
        ),
        hiddenIdSet,
        currentResponse.channels
      ),
      ...(current.channelOrder
        ? {
            channelOrder: addPrimariesToChannelIds(
              current.channelOrder,
              result.groups
            ),
          }
        : {}),
      ...(current.mergedCatalogs
        ? {
            mergedCatalogs: current.mergedCatalogs.map((catalog) =>
              catalog.channelIds
                ? {
                    ...catalog,
                    channelIds: addPrimariesToChannelIds(
                      catalog.channelIds,
                      result.groups
                    ),
                  }
                : catalog
            ),
          }
        : {}),
    }));
  };

  const deduplicateModal = useDisclosure(false);
  const duplicateGroupItems = React.useMemo(() => {
    if (!deduplicateModal.isOpen) return [];
    const byId = new Map(channels.map((channel) => [channel.id, channel]));
    const describe = (id: string) => {
      const channel = byId.get(id);
      return channel
        ? `${channel.name} (${getChannelSourceLabel(channel)})`
        : id;
    };
    return duplicateGroups.map((group) => ({
      key: group.primaryId,
      label: `Keep ${describe(group.primaryId)}`,
      detail: `Merge ${group.duplicateIds.map(describe).join(', ')}`,
    }));
  }, [deduplicateModal.isOpen, channels, duplicateGroups]);

  const acceptSuggestionsInView = () => {
    setChannels((current) =>
      acceptAllSuggestionsInView(current, filteredChannelIds)
    );
  };

  const acceptSuggestionsConfirm = useConfirmationDialog({
    title: 'Accept all suggestions in view?',
    description: `Accept ${filteredSuggestionCount} pending stream suggestion${filteredSuggestionCount === 1 ? '' : 's'} across ${filteredSuggestionChannelCount} channel${filteredSuggestionChannelCount === 1 ? '' : 's'} in the current view? Changes stay in your draft until you click Save.`,
    actionText: `Accept (${filteredSuggestionCount})`,
    onConfirm: acceptSuggestionsInView,
  });

  const handleQuickAcceptSuggestions = () => {
    if (filteredSuggestionCount === 0) return;
    if (filteredSuggestionCount > 10) {
      acceptSuggestionsConfirm.open();
    } else {
      acceptSuggestionsInView();
    }
  };

  const cleanOrphansModal = useDisclosure(false);
  const orphanSourceItems = (status: 'disabled' | 'missing') =>
    orphanSources
      .filter((source) => source.status === status)
      .map((source) => ({
        key: source.key,
        label: source.label,
        detail: `${source.count} channel${source.count === 1 ? '' : 's'}`,
      }));

  const openMappings = (
    channelId: string,
    options?: { focusStreamSearch?: boolean }
  ) => {
    setMappingChannelId(channelId);
    setFocusStreamSearch(Boolean(options?.focusStreamSearch));
    mappingModal.open();
  };

  const openEdit = (channelId: string) => {
    setEditChannelId(channelId);
    editModal.open();
  };

  const renderChannel = (
    channel: ChannelInfo,
    rowProps: ChannelListItemProps['rowProps'],
    sortableId?: string
  ) => (
    <ChannelListItem
      key={`${channel.canonicalAddonId}:${channel.id}`}
      rowProps={rowProps}
      channel={channel}
      sortableId={sortableId}
      isSelected={selectedIds.has(channel.id)}
      onToggleSelect={() => toggleSelection(channel.id)}
      onToggleEnabled={(enabled) => {
        updateChannel(channel.id, (item) => ({ ...item, enabled }));
      }}
      onOpenMappings={() => openMappings(channel.id)}
      onQuickLinkStream={() =>
        openMappings(channel.id, { focusStreamSearch: true })
      }
      onEdit={() => openEdit(channel.id)}
      onRemove={() => removeChannel(channel.id)}
    />
  );

  const report = React.useMemo(
    () => channelDiagnosticReport(sourceTest ?? channelsResponse),
    [channelsResponse, sourceTest]
  );
  const canRefreshSource =
    !!channelsResponse.scan?.inventoryId &&
    !isMatchingStreams &&
    !query.isFetching;
  return (
    <PageWrapper className="space-y-4 p-4 sm:p-8">
      <MergedCatalogsCard channels={channels} />
      <div className="flex w-full items-center">
        <div>
          <h2>Channels</h2>
          <p className="text-[--muted]">
            Channels load from your metadata provider. Use refresh to scan
            stream sources and generate mapping suggestions.
          </p>
        </div>
        <div className="hidden lg:ml-auto lg:block">
          <PageControls />
        </div>
      </div>

      <SettingsCard
        title="Channels"
        description={
          channelsTab === 'removed'
            ? 'These channels are hidden from the catalog. Restore one to put it back in My Channels.'
            : 'Manage channels, review mappings, and choose EPG guides.'
        }
        action={
          channelsTab === 'removed' ? (
            <Button
              size="sm"
              intent="primary-subtle"
              leftIcon={<BiUndo />}
              onClick={() =>
                restoreChannels(removedChannels.map((channel) => channel.id))
              }
              disabled={removedChannels.length === 0}
            >
              Restore all
            </Button>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-1 sm:gap-2">
              <Button
                size="sm"
                leftIcon={<BiPlus className="h-4 w-4" />}
                onClick={customChannelModal.open}
              >
                New channel
              </Button>
              <IconButton
                className="h-8 w-8 sm:h-10 sm:w-10"
                rounded
                intent={sortMode === 'source' ? 'primary' : 'primary-subtle'}
                icon={<LuLayers className="h-5 w-5" />}
                onClick={() => setSortMode('source')}
                disabled={channels.length === 0}
                title="Group by source"
              />
              <IconButton
                className="h-8 w-8 sm:h-10 sm:w-10"
                rounded
                intent={
                  sortMode === 'alphabetical' ? 'primary' : 'primary-subtle'
                }
                icon={<LuArrowDownAZ className="h-5 w-5" />}
                onClick={() => setSortMode('alphabetical')}
                disabled={channels.length === 0}
                title="Sort alphabetically"
              />
              <IconButton
                className="h-8 w-8 sm:h-10 sm:w-10"
                rounded
                intent={sortMode === 'number' ? 'primary' : 'primary-subtle'}
                icon={<LuHash className="h-5 w-5" />}
                onClick={() => setSortMode('number')}
                disabled={channels.length === 0}
                title="Sort by channel number or custom order"
              />
              <IconButton
                className="h-8 w-8 sm:h-10 sm:w-10"
                rounded
                intent={isAllSelected ? 'primary' : 'primary-subtle'}
                icon={<LuSquareCheck className="h-5 w-5" />}
                onClick={toggleSelectAll}
                disabled={filteredChannels.length === 0}
                title={isAllSelected ? 'Deselect all' : 'Select all'}
              />
              <IconButton
                className="h-8 w-8 sm:h-10 sm:w-10"
                rounded
                intent="primary-subtle"
                icon={
                  <span className="flex h-5 w-5 items-center justify-center">
                    {isMatchingStreams ? (
                      <Spinner className="h-5 w-5 mr-0" />
                    ) : (
                      <BiRefresh className="h-5 w-5" />
                    )}
                  </span>
                }
                onClick={() => void refreshStreamMappings()}
                disabled={isMatchingStreams || isInitialLoading}
                title="Scan stream sources and match channels"
              />
              <IconButton
                className="h-8 w-8 sm:h-10 sm:w-10"
                rounded
                intent="alert-subtle"
                icon={<BiReset className="h-5 w-5" />}
                onClick={resetMappingsConfirm.open}
                disabled={isMatchingStreams || isInitialLoading}
                title="Clear mappings and rematch"
                aria-label="Clear mappings and rematch"
              />
            </div>
          )
        }
      >
        <StaticTabs
          className="mb-4 h-10 w-fit max-w-full rounded-full border"
          triggerClass="px-3 py-1 text-xs"
          items={[
            {
              name: `My Channels (${channels.length})`,
              isCurrent: channelsTab === 'my',
              onClick: () => setChannelsTab('my'),
            },
            {
              name: `Removed (${removedChannels.length})`,
              isCurrent: channelsTab === 'removed',
              onClick: () => setChannelsTab('removed'),
            },
          ]}
        />

        {channelsTab === 'removed' ? (
          <RemovedChannelsCard
            channels={removedChannels}
            onRestore={restoreChannels}
          />
        ) : (
          <>
            {isMatchingStreams && (
              <Button
                size="sm"
                intent="gray"
                onClick={() => activeScan.current?.abort()}
              >
                Cancel scan
              </Button>
            )}
            {channelsResponse.sources.length > 0 && (
              <details className="mb-4 rounded-md border px-3 py-2 text-sm">
                <summary className="cursor-pointer font-medium">
                  Sources ({channelsResponse.sources.length}) ·{' '}
                  {sourceProblems.length} failed or incomplete
                  {channelsResponse.scan &&
                    ` · ${channelsResponse.scan.durationMs} ms`}
                </summary>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {failedPresets.length > 0 && (
                    <Button
                      size="sm"
                      intent="primary-subtle"
                      disabled={!canRefreshSource}
                      onClick={retryFailed.open}
                    >
                      Retry failed ({failedPresets.length})
                    </Button>
                  )}
                  <Button
                    size="sm"
                    intent="gray"
                    disabled={isMatchingStreams || query.isFetching}
                    onClick={() => void refreshStreamMappings()}
                  >
                    Refresh all
                  </Button>
                  <Modal
                    title={
                      sourceTest ? 'Source test report' : 'Channel scan report'
                    }
                    description="Review the exact JSON before sharing. Names, URLs, IDs from your configuration, credentials and raw provider messages are excluded."
                    trigger={
                      <Button size="sm" intent="gray">
                        Preview diagnostics
                      </Button>
                    }
                    onOpenChange={() => setCopyStatus('')}
                  >
                    <pre className="max-h-80 overflow-auto rounded-md border p-3 text-xs">
                      {report}
                    </pre>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(report);
                            setCopyStatus('Copied');
                          } catch {
                            setCopyStatus(
                              'Clipboard unavailable. Select the text above or download it.'
                            );
                          }
                        }}
                      >
                        Copy report
                      </Button>
                      <Button
                        size="sm"
                        intent="gray"
                        onClick={() => {
                          const link = document.createElement('a');
                          link.href = URL.createObjectURL(
                            new Blob([report], { type: 'application/json' })
                          );
                          link.download = 'aiolivetv-diagnostics.json';
                          link.click();
                          setTimeout(
                            () => URL.revokeObjectURL(link.href),
                            1000
                          );
                        }}
                      >
                        Download JSON
                      </Button>
                      <span role="status">{copyStatus}</span>
                    </div>
                  </Modal>
                  <a
                    className="text-xs underline"
                    href={`${PRODUCT_DOCS_URL}/troubleshooting#source-diagnostics`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Troubleshooting
                  </a>
                </div>
                <p className="my-2 text-xs text-[--muted]">
                  Test checks one configured source without replacing channels.
                  Refresh updates all catalogs from that source and runs
                  matching again.
                  {!channelsResponse.scan?.inventoryId &&
                    ' Selective refresh is unavailable for this inventory. Use Refresh all.'}
                </p>
                {sourceTest && (
                  <div
                    role="status"
                    className="mb-2 rounded-md border p-2 text-xs"
                  >
                    {sourceTest.sources.length === 0 &&
                      'No scannable catalogs returned.'}
                    {sourceTest.sources.map((s) => (
                      <p key={s.instanceId}>
                        Test · {s.name}:{' '}
                        {s.ok && !s.truncated ? 'OK' : 'Failed'} ·{' '}
                        {s.channelCount} channels · {s.streamCount} streams ·{' '}
                        {s.durationMs} ms. {s.issue && sourceActions[s.issue]}
                      </p>
                    ))}
                    <Button
                      size="sm"
                      intent="gray"
                      onClick={() => setSourceTest(undefined)}
                    >
                      Dismiss test
                    </Button>
                  </div>
                )}
                {channelsResponse.sources.map((s, index) => (
                  <div
                    key={s.instanceId}
                    className="flex flex-wrap items-center justify-between gap-2 border-t py-3"
                  >
                    <div className="min-w-0 flex-1 basis-56 break-words">
                      <p className="font-medium">
                        {index + 1}. {s.name} ·{' '}
                        {s.truncated
                          ? 'Partial'
                          : !s.ok
                            ? 'Failed'
                            : s.issue === 'no_epg'
                              ? 'No EPG'
                              : 'OK'}
                        {s.cached && ' · Cached inventory'}
                      </p>
                      <p className="text-xs text-[--muted]">
                        {s.channelCount} channels · {s.streamCount} streams
                        {s.programCount !== undefined &&
                          ` · ${s.programCount} programmes`}
                        {unreadCatalogsNote(s) && ` · ${unreadCatalogsNote(s)}`}{' '}
                        · {s.stage} · {s.durationMs} ms
                      </p>
                      <p className="text-xs text-[--muted]">
                        Last successful scan:{' '}
                        {s.lastSuccessAt
                          ? new Date(s.lastSuccessAt).toLocaleString()
                          : 'Not available'}
                      </p>
                      {s.issue && (
                        <p className="text-xs text-amber-400">
                          {sourceActions[s.issue]}
                        </p>
                      )}
                    </div>
                    {s.presetId && (
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          intent="gray"
                          disabled={isMatchingStreams || query.isFetching}
                          onClick={() =>
                            void refreshStreamMappings(
                              false,
                              [s.presetId!],
                              true
                            )
                          }
                        >
                          Test
                        </Button>
                        <Button
                          size="sm"
                          intent="primary-subtle"
                          disabled={!canRefreshSource}
                          onClick={() =>
                            void refreshStreamMappings(false, [s.presetId!])
                          }
                        >
                          Refresh
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </details>
            )}
            {channels.length > 0 ? (
              <div className="mb-4 space-y-2.5">
                <NeedsReviewCard
                  filter={reviewFilter}
                  onFilterChange={setReviewFilter}
                  channels={channels}
                  noStreamCount={noStreamCount}
                  duplicateGroups={duplicateGroups}
                  noScheduleCount={noScheduleCount}
                />
                {duplicateExtraCount > 0 ||
                filteredSuggestionCount > 0 ||
                totalOrphanCount > 0 ? (
                  <div
                    role="region"
                    aria-label="Quick channel actions"
                    className="flex flex-wrap items-center gap-2 rounded-[--radius-md] border border-[--border] bg-[--subtle]/40 px-3 py-2"
                  >
                    {duplicateExtraCount > 0 ? (
                      <Button
                        size="xs"
                        intent="primary-subtle"
                        leftIcon={<LuGitMerge className="h-3.5 w-3.5" />}
                        onClick={deduplicateModal.open}
                      >
                        Deduplicate ({duplicateExtraCount})
                      </Button>
                    ) : null}
                    {filteredSuggestionCount > 0 ? (
                      <Button
                        size="xs"
                        intent="primary-subtle"
                        leftIcon={<LuCheck className="h-3.5 w-3.5" />}
                        onClick={handleQuickAcceptSuggestions}
                      >
                        Accept suggestions ({filteredSuggestionCount})
                      </Button>
                    ) : null}
                    {totalOrphanCount > 0 ? (
                      <Button
                        size="xs"
                        intent="alert-subtle"
                        leftIcon={<LuTrash2 className="h-3.5 w-3.5" />}
                        onClick={cleanOrphansModal.open}
                      >
                        Hide orphan channels ({totalOrphanCount})
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : totalOrphanCount > 0 ? (
              <div
                role="region"
                aria-label="Orphan channel cleanup"
                className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-[--radius-md] border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs"
              >
                <span className="text-amber-300">
                  {totalOrphanCount} saved channel
                  {totalOrphanCount === 1 ? '' : 's'} belong to disabled or
                  removed sources.
                </span>
                <Button
                  size="xs"
                  intent="alert-subtle"
                  leftIcon={<LuTrash2 className="h-3.5 w-3.5" />}
                  onClick={cleanOrphansModal.open}
                >
                  Hide orphan channels ({totalOrphanCount})
                </Button>
              </div>
            ) : null}
            {channels.length > 0 || groupMergeEntries.length > 0 ? (
              <div className="mb-4 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[140px] flex-1">
                    <TextInput
                      value={search}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                        setSearch(e.target.value)
                      }
                      placeholder="Search channels..."
                      leftIcon={<SearchIcon className="h-4 w-4" />}
                      aria-label="Search channels"
                    />
                  </div>
                  {knownSources.length > 0 ? (
                    <div className="w-full sm:w-64">
                      <Select
                        options={[
                          { value: '__all__', label: 'All sources' },
                          ...knownSources.map((source) => ({
                            value: source.id,
                            label: formatChannelSourceOption(source),
                          })),
                        ]}
                        value={sourceFilter || '__all__'}
                        onValueChange={(value) =>
                          setSourceFilter(value === '__all__' ? '' : value)
                        }
                        placeholder="Filter by source"
                        aria-label="Filter by source"
                      />
                    </div>
                  ) : null}
                  {knownGroups.length > 0 ? (
                    <div className="w-full sm:w-56">
                      <Select
                        options={[
                          { value: 'all', label: 'All groups' },
                          ...groupOptions,
                        ]}
                        value={groupFilter || 'all'}
                        onValueChange={(value) =>
                          setGroupFilter(value === 'all' ? '' : value)
                        }
                        placeholder="Filter by group"
                        aria-label="Filter by group"
                      />
                    </div>
                  ) : null}
                  {knownGroups.length > 1 || groupMergeEntries.length > 0 ? (
                    <Modal
                      trigger={
                        <Button id="channelGroupMerges" size="sm" intent="gray">
                          Merge groups
                        </Button>
                      }
                      onOpenChange={(open) => {
                        if (!open) {
                          setGroupToMerge('');
                          setGroupToKeep('');
                        }
                      }}
                      title="Merge groups"
                      description="Choose which group name to keep in Channels and Stremio. Use Save to apply your changes."
                    >
                      <div className="space-y-4">
                        {knownGroups.length > 1 ? (
                          <>
                            <Select
                              label="Group to merge"
                              aria-label="Group to merge"
                              options={groupOptions}
                              value={groupToMerge}
                              onValueChange={(group) => {
                                setGroupToMerge(group);
                                if (group === groupToKeep) setGroupToKeep('');
                              }}
                              placeholder="Select a group"
                            />
                            <Select
                              label="Group to keep"
                              aria-label="Group to keep"
                              options={groupOptions.filter(
                                ({ value }) => value !== groupToMerge
                              )}
                              value={groupToKeep}
                              onValueChange={setGroupToKeep}
                              placeholder="Select a group"
                            />
                            <Button
                              disabled={
                                !knownGroups.includes(groupToMerge) ||
                                !knownGroups.includes(groupToKeep) ||
                                groupToMerge === groupToKeep
                              }
                              onClick={() =>
                                updateGroupMerge(groupToMerge, groupToKeep)
                              }
                            >
                              Merge
                            </Button>
                          </>
                        ) : null}
                        {groupMergeEntries.length > 0 ? (
                          <ul className="space-y-2" aria-label="Group merges">
                            {groupMergeEntries.map(([from, to]) => (
                              <li
                                key={from}
                                className="flex items-center justify-between gap-2"
                              >
                                <span className="min-w-0 break-words">
                                  {from} → {to}
                                </span>
                                <Button
                                  size="sm"
                                  intent="gray"
                                  aria-label={`Undo merge of ${from} into ${to}`}
                                  onClick={() => updateGroupMerge(from)}
                                >
                                  Undo
                                </Button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    </Modal>
                  ) : null}
                  {[
                    {
                      label: 'country',
                      values: knownCountries,
                      value: countryFilter,
                      setValue: setCountryFilter,
                    },
                    {
                      label: 'language',
                      values: knownLanguages,
                      value: languageFilter,
                      setValue: setLanguageFilter,
                    },
                  ]
                    .filter((filter) => filter.values.length > 0)
                    .map((filter) => (
                      <div key={filter.label} className="w-full sm:w-44">
                        <Select
                          options={[
                            {
                              value: '__all__',
                              label: `All ${filter.label === 'country' ? 'countries' : 'languages'}`,
                            },
                            ...filter.values.map((value) => ({
                              value,
                              label: value,
                            })),
                          ]}
                          value={filter.value || '__all__'}
                          onValueChange={(value) =>
                            filter.setValue(value === '__all__' ? '' : value)
                          }
                          aria-label={`Filter by ${filter.label}`}
                        />
                      </div>
                    ))}
                  {hasSelection ? (
                    <div className="flex animate-in fade-in flex-wrap items-center gap-1.5 duration-150">
                      <span className="whitespace-nowrap text-xs font-semibold text-[--brand]">
                        {selectedIds.size} selected
                      </span>
                      <Button
                        size="sm"
                        intent="primary-subtle"
                        leftIcon={<LuPower className="h-3.5 w-3.5" />}
                        disabled={!anySelectedDisabled}
                        onClick={() => batchSetEnabled(true)}
                      >
                        Enable
                      </Button>
                      <Button
                        size="sm"
                        intent="gray-subtle"
                        leftIcon={<LuPowerOff className="h-3.5 w-3.5" />}
                        disabled={!anySelectedEnabled}
                        onClick={() => batchSetEnabled(false)}
                      >
                        Disable
                      </Button>
                      <Button
                        size="sm"
                        intent="alert-subtle"
                        leftIcon={<LuTrash2 className="h-3.5 w-3.5" />}
                        onClick={batchRemoveConfirm.open}
                      >
                        Remove
                      </Button>
                    </div>
                  ) : null}
                </div>
                {sourceFilter &&
                activeSource &&
                (ownedInView.length > 0 || streamMatchesInView > 0) ? (
                  <div
                    role="region"
                    aria-label={`Batch actions for ${activeSource.label}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[--radius-md] border border-[--border] bg-[--subtle]/50 px-3 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold">
                        {activeSource.label}
                      </span>
                      <span className="text-[--muted]">
                        {[
                          ownedInView.length > 0
                            ? `${ownedInView.length} channel${ownedInView.length === 1 ? '' : 's'}`
                            : null,
                          streamMatchesInView > 0
                            ? `${streamMatchesInView} stream${streamMatchesInView === 1 ? '' : 's'}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}{' '}
                        in view
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ownedInView.length > 0 ? (
                        <>
                          <Button
                            size="xs"
                            intent={
                              allOwnedInViewSelected ? 'primary' : 'gray-subtle'
                            }
                            leftIcon={<LuSquareCheck className="h-3.5 w-3.5" />}
                            onClick={() =>
                              setSelectedIds((current) => {
                                const next = new Set(current);
                                if (allOwnedInViewSelected) {
                                  for (const channel of ownedInView) {
                                    next.delete(channel.id);
                                  }
                                } else {
                                  for (const channel of ownedInView) {
                                    next.add(channel.id);
                                  }
                                }
                                return next;
                              })
                            }
                          >
                            Select all ({ownedInView.length})
                          </Button>
                          <Button
                            size="xs"
                            intent="primary-subtle"
                            leftIcon={<LuPower className="h-3.5 w-3.5" />}
                            disabled={!ownedInView.some((c) => !c.enabled)}
                            onClick={() =>
                              setChannels((current) =>
                                bulkSetChannelsEnabled(
                                  current,
                                  ownedInViewIds,
                                  true
                                )
                              )
                            }
                          >
                            Enable all ({ownedInView.length})
                          </Button>
                          <Button
                            size="xs"
                            intent="gray-subtle"
                            leftIcon={<LuPowerOff className="h-3.5 w-3.5" />}
                            disabled={!ownedInView.some((c) => c.enabled)}
                            onClick={() =>
                              setChannels((current) =>
                                bulkSetChannelsEnabled(
                                  current,
                                  ownedInViewIds,
                                  false
                                )
                              )
                            }
                          >
                            Disable all ({ownedInView.length})
                          </Button>
                          <Button
                            size="xs"
                            intent="alert-subtle"
                            leftIcon={<LuTrash2 className="h-3.5 w-3.5" />}
                            onClick={() =>
                              requestRemoveSourceChannels(
                                activeSource.label,
                                ownedInView.map((channel) => channel.id)
                              )
                            }
                          >
                            Remove all ({ownedInView.length})
                          </Button>
                        </>
                      ) : null}
                      {streamMatchesInView > 0 ? (
                        <>
                          <Button
                            size="xs"
                            intent="primary-subtle"
                            leftIcon={<LuPower className="h-3.5 w-3.5" />}
                            disabled={!sourceStreamStats.hasDisabled}
                            onClick={() =>
                              setChannels((current) =>
                                bulkSetSourceStreamsEnabled(
                                  current,
                                  sourceFilter,
                                  true,
                                  filteredChannelIds
                                )
                              )
                            }
                          >
                            Enable streams ({streamMatchesInView})
                          </Button>
                          <Button
                            size="xs"
                            intent="gray-subtle"
                            leftIcon={<LuPowerOff className="h-3.5 w-3.5" />}
                            disabled={!sourceStreamStats.hasEnabled}
                            onClick={() =>
                              setChannels((current) =>
                                bulkSetSourceStreamsEnabled(
                                  current,
                                  sourceFilter,
                                  false,
                                  filteredChannelIds
                                )
                              )
                            }
                          >
                            Disable streams ({streamMatchesInView})
                          </Button>
                          {unlinkableStreamsInView > 0 ? (
                            <Button
                              size="xs"
                              intent="alert-subtle"
                              leftIcon={<LuUnlink className="h-3.5 w-3.5" />}
                              onClick={sourceUnlinkConfirm.open}
                            >
                              Unlink streams ({unlinkableStreamsInView})
                            </Button>
                          ) : null}
                        </>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {isMatchingStreams ? (
                  <p className="text-xs text-[--muted]">
                    Scanning stream sources and matching channels...
                  </p>
                ) : null}
                {suggestionCount > 0 ? (
                  <p className="text-xs text-amber-400">
                    {suggestionCount} mapping suggestion
                    {suggestionCount === 1 ? '' : 's'} pending review across all
                    channels.
                  </p>
                ) : null}
              </div>
            ) : null}

            {scanChanges ? (
              <details className="mb-4 rounded-md border border-[--border] px-3 py-2 text-sm">
                <summary>
                  Last refresh: {scanChanges.added.length} added,{' '}
                  {scanChanges.removed.length} missing,{' '}
                  {scanChanges.changed.length} changed
                </summary>
                {scanChanges.incomplete ? (
                  <p className="mt-2 text-[--muted]">
                    Some sources were incomplete. Missing channels from those
                    sources are not counted.
                  </p>
                ) : null}
                <p className="mt-2 text-[--muted]">
                  Your mappings and customizations are preserved. Changes stay
                  in the draft until Save.
                </p>
                {(['added', 'removed', 'changed'] as const).map((kind) =>
                  scanChanges[kind].length ? (
                    <p key={kind} className="mt-2 break-words">
                      {kind === 'removed'
                        ? 'Missing'
                        : kind === 'added'
                          ? 'Added'
                          : 'Changed'}
                      :{' '}
                      {scanChanges[kind]
                        .slice(0, 50)
                        .map((channel) => channel.name)
                        .join(', ')}
                      {scanChanges[kind].length > 50 ? '…' : ''}
                    </p>
                  ) : null
                )}
              </details>
            ) : null}
            {keptSources.length > 0 ? (
              <p
                role="status"
                className="rounded-md border border-amber-500/40 px-3 py-2 text-sm text-amber-400"
              >
                Not rematched: {keptSources.join(', ')}. These sources were not
                read completely or are turned off, so their links, accepted
                suggestions and rejections were kept as they were. Run Clear and
                rematch again once they can be read.
              </p>
            ) : null}
            {refreshError ? (
              <p className="rounded-md border border-red-500/40 px-3 py-2 text-sm text-red-400">
                Refresh failed: {refreshError}
              </p>
            ) : null}

            {!isInitialLoading &&
            (channelsResponse.scan?.truncated ||
              channelsResponse.scan?.matchingTruncated ||
              sourceProblems.length > 0 ||
              sourcesWithSkippedCatalogs.length > 0 ||
              unavailableBySource.length > 0) ? (
              <div className="space-y-1 rounded-md border border-amber-500/40 px-3 py-2 text-xs">
                {channelsResponse.scan?.truncated ? (
                  <p className="text-amber-400">
                    The scan is incomplete: it returned partial results after{' '}
                    {Math.round(channelsResponse.scan.durationMs / 1000)}s.
                    Channels from the sources below may be missing from this
                    list. Refresh to try again.
                  </p>
                ) : null}
                {channelsResponse.scan?.matchingTruncated ? (
                  <p className="text-amber-400">
                    Automatic matching reached a safety limit. Some channels
                    still need review; you can link their streams manually.
                  </p>
                ) : null}
                {sourceProblems.map((source) => {
                  const missing =
                    unavailableBySource.find(
                      (item) => item.addonId === source.instanceId
                    )?.count ?? 0;
                  return (
                    <p key={source.instanceId} className="text-amber-400">
                      <span className="font-semibold">{source.name}</span>
                      {missing > 0
                        ? ` — ${missing} mapped stream${missing === 1 ? '' : 's'} unavailable`
                        : ''}
                      {source.issue || source.truncated
                        ? `: ${source.issue ? sourceActions[source.issue] : 'stopped early'}`
                        : ''}
                      {unreadCatalogsNote(source)
                        ? ` (${unreadCatalogsNote(source)})`
                        : ''}
                    </p>
                  );
                })}
                {missingStreamsBySource.map((source) => (
                  <p key={source.addonId} className="text-amber-400/90">
                    <span className="font-semibold">{source.addonName}</span>:{' '}
                    {source.count} mapped stream
                    {source.count === 1 ? '' : 's'} were not returned in this
                    scan
                  </p>
                ))}
                {sourcesWithSkippedCatalogs.map((source) => (
                  <p
                    key={`${source.instanceId}-skipped`}
                    className="text-[--muted]"
                  >
                    {source.name}: skipped catalogs that need input the scan
                    cannot give — {source.skippedCatalogs?.join(', ')}
                  </p>
                ))}
              </div>
            ) : null}

            {isInitialLoading ? (
              <div className="flex flex-col items-center gap-3 py-16">
                <LoadingSpinner />
                <p className="text-xs text-[--muted]">
                  Scanning sources. This can take a few minutes with large
                  guides; it will stop on its own if a source is too slow.
                </p>
              </div>
            ) : query.error ? (
              <p className="py-8 text-center text-red-400">
                {query.error.message}
              </p>
            ) : filteredChannels.length === 0 ? (
              <p className="py-8 text-center text-[--muted]">
                {channels.length === 0
                  ? 'Add a Live TV addon, XMLTV guide, or M3U playlist on the Addons page, or use New channel above to create a custom channel.'
                  : reviewedChannels.length === 0
                    ? 'No channels in this review list.'
                    : 'No channels match your search.'}
              </p>
            ) : (
              <>
                {sortMode === 'number' && filteredChannels.length > 1 && (
                  <p className="mb-2 text-xs text-[--muted]">
                    Drag channels into order, then Save to apply it.
                  </p>
                )}
                <ChannelList
                  channels={filteredChannels}
                  groups={groupedChannels}
                  resetKey={`${searchQuery}\0${groupFilter}\0${sourceFilter}\0${countryFilter}\0${languageFilter}\0${reviewFilter}\0${sortMode}`}
                  renderChannel={renderChannel}
                  renderSourceHeader={
                    sortMode === 'source'
                      ? (sourceLabel, items) => {
                          const itemIds = items.map((item) => item.id);
                          const itemIdSet = new Set(itemIds);
                          const allGroupSelected =
                            items.length > 0 &&
                            items.every((item) => selectedIds.has(item.id));
                          const anyDisabled = items.some(
                            (item) => !item.enabled
                          );
                          const anyEnabled = items.some((item) => item.enabled);
                          return (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[--radius-md] bg-[--subtle]/60 px-2.5 py-1.5">
                              <p className="text-xs font-semibold text-[--muted]">
                                {sourceLabel} ({items.length})
                              </p>
                              <div className="flex flex-wrap items-center gap-1">
                                <Button
                                  size="xs"
                                  intent={
                                    allGroupSelected ? 'primary' : 'gray-subtle'
                                  }
                                  onClick={() => {
                                    setSelectedIds((current) => {
                                      const next = new Set(current);
                                      if (allGroupSelected) {
                                        for (const id of itemIds)
                                          next.delete(id);
                                      } else {
                                        for (const id of itemIds) next.add(id);
                                      }
                                      return next;
                                    });
                                  }}
                                >
                                  {allGroupSelected ? 'Deselect' : 'Select'}
                                </Button>
                                <Button
                                  size="xs"
                                  intent="primary-subtle"
                                  disabled={!anyDisabled}
                                  onClick={() =>
                                    setChannels((current) =>
                                      bulkSetChannelsEnabled(
                                        current,
                                        itemIdSet,
                                        true
                                      )
                                    )
                                  }
                                >
                                  Enable
                                </Button>
                                <Button
                                  size="xs"
                                  intent="gray-subtle"
                                  disabled={!anyEnabled}
                                  onClick={() =>
                                    setChannels((current) =>
                                      bulkSetChannelsEnabled(
                                        current,
                                        itemIdSet,
                                        false
                                      )
                                    )
                                  }
                                >
                                  Disable
                                </Button>
                                <Button
                                  size="xs"
                                  intent="alert-subtle"
                                  onClick={() =>
                                    requestRemoveSourceChannels(
                                      sourceLabel,
                                      itemIds
                                    )
                                  }
                                >
                                  Remove
                                </Button>
                              </div>
                            </div>
                          );
                        }
                      : undefined
                  }
                  onReorder={
                    sortMode === 'number' && filteredChannels.length > 1
                      ? moveChannel
                      : undefined
                  }
                />
              </>
            )}
          </>
        )}
      </SettingsCard>

      <ConfirmationDialog {...resetMappingsConfirm} />
      <ConfirmationDialog {...retryFailed} />
      <ConfirmationDialog {...batchRemoveConfirm} />
      <ConfirmationDialog {...sourceRemoveConfirm} />
      <ConfirmationDialog {...sourceUnlinkConfirm} />
      <BatchPreviewModal
        isOpen={deduplicateModal.isOpen}
        onClose={deduplicateModal.close}
        onConfirm={deduplicateChannels}
        title="Deduplicate channels?"
        actionText={`Deduplicate (${duplicateExtraCount})`}
        actionIntent="primary"
        sections={[
          { title: 'Channels to merge', items: duplicateGroupItems },
        ]}
      >
        <p>
          Merge {duplicateExtraCount} duplicate channel
          {duplicateExtraCount === 1 ? '' : 's'} across {duplicateGroups.length}{' '}
          group{duplicateGroups.length === 1 ? '' : 's'}. This covers all your
          channels, including those outside the current filter.
        </p>
        <p>
          Each kept channel receives the streams of its duplicates. The
          duplicates move to Removed channels, where you can restore them.
          Nothing changes on your devices until you click Save.
        </p>
      </BatchPreviewModal>
      <ConfirmationDialog {...acceptSuggestionsConfirm} />
      <BatchPreviewModal
        isOpen={cleanOrphansModal.isOpen}
        onClose={cleanOrphansModal.close}
        onConfirm={() =>
          removeChannels(orphanChannels.map((channel) => channel.id))
        }
        title="Hide orphan channels?"
        actionText={`Hide (${totalOrphanCount})`}
        sections={[
          {
            title: 'Disabled sources (still in Addons)',
            items: orphanSourceItems('disabled'),
          },
          {
            title: 'Sources no longer in your configuration',
            items: orphanSourceItems('missing'),
          },
        ]}
      >
        <p>
          Move {totalOrphanCount} channel{totalOrphanCount === 1 ? '' : 's'} to
          Removed channels, where you can restore them with their settings. This
          covers all your channels, including those outside the current filter.
        </p>
        {orphanSources.some((source) => source.status === 'disabled') ? (
          <p>
            Channels from a disabled source stay hidden if you enable it again,
            until you restore them.
          </p>
        ) : null}
        <p>
          Custom channels and channels with manual streams are not affected.
          Nothing changes on your devices until you click Save.
        </p>
      </BatchPreviewModal>
      <CustomChannelModal
        open={customChannelModal.isOpen}
        onOpenChange={(open) => {
          if (open) customChannelModal.open();
          else customChannelModal.close();
        }}
        groups={knownGroups}
        epgSources={inventoryEpgSources}
        onCreate={createCustomChannel}
      />
      <ChannelMappingModal
        channel={mappingChannel}
        autoFocusStreamSearch={focusStreamSearch}
        loadingSources={alternativesQuery.isFetching}
        sourcesError={alternativesQuery.error?.message}
        sourcesWarning={alternativesQuery.data?.warning}
        onRetrySources={() => void alternativesQuery.refetch()}
        open={mappingModal.isOpen}
        onOpenChange={(open) => {
          if (open) mappingModal.open();
          else {
            if (manualHlsModal.isOpen) return;
            mappingModal.close();
            setMappingChannelId(null);
            setFocusStreamSearch(false);
          }
        }}
        linkStreamTarget={
          mappingChannelId ? (linkStreamTargets[mappingChannelId] ?? '') : ''
        }
        onLinkStreamTargetChange={(value) => {
          if (!mappingChannelId) return;
          setLinkStreamTargets((current) => ({
            ...current,
            [mappingChannelId]: value,
          }));
        }}
        onAcceptSuggestion={(addonId, streamChannelId) => {
          if (!mappingChannelId) return;
          acceptSuggestion(mappingChannelId, addonId, streamChannelId);
        }}
        onRejectSuggestion={(addonId, streamChannelId) => {
          if (!mappingChannelId) return;
          rejectSuggestion(mappingChannelId, addonId, streamChannelId);
        }}
        onAcceptAllSuggestions={() => {
          if (!mappingChannelId) return;
          acceptAllSuggestions(mappingChannelId);
        }}
        onRejectAllSuggestions={() => {
          if (!mappingChannelId) return;
          rejectAllSuggestions(mappingChannelId);
        }}
        onSplitMapping={(addonId, streamChannelId) => {
          if (!mappingChannelId) return;
          splitMapping(mappingChannelId, addonId, streamChannelId);
        }}
        onLinkStreamSource={() => {
          if (!mappingChannelId) return;
          linkStreamSource(mappingChannelId);
        }}
        onAddManualStream={() => {
          setEditingManualStream(null);
          manualHlsModal.open();
        }}
        onEditManualStream={(mapping) => {
          setEditingManualStream(mapping);
          manualHlsModal.open();
        }}
        preventDismiss={manualHlsModal.isOpen}
        onSetCanonical={(addonId) => {
          if (!mappingChannelId) return;
          setCanonical(mappingChannelId, addonId);
        }}
        onToggleStream={(addonId, enabled, streamChannelId) => {
          if (!mappingChannelId) return;
          updateChannel(mappingChannelId, (item) => ({
            ...item,
            mappings: item.mappings.map((candidate) =>
              candidate.addonId === addonId &&
              candidate.channelId === streamChannelId
                ? { ...candidate, enabled }
                : candidate
            ),
          }));
        }}
      />

      <ManualHlsModal
        open={manualHlsModal.isOpen}
        channelName={mappingChannel?.name}
        initial={editingManualStream}
        onOpenChange={(open) => {
          if (open) manualHlsModal.open();
          else {
            manualHlsModal.close();
            setEditingManualStream(null);
          }
        }}
        onSave={(details, previousChannelId) => {
          if (!mappingChannelId) return;
          saveManualStream(mappingChannelId, details, previousChannelId);
        }}
      />

      <ChannelEditModal
        channel={editChannel}
        groups={knownGroups}
        epgSources={editAlternativesQuery.data?.epgSources}
        loadingEpgSources={editAlternativesQuery.isFetching}
        epgSourcesError={editAlternativesQuery.error?.message}
        open={editModal.isOpen}
        onOpenChange={(open) => {
          if (open) editModal.open();
          else {
            editModal.close();
            setEditChannelId(null);
          }
        }}
        onSave={saveChannelEdit}
      />
    </PageWrapper>
  );
}
