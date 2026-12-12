'use client';

import type { DeviceCommandDto, PoleDto, PoleLiveDto } from '@smart-light/shared';
import { Alert, Badge, cn, Skeleton, Spinner, StreetPole } from '@smart-light/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  MousePointerClick,
  Wifi,
  WifiOff,
} from 'lucide-react';
import Link from 'next/link';
import { useFormatter, useNow, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { LightStatusLabel } from '@/components/labels';
import { ControlPanel } from '@/components/lighting/ControlPanel';
import { PowerChart } from '@/components/lighting/PowerChart';
import { STREET_STATUS } from '@/components/lighting/ZoneStreet';
import { api } from '@/lib/api';

const REFRESH_MS = 15_000;
/** Same follow-up reads as the pole page after a command. */
const COMMAND_REFRESH_MS = [1_500, 4_000, 8_000] as const;
/** A reading older than this is shown as stale, not live. */
const STALE_MS = 15 * 60_000;
const MODES = new Set(['auto', 'manual', 'failsafe']);

type Device = NonNullable<PoleLiveDto['device']>;
type CommandState = 'waiting' | 'queued' | 'done' | 'failed' | 'expired';

function commandState(command: DeviceCommandDto, online: boolean): CommandState {
  switch (command.status) {
    case 'ACCEPTED':
    case 'COMPLETED':
      return 'done';
    case 'REJECTED':
    case 'FAILED':
      return 'failed';
    case 'EXPIRED':
      return 'expired';
    default:
      return online ? 'waiting' : 'queued';
  }
}

const COMMAND_LOOK: Record<CommandState, { tone: string; icon: ReactNode }> = {
  waiting: { tone: 'bg-info-subtle text-info', icon: <Spinner className="size-4" /> },
  queued: { tone: 'bg-warning-subtle text-warning', icon: <WifiOff aria-hidden="true" /> },
  done: { tone: 'bg-success-subtle text-success', icon: <CircleCheck aria-hidden="true" /> },
  failed: { tone: 'bg-danger-subtle text-danger', icon: <CircleX aria-hidden="true" /> },
  expired: { tone: 'bg-warning-subtle text-warning', icon: <CircleAlert aria-hidden="true" /> },
};

/**
 * The pole picked on the dashboard map: identity and state, the controller's electrical
 * readings (live, stale or missing, never invented), the last 24 hours of power, and for
 * control-room roles the same controls as the pole page. A command shows as done only
 * after the controller confirms it.
 */
export function SelectedLight({
  poleId,
  canControl,
}: {
  poleId: string | null;
  canControl: boolean;
}) {
  const t = useTranslations('Dashboard.selected');
  const tPole = useTranslations('Lighting.pole');
  const tCmd = useTranslations('Lighting.commands');
  const format = useFormatter();
  const now = useNow({ updateInterval: 15_000 });
  const queryClient = useQueryClient();

  const pole = useQuery({
    queryKey: ['pole', poleId],
    queryFn: () => api.request<PoleDto>(`/v1/poles/${poleId}`),
    enabled: poleId !== null,
    refetchInterval: REFRESH_MS,
  });
  const live = useQuery({
    queryKey: ['pole-live', poleId],
    queryFn: () => api.request<PoleLiveDto>(`/v1/poles/${poleId}/live`),
    enabled: poleId !== null,
    refetchInterval: REFRESH_MS,
  });

  if (poleId === null) {
    return (
      <div className="grid min-h-60 place-items-center rounded-md border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
        <span className="grid justify-items-center gap-2">
          <MousePointerClick aria-hidden="true" className="size-5" />
          {t('pick')}
        </span>
      </div>
    );
  }
  if (pole.error || live.error) {
    return <Alert tone="danger">{t('failed')}</Alert>;
  }
  if (!pole.data || !live.data) {
    return <Skeleton className="h-96" />;
  }

  const info = pole.data;
  const device = live.data.device;
  const ago = (iso: string | null) =>
    iso
      ? format.relativeTime(new Date(Math.min(new Date(iso).getTime(), now.getTime())), now)
      : tPole('never');
  const time = (iso: string) => format.dateTime(new Date(iso), { timeStyle: 'short' });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['pole-live', poleId] });
    void queryClient.invalidateQueries({ queryKey: ['pole', poleId] });
  };

  const lastAt = device?.lastTelemetryAt ?? null;
  const stale = lastAt !== null && now.getTime() - new Date(lastAt).getTime() > STALE_MS;
  const latest = live.data.commands[0];
  const manualUntil =
    device?.mode === 'manual' && latest?.until && commandState(latest, true) === 'done'
      ? latest.until
      : null;
  const modeText = !device?.mode
    ? t('notReported')
    : MODES.has(device.mode)
      ? tPole(`mode.${device.mode as 'auto' | 'manual' | 'failsafe'}`)
      : device.mode;
  const scheduleText = live.data.schedule
    ? live.data.schedule.fromZone
      ? `${live.data.schedule.name} (${tPole('schedule.fromZone')})`
      : live.data.schedule.name
    : tPole('schedule.cityDefault');

  return (
    <div className="grid gap-4">
      {/* Identity and state */}
      <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-3">
        <div className="relative flex h-28 items-end justify-center overflow-hidden rounded-md bg-night pt-2">
          <StreetPole
            status={STREET_STATUS[info.lightStatus]}
            dimPercent={device?.lampOn ? device.dimPercent : null}
            size="sm"
            className="relative z-10 -mb-1 scale-90"
          />
          <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-2 bg-road" />
        </div>
        <div className="grid min-w-0 content-start gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-base font-semibold">{info.code}</p>
            {device ? (
              <Badge tone={device.online && !stale ? 'success' : 'warning'}>
                {device.online && !stale ? (
                  <Wifi aria-hidden="true" className="size-3.5" />
                ) : (
                  <WifiOff aria-hidden="true" className="size-3.5" />
                )}
                {device.online && !stale ? tPole('readings.online') : tPole('readings.offline')}
              </Badge>
            ) : null}
          </div>
          <p className="truncate text-xs text-muted-foreground" title={info.address ?? undefined}>
            {info.address ?? tPole('noAddress')}
          </p>
          <LightStatusLabel status={info.lightStatus} />
        </div>
      </div>

      <dl className="grid grid-cols-3 divide-x divide-border rounded-md border border-border text-xs">
        <Cell label={t('lamp')} muted={stale}>
          {device?.lampOn === null || !device
            ? t('notReported')
            : device.lampOn
              ? t('lampOn', { value: device.dimPercent ?? 100 })
              : t('lampOff')}
        </Cell>
        <Cell label={t('mode')} muted={stale}>
          {modeText}
          {manualUntil ? (
            <span className="block font-normal text-muted-foreground">
              {t('modeUntil', { time: time(manualUntil) })}
            </span>
          ) : null}
        </Cell>
        <Cell label={t('lastUpdate')}>
          <span className={cn(stale && 'text-warning')}>{ago(lastAt)}</span>
        </Cell>
      </dl>

      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs">
        {(
          [
            [t('controller'), device?.deviceId ?? t('noController')],
            [t('zone'), info.zone?.name ?? '—'],
            [
              t('model'),
              [info.wattage ? `${info.wattage} W` : null, info.lampType]
                .filter(Boolean)
                .join(' ') || '—',
            ],
            [t('schedule'), device ? scheduleText : '—'],
            [t('firmware'), device?.firmwareVersion ?? '—'],
          ] as const
        ).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="truncate font-medium" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>

      {device ? <Electrical device={device} stale={stale} ago={ago(lastAt)} /> : null}

      {device && live.data.readings.length > 1 ? (
        <section aria-labelledby={`chart-${info.id}`} className="grid gap-2">
          <h3 id={`chart-${info.id}`} className="text-xs font-semibold text-muted-foreground">
            {tPole('power.title')}
          </h3>
          <PowerChart readings={live.data.readings} />
        </section>
      ) : null}

      {device && latest ? (
        <CommandLine
          label={
            latest.action === 'set_output'
              ? latest.on
                ? tCmd('on', { value: latest.dimPercent ?? 100 })
                : tCmd('off')
              : tCmd(latest.action as 'set_auto')
          }
          state={commandState(latest, device.online && !stale)}
          when={ago(latest.ackAt ?? latest.createdAt)}
          reason={latest.reason}
        />
      ) : null}

      {device && canControl ? (
        <ControlPanel
          key={poleId}
          target={{ type: 'pole', poleId: info.id }}
          reported={{
            online: device.online && !stale,
            lampOn: device.lampOn,
            dimPercent: device.dimPercent,
            mode: device.mode,
          }}
          onSent={() => {
            refresh();
            for (const delay of COMMAND_REFRESH_MS) setTimeout(refresh, delay);
          }}
        />
      ) : null}

      <Link
        href={`/poles/${info.id}`}
        className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline"
      >
        {t('openPole', { code: info.code })}
        <ArrowRight aria-hidden="true" className="size-4" />
      </Link>
    </div>
  );
}

function Cell({
  label,
  muted = false,
  children,
}: {
  label: string;
  /** Last reported value of a stale controller: shown greyed, not as the state now. */
  muted?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 px-2.5 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn('mt-0.5 font-semibold', muted && 'text-muted-foreground')}>{children}</dd>
    </div>
  );
}

/**
 * The controller's meter. Live readings in full colour; a stale report is greyed and
 * dated; a value the controller does not send says so instead of showing a number;
 * a real zero is shown as zero.
 */
function Electrical({ device, stale, ago }: { device: Device; stale: boolean; ago: string }) {
  const t = useTranslations('Dashboard.selected');
  const format = useFormatter();
  const hasReading = device.lastTelemetryAt !== null;
  const number = (value: number | null, digits: number) =>
    value === null
      ? null
      : format.number(value, { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const apparent =
    device.voltageV !== null && device.currentA !== null ? device.voltageV * device.currentA : null;

  const cells: { label: string; value: string | null; unit: string; hint?: string }[] = [
    { label: t('voltage'), value: number(device.voltageV, 1), unit: 'V' },
    { label: t('current'), value: number(device.currentA, 3), unit: 'A' },
    { label: t('power'), value: number(device.powerW, 1), unit: 'W' },
    { label: t('apparent'), value: number(apparent, 1), unit: 'VA', hint: t('apparentHint') },
    { label: t('powerFactor'), value: number(device.powerFactor, 2), unit: '' },
    {
      label: t('energy'),
      value: device.energyWh === null ? null : number(device.energyWh / 1000, 2),
      unit: 'kWh',
    },
  ];

  return (
    <section aria-labelledby={`electrical-${device.deviceId}`} className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3
          id={`electrical-${device.deviceId}`}
          className="text-xs font-semibold text-muted-foreground"
        >
          {t('electrical')}
        </h3>
        <span
          className={cn(
            'inline-flex items-center gap-1.5 text-xs font-medium',
            !hasReading ? 'text-muted-foreground' : stale ? 'text-warning' : 'text-success',
          )}
        >
          {hasReading && !stale ? (
            <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
          ) : (
            <Clock aria-hidden="true" className="size-3.5" />
          )}
          {!hasReading ? t('noReadings') : stale ? t('stale', { time: ago }) : t('live')}
        </span>
      </div>
      {hasReading ? (
        <>
          <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-md border border-border bg-border">
            {cells.map((cell) => (
              <div key={cell.label} className="min-w-0 bg-surface px-2.5 py-2">
                <dt className="truncate text-[0.6875rem] text-muted-foreground" title={cell.label}>
                  {cell.label}
                </dt>
                <dd
                  className={cn(
                    'mt-0.5 text-base leading-tight font-semibold tabular-nums',
                    stale && 'text-muted-foreground',
                  )}
                >
                  {cell.value === null ? (
                    <span className="text-xs font-medium text-muted-foreground">
                      {t('notMeasured')}
                    </span>
                  ) : (
                    <>
                      {cell.value}
                      {cell.unit ? (
                        <span className="ml-0.5 text-xs font-medium text-muted-foreground">
                          {cell.unit}
                        </span>
                      ) : null}
                    </>
                  )}
                </dd>
                {cell.hint && cell.value !== null ? (
                  <p className="text-[0.6875rem] text-muted-foreground">{cell.hint}</p>
                ) : null}
              </div>
            ))}
          </dl>
          {stale ? <p className="text-xs text-muted-foreground">{t('staleNote')}</p> : null}
        </>
      ) : null}
    </section>
  );
}

/** What happened to the last command, in words and an icon; "done" only once confirmed. */
function CommandLine({
  label,
  state,
  when,
  reason,
}: {
  label: string;
  state: CommandState;
  when: string;
  reason: string | null;
}) {
  const t = useTranslations('Dashboard.selected');
  const look = COMMAND_LOOK[state];
  const text = {
    waiting: t('cmdWaiting'),
    queued: t('cmdQueued'),
    done: t('cmdDone', { time: when }),
    failed: reason ? `${t('cmdFailed')}: ${reason}` : t('cmdFailed'),
    expired: t('cmdExpired'),
  }[state];
  return (
    <div
      role="status"
      className={cn(
        'flex items-start gap-2 rounded-md px-3 py-2 text-xs [&_svg]:size-4',
        look.tone,
      )}
    >
      <span className="mt-px shrink-0">{look.icon}</span>
      <p className="min-w-0">
        <span className="font-semibold">
          {t('lastCommand')}: {label}
        </span>
        <span className="block">{text}</span>
      </p>
    </div>
  );
}
