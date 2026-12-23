/**
 * RFC 8693 token exchange: the MCP server trades a user's MCP access token for a
 * short-lived delegated API token. Only the MCP server's confidential client may
 * call it. The result can never carry more than the subject token: same user,
 * same session, scopes narrowed (never widened), lifetime capped by the subject
 * token, and the API still applies role, tenant and endpoint-allowlist checks.
 */
import {
  mcpScopesForRole,
  parseMcpScopes,
  TOKEN_EXCHANGE,
  type McpScope,
} from '@smart-light/shared';
import { createLocalJWKSet, jwtVerify, type JWK } from 'jose';
import type { errors as OidcErrorClasses, KoaContextWithOIDC, Provider } from 'oidc-provider';
import { z } from 'zod';
import { prisma } from '../../lib/prisma';
import { signDelegatedAccessToken } from '../auth/tokens';
import { isMcpRole } from './oauth.accounts';
import { MCP_SERVER_CLIENT_ID } from './oauth.policy';
import type { OAuthSettings } from './oauth.provider';

export const DELEGATED_TOKEN_TTL_SECONDS = 300;

const subjectClaimsSchema = z.object({
  sub: z.uuid(),
  sid: z.uuid(),
  client_id: z.string().min(1),
  scope: z.string().optional(),
  exp: z.number().int(),
});

type OidcErrors = typeof OidcErrorClasses;

export function registerTokenExchange(
  provider: Provider,
  settings: OAuthSettings,
  errors: OidcErrors,
): void {
  const publicKeys = createLocalJWKSet({
    keys: settings.jwks.keys.map((key) => {
      const { d: _private, ...rest } = key;
      return rest as JWK;
    }),
  });

  async function handler(ctx: KoaContextWithOIDC): Promise<void> {
    const client = ctx.oidc.client;
    if (!client || client.clientId !== MCP_SERVER_CLIENT_ID) {
      throw new errors.UnauthorizedClient('token exchange is reserved for the MCP server');
    }
    const params = ctx.oidc.params as Record<string, string | undefined>;
    if (params.subject_token_type !== TOKEN_EXCHANGE.accessTokenType) {
      throw new errors.InvalidRequest('subject_token_type must be an access token');
    }
    if (
      params.requested_token_type !== undefined &&
      params.requested_token_type !== TOKEN_EXCHANGE.accessTokenType
    ) {
      throw new errors.InvalidRequest('only access tokens can be requested');
    }
    if (params.audience !== TOKEN_EXCHANGE.apiAudience) {
      throw new errors.InvalidTarget('audience must be the Smart Light API');
    }
    if (!params.subject_token) {
      throw new errors.InvalidRequest('subject_token is required');
    }

    let claims: z.infer<typeof subjectClaimsSchema>;
    try {
      const { payload } = await jwtVerify(params.subject_token, publicKeys, {
        issuer: settings.issuer,
        audience: settings.mcpResource,
        algorithms: ['ES256'],
        typ: 'at+jwt',
      });
      claims = subjectClaimsSchema.parse(payload);
    } catch {
      throw new errors.InvalidGrant('subject token is invalid or expired');
    }

    const session = await prisma.session.findUnique({
      where: { id: claims.sid },
      select: {
        userId: true,
        client: true,
        oauthGrantId: true,
        revokedAt: true,
        expiresAt: true,
        user: {
          select: {
            id: true,
            role: true,
            status: true,
            tenantId: true,
            agencyId: true,
            tenant: { select: { status: true } },
          },
        },
      },
    });
    if (
      !session ||
      session.client !== 'mcp' ||
      !session.oauthGrantId ||
      session.userId !== claims.sub ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== 'ACTIVE' ||
      session.user.tenant?.status === 'SUSPENDED' ||
      !isMcpRole(session.user.role)
    ) {
      throw new errors.InvalidGrant('the connection is no longer valid');
    }
    // The adapter also re-checks the session; a destroyed or revoked grant is gone.
    const grant = await provider.Grant.find(session.oauthGrantId);
    if (!grant || grant.accountId !== claims.sub || grant.clientId !== claims.client_id) {
      throw new errors.InvalidGrant('the connection is no longer valid');
    }

    const subjectScopes = parseMcpScopes(claims.scope);
    const grantedScopes = new Set(parseMcpScopes(grant.getResourceScope(settings.mcpResource)));
    // The person's current role also caps the result (a role change after consent).
    const roleScopes = new Set(mcpScopesForRole(session.user.role));
    let scopes: McpScope[] = subjectScopes.filter(
      (scope) => grantedScopes.has(scope) && roleScopes.has(scope),
    );
    if (params.scope !== undefined) {
      const requested = params.scope.split(' ').filter(Boolean);
      if (requested.some((scope) => !scopes.includes(scope as McpScope))) {
        throw new errors.InvalidScope('requested scope exceeds the subject token', params.scope);
      }
      scopes = requested as McpScope[];
    }
    if (scopes.length === 0) {
      throw new errors.InvalidScope('no scope left to delegate', '');
    }

    const now = Math.floor(Date.now() / 1000);
    const expiresAt = Math.min(now + DELEGATED_TOKEN_TTL_SECONDS, claims.exp);
    if (expiresAt <= now) {
      throw new errors.InvalidGrant('subject token is invalid or expired');
    }
    const accessToken = await signDelegatedAccessToken(
      {
        userId: session.user.id,
        role: session.user.role,
        tenantId: session.user.tenantId,
        agencyId: session.user.agencyId,
        sessionId: claims.sid,
      },
      { scopes, actor: MCP_SERVER_CLIENT_ID, expiresAt },
    );

    ctx.body = {
      access_token: accessToken,
      issued_token_type: TOKEN_EXCHANGE.accessTokenType,
      token_type: 'Bearer',
      expires_in: expiresAt - now,
      scope: scopes.join(' '),
    };
  }

  provider.registerGrantType(TOKEN_EXCHANGE.grantType, handler, [
    'subject_token',
    'subject_token_type',
    'requested_token_type',
    'audience',
    'scope',
  ]);
}
