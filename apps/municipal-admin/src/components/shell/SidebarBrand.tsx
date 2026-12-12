import { getTranslations } from 'next-intl/server';

/** "Made in India" line at the foot of the sidebar: a small tricolour and the words. */
export async function SidebarBrand() {
  const t = await getTranslations('Shell');
  return (
    <p className="flex items-center gap-2.5 px-3 text-xs text-sidebar-muted">
      {/* Tricolour as three bars (decorative; the text says "Made in India"). */}
      <span
        aria-hidden="true"
        className="grid h-3 w-[1.125rem] shrink-0 overflow-hidden rounded-[2px]"
      >
        <span className="bg-flag-saffron" />
        <span className="bg-flag-white" />
        <span className="bg-flag-green" />
      </span>
      <span className="font-medium">{t('madeInIndia')}</span>
    </p>
  );
}
