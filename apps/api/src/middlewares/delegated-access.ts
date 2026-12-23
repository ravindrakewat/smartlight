import type { McpScope } from '@smart-light/shared';

/**
 * Explicit allowlist for delegated (AI assistant) access tokens.
 *
 * A delegated token is accepted only for the exact method + path pairs below, and
 * only if it carries the scope named next to the path. Everything else (auth,
 * password, sessions, users, writes, device commands, exports, any new endpoint)
 * is refused by default. The normal role and tenant checks still run after this.
 *
 * Paths are matched against the full request path without the query string.
 */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const POLE_CODE = '[A-Za-z0-9-]{1,40}';

interface DelegatedRoute {
  method: 'GET';
  pattern: RegExp;
  scope: McpScope;
}

const route = (path: string, scope: McpScope): DelegatedRoute => ({
  method: 'GET',
  pattern: new RegExp(`^/api/v1${path}/?$`),
  scope,
});

export const DELEGATED_ROUTES: readonly DelegatedRoute[] = [
  route('/dashboard/summary', 'lighting:read'),
  route('/dashboard/activity', 'lighting:read'),
  route('/zones', 'lighting:read'),
  route('/poles', 'lighting:read'),
  route(`/poles/by-code/${POLE_CODE}`, 'lighting:read'),
  route(`/poles/${UUID}`, 'lighting:read'),
  route(`/poles/${UUID}/live`, 'lighting:read'),
  route(`/poles/${UUID}/commands`, 'lighting:read'),
  route('/devices', 'lighting:read'),
  route('/schedules', 'lighting:read'),
  route('/alerts', 'alerts:read'),
  route('/reports/summary', 'reports:read'),
  route('/reports/breakdown', 'reports:read'),
  route('/work-orders', 'workorders:read'),
  route(`/work-orders/${UUID}`, 'workorders:read'),
  route('/spare-parts', 'inventory:read'),
];

export type DelegatedDecision =
  { allowed: true } | { allowed: false; reason: 'endpoint' | 'scope'; requiredScope?: McpScope };

/** Decides whether a delegated token with `scopes` may call `method path`. */
export function checkDelegatedAccess(
  method: string,
  path: string,
  scopes: readonly string[],
): DelegatedDecision {
  const match = DELEGATED_ROUTES.find(
    (entry) => entry.method === method && entry.pattern.test(path),
  );
  if (!match) {
    return { allowed: false, reason: 'endpoint' };
  }
  if (!scopes.includes(match.scope)) {
    return { allowed: false, reason: 'scope', requiredScope: match.scope };
  }
  return { allowed: true };
}
