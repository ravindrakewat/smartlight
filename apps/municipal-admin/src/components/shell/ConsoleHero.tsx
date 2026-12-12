import type { ReactNode } from 'react';

export interface ConsoleHeroProps {
  title: string;
  accent?: string;
  description?: ReactNode;
  /** Kept for callers; the page title bar carries no icon. */
  icon?: ReactNode;
  /** Buttons shown at the top of the page, on the right. */
  actions?: ReactNode;
  /** Kept for callers; the title bar is always compact. */
  compact?: boolean;
}

/**
 * The page's title bar: its only `h1`, a one-line description and the page's action
 * buttons on the right. Plain text, no banner, so the content starts high on the page.
 */
export function ConsoleHero({ title, accent, description, actions }: ConsoleHeroProps) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold">{accent ? `${title} ${accent}` : title}</h1>
        {description ? (
          <p className="mt-0.5 max-w-3xl text-sm text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
