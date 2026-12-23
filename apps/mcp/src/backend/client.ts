import { paginationMetaSchema } from '@smart-light/shared';
import { z } from 'zod';
import type { McpCaller } from '../auth/verify-token.js';
import { ToolFailure } from './errors.js';
import type { TokenExchanger } from './token-exchange.js';

export interface ApiClientOptions {
  baseUrl: string;
  timeoutMs: number;
  exchanger: TokenExchanger;
  fetchImpl?: typeof fetch;
}

/** Upper bound for one call including the single cold-start retry. */
const TOTAL_BUDGET_MS = 30_000;
const RETRYABLE_STATUS = new Set([502, 503, 504]);

type Query = Record<string, string | number | boolean | undefined>;

const errorEnvelopeSchema = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string(), message: z.string() }),
});

export interface ApiPage<T> {
  items: T[];
  pagination: z.infer<typeof paginationMetaSchema>;
}

function toQueryString(query: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

function mapApiError(status: number, body: unknown): ToolFailure {
  const parsed = errorEnvelopeSchema.safeParse(body);
  const code = parsed.success ? parsed.data.error.code : '';
  const message = parsed.success ? parsed.data.error.message : '';
  if (status === 400 && code === 'TENANT_REQUIRED') {
    return new ToolFailure(
      'TENANT_REQUIRED',
      'This is a platform (super admin) account: pass the tenantId of the municipality to read.',
      400,
    );
  }
  if (status === 400) {
    return new ToolFailure('INVALID_INPUT', message || 'The request was not valid.', 400);
  }
  if (status === 401) {
    return new ToolFailure(
      'CONNECTION_REVOKED',
      'This connection is no longer valid (signed out, revoked, account disabled or municipality suspended). Reconnect the assistant.',
      401,
    );
  }
  if (status === 403) {
    return new ToolFailure(
      'FORBIDDEN',
      message || 'Your account or this connection is not allowed to read this.',
      403,
    );
  }
  if (status === 404) {
    return new ToolFailure('NOT_FOUND', message || 'Not found.', 404);
  }
  if (status === 429) {
    return new ToolFailure('RATE_LIMITED', 'The API is busy; try again in a minute.', 429);
  }
  return new ToolFailure(
    'API_UNAVAILABLE',
    'The Smart Light API is not available right now.',
    status,
  );
}

/**
 * Read-only HTTP client for the Smart Light REST API. Every call is a GET with
 * the caller's delegated token, a timeout, and one retry when the API is waking
 * up (network error, timeout or 502/503/504). Responses are parsed with the
 * shared contract schemas; unknown fields are dropped, mismatches are errors.
 */
export function createApiClient(options: ApiClientOptions) {
  const fetchImpl = options.fetchImpl ?? fetch;

  async function send(path: string, token: string | null, startedAt: number): Promise<Response> {
    const remaining = TOTAL_BUDGET_MS - (Date.now() - startedAt);
    const timeout = Math.max(100, Math.min(options.timeoutMs, remaining));
    return fetchImpl(`${options.baseUrl}${path}`, {
      method: 'GET',
      headers: {
        accept: 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      signal: AbortSignal.timeout(timeout),
    });
  }

  async function sendWithRetry(path: string, token: string | null): Promise<Response> {
    const startedAt = Date.now();
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await send(path, token, startedAt);
        const canRetry = attempt === 1 && Date.now() - startedAt < TOTAL_BUDGET_MS;
        if (RETRYABLE_STATUS.has(response.status) && canRetry) {
          continue;
        }
        return response;
      } catch (error) {
        const canRetry = attempt === 1 && Date.now() - startedAt < TOTAL_BUDGET_MS - 100;
        if (canRetry) continue;
        if (error instanceof Error && error.name === 'TimeoutError') {
          throw new ToolFailure('API_TIMEOUT', 'The Smart Light API did not answer in time.');
        }
        throw new ToolFailure('API_UNAVAILABLE', 'The Smart Light API could not be reached.');
      }
    }
  }

  /** GET with the caller's delegated token; a 401 re-exchanges once, then fails. */
  async function getRaw(path: string, caller: McpCaller | null): Promise<unknown> {
    let response: Response;
    if (caller) {
      response = await sendWithRetry(path, await options.exchanger.exchange(caller.token));
      if (response.status === 401) {
        options.exchanger.invalidate(caller.token);
        response = await sendWithRetry(path, await options.exchanger.exchange(caller.token));
      }
    } else {
      response = await sendWithRetry(path, null);
    }
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401 && caller) options.exchanger.invalidate(caller.token);
      throw mapApiError(response.status, body);
    }
    return body;
  }

  function parseEnvelope<T>(body: unknown, schema: z.ZodType<T>, path: string): T {
    const envelope = z.object({ success: z.literal(true), data: schema }).safeParse(body);
    if (!envelope.success) {
      throw new ToolFailure(
        'UNEXPECTED_RESPONSE',
        `The API answer for ${path.split('?')[0]} did not match its published contract.`,
      );
    }
    return envelope.data.data;
  }

  return {
    async get<T>(path: string, query: Query, schema: z.ZodType<T>, caller: McpCaller): Promise<T> {
      const fullPath = `${path}${toQueryString(query)}`;
      return parseEnvelope(await getRaw(fullPath, caller), schema, fullPath);
    },

    async getPage<T>(
      path: string,
      query: Query,
      itemSchema: z.ZodType<T>,
      caller: McpCaller,
    ): Promise<ApiPage<T>> {
      const fullPath = `${path}${toQueryString(query)}`;
      const body = await getRaw(fullPath, caller);
      const items = parseEnvelope(body, z.array(itemSchema), fullPath);
      const meta = z
        .object({ meta: z.object({ pagination: paginationMetaSchema }) })
        .safeParse(body);
      if (!meta.success) {
        throw new ToolFailure('UNEXPECTED_RESPONSE', 'The API answer had no pagination details.');
      }
      return { items, pagination: meta.data.meta.pagination };
    },

    /**
     * Unauthenticated health probes; the status code is part of the answer
     * (readiness answers 503 with a body when the database is down).
     */
    async health<T>(
      path: string,
      schema: z.ZodType<T>,
    ): Promise<{ status: number; data: T | null }> {
      const response = await sendWithRetry(path, null);
      const body: unknown = await response.json().catch(() => null);
      const parsed = z.object({ data: schema }).safeParse(body);
      return { status: response.status, data: parsed.success ? parsed.data.data : null };
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
