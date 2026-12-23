import { AUTH_COOKIES } from '@smart-light/shared';
import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { setAuth } from '../modules/auth/auth.context';
import { verifyAccessToken } from '../modules/auth/tokens';
import { AppError } from '../utils/app-error';
import { errors } from '../utils/errors';
import { checkDelegatedAccess } from './delegated-access';

function readAccessToken(req: Request): { token: string; fromHeader: boolean } | null {
  const header = req.get('authorization');
  if (header?.startsWith('Bearer ')) {
    const token = header.slice('Bearer '.length).trim();
    return token ? { token, fromHeader: true } : null;
  }
  const cookie: unknown = req.cookies?.[AUTH_COOKIES.accessToken];
  return typeof cookie === 'string' && cookie.length > 0
    ? { token: cookie, fromHeader: false }
    : null;
}

/**
 * Delegated (AI assistant) tokens: Bearer header only, and only on the read-only
 * endpoint allowlist with the matching scope.
 */
function assertDelegatedAccess(req: Request, scopes: string[], fromHeader: boolean): void {
  if (!fromHeader) {
    throw errors.unauthenticated('Invalid or expired access token');
  }
  const path = req.originalUrl.split('?')[0] ?? '';
  const decision = checkDelegatedAccess(req.method, path, scopes);
  if (decision.allowed) {
    return;
  }
  if (decision.reason === 'scope') {
    throw new AppError({
      statusCode: 403,
      code: 'INSUFFICIENT_SCOPE',
      message: `This connection was not granted the ${decision.requiredScope} permission`,
    });
  }
  throw new AppError({
    statusCode: 403,
    code: 'DELEGATED_ACCESS_DENIED',
    message: 'AI assistant connections cannot use this endpoint',
  });
}

/**
 * Requires a valid access token (Bearer header for mobile, httpOnly cookie for web).
 * The session is also checked on every request, so logout, password resets and
 * disabled accounts take effect immediately instead of when the token expires.
 */
export async function authenticate(req: Request, res: Response, next: NextFunction): Promise<void> {
  const presented = readAccessToken(req);
  if (!presented) {
    throw errors.unauthenticated();
  }
  const auth = await verifyAccessToken(presented.token);
  if (auth.delegation) {
    assertDelegatedAccess(req, auth.delegation.scopes, presented.fromHeader);
  }

  const session = await prisma.session.findUnique({
    where: { id: auth.sessionId },
    select: {
      userId: true,
      client: true,
      revokedAt: true,
      expiresAt: true,
      user: { select: { status: true, tenant: { select: { status: true } } } },
    },
  });
  if (
    !session ||
    session.userId !== auth.userId ||
    session.revokedAt ||
    session.expiresAt <= new Date() ||
    session.user.status !== 'ACTIVE' ||
    session.user.tenant?.status === 'SUSPENDED' ||
    // A delegated token must belong to an AI-assistant session, and only to one.
    (auth.delegation !== undefined) !== (session.client === 'mcp')
  ) {
    throw errors.unauthenticated('Session is no longer valid');
  }

  setAuth(res, auth);
  next();
}
