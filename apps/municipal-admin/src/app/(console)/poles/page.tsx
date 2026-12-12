'use client';

import type { LightStatusName, PoleDto, PoleMapItemDto } from '@smart-light/shared';
import {
  Alert,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Input,
  Pagination,
  Skeleton,
  StreetLightIcon,
  type FilterChipOption,
  type Tone,
} from '@smart-light/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { FileUp, Printer, Search } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import { Suspense, useEffect, useId, useMemo, useState } from 'react';
import { LightStatusLabel } from '@/components/labels';
import { LiveRoad } from '@/components/lighting/LiveRoad';
import { useSessionUser } from '@/components/Session';
import { api } from '@/lib/api';
import { isStale } from '@/lib/freshness';
import { ConsoleHero } from '@/components/shell/ConsoleHero';

const PAGE_SIZE = 25;
/** Mirrors the API's asset-editor roles; the API still enforces them. */
const ASSET_EDITORS = new Set(['SUPER_ADMIN', 'MUNICIPAL_ADMIN', 'SUPERVISOR']);

/** Filter order: problems first after the working states, as an operator scans them. */
const STATUS_CHIPS: { status: LightStatusName; tone: Tone }[] = [
  { status: 'ON', tone: 'success' },
  { status: 'DIMMED', tone: 'info' },
  { status: 'OFF', tone: 'neutral' },
  { status: 'FAULT', tone: 'danger' },
  { status: 'OFFLINE', tone: 'warning' },
  { status: 'UNKNOWN', tone: 'neutral' },
];

/** Controller column: online and reporting, online but silent, offline or not fitted. */
function ControllerCell({ device }: { device: PoleDto['device'] }) {
  const t = useTranslations('Poles');
  const format = useFormatter();
  const now = useNow({ updateInterval: 60_000 });
  if (!device) return <span className="text-muted-foreground">{t('noController')}</span>;
  const seen = device.lastSeenAt ? new Date(device.lastSeenAt) : null;
  const silent = device.online && isStale(device.lastSeenAt, now);
  const state = !device.online ? 'offline' : silent ? 'silent' : 'online';
  const tone = { online: 'text-success', silent: 'text-warning', offline: 'text-warning' }[state];
  return (
    <>
      <span className={`font-medium ${tone}`}>
        {state === 'online'
          ? t('controllerOnline')
          : state === 'silent'
            ? t('controllerSilent')
            : t('controllerOffline')}
      </span>
      <span className="block text-xs text-muted-foreground">
        <span className="font-mono">{device.deviceId}</span>
        {' · '}
        {seen ? (
          <time
            dateTime={device.lastSeenAt ?? undefined}
            title={format.dateTime(seen, { dateStyle: 'medium', timeStyle: 'short' })}
          >
            {t('lastSeen', {
              ago: format.relativeTime(new Date(Math.min(seen.getTime(), now.getTime())), now),
            })}
          </time>
        ) : (
          t('neverSeen')
        )}
      </span>
    </>
  );
}

function PolesView() {
  const t = useTranslations('Poles');
  const tCommon = useTranslations('Common');
  const tLight = useTranslations('LightStatus');
  const format = useFormatter();
  const user = useSessionUser();
  const searchId = useId();

  const searchParams = useSearchParams();
  const initialSearch = searchParams.get('search') ?? '';
  const [search, setSearch] = useState(initialSearch);
  const [debouncedSearch, setDebouncedSearch] = useState(initialSearch.trim());

  // A new search from the top bar while this page is open.
  useEffect(() => {
    setSearch(initialSearch);
  }, [initialSearch]);
  const [status, setStatus] = useState<LightStatusName | ''>('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  const { data, error, isPending } = useQuery({
    queryKey: ['poles', debouncedSearch, status, page],
    queryFn: () =>
      api.page<PoleDto>('/v1/poles', {
        query: { search: debouncedSearch, lightStatus: status, page, pageSize: PAGE_SIZE },
      }),
    placeholderData: keepPreviousData,
  });

  /** Counts for the filters come from the same live list the map uses. */
  const allPoles = useQuery({
    queryKey: ['pole-map'],
    queryFn: () => api.request<PoleMapItemDto[]>('/v1/poles/map'),
    refetchInterval: 60_000,
  });
  const chips = useMemo<FilterChipOption<LightStatusName | ''>[]>(() => {
    const counts = new Map<LightStatusName, number>();
    for (const pole of allPoles.data ?? []) {
      counts.set(pole.lightStatus, (counts.get(pole.lightStatus) ?? 0) + 1);
    }
    const count = (value: number) => (allPoles.data ? format.number(value) : undefined);
    return [
      { value: '', label: t('allStatuses'), count: count(allPoles.data?.length ?? 0) },
      ...STATUS_CHIPS.map(({ status: value, tone }) => ({
        value,
        label: tLight(value),
        tone,
        count: count(counts.get(value) ?? 0),
      })),
    ];
  }, [allPoles.data, format, t, tLight]);

  return (
    <>
      <ConsoleHero
        icon={<StreetLightIcon />}
        title={t('title')}
        description={t('description')}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            {data ? (
              <span className="text-sm text-muted-foreground">
                {t('total', { count: data.pagination.totalItems })}
              </span>
            ) : null}
            <Button asChild variant="secondary">
              <Link href="/print/poles">
                <Printer aria-hidden="true" />
                {t('printPlates')}
              </Link>
            </Button>
            {ASSET_EDITORS.has(user.role) ? (
              <Button asChild>
                <Link href="/poles/import">
                  <FileUp aria-hidden="true" />
                  {t('importPoles')}
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="mb-4 grid gap-3">
        <div className="relative max-w-xl">
          <label htmlFor={searchId} className="sr-only">
            {t('search')}
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id={searchId}
            type="search"
            className="pl-9"
            placeholder={t('search')}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <FilterChips
          label={t('statusFilter')}
          options={chips}
          value={status}
          onChange={(value) => {
            setStatus(value);
            setPage(1);
          }}
        />
      </div>

      {error ? (
        <Alert tone="danger" title={tCommon('errorTitle')}>
          {tCommon('errorBody')}
        </Alert>
      ) : null}

      <Card className="overflow-hidden">
        {isPending ? (
          <div className="grid gap-3 p-5">
            {Array.from({ length: 8 }, (_, index) => (
              <Skeleton key={index} className="h-10" />
            ))}
          </div>
        ) : data && data.items.length === 0 ? (
          <EmptyState className="m-5" icon={<Search />} title={t('empty')} />
        ) : data ? (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <thead className="bg-surface-subtle/60">
                <tr className="text-xs text-muted-foreground">
                  <th scope="col" className="px-5 py-2.5 font-medium">
                    {t('columns.code')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    {t('columns.status')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    {t('columns.controller')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    {t('columns.zone')}
                  </th>
                  <th scope="col" className="px-3 py-2.5 font-medium">
                    {t('columns.address')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.items.map((pole) => (
                  <tr key={pole.id} className="hover:bg-surface-subtle/50">
                    <th scope="row" className="px-5 py-2.5 font-mono font-medium">
                      <Link href={`/poles/${pole.id}`} className="text-primary hover:underline">
                        {pole.code}
                      </Link>
                    </th>
                    <td className="px-3 py-2.5">
                      <LightStatusLabel status={pole.lightStatus} />
                    </td>
                    <td className="px-3 py-2.5">
                      <ControllerCell device={pole.device} />
                    </td>
                    <td className="px-3 py-2.5">{pole.zone?.name ?? '—'}</td>
                    <td className="px-3 py-2.5">
                      {pole.address ?? '—'}
                      {pole.ward ? (
                        <span className="block text-xs text-muted-foreground">{pole.ward}</span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>

      {data ? (
        <Pagination
          className="mt-4"
          page={data.pagination.page}
          totalPages={data.pagination.totalPages}
          onChange={setPage}
          labels={{
            previous: tCommon('previous'),
            next: tCommon('next'),
            status: tCommon('pageStatus', {
              page: data.pagination.page,
              total: data.pagination.totalPages,
            }),
          }}
        />
      ) : null}

      <div className="mt-6">
        <LiveRoad statusFilter={status} />
      </div>
    </>
  );
}

export default function PolesPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <PolesView />
    </Suspense>
  );
}
