import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { MCP_SCOPES } from '@smart-light/shared';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createApiClient, type ApiClient } from './backend/client.js';
import { createTokenExchanger } from './backend/token-exchange.js';
import { callerOf, perUserRateLimit, requireMcpToken } from './auth/bearer.js';
import { createTokenVerifier, type TokenVerifier } from './auth/verify-token.js';
import type { McpEnv } from './config/env.js';
import { logger } from './logger.js';
import { createMcpServer, SERVER_INFO } from './tools/index.js';

export interface AppDependencies {
  verify?: TokenVerifier;
  api?: ApiClient;
  now?: () => number;
}

function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  });
  next();
}

/** CORS only for configured browser origins (local tools); assistants call server-to-server. */
function cors(allowed: readonly string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const origin = req.get('origin');
    if (origin && allowed.includes(origin)) {
      res.set({
        'Access-Control-Allow-Origin': origin,
        Vary: 'Origin',
        'Access-Control-Allow-Headers':
          'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Expose-Headers': 'www-authenticate, mcp-session-id, mcp-protocol-version',
      });
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    } else if (origin && req.method !== 'GET') {
      // Browsers on other sites may not drive this server (DNS rebinding / CSRF defence).
      res.status(403).json({ error: 'origin_not_allowed' });
      return;
    }
    next();
  };
}

export function createApp(env: McpEnv, deps: AppDependencies = {}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  const verify =
    deps.verify ??
    createTokenVerifier({
      issuer: env.OAUTH_ISSUER,
      audience: env.MCP_PUBLIC_URL,
      jwksUrl: env.jwksUrl,
    });
  const api =
    deps.api ??
    createApiClient({
      baseUrl: env.API_BASE_URL,
      timeoutMs: env.API_TIMEOUT_MS,
      exchanger: createTokenExchanger({
        tokenUrl: env.tokenUrl,
        clientId: env.MCP_CLIENT_ID,
        clientSecret: env.MCP_CLIENT_SECRET,
        timeoutMs: env.API_TIMEOUT_MS,
      }),
    });
  const now = deps.now ?? Date.now;
  const mcpPath = new URL(env.MCP_PUBLIC_URL).pathname;

  app.use(securityHeaders);
  app.use(cors(env.MCP_ALLOWED_ORIGINS));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: SERVER_INFO.name, version: SERVER_INFO.version });
  });

  // RFC 9728 protected resource metadata (path-inserted form, plus the root form).
  const protectedResource = {
    resource: env.MCP_PUBLIC_URL,
    authorization_servers: [env.OAUTH_ISSUER],
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'Smart Street Light (read-only)',
  };
  const metadataPath = new URL(env.resourceMetadataUrl).pathname;
  app.get([metadataPath, '/.well-known/oauth-protected-resource'], (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json(protectedResource);
  });

  app.post(
    mcpPath,
    requireMcpToken(verify, env.resourceMetadataUrl),
    perUserRateLimit(env.RATE_LIMIT_PER_MINUTE),
    express.json({ limit: '256kb' }),
    async (req: Request, res: Response) => {
      const caller = callerOf(res);
      const server = createMcpServer({
        api,
        caller,
        historyStartDate: env.HISTORY_START_DATE,
        now,
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.on('close', () => {
        void transport.close();
        void server.close();
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
      } catch (error) {
        logger.error('mcp request failed', {
          error: error instanceof Error ? error.name : 'unknown',
        });
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Internal server error' },
            id: null,
          });
        }
      }
    },
  );

  // Stateless server: no server-initiated stream and no sessions to delete.
  app.all(mcpPath, (_req, res) => {
    res
      .status(405)
      .set('Allow', 'POST')
      .json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed' },
        id: null,
      });
  });

  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  // Body-parser and other errors: no details, no stack traces.
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof error === 'object' && error && 'status' in error && typeof error.status === 'number'
        ? error.status
        : 500;
    res.status(status >= 400 && status < 600 ? status : 500).json({ error: 'request_failed' });
  });

  return app;
}
