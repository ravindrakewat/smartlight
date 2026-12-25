import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ quiet: true });

const optionalUrl = z
  .string()
  .optional()
  .transform((value) => (value ? value : undefined))
  .pipe(z.url().optional());

const mcpEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    MCP_PORT: z.coerce.number().int().min(1).max(65_535).default(4100),
    MCP_HOST: z.string().min(1).default('0.0.0.0'),
    LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
    MCP_PUBLIC_URL: z.url(),
    OAUTH_ISSUER: z.url(),
    OAUTH_JWKS_URL: optionalUrl,
    OAUTH_TOKEN_URL: optionalUrl,
    API_BASE_URL: z.url(),
    API_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(10_000),
    MCP_CLIENT_ID: z.string().min(1).default('smart-light-mcp'),
    MCP_CLIENT_SECRET: z.string().min(32, { error: 'MCP_CLIENT_SECRET must be ≥ 32 characters' }),
    HISTORY_START_DATE: z.iso.date().default('2026-12-23'),
    RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).max(10_000).default(60),
    MCP_ALLOWED_ORIGINS: z
      .string()
      .default('')
      .transform((raw) =>
        raw
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  })
  .superRefine((value, context) => {
    if (value.NODE_ENV !== 'production') {
      return;
    }
    for (const key of ['MCP_PUBLIC_URL', 'OAUTH_ISSUER', 'API_BASE_URL'] as const) {
      if (!value[key].startsWith('https://')) {
        context.addIssue({ code: 'custom', path: [key], message: 'Production must use https://' });
      }
    }
  });

export type McpEnv = z.infer<typeof mcpEnvSchema> & {
  jwksUrl: string;
  tokenUrl: string;
  resourceMetadataUrl: string;
};

export function parseMcpEnv(source: NodeJS.ProcessEnv = process.env): McpEnv {
  const result = mcpEnvSchema.safeParse(source);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid MCP environment configuration: ${formatted}`);
  }
  const issuer = result.data.OAUTH_ISSUER.replace(/\/+$/, '');
  const resource = new URL(result.data.MCP_PUBLIC_URL);
  return {
    ...result.data,
    OAUTH_ISSUER: issuer,
    API_BASE_URL: result.data.API_BASE_URL.replace(/\/+$/, ''),
    jwksUrl: result.data.OAUTH_JWKS_URL ?? `${issuer}/jwks`,
    tokenUrl: result.data.OAUTH_TOKEN_URL ?? `${issuer}/token`,
    // RFC 9728: /.well-known/oauth-protected-resource + the resource path.
    resourceMetadataUrl: `${resource.origin}/.well-known/oauth-protected-resource${resource.pathname === '/' ? '' : resource.pathname}`,
  };
}
