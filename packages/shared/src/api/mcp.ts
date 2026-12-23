import { z } from 'zod';
import { mfaVerifyRequestSchema, userRoleSchema } from './auth';

/**
 * Contracts shared by the API's OAuth authorization server and the MCP server
 * (`apps/mcp`). Phase 1 is read-only: no write scope exists anywhere.
 */

/**
 * A controller reading older than this is not live, even when the controller's
 * `online` flag is still true (the flag only drops when the broker session ends).
 * Every screen and the MCP tools age readings with this one threshold.
 */
export const DEVICE_STALE_MS = 15 * 60_000;

/** Read-only OAuth scopes a delegated (AI assistant) token can carry. */
export const MCP_SCOPES = [
  'lighting:read',
  'alerts:read',
  'reports:read',
  'workorders:read',
  'inventory:read',
] as const;

export const mcpScopeSchema = z.enum(MCP_SCOPES);
export type McpScope = z.infer<typeof mcpScopeSchema>;

/** Plain-language description of each scope, shown on the consent screen. */
export const MCP_SCOPE_DESCRIPTIONS: Record<McpScope, string> = {
  'lighting:read': 'View the city overview, zones, poles, live readings, devices and schedules',
  'alerts:read': 'View alerts raised by the lights',
  'reports:read': 'View energy and fault reports',
  'workorders:read': 'View repair jobs (work orders)',
  'inventory:read': 'View spare-part stock',
};

/** Staff roles allowed to connect an AI assistant in Phase 1. TECHNICIAN is excluded. */
export const MCP_ALLOWED_ROLES = [
  'SUPER_ADMIN',
  'MUNICIPAL_ADMIN',
  'SUPERVISOR',
  'OPERATOR',
  'AGENCY_MANAGER',
] as const;

export type McpRole = (typeof MCP_ALLOWED_ROLES)[number];

/**
 * Scopes each role may grant to an assistant. Mirrors the API's own route guards
 * (`apps/api/src/lib/roles.ts`): an assistant can never be offered more than the
 * person could open in the Control Centre. AGENCY_MANAGER cannot open reports.
 */
export const MCP_ROLE_SCOPES: Record<McpRole, readonly McpScope[]> = {
  SUPER_ADMIN: MCP_SCOPES,
  MUNICIPAL_ADMIN: MCP_SCOPES,
  SUPERVISOR: MCP_SCOPES,
  OPERATOR: MCP_SCOPES,
  AGENCY_MANAGER: ['lighting:read', 'alerts:read', 'workorders:read', 'inventory:read'],
};

/**
 * Parts of a granted scope that the role still cannot read (the API refuses them).
 * Shown on the consent screen so the person sees exactly what the assistant gets.
 */
export const mcpRoleLimitSchema = z.enum(['controllerList']);
export type McpRoleLimit = z.infer<typeof mcpRoleLimitSchema>;

export const MCP_ROLE_LIMITS: Record<McpRole, readonly McpRoleLimit[]> = {
  SUPER_ADMIN: [],
  MUNICIPAL_ADMIN: [],
  SUPERVISOR: [],
  OPERATOR: [],
  AGENCY_MANAGER: ['controllerList'],
};

/** Scopes the role may grant; empty for roles that cannot connect an assistant. */
export function mcpScopesForRole(role: string): McpScope[] {
  return role in MCP_ROLE_SCOPES ? [...MCP_ROLE_SCOPES[role as McpRole]] : [];
}

/** Parts of the granted scopes the role still cannot read. */
export function mcpRoleLimits(role: string): McpRoleLimit[] {
  return role in MCP_ROLE_LIMITS ? [...MCP_ROLE_LIMITS[role as McpRole]] : [];
}

/** RFC 8693 identifiers used for the MCP server → API token exchange. */
export const TOKEN_EXCHANGE = {
  grantType: 'urn:ietf:params:oauth:grant-type:token-exchange',
  accessTokenType: 'urn:ietf:params:oauth:token-type:access_token',
  /** `audience` value naming this platform's REST API. */
  apiAudience: 'smart-light-api',
} as const;

/** Splits a space-separated scope string into the known MCP scopes only. */
export function parseMcpScopes(scope: string | undefined | null): McpScope[] {
  if (!scope) return [];
  const known = new Set<string>(MCP_SCOPES);
  return [...new Set(scope.split(' ').filter((item) => known.has(item)))] as McpScope[];
}

/** Freshness of a controller's data, separate from its connection flag. */
export const deviceFreshnessSchema = z.enum(['fresh', 'stale', 'offline', 'unknown']);
export type DeviceFreshness = z.infer<typeof deviceFreshnessSchema>;

/**
 * - `unknown`: no controller, or it never reported.
 * - `offline`: the controller's connection flag is false.
 * - `stale`: connected flag is true but the last report is older than DEVICE_STALE_MS.
 * - `fresh`: connected and reported within DEVICE_STALE_MS.
 */
export function deviceFreshness(
  online: boolean | null | undefined,
  lastSeenAt: string | null | undefined,
  nowMs: number,
): DeviceFreshness {
  if (online === null || online === undefined || !lastSeenAt) {
    return online === false ? 'offline' : 'unknown';
  }
  if (!online) return 'offline';
  const at = Date.parse(lastSeenAt);
  if (Number.isNaN(at)) return 'unknown';
  return nowMs - at > DEVICE_STALE_MS ? 'stale' : 'fresh';
}

// ─── AI-assistant sign-in and consent screen (console /oauth/[uid]) ─────────────

export const oauthLoginRequestSchema = z
  .object({
    email: z
      .email()
      .max(254)
      .transform((value) => value.trim().toLowerCase()),
    password: z.string().min(1).max(200),
  })
  .meta({ id: 'OAuthLoginRequest' });

export const oauthMfaRequestSchema = mfaVerifyRequestSchema;

export const oauthInteractionSchema = z
  .object({
    /** `login` until the user is verified, then `consent`. */
    step: z.enum(['login', 'consent']),
    client: z.object({
      /** Name the assistant registered itself with: unverified, show as such. */
      name: z.string().nullable(),
      /** Host the user is sent back to after approving. */
      redirectHost: z.string(),
    }),
    /** Permissions this person can actually grant (requested ∩ their role). */
    scopes: z.array(z.object({ scope: mcpScopeSchema, description: z.string() })),
    /** Requested permissions the person's role does not have: not granted. */
    withheldScopes: z.array(mcpScopeSchema),
    /** Parts of the granted permissions the role still cannot read. */
    roleLimits: z.array(mcpRoleLimitSchema),
    signedInAs: z
      .object({
        name: z.string(),
        email: z.string(),
        role: userRoleSchema,
        tenantName: z.string().nullable(),
      })
      .nullable(),
  })
  .meta({ id: 'OAuthInteraction' });

export type OAuthInteraction = z.infer<typeof oauthInteractionSchema>;

export const oauthStepResponseSchema = z
  .discriminatedUnion('step', [
    z.object({ step: z.literal('mfa'), challengeToken: z.string() }),
    z.object({ step: z.literal('consent'), interaction: oauthInteractionSchema }),
    z.object({ step: z.literal('redirect'), redirectTo: z.url() }),
  ])
  .meta({ id: 'OAuthStepResponse' });

export type OAuthStepResponse = z.infer<typeof oauthStepResponseSchema>;

// ─── Connected AI assistants (Settings → AI assistant connections) ──────────────

export const mcpConnectionSchema = z
  .object({
    /** The API session that stands for the connection. */
    id: z.uuid(),
    /** Name the assistant registered itself with: unverified, show as such. */
    clientName: z.string().nullable(),
    /** Read permissions approved for this connection. */
    scopes: z.array(mcpScopeSchema),
    createdAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
  })
  .meta({ id: 'McpConnection' });

export type McpConnection = z.infer<typeof mcpConnectionSchema>;
