import { MCP_SCOPES } from '@smart-light/shared';
import type { NextFunction, Request, Response } from 'express';
import type { McpCaller, TokenVerifier } from './verify-token.js';

/**
 * Requires a valid MCP access token. On failure answers 401 with the RFC 9728
 * `resource_metadata` pointer so clients can discover the authorization server.
 */
export function requireMcpToken(verify: TokenVerifier, resourceMetadataUrl: string) {
  const challenge = (error: string, description: string) =>
    `Bearer error="${error}", error_description="${description}", ` +
    `resource_metadata="${resourceMetadataUrl}", scope="${MCP_SCOPES.join(' ')}"`;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const header = req.get('authorization') ?? '';
    const match = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/i.exec(header);
    if (!match?.[1]) {
      res
        .status(401)
        .set(
          'WWW-Authenticate',
          `Bearer resource_metadata="${resourceMetadataUrl}", scope="${MCP_SCOPES.join(' ')}"`,
        )
        .json({ error: 'invalid_token', error_description: 'Authorization required' });
      return;
    }
    let caller: McpCaller;
    try {
      caller = await verify(match[1]);
    } catch {
      res
        .status(401)
        .set(
          'WWW-Authenticate',
          challenge('invalid_token', 'The access token is invalid or expired'),
        )
        .json({
          error: 'invalid_token',
          error_description: 'The access token is invalid or expired',
        });
      return;
    }
    if (caller.scopes.length === 0) {
      res
        .status(403)
        .set('WWW-Authenticate', challenge('insufficient_scope', 'No read permission was granted'))
        .json({ error: 'insufficient_scope', error_description: 'No read permission was granted' });
      return;
    }
    res.locals.caller = caller;
    next();
  };
}

export function callerOf(res: Response): McpCaller {
  const caller = res.locals.caller as McpCaller | undefined;
  if (!caller) {
    throw new Error('requireMcpToken must run first');
  }
  return caller;
}

/** Fixed-window limit of requests per user (in memory; one instance). */
export function perUserRateLimit(limitPerMinute: number) {
  const windows = new Map<string, { start: number; count: number }>();
  return (_req: Request, res: Response, next: NextFunction): void => {
    const { userId } = callerOf(res);
    const now = Date.now();
    const current = windows.get(userId);
    if (!current || now - current.start >= 60_000) {
      windows.set(userId, { start: now, count: 1 });
      if (windows.size > 10_000) {
        for (const [key, value] of windows) {
          if (now - value.start >= 60_000) windows.delete(key);
        }
      }
      next();
      return;
    }
    current.count += 1;
    if (current.count > limitPerMinute) {
      res
        .status(429)
        .set('Retry-After', String(Math.ceil((current.start + 60_000 - now) / 1000)))
        .json({ error: 'rate_limited', error_description: 'Too many requests, try again shortly' });
      return;
    }
    next();
  };
}
