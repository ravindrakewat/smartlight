/**
 * OAuth 2.1 authorization server for AI assistants (MCP, Phase 1, read-only),
 * built on oidc-provider and mounted at /api/oauth when OAUTH_ENABLED=true.
 *
 * - Authorization code + PKCE (S256) only; no implicit, password or client
 *   credentials grants.
 * - Tokens are issued for exactly one resource, the MCP server (RFC 8707), as
 *   ES256 JWTs with a 10-minute lifetime; refresh tokens rotate on every use.
 * - Signing keys and cookie keys come from the environment, so they survive restarts.
 * - The MCP server exchanges a user's token for a short delegated API token
 *   (RFC 8693, oauth.token-exchange.ts); the API never accepts MCP tokens.
 */
import { MCP_SCOPES, NodeEnvironment, TOKEN_EXCHANGE } from '@smart-light/shared';
import type {
  Configuration,
  errors as OidcErrorClasses,
  KoaContextWithOIDC,
  Provider,
} from 'oidc-provider';

type OidcErrors = typeof OidcErrorClasses;
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { logger } from '../../utils/logger';
import { PrismaOAuthAdapter } from './oauth.adapter';
import { isAllowedCorsOrigin, isAllowedRedirectUri, MCP_SERVER_CLIENT_ID } from './oauth.policy';
import { findOAuthAccount } from './oauth.accounts';
import { registerTokenExchange } from './oauth.token-exchange';

export const MCP_ACCESS_TOKEN_TTL_SECONDS = 600;
const isProduction = env.NODE_ENV === NodeEnvironment.Production;

export interface OAuthSettings {
  issuer: string;
  mcpResource: string;
  jwks: { keys: Record<string, unknown>[] };
  cookieKeys: string[];
  mcpClientSecret: string;
  grantTtlSeconds: number;
}

/** Reads the (already validated) OAUTH_* environment. */
export function oauthSettings(): OAuthSettings {
  if (
    !env.OAUTH_ISSUER ||
    !env.OAUTH_MCP_RESOURCE ||
    !env.OAUTH_JWKS ||
    !env.OAUTH_COOKIE_KEYS ||
    !env.OAUTH_MCP_CLIENT_SECRET
  ) {
    throw new Error('OAuth is not configured');
  }
  return {
    issuer: env.OAUTH_ISSUER.replace(/\/+$/, ''),
    mcpResource: env.OAUTH_MCP_RESOURCE,
    jwks: JSON.parse(env.OAUTH_JWKS) as { keys: Record<string, unknown>[] },
    cookieKeys: env.OAUTH_COOKIE_KEYS.split(',').filter(Boolean),
    mcpClientSecret: env.OAUTH_MCP_CLIENT_SECRET,
    grantTtlSeconds: env.OAUTH_GRANT_TTL_DAYS * 24 * 60 * 60,
  };
}

/** Rejects client metadata that would widen what a self-registered client can do. */
function validateClientMetadata(errors: OidcErrors, metadata: Record<string, unknown>): void {
  if (metadata.client_id === MCP_SERVER_CLIENT_ID) {
    return;
  }
  const redirectUris = Array.isArray(metadata.redirect_uris)
    ? (metadata.redirect_uris as unknown[])
    : [];
  if (
    redirectUris.length === 0 ||
    redirectUris.some((uri) => typeof uri !== 'string' || !isAllowedRedirectUri(uri, isProduction))
  ) {
    throw new errors.InvalidRedirectUri('redirect_uris must be an approved AI assistant callback');
  }
  const grantTypes = Array.isArray(metadata.grant_types)
    ? (metadata.grant_types as string[])
    : ['authorization_code'];
  if (grantTypes.some((type) => type !== 'authorization_code' && type !== 'refresh_token')) {
    throw new errors.InvalidClientMetadata('only authorization_code and refresh_token are allowed');
  }
  const responseTypes = Array.isArray(metadata.response_types)
    ? (metadata.response_types as string[])
    : ['code'];
  if (responseTypes.some((type) => type !== 'code')) {
    throw new errors.InvalidClientMetadata('only the code response type is allowed');
  }
}

export async function createOAuthProvider(settings: OAuthSettings): Promise<Provider> {
  const oidc = await import('oidc-provider');
  const { default: ProviderClass, errors } = oidc;

  const configuration: Configuration = {
    adapter: PrismaOAuthAdapter,
    clients: [
      {
        client_id: MCP_SERVER_CLIENT_ID,
        client_secret: settings.mcpClientSecret,
        client_name: 'Smart Light MCP server',
        grant_types: [TOKEN_EXCHANGE.grantType],
        response_types: [],
        redirect_uris: [],
        token_endpoint_auth_method: 'client_secret_basic',
      },
    ],
    clientDefaults: {
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      id_token_signed_response_alg: 'ES256',
    },
    jwks: settings.jwks as unknown as Configuration['jwks'],
    cookies: {
      keys: settings.cookieKeys,
      long: { httpOnly: true, sameSite: 'lax', signed: true },
      short: { httpOnly: true, sameSite: 'lax', signed: true },
    },
    findAccount: findOAuthAccount,
    scopes: [...MCP_SCOPES, 'offline_access'],
    claims: {},
    responseTypes: ['code'],
    pkce: { required: () => true },
    // Public clients (assistants, PKCE) and shared-secret clients only; no JWT
    // client authentication is offered, so none is advertised.
    clientAuthMethods: ['none', 'client_secret_basic', 'client_secret_post'],
    enabledJWA: {
      idTokenSigningAlgValues: ['ES256'],
      requestObjectSigningAlgValues: ['ES256'],
      clientAuthSigningAlgValues: ['ES256'],
    },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: true, initialAccessToken: false },
      registrationManagement: { enabled: false },
      revocation: { enabled: true },
      introspection: { enabled: false },
      userinfo: { enabled: false },
      rpInitiatedLogout: { enabled: false },
      clientCredentials: { enabled: false },
      // Not used by MCP clients; off so discovery advertises only what is offered.
      pushedAuthorizationRequests: { enabled: false },
      dPoP: { enabled: false },
      resourceIndicators: {
        enabled: true,
        defaultResource: () => settings.mcpResource,
        useGrantedResource: () => true,
        getResourceServerInfo: (_ctx, resourceIndicator) => {
          if (resourceIndicator !== settings.mcpResource) {
            throw new errors.InvalidTarget('unknown resource');
          }
          return {
            scope: MCP_SCOPES.join(' '),
            audience: settings.mcpResource,
            accessTokenTTL: MCP_ACCESS_TOKEN_TTL_SECONDS,
            accessTokenFormat: 'jwt',
            jwt: { sign: { alg: 'ES256' } },
          };
        },
      },
    },
    extraClientMetadata: {
      properties: ['sl_registration_policy'],
      validator: (_ctx, _key, _value, metadata) =>
        validateClientMetadata(errors, metadata as unknown as Record<string, unknown>),
    },
    clientBasedCORS: (_ctx, origin) => isAllowedCorsOrigin(origin, isProduction),
    interactions: {
      url: (_ctx, interaction) => `/api/oauth/interaction/${interaction.uid}`,
    },
    ttl: {
      AccessToken: MCP_ACCESS_TOKEN_TTL_SECONDS,
      AuthorizationCode: 60,
      Interaction: 600,
      Session: 600,
      Grant: settings.grantTtlSeconds,
      RefreshToken: settings.grantTtlSeconds,
      IdToken: 600,
    },
    rotateRefreshToken: true,
    // A refresh token whenever the client may refresh, even without `offline_access`.
    issueRefreshToken: (_ctx, client) => client.grantTypeAllowed('refresh_token'),
    // The API session bound to the grant travels in the token, so the token
    // exchange can check it on every call.
    extraTokenClaims: async (_ctx, token) => {
      if (token.kind !== 'AccessToken' || !token.grantId) {
        return undefined;
      }
      const session = await prisma.session.findUnique({
        where: { oauthGrantId: token.grantId },
        select: { id: true },
      });
      return session ? { sid: session.id } : undefined;
    },
    renderError: (ctx: KoaContextWithOIDC, out) => {
      ctx.type = 'html';
      const message = String(out.error_description ?? out.error ?? 'error')
        .replace(/[^\w .,:;()'-]/g, '')
        .slice(0, 200);
      ctx.body =
        '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign-in error</title>' +
        '</head><body><main><h1>The connection could not be completed</h1>' +
        `<p>${message}</p><p>Close this window and try connecting again.</p></main></body></html>`;
    },
  };

  const provider = new ProviderClass(settings.issuer, configuration);
  // Host and scheme come from OAUTH_ISSUER (oauth.module.ts sets the forwarded headers).
  provider.proxy = true;

  registerTokenExchange(provider, settings, errors);

  provider.use(async (ctx, next) => {
    if (ctx.path === '/auth') {
      // Authorization requests: GET with the answer in the query string only.
      const responseMode = ctx.query.response_mode;
      if (ctx.method !== 'GET' || (responseMode !== undefined && responseMode !== 'query')) {
        ctx.status = 400;
        ctx.type = 'json';
        ctx.body = {
          error: 'invalid_request',
          error_description: 'use GET with response_mode=query (the default)',
        };
        return;
      }
      // No scope requested: ask for all read scopes; consent shows what the role allows.
      if (!ctx.query.scope) {
        ctx.query = { ...ctx.query, scope: MCP_SCOPES.join(' ') };
      }
    }
    await next();
    // Discovery lists only the response mode accepted above.
    if (
      ctx.path === '/.well-known/openid-configuration' &&
      ctx.status === 200 &&
      ctx.body &&
      typeof ctx.body === 'object'
    ) {
      ctx.body = { ...(ctx.body as Record<string, unknown>), response_modes_supported: ['query'] };
    }
  });

  // Revoking a grant (token revocation, refresh-token reuse) ends its API session.
  provider.on('grant.revoked', (_ctx, grantId: string) => {
    void prisma.session
      .updateMany({
        where: { oauthGrantId: grantId, revokedAt: null },
        data: { revokedAt: new Date() },
      })
      .catch((error: unknown) =>
        logger.error('oauth: could not end the session of a revoked grant', {
          error: error instanceof Error ? error.message : 'unknown',
        }),
      );
  });
  // Error names only: descriptions can echo request input, never tokens or secrets.
  provider.on('server_error', (_ctx, error: Error) => {
    logger.error('oauth: server error', { error: error.message });
  });
  provider.on('grant.error', (_ctx, error: Error) => {
    logger.warn('oauth: token request refused', { error: error.name });
  });

  return provider;
}
