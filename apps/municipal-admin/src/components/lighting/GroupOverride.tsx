'use client';

import type { ZoneDto } from '@smart-light/shared';
import { Field, Select } from '@smart-light/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { ControlPanel } from './ControlPanel';

/**
 * Re-read the lights after a zone or city switch: the worker sends the commands within
 * a few seconds and each controller reports its new state right after applying it, so
 * the street and counters catch up without waiting for the regular refresh.
 */
const GROUP_REFRESH_MS = [1_500, 4_000, 8_000, 15_000] as const;

/** `city` or a zone id. */
export type OverrideTarget = string;

/** Zone list as a select: the whole city first, then every zone. */
export function OverrideTargetSelect({
  zones,
  value,
  onChange,
}: {
  zones: ZoneDto[] | undefined;
  value: OverrideTarget;
  onChange: (target: OverrideTarget) => void;
}) {
  const t = useTranslations('Lighting.schedules.override');
  return (
    <Field label={t('target')}>
      {({ id }) => (
        <Select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="city">{t('city')}</option>
          {zones?.map((zone) => (
            <option key={zone.id} value={zone.id}>
              {t('zone', { code: zone.code, name: zone.name })}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/**
 * Switch the whole city or one zone for a while (festivals, VIP visits, storms).
 * Every action asks for confirmation first; the schedule resumes when the time is up.
 * Give `target` to control the choice from outside (the select is then not shown).
 */
export function GroupOverride({
  zones,
  target: controlled,
}: {
  zones: ZoneDto[] | undefined;
  target?: OverrideTarget;
}) {
  const t = useTranslations('Lighting.schedules.override');
  const [own, setOwn] = useState<OverrideTarget>('city');
  const target = controlled ?? own;
  const queryClient = useQueryClient();
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  const refreshSoon = () => {
    timers.current.forEach(clearTimeout);
    timers.current = GROUP_REFRESH_MS.map((delay) =>
      setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: ['pole-map'] });
        void queryClient.invalidateQueries({ queryKey: ['dashboard-summary'] });
      }, delay),
    );
  };
  const targetName =
    target === 'city' ? t('city') : (zones?.find((zone) => zone.id === target)?.name ?? '');

  return (
    <>
      {controlled === undefined ? (
        <OverrideTargetSelect zones={zones} value={own} onChange={setOwn} />
      ) : null}
      <ControlPanel
        key={target}
        layout="tiles"
        target={target === 'city' ? { type: 'city' } : { type: 'zone', zoneId: target }}
        confirm={(action) => window.confirm(t(`confirm.${action}`, { target: targetName }))}
        onSent={refreshSoon}
      />
    </>
  );
}
