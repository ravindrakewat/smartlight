'use client';

import type {
  DashboardSummaryDto,
  LightStatusName,
  PoleMapItemDto,
  ZoneDto,
} from '@smart-light/shared';
import { Button, cn, EmptyState, Input, Panel, Skeleton, StreetLightIcon } from '@smart-light/ui';
import { useQuery } from '@tanstack/react-query';
import { MapPinned, Search, SlidersHorizontal, Zap } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { useRef, useState, type FormEvent } from 'react';
import { SelectedLight } from '@/components/dashboard/SelectedLight';
import { CommandHistory } from '@/components/lighting/CommandHistory';
import {
  GroupOverride,
  OverrideTargetSelect,
  type OverrideTarget,
} from '@/components/lighting/GroupOverride';
import { LightingStatus } from '@/components/lighting/ScheduleOverview';
import { ZoneStreet } from '@/components/lighting/ZoneStreet';
import { useSessionUser } from '@/components/Session';
import { ConsoleHero } from '@/components/shell/ConsoleHero';
import { api } from '@/lib/api';

/** Roles allowed to switch lights (the API checks this again). */
const CONTROLLERS = new Set(['SUPER_ADMIN', 'MUNICIPAL_ADMIN', 'SUPERVISOR', 'OPERATOR']);
/** Pole states refresh faster here, so the street follows the commands just sent. */
const REFRESH_MS = 15_000;

/** Street filters: which light states stay bright (the others are faded). */
const FILTERS: Record<'all' | 'problems' | 'dark', LightStatusName[] | null> = {
  all: null,
  problems: ['FAULT', 'OFFLINE'],
  dark: ['OFF', 'UNKNOWN'],
};
type FilterKey = keyof typeof FILTERS;
const ZONE_COLUMNS = ['poles', 'on', 'dimmed', 'off', 'fault', 'offline'] as const;

export default function RemoteControlPage() {
  const t = useTranslations('Control');
  const tOverride = useTranslations('Lighting.schedules.override');
  const tCommon = useTranslations('Common');
  const format = useFormatter();
  const user = useSessionUser();
  const allowed = CONTROLLERS.has(user.role);
  const singleRef = useRef<HTMLDivElement>(null);

  const [target, setTarget] = useState<OverrideTarget>('city');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [notFound, setNotFound] = useState(false);
  const [poleId, setPoleId] = useState<string | null>(null);

  const zones = useQuery({
    queryKey: ['zones'],
    queryFn: () => api.request<ZoneDto[]>('/v1/zones'),
    enabled: allowed,
  });
  const poles = useQuery({
    queryKey: ['pole-map'],
    queryFn: () => api.request<PoleMapItemDto[]>('/v1/poles/map'),
    enabled: allowed,
    refetchInterval: REFRESH_MS,
  });
  const summary = useQuery({
    queryKey: ['dashboard-summary'],
    queryFn: () => api.request<DashboardSummaryDto>('/v1/dashboard/summary'),
    enabled: allowed,
    refetchInterval: REFRESH_MS,
  });

  const zone = target === 'city' ? null : (zones.data?.find((item) => item.id === target) ?? null);
  const targetName = zone ? zone.name : tOverride('city');
  const zonePoles = zone ? (poles.data ?? []).filter((pole) => pole.zoneId === zone.id) : [];
  const statuses = FILTERS[filter];
  const isMatch = (pole: PoleMapItemDto) =>
    statuses === null || statuses.includes(pole.lightStatus);
  const zoneRows = [...(summary.data?.zones ?? [])].sort(
    (a, b) => b.fault + b.offline - (a.fault + a.offline) || a.name.localeCompare(b.name),
  );
  const zoneValue = (row: (typeof zoneRows)[number], column: (typeof ZONE_COLUMNS)[number]) =>
    column === 'poles' ? row.total : row[column];

  function chooseTarget(next: OverrideTarget) {
    setTarget(next);
    setFilter('all');
  }

  function pickPole(pole: PoleMapItemDto) {
    setPoleId(pole.id);
    setSearch(pole.code);
    setNotFound(false);
    // On narrow screens the control panel sits below the street: bring it into view.
    if (window.matchMedia('(max-width: 1279px)').matches) {
      singleRef.current?.scrollIntoView({ block: 'start' });
    }
  }

  function onSearch(event: FormEvent) {
    event.preventDefault();
    const query = search.trim().toLowerCase();
    if (!query) return;
    const match =
      poles.data?.find((pole) => pole.code.toLowerCase() === query) ??
      poles.data?.find((pole) => pole.code.toLowerCase().includes(query));
    setNotFound(!match);
    if (match) setPoleId(match.id);
  }

  if (!allowed) {
    return (
      <>
        <ConsoleHero title={t('title')} description={t('description')} icon={<Zap />} />
        <EmptyState icon={<Zap />} title={t('noAccess')} />
      </>
    );
  }

  return (
    <>
      <ConsoleHero title={t('title')} description={t('description')} icon={<Zap />} />

      <LightingStatus />

      {/* Where: the whole city (zones at a glance) or one zone drawn as its street */}
      <div className="mt-4">
        <Panel
          id="control-where"
          title={t('where.title')}
          icon={<MapPinned />}
          actions={
            <div className="w-full sm:w-80">
              <OverrideTargetSelect zones={zones.data} value={target} onChange={chooseTarget} />
            </div>
          }
        >
          {zone ? (
            <div className="grid gap-3">
              <div
                role="group"
                aria-label={t('where.filter')}
                className="flex flex-wrap items-center gap-2"
              >
                <span className="text-sm font-medium">{t('where.filter')}</span>
                {(Object.keys(FILTERS) as FilterKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={filter === key}
                    onClick={() => setFilter(key)}
                    className={cn(
                      'min-h-11 rounded-lg border px-3 text-sm font-semibold transition-colors',
                      filter === key
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border text-muted-foreground hover:bg-surface-subtle',
                    )}
                  >
                    {t(`where.filters.${key}`)}
                  </button>
                ))}
                <Button variant="ghost" className="ml-auto" onClick={() => chooseTarget('city')}>
                  {t('where.allZones')}
                </Button>
              </div>
              {poles.isPending ? (
                <Skeleton className="h-48" />
              ) : zonePoles.length === 0 ? (
                <EmptyState icon={<StreetLightIcon />} title={t('where.noPoles')} />
              ) : (
                <ZoneStreet
                  zone={zone}
                  poles={zonePoles}
                  isMatch={isMatch}
                  headingLevel="h3"
                  onPick={pickPole}
                  pickedId={poleId}
                />
              )}
            </div>
          ) : summary.isPending ? (
            <Skeleton className="h-48" />
          ) : summary.error ? (
            <p className="text-sm text-muted-foreground">{tCommon('errorBody')}</p>
          ) : zoneRows.length === 0 ? (
            <EmptyState icon={<MapPinned />} title={t('where.empty')} />
          ) : (
            <div className="grid gap-3">
              <p className="text-sm text-muted-foreground">{t('where.zonesHint')}</p>
              <div className="relative -mx-4 overflow-x-auto">
                <table className="w-full min-w-[40rem] text-left text-sm">
                  <caption className="sr-only">{t('where.zonesTitle')}</caption>
                  <thead className="bg-surface-subtle text-xs text-muted-foreground">
                    <tr>
                      <th scope="col" className="py-2 pr-2 pl-4 font-medium">
                        {t('where.columns.zone')}
                      </th>
                      {ZONE_COLUMNS.map((column) => (
                        <th key={column} scope="col" className="px-2 py-2 text-right font-medium">
                          {t(`where.columns.${column}`)}
                        </th>
                      ))}
                      <th scope="col" className="py-2 pr-4 pl-2 font-medium">
                        <span className="sr-only">{t('where.columns.action')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {zoneRows.map((row) => (
                      <tr key={row.id} className="hover:bg-surface-subtle/60">
                        <th scope="row" className="py-2 pr-2 pl-4 font-normal">
                          <span className="font-medium">{row.name}</span>{' '}
                          <span className="font-mono text-xs text-muted-foreground">
                            {row.code}
                          </span>
                        </th>
                        {ZONE_COLUMNS.map((column) => {
                          const value = zoneValue(row, column);
                          return (
                            <td
                              key={column}
                              className={cn(
                                'px-2 py-2 text-right tabular-nums',
                                column === 'on' && 'text-success',
                                column === 'dimmed' && 'text-info',
                                column === 'fault' && value > 0 && 'font-semibold text-danger',
                                column === 'offline' && value > 0 && 'font-semibold text-warning',
                              )}
                            >
                              {format.number(value)}
                            </td>
                          );
                        })}
                        <td className="py-1 pr-4 pl-2 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            className="min-h-11"
                            aria-label={t('where.showLabel', { zone: row.name })}
                            onClick={() => chooseTarget(row.id)}
                          >
                            {t('where.show')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <Panel
          id="control-group"
          title={t('group.titleFor', { name: targetName })}
          icon={<SlidersHorizontal />}
        >
          <div className="grid gap-4">
            <p className="text-sm text-muted-foreground">{tOverride('description')}</p>
            <GroupOverride zones={zones.data} target={target} />
          </div>
        </Panel>

        <div ref={singleRef} className="grid min-w-0 scroll-mt-4 content-start gap-4">
          <Panel id="control-single" title={t('single.title')} icon={<StreetLightIcon />}>
            <div className="grid gap-4">
              <form onSubmit={onSearch} role="search" className="grid gap-1.5">
                <label htmlFor="control-search" className="text-sm font-medium">
                  {t('single.label')}
                </label>
                <div className="flex gap-2">
                  <div className="relative min-w-0 flex-1">
                    <Search
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <Input
                      id="control-search"
                      type="search"
                      value={search}
                      placeholder={t('single.placeholder')}
                      aria-invalid={notFound}
                      aria-describedby={notFound ? 'control-search-error' : undefined}
                      onChange={(event) => {
                        setSearch(event.target.value);
                        setNotFound(false);
                      }}
                      className="h-11 pl-9"
                    />
                  </div>
                  <Button type="submit" disabled={!poles.data}>
                    {t('single.find')}
                  </Button>
                </div>
                {notFound ? (
                  <p id="control-search-error" role="alert" className="text-sm text-danger">
                    {t('single.notFound', { query: search.trim() })}
                  </p>
                ) : null}
              </form>
              {poleId ? (
                <SelectedLight poleId={poleId} canControl />
              ) : (
                <EmptyState icon={<SlidersHorizontal />} title={t('single.pick')} />
              )}
            </div>
          </Panel>
          {poleId ? <CommandHistory poleId={poleId} /> : null}
        </div>
      </div>
    </>
  );
}
