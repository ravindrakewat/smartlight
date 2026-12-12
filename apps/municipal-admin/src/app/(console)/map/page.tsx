'use client';

import type { PoleMapItemDto } from '@smart-light/shared';
import { Alert, Button, Card, Skeleton } from '@smart-light/ui';
import { useQuery } from '@tanstack/react-query';
import { Map as MapIcon } from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { MapLegend } from '@/components/lighting/MapLegend';
import { api } from '@/lib/api';
import { ConsoleHero } from '@/components/shell/ConsoleHero';

/** MapLibre needs the browser (WebGL); load it only on this page. */
const PoleMap = dynamic(
  () => import('@/components/lighting/PoleMap').then((module) => module.PoleMap),
  { ssr: false, loading: () => <Skeleton className="h-[65vh] min-h-96" /> },
);

export default function MapPage() {
  const t = useTranslations('Lighting.map');
  const tCommon = useTranslations('Common');
  const tLight = useTranslations('LightStatus');
  const router = useRouter();

  const poles = useQuery({
    queryKey: ['pole-map'],
    queryFn: () => api.request<PoleMapItemDto[]>('/v1/poles/map'),
    refetchInterval: 60_000,
  });

  return (
    <>
      <ConsoleHero
        icon={<MapIcon />}
        title={t('title')}
        description={t('description')}
        actions={
          <Button asChild variant="secondary">
            <Link href="/poles">{t('asList')}</Link>
          </Button>
        }
      />

      {poles.error ? (
        <Alert tone="danger" title={tCommon('errorTitle')}>
          {tCommon('errorBody')}
        </Alert>
      ) : null}

      <div className="grid gap-4">
        <Card className="px-4 py-3">
          <h2 className="sr-only">{t('legend')}</h2>
          <MapLegend poles={poles.data ?? []} />
        </Card>

        {poles.data ? (
          poles.data.length === 0 ? (
            <Alert tone="info">{t('empty')}</Alert>
          ) : (
            <PoleMap
              className="h-[calc(100dvh-15rem)] min-h-[28rem]"
              poles={poles.data}
              label={t('label', { count: poles.data.length })}
              statusLabel={(status) => tLight(status)}
              openLabel={t('open')}
              onOpen={(poleId) => router.push(`/poles/${poleId}`)}
            />
          )
        ) : (
          <Skeleton className="h-[65vh] min-h-96" />
        )}
        <p className="text-xs text-muted-foreground">{t('attribution')}</p>
      </div>
    </>
  );
}
