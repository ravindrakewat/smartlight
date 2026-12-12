import { cn } from '../lib/cn';
import { TONE_DOT_CLASSES, type Tone } from '../lib/tones';

export interface FilterChipOption<Value extends string> {
  value: Value;
  label: string;
  /** Already formatted for the locale, e.g. "1,204". */
  count?: string;
  /** Adds a status dot; the label still carries the meaning. */
  tone?: Tone;
}

export interface FilterChipsProps<Value extends string> {
  /** Accessible name of the group, e.g. "Filter by status". */
  label: string;
  options: readonly FilterChipOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  className?: string;
}

/** A single-choice row of filters with counts; scrolls sideways on narrow screens. */
export function FilterChips<Value extends string>({
  label,
  options,
  value,
  onChange,
  className,
}: FilterChipsProps<Value>) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn('-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1', className)}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-2 rounded-md border px-3 text-sm font-medium whitespace-nowrap transition-colors',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
              active
                ? 'border-primary/60 bg-primary/15 text-foreground'
                : 'border-border bg-surface text-muted-foreground hover:bg-surface-subtle hover:text-foreground',
            )}
          >
            {option.tone ? (
              <span
                aria-hidden="true"
                className={cn('size-2 rounded-full', TONE_DOT_CLASSES[option.tone])}
              />
            ) : null}
            {option.label}
            {option.count !== undefined ? (
              <span
                className={cn(
                  'rounded px-1.5 text-xs tabular-nums',
                  active ? 'bg-primary/25 text-foreground' : 'bg-surface-subtle',
                )}
              >
                {option.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
