'use client';

import type { PoleLiveDto } from '@smart-light/shared';
import type { Tone } from '@smart-light/ui';
import { useFormatter } from 'next-intl';

/**
 * Display bands for mains voltage. They mirror the controller's fault limits
 * (docs/iot/mqtt-protocol.md, "Fault events"): the controller itself raises the
 * over_voltage / under_voltage events; these only colour and label the reading.
 */
export const VOLTAGE_LIMITS = { noSupplyMax: 50, low: 180, high: 270 } as const;

export type VoltageStatus = 'noSupply' | 'low' | 'normal' | 'high';

export function voltageStatus(volts: number): VoltageStatus {
  if (volts <= VOLTAGE_LIMITS.noSupplyMax) return 'noSupply';
  if (volts >= VOLTAGE_LIMITS.high) return 'high';
  if (volts < VOLTAGE_LIMITS.low) return 'low';
  return 'normal';
}

export const VOLTAGE_TONE = {
  noSupply: 'neutral',
  low: 'warning',
  normal: 'success',
  high: 'danger',
} as const satisfies Record<VoltageStatus, Tone>;

const WIDTH = 600;
const HEIGHT = 140;
/** Fixed scale so the limit lines always sit in the same place. */
const SCALE_MAX_V = 300;

const yFor = (volts: number) => HEIGHT - (Math.min(volts, SCALE_MAX_V) / SCALE_MAX_V) * HEIGHT;

/**
 * Mains voltage over the last 24 h as a light-weight SVG line chart with the low/high limits
 * marked. Readings without supply (or from a controller without a sensor) are gaps, not drops
 * to zero. The caller gives the label and the min / max / latest summary as text.
 */
export function VoltageChart({
  readings,
  label,
  summary,
  lowLabel,
  highLabel,
}: {
  readings: PoleLiveDto['readings'];
  label: string;
  summary: string;
  lowLabel: string;
  highLabel: string;
}) {
  const format = useFormatter();
  if (readings.length < 2) {
    return null;
  }
  const first = new Date(readings[0]!.at).getTime();
  const last = new Date(readings.at(-1)!.at).getTime();
  const span = Math.max(1, last - first);

  // One path segment per run of readings that have supply.
  const segments: string[][] = [];
  let current: string[] = [];
  for (const reading of readings) {
    if (voltageStatus(reading.voltageV) === 'noSupply') {
      if (current.length) segments.push(current);
      current = [];
      continue;
    }
    const x = ((new Date(reading.at).getTime() - first) / span) * WIDTH;
    current.push(`${x.toFixed(1)},${yFor(reading.voltageV).toFixed(1)}`);
  }
  if (current.length) segments.push(current);
  const line = segments
    .map((points) => (points.length === 1 ? `M${points[0]} h1` : `M${points.join(' L')}`))
    .join(' ');

  return (
    <figure className="grid gap-2">
      <div className="relative">
        <svg
          role="img"
          aria-label={label}
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          className="h-36 w-full"
        >
          <line
            x1={0}
            x2={WIDTH}
            y1={yFor(VOLTAGE_LIMITS.high)}
            y2={yFor(VOLTAGE_LIMITS.high)}
            className="stroke-danger"
            strokeDasharray="6 4"
            vectorEffect="non-scaling-stroke"
          />
          <line
            x1={0}
            x2={WIDTH}
            y1={yFor(VOLTAGE_LIMITS.low)}
            y2={yFor(VOLTAGE_LIMITS.low)}
            className="stroke-warning"
            strokeDasharray="6 4"
            vectorEffect="non-scaling-stroke"
          />
          <path
            d={line}
            className="fill-none stroke-primary"
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {/* Limit names as HTML text: SVG text would stretch with preserveAspectRatio="none".
            270 V sits at 10 % from the top and 180 V at 40 % on the 0-300 V scale. */}
        <span
          aria-hidden="true"
          className="absolute top-[10%] right-1 -translate-y-full text-xs text-danger"
        >
          {highLabel}
        </span>
        <span
          aria-hidden="true"
          className="absolute top-[40%] right-1 -translate-y-full text-xs text-warning"
        >
          {lowLabel}
        </span>
      </div>
      <figcaption className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
        <span>{format.dateTime(new Date(first), { timeStyle: 'short' })}</span>
        <span>{summary}</span>
        <span>{format.dateTime(new Date(last), { timeStyle: 'short' })}</span>
      </figcaption>
    </figure>
  );
}
