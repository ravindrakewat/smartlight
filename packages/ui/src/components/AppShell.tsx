'use client';

import { Menu, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn';
import { BrandMark } from './BrandMark';
import { SkipLink } from './SkipLink';

export interface AppShellNavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** Optional count or marker after the label (e.g. open alerts). */
  badge?: ReactNode;
}

export interface AppShellProps {
  /** e.g. "Smart Street Light" */
  productName: string;
  /** e.g. "Municipal Control Centre" */
  consoleName: string;
  navigation: AppShellNavItem[];
  labels: {
    navigation: string;
    openMenu: string;
    closeMenu: string;
    skipToContent: string;
    /** Give both to let desktop users fold the sidebar into an icon rail. */
    collapseSidebar?: string;
    expandSidebar?: string;
  };
  /** Left side of the top bar, e.g. a search box. */
  headerStart?: ReactNode;
  /** Right side of the top bar: notifications, language switcher, user menu… */
  headerActions?: ReactNode;
  /** Bottom of the sidebar, e.g. a system status card (hidden in the icon rail). */
  sidebarFooter?: ReactNode;
  /** Extra classes for `main`, e.g. to change its padding. */
  mainClassName?: string;
  children: ReactNode;
}

const COLLAPSED_KEY = 'sl.sidebar.collapsed';

function isActive(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
}

function NavList({
  items,
  pathname,
  collapsed = false,
}: {
  items: AppShellNavItem[];
  pathname: string;
  collapsed?: boolean;
}) {
  return (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => {
        const active = isActive(pathname, item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={active ? 'page' : undefined}
              title={collapsed ? item.label : undefined}
              className={cn(
                'relative flex min-h-11 items-center gap-3 rounded-md text-sm transition-colors focus-visible:outline-sidebar-foreground [&_svg]:size-[1.1rem] [&_svg]:shrink-0',
                collapsed ? 'justify-center px-0' : 'px-3',
                active
                  ? 'bg-sidebar-soft font-semibold text-sidebar-foreground'
                  : 'font-medium text-sidebar-muted hover:bg-sidebar-soft/60 hover:text-sidebar-foreground',
              )}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-y-2 left-0 w-0.5 rounded-r bg-primary-text"
                />
              ) : null}
              <span aria-hidden="true" className={active ? 'text-primary-text' : undefined}>
                {item.icon}
              </span>
              <span className={cn('flex-1 truncate', collapsed && 'sr-only')}>{item.label}</span>
              {item.badge ? (
                <span className={cn(collapsed && 'absolute top-1 right-1 scale-75')}>
                  {item.badge}
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function Brand({
  productName,
  consoleName,
  onDark = false,
  compact = false,
  hideText = false,
}: {
  productName: string;
  consoleName: string;
  onDark?: boolean;
  /** Logo only on very narrow screens (the name stays available to screen readers). */
  compact?: boolean;
  /** Logo only (icon rail); the name stays available to screen readers. */
  hideText?: boolean;
}) {
  return (
    <div className={cn('flex min-w-0 items-center gap-3', hideText && 'justify-center')}>
      <BrandMark />
      <div
        className={cn(
          'min-w-0 leading-tight',
          compact && 'max-[479px]:sr-only',
          hideText && 'sr-only',
        )}
      >
        <p className={cn('truncate text-sm font-semibold', onDark && 'text-sidebar-foreground')}>
          {productName}
        </p>
        <p
          className={cn(
            'truncate text-xs',
            onDark ? 'text-sidebar-muted' : 'text-muted-foreground',
          )}
        >
          {consoleName}
        </p>
      </div>
    </div>
  );
}

/**
 * Responsive console layout. Desktop: a sidebar that can fold into an icon rail (the
 * choice is remembered on this device). Phones and tablets: a menu under the top bar.
 */
export function AppShell({
  productName,
  consoleName,
  navigation,
  labels,
  headerStart,
  headerActions,
  sidebarFooter,
  mainClassName,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const canCollapse = Boolean(labels.collapseSidebar && labels.expandSidebar);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  // Read the saved choice after hydration so server and client render the same markup.
  useEffect(() => {
    if (!canCollapse) return;
    try {
      setCollapsed(window.localStorage.getItem(COLLAPSED_KEY) === '1');
    } catch {
      // Storage can be unavailable (private mode); the sidebar simply starts open.
    }
  }, [canCollapse]);

  const toggleCollapsed = () => {
    setCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // Not remembered; still toggles for this visit.
      }
      return next;
    });
  };

  return (
    <div
      className={cn(
        'min-h-dvh lg:grid',
        collapsed ? 'lg:grid-cols-[4.5rem_minmax(0,1fr)]' : 'lg:grid-cols-[15.5rem_minmax(0,1fr)]',
      )}
    >
      <SkipLink label={labels.skipToContent} />

      <aside
        className={cn(
          'sticky top-0 hidden h-dvh flex-col gap-4 overflow-hidden border-r border-border bg-sidebar pt-4 lg:flex',
          collapsed ? 'px-2' : 'px-3',
        )}
      >
        <div className={cn('flex min-h-11 items-center', collapsed ? 'justify-center' : 'px-1')}>
          <Brand productName={productName} consoleName={consoleName} onDark hideText={collapsed} />
        </div>
        <nav
          aria-label={labels.navigation}
          className="scrollbar-sidebar -mx-1 flex-1 overflow-y-auto px-1"
        >
          <NavList items={navigation} pathname={pathname} collapsed={collapsed} />
        </nav>
        {sidebarFooter && !collapsed ? <div className="pb-3">{sidebarFooter}</div> : null}
        {canCollapse ? (
          <div className={cn('border-t border-border py-2', collapsed && 'flex justify-center')}>
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-expanded={!collapsed}
              aria-label={collapsed ? labels.expandSidebar : labels.collapseSidebar}
              title={collapsed ? labels.expandSidebar : labels.collapseSidebar}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-3 rounded-md text-sm font-medium text-sidebar-muted hover:bg-sidebar-soft/60 hover:text-sidebar-foreground focus-visible:outline-sidebar-foreground [&_svg]:size-[1.1rem]',
                collapsed ? 'w-11 justify-center' : 'w-full px-3',
              )}
            >
              {collapsed ? (
                <PanelLeftOpen aria-hidden="true" />
              ) : (
                <>
                  <PanelLeftClose aria-hidden="true" />
                  <span>{labels.collapseSidebar}</span>
                </>
              )}
            </button>
          </div>
        ) : null}
      </aside>

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
          <div className="flex h-14 items-center gap-3 px-4 lg:px-6">
            <button
              type="button"
              className="grid size-11 cursor-pointer place-items-center rounded-md text-foreground hover:bg-surface-subtle lg:hidden"
              aria-expanded={menuOpen}
              aria-controls="mobile-navigation"
              aria-label={menuOpen ? labels.closeMenu : labels.openMenu}
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
            <div className="min-w-0 sm:hidden">
              <Brand productName={productName} consoleName={consoleName} compact />
            </div>
            {headerStart ? (
              <div className="hidden min-w-0 flex-1 sm:block lg:max-w-lg">{headerStart}</div>
            ) : null}
            <div className="ml-auto flex items-center gap-1 sm:gap-1.5">{headerActions}</div>
          </div>

          {menuOpen ? (
            <nav
              id="mobile-navigation"
              aria-label={labels.navigation}
              className="max-h-[calc(100dvh-3.5rem)] overflow-y-auto border-t border-border bg-sidebar px-3 py-3 lg:hidden"
            >
              {headerStart ? <div className="mb-3 sm:hidden">{headerStart}</div> : null}
              <NavList items={navigation} pathname={pathname} />
              {sidebarFooter ? <div className="mt-3">{sidebarFooter}</div> : null}
            </nav>
          ) : null}
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className={cn('flex-1 px-4 py-5 outline-none lg:px-6', mainClassName)}
        >
          <div className="mx-auto w-full max-w-[110rem]">{children}</div>
        </main>
      </div>
    </div>
  );
}
