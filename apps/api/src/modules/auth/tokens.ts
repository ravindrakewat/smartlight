import { createHash, randomBytes } from 'node:crypto';
import { mcpScopeSchema, userRoleSchema } from '@smart-light/shared';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { env } from '../../config/env';
import { errors } from '../../utils/errors';
import type { AuthContext } from './auth.context';

const ISSUER = 'smart-light-api';
const AUDIENCE = 'smart-light';
const secretKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);

const claimsSchema = z.object({
  sub: z.uuid(),
  role: userRoleSchema,
  tid: z.uuid().nullable(),
  aid: z.uuid().nullable(),
  sid: z.uuid(),
  /** Delegated (AI assistant) tokens only: the granted read scopes, space-separated. */
  scope: z.string().optional(),
  /** Delegated tokens only (RFC 8693 `act`): the client acting for the user. */
  act: z.object({ sub: z.string().min(1) }).optional(),
});

/** Short-lived (default 15 min) signed access token. */
export function signAccessToken(auth: AuthContext): Promise<string> {
  return new SignJWT({
    role: auth.role,
    tid: auth.tenantId,
    aid: auth.agencyId,
    sid: auth.sessionId,
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(auth.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${env.ACCESS_TOKEN_TTL_SECONDS}s`)
    .sign(secretKey);
}

/**
 * Delegated access token issued by the OAuth token exchange to the MCP server.
 * Same format as a normal access token plus `scope` and `act`; the API accepts it
 * only on the read-only endpoint allowlist (middlewares/delegated-access.ts).
 */
export function signDelegatedAccessToken(
  auth: AuthContext,
  delegation: { scopes: readonly string[]; actor: string; expiresAt: number },
): Promise<string> {
  return new SignJWT({
    role: auth.role,
    tid: auth.tenantId,
    aid: auth.agencyId,
    sid: auth.sessionId,
    scope: delegation.scopes.join(' '),
    act: { sub: delegation.actor },
  })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(auth.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(delegation.expiresAt)
    .sign(secretKey);
}

export async function verifyAccessToken(token: string): Promise<AuthContext> {
  try {
    const { payload } = await jwtVerify(token, secretKey, {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    const claims = claimsSchema.parse(payload);
    if ((claims.act === undefined) !== (claims.scope === undefined)) {
      throw new Error('Delegated tokens carry both act and scope');
    }
    return {
      userId: claims.sub,
      role: claims.role,
      tenantId: claims.tid,
      agencyId: claims.aid,
      sessionId: claims.sid,
      ...(claims.act
        ? {
            delegation: {
              actor: claims.act.sub,
              scopes: (claims.scope ?? '')
                .split(' ')
                .filter((item) => mcpScopeSchema.safeParse(item).success),
            },
          }
        : {}),
    };
  } catch {
    throw errors.unauthenticated('Invalid or expired access token');
  }
}

/** Opaque 256-bit refresh token; only its SHA-256 hash is stored. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
