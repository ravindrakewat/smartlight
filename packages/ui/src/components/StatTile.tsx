import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

export type StatTone = 'blue' | 'green' | 'red' | 'orange' | 'purple' | 'cyan';

/**
 * The tone marks what the number means (healthy, needs attention, fault…) with a
 * short bar on the left edge and the colour of the note; the card itself stays
 * neutral. Full class names so Tailwind can find them.
 */
const ACCENT: Record<StatTone, string> = {
  blue: 'bg-info',
  green: 'bg-success',
  red: 'bg-danger',
  orange: 'bg-warning',
  purple: 'bg-neutral',
  cyan: 'bg-info',
};

/** Text colours that pass contrast on the card. */
const TEXT: Record<StatTone, string> = {
  blue: 'text-info',
  green: 'text-success',
  red: 'text-danger',
  orange: 'text-warning',
  purple: 'text-muted-foreground',
  cyan: 'text-info',
};

export interface StatTileProps {
  label: string;
  value: ReactNode;
  unit?: string;
  note?: ReactNode;
  icon: ReactNode;
  tone: StatTone;
  loading?: boolean;
}

/**
 * Headline number for a KPI row: label and a quiet icon on top, the value large with
 * tabular figures, and a one-line `note` (share, source) in the tone's colour. Give
 * the value's unit as `unit` so it is set smaller than the number.
 */
export function StatTile({ label, value, unit, note, icon, tone, loading }: StatTileProps) {
  return (
    <div className="relative flex min-h-[5.5rem] min-w-0 flex-col justify-between gap-1 overflow-hidden rounded-lg border border-border bg-surface py-3 pr-3 pl-4">
      <span
        aria-hidden="true"
        className={cn('absolute inset-y-3 left-0 w-0.5 rounded-r', ACCENT[tone])}
      />
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs leading-snug font-medium text-muted-foreground">{label}</p>
        <span aria-hidden="true" className="shrink-0 text-muted-foreground [&_svg]:size-4">
          {icon}
        </span>
      </div>
      <p className="text-2xl leading-none font-semibold tabular-nums">
        {loading ? (
          <span className="inline-block h-6 w-16 animate-pulse rounded bg-surface-subtle" />
        ) : (
          <>
            {value}
            {unit ? (
              <span className="ml-1 text-sm font-medium text-muted-foreground">{unit}</span>
            ) : null}
          </>
        )}
      </p>
      <p className={cn('min-h-4 truncate text-xs font-medium tabular-nums', TEXT[tone])}>
        {loading ? null : note}
      </p>
    </div>
  );
}
