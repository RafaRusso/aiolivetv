import React from 'react';
import { BiPlus, BiTrash } from 'react-icons/bi';
import type { ChannelInfo } from '@/lib/api';
import { Button, IconButton } from '../../../ui/button';
import { Combobox } from '../../../ui/combobox';
import { Modal } from '../../../ui/modal';
import { Select } from '../../../ui/select';
import { TextInput } from '../../../ui/text-input';
import {
  isValidPosterUrl,
  isValidStreamUrl,
  normalizeChannelGroup,
  parseStreamSourceKey,
  streamSourceKey,
  type ManualHlsDetails,
} from '../utils';

const HEADER_NAMES = ['User-Agent', 'Referer', 'Origin', 'Cookie'] as const;
type HeaderName = (typeof HEADER_NAMES)[number];

type StreamDraftRow = {
  id: string;
  url: string;
  name: string;
  headers: Record<HeaderName, string>;
};

export type CustomChannelDraft = {
  name: string;
  poster?: string;
  group?: string;
  epgSource?: ChannelInfo['epgSource'];
  epgMode?: ChannelInfo['epgMode'];
  epgFallbackSources?: ChannelInfo['epgFallbackSources'];
  streams: ManualHlsDetails[];
};

type CustomChannelModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: string[];
  epgSources?: NonNullable<ChannelInfo['availableEpgSources']>;
  onCreate: (draft: CustomChannelDraft) => void;
};

function createStreamRow(): StreamDraftRow {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    url: '',
    name: '',
    headers: {
      'User-Agent': '',
      Referer: '',
      Origin: '',
      Cookie: '',
    },
  };
}

function compactHeaders(
  headers: Record<HeaderName, string>
): Record<string, string> | undefined {
  const result: Record<string, string> = {};
  for (const name of HEADER_NAMES) {
    const value = headers[name].trim();
    if (value) result[name] = value;
  }
  return Object.keys(result).length ? result : undefined;
}

function headerPlaceholder(name: HeaderName) {
  switch (name) {
    case 'User-Agent':
      return 'Mozilla/5.0 ...';
    case 'Referer':
      return 'https://example.com/';
    case 'Origin':
      return 'https://example.com';
    case 'Cookie':
      return 'session=...';
  }
}

export function CustomChannelModal({
  open,
  onOpenChange,
  groups,
  epgSources = [],
  onCreate,
}: CustomChannelModalProps) {
  const [name, setName] = React.useState('');
  const [poster, setPoster] = React.useState('');
  const [logoFailed, setLogoFailed] = React.useState(false);
  const [group, setGroup] = React.useState('');
  const [epgSource, setEpgSource] = React.useState('');
  const [epgMode, setEpgMode] =
    React.useState<NonNullable<ChannelInfo['epgMode']>>('strict');
  const [streams, setStreams] = React.useState<StreamDraftRow[]>(() => [
    createStreamRow(),
  ]);

  React.useEffect(() => {
    if (!open) return;
    setName('');
    setPoster('');
    setLogoFailed(false);
    setGroup('');
    setEpgSource('');
    setEpgMode('strict');
    setStreams([createStreamRow()]);
  }, [open]);

  React.useEffect(() => {
    setLogoFailed(false);
  }, [poster]);

  const groupOptions = React.useMemo(() => {
    const seen = new Set(groups);
    const options = [
      { value: '__none__', label: 'No group' },
      ...groups.map((item) => ({ value: item, label: item })),
    ];
    if (group && !seen.has(group)) {
      options.push({ value: group, label: group });
    }
    return options;
  }, [group, groups]);

  const epgOptions = React.useMemo(
    () =>
      epgSources.map((source) => ({
        value: streamSourceKey(source.addonId, source.channelId),
        label: `${source.addonName} — ${source.name}`,
        textValue: `${source.addonName} — ${source.name}`,
      })),
    [epgSources]
  );

  const invalidStreamIds = React.useMemo(() => {
    const invalid = new Set<string>();
    for (const row of streams) {
      const trimmed = row.url.trim();
      if (trimmed && !isValidStreamUrl(trimmed)) {
        invalid.add(row.id);
      }
    }
    return invalid;
  }, [streams]);

  const duplicateStreamIds = React.useMemo(() => {
    const seen = new Set<string>();
    const duplicates = new Set<string>();
    for (const row of streams) {
      const trimmed = row.url.trim();
      if (!trimmed || !isValidStreamUrl(trimmed)) continue;
      if (seen.has(trimmed)) duplicates.add(row.id);
      else seen.add(trimmed);
    }
    return duplicates;
  }, [streams]);

  const trimmedPoster = poster.trim();
  const isPosterInvalid =
    Boolean(trimmedPoster) && !isValidPosterUrl(trimmedPoster);

  const canCreate =
    Boolean(name.trim()) &&
    !isPosterInvalid &&
    invalidStreamIds.size === 0 &&
    duplicateStreamIds.size === 0;

  const updateStreamRow = (
    id: string,
    update: (row: StreamDraftRow) => StreamDraftRow
  ) => {
    setStreams((current) =>
      current.map((row) => (row.id === id ? update(row) : row))
    );
  };

  const handleCreate = () => {
    if (!canCreate) return;
    const parsedEpg = epgSource ? parseStreamSourceKey(epgSource) : undefined;
    const normalizedGroup = normalizeChannelGroup(group);
    const seenUrls = new Set<string>();
    const preparedStreams: ManualHlsDetails[] = [];
    for (const row of streams) {
      const trimmedUrl = row.url.trim();
      if (!trimmedUrl || !isValidStreamUrl(trimmedUrl)) continue;
      if (seenUrls.has(trimmedUrl)) continue;
      seenUrls.add(trimmedUrl);
      preparedStreams.push({
        url: trimmedUrl,
        name: row.name.trim() || 'Manual HLS',
        headers: compactHeaders(row.headers),
      });
    }

    onCreate({
      name: name.trim(),
      poster: trimmedPoster && !isPosterInvalid ? trimmedPoster : undefined,
      group: normalizedGroup || undefined,
      epgSource: parsedEpg
        ? { addonId: parsedEpg.addonId, channelId: parsedEpg.streamChannelId }
        : undefined,
      epgMode: parsedEpg ? epgMode : undefined,
      streams: preparedStreams,
    });
    onOpenChange(false);
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="New custom channel"
      description="Create a channel manually with one or more stream URLs, or leave streams empty to link them later in Mappings."
      contentClass="max-w-2xl w-[calc(100vw-2rem)] min-w-0 max-h-[90vh] overflow-y-auto"
      footer={
        <>
          <Button intent="primary-outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!canCreate} onClick={handleCreate}>
            Create channel
          </Button>
        </>
      }
    >
      <div className="min-w-0 space-y-5">
        <div className="space-y-3">
          <TextInput
            label="Name"
            required
            value={name}
            onValueChange={(value) => setName(value ?? '')}
            placeholder="Channel name"
          />
          <TextInput
            label="Logo URL"
            value={poster}
            error={
              isPosterInvalid
                ? 'Enter a valid http:// or https:// logo URL.'
                : undefined
            }
            onValueChange={(value) => setPoster(value ?? '')}
            placeholder="https://example.com/logo.png"
          />
          {trimmedPoster && !isPosterInvalid ? (
            <div className="flex items-center gap-3 rounded border border-[--border] p-3">
              {!logoFailed ? (
                <img
                  src={trimmedPoster}
                  alt="Logo preview"
                  className="h-12 w-12 rounded object-contain"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded bg-gray-950 text-xs text-[--muted]">
                  ?
                </div>
              )}
              <p className="text-xs text-[--muted]">
                {logoFailed
                  ? 'Could not load logo preview for this URL.'
                  : 'Logo preview'}
              </p>
            </div>
          ) : null}

          {groups.length > 0 ? (
            <>
              <Select
                label="Group"
                options={groupOptions}
                value={group || '__none__'}
                onValueChange={(value) =>
                  setGroup(value === '__none__' ? '' : value)
                }
                placeholder="Select a group"
              />
              <TextInput
                label="Custom group"
                value={group}
                onValueChange={(value) => setGroup(value ?? '')}
                placeholder="Or type a new group"
              />
            </>
          ) : (
            <TextInput
              label="Group"
              value={group}
              onValueChange={(value) => setGroup(value ?? '')}
              placeholder="Optional group (e.g. News, Sports)"
            />
          )}

          {epgOptions.length > 0 ? (
            <div className="space-y-2">
              <Combobox
                label="EPG guide (optional)"
                virtualized
                placeholder="None — search to choose a guide channel"
                value={epgSource ? [epgSource] : []}
                onValueChange={(value) =>
                  setEpgSource(value[value.length - 1] ?? '')
                }
                options={epgOptions}
                emptyMessage="No guide channels found"
                keepOpenOnSelect={false}
              />
              {epgSource ? (
                <div className="space-y-2">
                  <Button
                    size="sm"
                    intent="primary-subtle"
                    onClick={() => setEpgSource('')}
                  >
                    Clear EPG guide
                  </Button>
                  <Select
                    label="Guide policy"
                    value={epgMode}
                    onValueChange={(value) =>
                      setEpgMode(value as typeof epgMode)
                    }
                    options={[
                      {
                        value: 'strict',
                        label: 'Strict — selected guide only (default)',
                      },
                      {
                        value: 'fallback',
                        label:
                          'Fallback — next guide when the selected guide is empty',
                      },
                      {
                        value: 'merge',
                        label: 'Fill gaps — preserve preferred programmes',
                      },
                    ]}
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <p className="text-xs text-[--muted]">
              No EPG guide sources are loaded yet. You can leave EPG unset and
              link one later from Edit channel.
            </p>
          )}
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-medium">Manual streams (optional)</p>
              <p className="text-xs text-[--muted]">
                Add one or more HTTP/HTTPS stream URLs, or leave blank to link
                streams later in Mappings.
              </p>
            </div>
            <Button
              size="sm"
              intent="primary-subtle"
              leftIcon={<BiPlus />}
              onClick={() =>
                setStreams((current) => [...current, createStreamRow()])
              }
            >
              Add stream
            </Button>
          </div>

          {streams.length === 0 ? (
            <p className="rounded border border-dashed border-[--border] p-3 text-xs text-[--muted]">
              No streams added. The channel will be created without streams so
              you can link addon streams or manual URLs later.
            </p>
          ) : (
            <div className="space-y-3">
              {streams.map((row, index) => {
                const isInvalid = invalidStreamIds.has(row.id);
                const isDuplicate = duplicateStreamIds.has(row.id);
                const filledHeaderCount = HEADER_NAMES.filter((headerName) =>
                  row.headers[headerName].trim()
                ).length;

                return (
                  <div
                    key={row.id}
                    className="space-y-3 rounded-[--radius-md] border border-[--border] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wide text-[--muted]">
                        Stream {index + 1}
                      </p>
                      <IconButton
                        size="sm"
                        intent="alert-subtle"
                        icon={<BiTrash />}
                        aria-label={`Remove stream ${index + 1}`}
                        onClick={() =>
                          setStreams((current) =>
                            current.filter((item) => item.id !== row.id)
                          )
                        }
                      />
                    </div>
                    <TextInput
                      label="Stream URL"
                      placeholder="https://example.com/live.m3u8"
                      value={row.url}
                      error={
                        isInvalid
                          ? 'Enter a valid http:// or https:// stream URL.'
                          : isDuplicate
                            ? 'Duplicate stream URL.'
                            : undefined
                      }
                      onValueChange={(value) =>
                        updateStreamRow(row.id, (item) => ({
                          ...item,
                          url: value ?? '',
                        }))
                      }
                    />
                    <TextInput
                      label="Label (optional)"
                      placeholder="Main HLS FHD"
                      value={row.name}
                      onValueChange={(value) =>
                        updateStreamRow(row.id, (item) => ({
                          ...item,
                          name: value ?? '',
                        }))
                      }
                    />
                    <details className="rounded border border-[--border] px-3 py-2">
                      <summary className="cursor-pointer text-xs font-medium text-[--muted]">
                        Request headers (optional)
                        {filledHeaderCount > 0
                          ? ` · ${filledHeaderCount} set`
                          : ''}
                      </summary>
                      <div className="mt-3 space-y-2">
                        {HEADER_NAMES.map((headerName) => (
                          <TextInput
                            key={headerName}
                            label={headerName}
                            placeholder={headerPlaceholder(headerName)}
                            value={row.headers[headerName]}
                            onValueChange={(value) =>
                              updateStreamRow(row.id, (item) => ({
                                ...item,
                                headers: {
                                  ...item.headers,
                                  [headerName]: value ?? '',
                                },
                              }))
                            }
                          />
                        ))}
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
