import { createHash } from 'node:crypto';
import { TOKEN_EXCHANGE } from '@smart-light/shared';
import { z } from 'zod';
import { ToolFailure } from './errors.js';

const exchangeResponseSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string(),
  expires_in: z.number().int().positive(),
  scope: z.string().optional(),
});

export interface TokenExchangeOptions {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}

/** Seconds before expiry when a cached API token is no longer handed out. */
const EXPIRY_MARGIN_SECONDS = 30;
const MAX_CACHE_ENTRIES = 5_000;

/**
 * RFC 8693 token exchange against the authorization server: one user's MCP token
 * becomes a short-lived delegated API token. Results are cached by a hash of the
 * subject token (never the token itself) until shortly before they expire.
 *
 * Caching does not delay revocation: the API checks the session, user and
 * municipality on every request, so a revoked connection fails at once and the
 * cached entry is dropped (`invalidate`).
 */
export function createTokenExchanger(options: TokenExchangeOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const cache = new Map<string, { token: string; expiresAt: number }>();
  const basic = Buffer.from(
    `${encodeURIComponent(options.clientId)}:${encodeURIComponent(options.clientSecret)}`,
  ).toString('base64');

  const keyOf = (subjectToken: string) => createHash('sha256').update(subjectToken).digest('hex');

  function prune(now: number) {
    for (const [key, entry] of cache) {
      if (entry.expiresAt - EXPIRY_MARGIN_SECONDS <= now) cache.delete(key);
    }
  }

  async function exchange(subjectToken: string): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const key = keyOf(subjectToken);
    const cached = cache.get(key);
    if (cached && cached.expiresAt - EXPIRY_MARGIN_SECONDS > now) {
      return cached.token;
    }

    let response: Response;
    try {
      response = await fetchImpl(options.tokenUrl, {
        method: 'POST',
        headers: {
          authorization: `Basic ${basic}`,
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: new URLSearchParams({
          grant_type: TOKEN_EXCHANGE.grantType,
          subject_token: subjectToken,
          subject_token_type: TOKEN_EXCHANGE.accessTokenType,
          requested_token_type: TOKEN_EXCHANGE.accessTokenType,
          audience: TOKEN_EXCHANGE.apiAudience,
        }),
        signal: AbortSignal.timeout(options.timeoutMs),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new ToolFailure('API_TIMEOUT', 'The authorization server did not answer in time.');
      }
      throw new ToolFailure('API_UNAVAILABLE', 'The authorization server could not be reached.');
    }

    const body: unknown = await response.json().catch(() => null);
    if (response.status === 400 || response.status === 401) {
      const code = (body as { error?: string } | null)?.error;
      if (code === 'invalid_grant') {
        throw new ToolFailure(
          'CONNECTION_REVOKED',
          'This connection is no longer valid (signed out, revoked, account disabled or municipality suspended). Reconnect the assistant.',
          401,
        );
      }
      throw new ToolFailure('API_UNAVAILABLE', 'The authorization server refused the request.');
    }
    if (!response.ok) {
      throw new ToolFailure('API_UNAVAILABLE', 'The authorization server is not available.');
    }
    const parsed = exchangeResponseSchema.safeParse(body);
    if (!parsed.success) {
      throw new ToolFailure(
        'UNEXPECTED_RESPONSE',
        'Unexpected answer from the authorization server.',
      );
    }
    const entry = { token: parsed.data.access_token, expiresAt: now + parsed.data.expires_in };
    if (cache.size >= MAX_CACHE_ENTRIES) prune(now);
    if (cache.size < MAX_CACHE_ENTRIES) cache.set(key, entry);
    return entry.token;
  }

  return {
    exchange,
    /** Drops the cached API token for this subject token (after a 401 from the API). */
    invalidate(subjectToken: string): void {
      cache.delete(keyOf(subjectToken));
    },
    size: () => cache.size,
  };
}

export type TokenExchanger = ReturnType<typeof createTokenExchanger>;
