'use client';

import type { PoleMapItemDto } from '@smart-light/shared';
import {
  Alert,
  Button,
  FilterChips,
  Panel,
  Skeleton,
  StreetLightIcon,
  type FilterChipOption,
  type Tone,
} from '@smart-light/ui';
import { useQuery } from '@tanstack/react-query';
import { List, Map as MapIcon } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { SelectedLight } from '@/components/dashboard/SelectedLight';
import { LEGEND_KEYS, legendKey, MapLegend, type LegendKey } from '@/components/lighting/MapLegend';
import { useSessionUser } from '@/components/Session';
import { ConsoleHero } from '@/components/shell/ConsoleHero';
import { api } from '@/lib/api';

/** MapLibre needs the browser (WebGL); load it only on this page. */
const PoleMap = dynamic(
  () => import('@/components/lighting/PoleMap').then((module) => module.PoleMap),
  { ssr: false, loading: () => <Skeleton className="h-full min-h-96" /> },
);

/** Mirrors the API's control roles; the API still enforces them. */
const CONTROLLERS = new Set(['SUPER_ADMIN', 'MUNICIPAL_ADMIN', 'SUPERVISOR', 'OPERATOR']);
const GROUP_TONE: Record<LegendKey, Tone> = {
  lit: 'success',
  off: 'success',
  offline: 'warning',
  fault: 'danger',
  unknown: 'neutral',
};

export default function MapPage() {
  const t = useTranslations('Lighting.map');
  const tSelected = useTranslations('Dashboard.selected');
  const tCommon = useTranslations('Common');
  const tLight = useTranslations('LightStatus');
  const format = useFormatter();
  const router = useRouter();
  const user = useSessionUser();
  const [group, setGroup] = useState<LegendKey | 'all'>('all');
  const [selected, setSelected] = useState<string | null>(null);

  const poles = useQuery({
    queryKey: ['pole-map'],
    queryFn: () => api.request<PoleMapItemDto[]>('/v1/poles/map'),
    refetchInterval: 60_000,
  });

  const shown = useMemo(
    () =>
      group === 'all'
        ? (poles.data ?? [])
        : (poles.data ?? []).filter((pole) => legendKey(pole) === group),
    [poles.data, group],
  );
  const chips = useMemo<FilterChipOption<LegendKey | 'all'>[]>(() => {
    const counts: Record<LegendKey, number> = { lit: 0, off: 0, offline: 0, fault: 0, unknown: 0 };
    for (const pole of poles.data ?? []) counts[legendKey(pole)] += 1;
    const count = (value: number) => (poles.data ? format.number(value) : undefined);
    return [
      { value: 'all', label: t('filterAll'), count: count(poles.data?.length ?? 0) },
      ...LEGEND_KEYS.map((key) => ({
        value: key,
        label: t(`legendItems.${key}`),
        tone: GROUP_TONE[key],
        count: count(counts[key]),
      })),
    ];
  }, [poles.data, format, t]);

  return (
    <>
      <ConsoleHero
        icon={<MapIcon />}
        title={t('title')}
        description={t('description')}
        actions={
          <Button asChild variant="secondary">
            <Link href="/poles">
              <List aria-hidden="true" />
              {t('asList')}
            </Link>
          </Button>
        }
      />

      {poles.error ? (
        <Alert tone="danger" title={tCommon('errorTitle')}>
          {tCommon('errorBody')}
        </Alert>
      ) : null}

      <FilterChips
        className="mb-3"
        label={t('filterLabel')}
        options={chips}
        value={group}
        onChange={setGroup}
      />

      <div className="grid gap-4 xl:grid-cols-12">
        <div className="relative h-[60dvh] min-h-[24rem] overflow-hidden rounded-md border border-border xl:col-span-8 xl:h-[calc(100dvh-14rem)] xl:min-h-[32rem]">
          {poles.data ? (
            poles.data.length === 0 ? (
              <Alert tone="info" className="m-4">
                {t('empty')}
              </Alert>
            ) : (
              <>
                <PoleMap
                  className="absolute inset-0 h-full min-h-0"
                  poles={shown}
                  fitKey={group}
                  selectedId={selected}
                  onSelect={setSelected}
                  label={t('label', { count: shown.length })}
                  statusLabel={(status) => tLight(status)}
                  openLabel={t('open')}
                  onOpen={(poleId) => router.push(`/poles/${poleId}`)}
                />
                {/* Phones read the counts on the filters; the key would cover the map. */}
                <MapLegend
                  poles={shown}
                  variant="overlay"
                  className="absolute bottom-3 left-3 hidden sm:block"
                />
              </>
            )
          ) : (
            <Skeleton className="h-full" />
          )}
        </div>

        <Panel
          id="map-selected-light"
          title={tSelected('title')}
          icon={<StreetLightIcon />}
          className="xl:col-span-4"
        >
          <SelectedLight poleId={selected} canControl={CONTROLLERS.has(user.role)} />
        </Panel>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t('attribution')}</p>
    </>
  );
}
