import { ArrowRight } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';
import { Card } from './Card';

/**
 * Card with a slim title bar (icon, title, actions, optional "view all" link) and a
 * hairline under it. The icon is quiet on purpose: colour is kept for status.
 */
export interface PanelProps {
  /** Id of the heading; the section is labelled by it. */
  id: string;
  title: string;
  icon: ReactNode;
  /** Short line under the title, e.g. what the numbers cover. */
  description?: ReactNode;
  link?: { href: string; label: string };
  actions?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

export function Panel({
  id,
  title,
  icon,
  description,
  link,
  actions,
  className,
  bodyClassName,
  children,
}: PanelProps) {
  return (
    <Card className={cn('flex min-w-0 flex-col', className)}>
      <section aria-labelledby={id} className="flex flex-1 flex-col">
        <div className="flex min-h-14 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-4 py-2">
          <div className="min-w-0">
            <h2 id={id} className="flex items-center gap-2 text-sm font-semibold">
              <span aria-hidden="true" className="text-muted-foreground [&_svg]:size-4">
                {icon}
              </span>
              {title}
            </h2>
            {description ? (
              <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {actions}
            {link ? (
              <Link
                href={link.href}
                className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary hover:underline"
              >
                {link.label}
                <ArrowRight aria-hidden="true" className="size-4" />
              </Link>
            ) : null}
          </div>
        </div>
        <div className={cn('flex-1 p-4', bodyClassName)}>{children}</div>
      </section>
    </Card>
  );
}
