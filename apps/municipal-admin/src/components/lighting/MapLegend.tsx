'use client';

import type { PoleMapItemDto } from '@smart-light/shared';
import { cn } from '@smart-light/ui';
import { useFormatter, useTranslations } from 'next-intl';

export type LegendKey = 'lit' | 'off' | 'offline' | 'fault' | 'unknown';

/** Marker samples, drawn exactly like the map draws them (filled = lit, ring = off). */
const SWATCH: Record<LegendKey, string> = {
  lit: 'bg-success',
  off: 'border-2 border-success bg-transparent',
  offline: 'bg-warning',
  fault: 'bg-danger',
  unknown: 'bg-muted-foreground',
};

export const LEGEND_KEYS: LegendKey[] = ['lit', 'off', 'offline', 'fault', 'unknown'];

/** The marker group a pole is drawn in; the map filters use the same groups. */
export function legendKey(pole: PoleMapItemDto): LegendKey {
  switch (pole.lightStatus) {
    case 'ON':
    case 'DIMMED':
      return 'lit';
    case 'OFF':
      return 'off';
    case 'OFFLINE':
      return 'offline';
    case 'FAULT':
      return 'fault';
    default:
      return 'unknown';
  }
}

/**
 * Key to the map markers with how many of the poles shown are in each state. Every
 * entry has words and a number, so the map never depends on colour alone.
 */
export function MapLegend({
  poles,
  variant = 'inline',
  className,
}: {
  poles: PoleMapItemDto[];
  /** `overlay`: a compact card over the map; `inline`: one row above or below it. */
  variant?: 'inline' | 'overlay';
  className?: string;
}) {
  const t = useTranslations('Lighting.map.legendItems');
  const tMap = useTranslations('Lighting.map');
  const format = useFormatter();
  const counts: Record<LegendKey, number> = { lit: 0, off: 0, offline: 0, fault: 0, unknown: 0 };
  for (const pole of poles) counts[legendKey(pole)] += 1;

  return (
    <ul
      aria-label={tMap('legend')}
      className={cn(
        'text-xs',
        variant === 'overlay'
          ? 'grid gap-1 rounded-md border border-border bg-surface/95 px-3 py-2 backdrop-blur'
          : 'flex flex-wrap items-center gap-x-5 gap-y-1.5',
        className,
      )}
    >
      {LEGEND_KEYS.map((key) => (
        <li key={key} className="flex items-center gap-2">
          <span aria-hidden="true" className={cn('size-2.5 shrink-0 rounded-full', SWATCH[key])} />
          <span className="text-muted-foreground">{t(key)}</span>
          <span
            className={cn(
              'font-semibold text-foreground tabular-nums',
              variant === 'overlay' && 'ml-auto pl-3',
            )}
          >
            {format.number(counts[key])}
          </span>
        </li>
      ))}
    </ul>
  );
}
