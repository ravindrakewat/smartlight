import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createLocalJWKSet, exportJWK, SignJWT, type JWK } from 'jose';
import request from 'supertest';
import { createApiClient } from '../src/backend/client.js';
import { createTokenExchanger } from '../src/backend/token-exchange.js';
import { createApp } from '../src/app.js';
import { createTokenVerifier } from '../src/auth/verify-token.js';
import { parseMcpEnv } from '../src/config/env.js';

export const env = parseMcpEnv();
export const NOW = Date.parse('2026-12-24T10:00:00.000Z');
export const USER_ID = randomUUID();
export const SESSION_ID = randomUUID();
export const ALL_SCOPES = 'lighting:read alerts:read reports:read workorders:read inventory:read';

const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const kid = randomUUID();
const publicJwk: JWK = { ...(await exportJWK(publicKey)), kid, alg: 'ES256' };
const keySet = createLocalJWKSet({ keys: [publicJwk] });

export async function mcpToken(
  overrides: {
    scope?: string;
    aud?: string;
    iss?: string;
    exp?: number;
    typ?: string;
    alg?: 'ES256';
  } = {},
) {
  return new SignJWT({
    scope: overrides.scope ?? ALL_SCOPES,
    client_id: 'client-1',
    sid: SESSION_ID,
  })
    .setProtectedHeader({ alg: 'ES256', typ: overrides.typ ?? 'at+jwt', kid })
    .setSubject(USER_ID)
    .setIssuer(overrides.iss ?? env.OAUTH_ISSUER)
    .setAudience(overrides.aud ?? env.MCP_PUBLIC_URL)
    .setIssuedAt()
    .setExpirationTime(overrides.exp ?? Math.floor(Date.now() / 1000) + 600)
    .sign(privateKey);
}

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
export const ok = (data: unknown, pagination?: unknown) =>
  json(200, { success: true, data, meta: { timestamp: new Date(NOW).toISOString(), pagination } });
export const apiError = (status: number, code: string, message: string) =>
  json(status, {
    success: false,
    error: { code, message },
    meta: { timestamp: new Date(NOW).toISOString() },
  });

/** Builds the app with a fake authorization server and a fake API. */
export function buildApp(apiHandler: Handler, options: { exchangeStatus?: number } = {}) {
  const calls = {
    exchange: 0,
    api: [] as string[],
    apiAuth: [] as (string | null)[],
    apiMethods: [] as string[],
  };
  let tokenCounter = 0;
  const fetchImpl: typeof fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.href === env.tokenUrl) {
      calls.exchange += 1;
      if (options.exchangeStatus) {
        return json(options.exchangeStatus, { error: 'invalid_grant' });
      }
      tokenCounter += 1;
      return json(200, {
        access_token: `delegated-${tokenCounter}`,
        token_type: 'Bearer',
        expires_in: 300,
        issued_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      });
    }
    calls.api.push(`${url.pathname}${url.search}`);
    calls.apiMethods.push((init.method ?? 'GET').toUpperCase());
    calls.apiAuth.push(new Headers(init.headers).get('authorization'));
    return apiHandler(url, init);
  };
  const exchanger = createTokenExchanger({
    tokenUrl: env.tokenUrl,
    clientId: env.MCP_CLIENT_ID,
    clientSecret: env.MCP_CLIENT_SECRET,
    timeoutMs: env.API_TIMEOUT_MS,
    fetchImpl,
  });
  const api = createApiClient({
    baseUrl: env.API_BASE_URL,
    timeoutMs: env.API_TIMEOUT_MS,
    exchanger,
    fetchImpl,
  });
  const verify = createTokenVerifier({
    issuer: env.OAUTH_ISSUER,
    audience: env.MCP_PUBLIC_URL,
    jwksUrl: env.jwksUrl,
    keySet,
  });
  const app = createApp(env, { verify, api, now: () => NOW });
  return { app, calls, exchanger };
}

let rpcId = 0;
export async function rpc(
  app: ReturnType<typeof buildApp>['app'],
  token: string,
  method: string,
  params: unknown = {},
) {
  return request(app)
    .post('/mcp')
    .set('Authorization', `Bearer ${token}`)
    .set('Accept', 'application/json, text/event-stream')
    .set('Content-Type', 'application/json')
    .set('MCP-Protocol-Version', '2025-06-18')
    .send({ jsonrpc: '2.0', id: ++rpcId, method, params });
}

export async function callTool(
  app: ReturnType<typeof buildApp>['app'],
  token: string,
  name: string,
  args: Record<string, unknown> = {},
) {
  const response = await rpc(app, token, 'tools/call', { name, arguments: args });
  return response.body.result as {
    isError?: boolean;
    content: { type: string; text: string }[];
    structuredContent?: {
      data: unknown;
      notes: string[];
      untrustedTextFields: string[];
      retrievedAt: string;
    };
  };
}
