import { parseMcpScopes, type McpScope } from '@smart-light/shared';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { z } from 'zod';

/** The verified caller of one MCP request. Never logged or returned to the model. */
export interface McpCaller {
  /** The MCP access token itself, only for the token exchange. */
  token: string;
  userId: string;
  sessionId: string;
  clientId: string;
  scopes: McpScope[];
  expiresAt: number;
}

const claimsSchema = z.object({
  sub: z.uuid(),
  sid: z.uuid(),
  client_id: z.string().min(1),
  scope: z.string().optional(),
  exp: z.number().int(),
});

export interface TokenVerifierOptions {
  issuer: string;
  audience: string;
  jwksUrl: string;
  /** Tests inject a local key set. */
  keySet?: JWTVerifyGetKey;
}

/**
 * Verifies an MCP access token locally: ES256 signature against the authorization
 * server's published keys, exact issuer, this server as audience (RFC 8707), and
 * the `at+jwt` type. Tokens for any other audience are refused.
 */
export function createTokenVerifier(options: TokenVerifierOptions) {
  const keySet =
    options.keySet ??
    createRemoteJWKSet(new URL(options.jwksUrl), {
      cooldownDuration: 30_000,
      cacheMaxAge: 10 * 60_000,
      timeoutDuration: 5_000,
    });

  return async function verify(token: string): Promise<McpCaller> {
    const { payload } = await jwtVerify(token, keySet, {
      issuer: options.issuer,
      audience: options.audience,
      algorithms: ['ES256'],
      typ: 'at+jwt',
    });
    const claims = claimsSchema.parse(payload);
    return {
      token,
      userId: claims.sub,
      sessionId: claims.sid,
      clientId: claims.client_id,
      scopes: parseMcpScopes(claims.scope),
      expiresAt: claims.exp,
    };
  };
}

export type TokenVerifier = ReturnType<typeof createTokenVerifier>;
