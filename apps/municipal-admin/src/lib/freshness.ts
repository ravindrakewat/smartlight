import { DEVICE_STALE_MS } from '@smart-light/shared';

/**
 * Display rule for "is this reading still live?". The API keeps a controller's `online`
 * flag until its broker session drops, so a controller can look online while it has not
 * reported for days; every screen ages readings with the same threshold.
 */
export const STALE_MS = DEVICE_STALE_MS;

/** True when the timestamp exists and is older than {@link STALE_MS}. */
export function isStale(iso: string | null | undefined, now: Date | number): boolean {
  if (!iso) return false;
  const at = new Date(iso).getTime();
  const nowMs = typeof now === 'number' ? now : now.getTime();
  return nowMs - at > STALE_MS;
}
