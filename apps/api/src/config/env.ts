import dotenv from 'dotenv';
import { z } from 'zod';
import {
  MFA_ROLES,
  NodeEnvironment,
  nodeEnvSchema,
  portSchema,
  userRoleSchema,
} from '@smart-light/shared';

dotenv.config({ quiet: true });

const logLevelSchema = z.enum(['debug', 'info', 'warn', 'error']);

interface OAuthEnvInput {
  NODE_ENV: string;
  OAUTH_ISSUER?: string | undefined;
  OAUTH_MCP_RESOURCE?: string | undefined;
  OAUTH_JWKS?: string | undefined;
  OAUTH_COOKIE_KEYS?: string | undefined;
  OAUTH_MCP_CLIENT_SECRET?: string | undefined;
}

/** Checks the OAuth settings together; called only when OAUTH_ENABLED=true. */
function validateOAuthEnv(value: OAuthEnvInput, context: z.RefinementCtx): void {
  const issue = (path: keyof OAuthEnvInput, message: string) =>
    context.addIssue({ code: 'custom', path: [path], message });
  const isProduction = value.NODE_ENV === NodeEnvironment.Production;
  const httpsOnly = (raw: string | undefined, path: keyof OAuthEnvInput) => {
    if (!raw) {
      issue(path, `${path} is required when OAUTH_ENABLED=true`);
      return null;
    }
    const url = new URL(raw);
    if (isProduction && url.protocol !== 'https:') {
      issue(path, 'Production must use https://');
    }
    if (url.search || url.hash) {
      issue(path, 'Must not contain a query string or fragment');
    }
    return url;
  };
  const issuer = httpsOnly(value.OAUTH_ISSUER, 'OAUTH_ISSUER');
  if (issuer && issuer.pathname !== '/api/oauth') {
    issue('OAUTH_ISSUER', 'The issuer path must be exactly /api/oauth');
  }
  httpsOnly(value.OAUTH_MCP_RESOURCE, 'OAUTH_MCP_RESOURCE');
  try {
    const parsed = JSON.parse(value.OAUTH_JWKS ?? '') as { keys?: unknown };
    const keys = Array.isArray(parsed.keys) ? (parsed.keys as Record<string, unknown>[]) : [];
    if (
      keys.length === 0 ||
      keys.some((key) => key.kty !== 'EC' || key.crv !== 'P-256' || !key.d || !key.kid)
    ) {
      issue('OAUTH_JWKS', 'Must be a private JWKS of P-256 (ES256) keys, each with a kid');
    }
  } catch {
    issue('OAUTH_JWKS', 'Must be a JSON Web Key Set (node apps/api/scripts/oauth-keys.mjs)');
  }
  const cookieKeys = (value.OAUTH_COOKIE_KEYS ?? '').split(',').filter(Boolean);
  if (cookieKeys.length === 0 || cookieKeys.some((key) => key.length < 32)) {
    issue('OAUTH_COOKIE_KEYS', 'One or more comma-separated keys of at least 32 characters');
  }
  if ((value.OAUTH_MCP_CLIENT_SECRET ?? '').length < 32) {
    issue('OAUTH_MCP_CLIENT_SECRET', 'Must be at least 32 characters');
  }
}

const apiEnvSchema = z
  .object({
    NODE_ENV: nodeEnvSchema.default(NodeEnvironment.Development),
    PORT: portSchema.default(4000),
    API_HOST: z.string().min(1).default('0.0.0.0'),
    LOG_LEVEL: logLevelSchema.default('info'),
    SERVICE_NAME: z.string().min(1).default('smart-light-api'),
    APP_VERSION: z.string().min(1).default('0.1.0'),
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:3000,http://localhost:3001,http://localhost:3002')
      .transform((raw) =>
        raw
          .split(',')
          .map((origin) => origin.trim())
          .filter((origin) => origin.length > 0),
      ),

    DATABASE_URL: z.string().min(1, { error: 'DATABASE_URL is required' }),
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),

    /** HS256 signing key for access tokens. Generate with: openssl rand -base64 48 */
    JWT_ACCESS_SECRET: z.string().min(32, { error: 'JWT_ACCESS_SECRET must be ≥ 32 characters' }),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),

    /**
     * Parent domain shared by the API and the web consoles in production
     * (e.g. `.smartlight.example.in`) so auth cookies are first-party. Empty locally.
     */
    COOKIE_DOMAIN: z.string().optional(),

    /**
     * 32-byte key (base64) that encrypts two-factor secrets at rest. Generate with:
     * openssl rand -base64 32. Required in production; locally a key derived from
     * JWT_ACCESS_SECRET is used when empty. Changing it invalidates every enrolment.
     */
    MFA_ENCRYPTION_KEY: z
      .string()
      .optional()
      .refine((value) => !value || Buffer.from(value, 'base64').length === 32, {
        error: 'MFA_ENCRYPTION_KEY must be 32 bytes, base64 (openssl rand -base64 32)',
      }),
    /**
     * 32-byte key (base64) that encrypts device secrets such as LoRaWAN AppKeys:
     * openssl rand -base64 32. Production: LoRaWAN provisioning is refused until set.
     */
    DEVICE_SECRET_KEY: z
      .string()
      .optional()
      .refine((value) => !value || Buffer.from(value, 'base64').length === 32, {
        error: 'DEVICE_SECRET_KEY must be 32 bytes, base64 (openssl rand -base64 32)',
      }),
    /**
     * ChirpStack v4 MQTT integration broker for the IoT worker (LoRaWAN). Empty =
     * LoRaWAN bridge off. May be the same broker as MQTT_URL.
     */
    CHIRPSTACK_MQTT_URL: z
      .string()
      .regex(/^mqtts?:\/\/.+/, { error: 'Use mqtts://host:8883 (or mqtt:// locally)' })
      .optional(),
    CHIRPSTACK_MQTT_USERNAME: z.string().min(1).optional(),
    CHIRPSTACK_MQTT_PASSWORD: z.string().min(1).optional(),
    /** ChirpStack application id (UUID) of the street-light devices; used for downlinks. */
    CHIRPSTACK_APPLICATION_ID: z.uuid().optional(),
    /**
     * Where repair photos are kept. `local` = files on this server's disk (development
     * only; refused in production). Empty = uploads switched off. A cloud provider is
     * a pending decision (PENDING_DECISIONS.md #6).
     */
    PHOTO_STORAGE: z.enum(['local', 'none']).optional(),
    /** Folder for `PHOTO_STORAGE=local`, relative to the API's working directory. */
    PHOTO_LOCAL_DIR: z.string().min(1).default('.uploads'),
    /** How often the API looks for work orders past their SLA (seconds); 0 = off. */
    SLA_SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(0).max(86_400).default(300),
    /** Roles that must use two-factor sign-in (comma-separated, from SUPER_ADMIN, MUNICIPAL_ADMIN). */
    MFA_REQUIRED_ROLES: z
      .string()
      .default('SUPER_ADMIN')
      .transform((raw) =>
        raw
          .split(',')
          .map((role) => role.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          userRoleSchema.refine((role) => (MFA_ROLES as readonly string[]).includes(role), {
            error: 'Only SUPER_ADMIN and MUNICIPAL_ADMIN can be required to use two-factor sign-in',
          }),
        ),
      ),
    COOKIE_SECURE: z.stringbool().optional(),

    API_DOCS_ENABLED: z.stringbool().optional(),

    /** `console` logs SMS locally; `msg91` delivers through MSG91 (DLT templates). */
    SMS_PROVIDER: z.enum(['console', 'msg91']).default('console'),
    MSG91_AUTH_KEY: z.string().min(1).optional(),
    /** MSG91 Flow template IDs, each linked to a DLT-approved template. */
    MSG91_TEMPLATE_OTP: z.string().min(1).optional(),
    MSG91_TEMPLATE_COMPLAINT_RESOLVED: z.string().min(1).optional(),

    /**
     * Test phone numbers with a fixed OTP and no SMS, e.g.
     * `+919000000001:246810,+919000000002:135790`. For QA and app-store review
     * only; every other number gets a random code by SMS. Empty = off.
     */
    OTP_TEST_NUMBERS: z
      .string()
      .default('')
      .transform((raw, context) => {
        const numbers: Record<string, string> = {};
        for (const entry of raw
          .split(',')
          .map((item) => item.trim())
          .filter(Boolean)) {
          const match = /^(\+91\d{10}):(\d{6})$/.exec(entry);
          if (!match?.[1] || !match[2]) {
            context.addIssue({
              code: 'custom',
              message: 'Each entry must look like +91XXXXXXXXXX:123456',
            });
            return z.NEVER;
          }
          numbers[match[1]] = match[2];
        }
        return numbers;
      }),

    /**
     * MQTT broker for the IoT worker (src/worker.ts), e.g. mqtts://broker.example.in:8883.
     * The HTTP API does not use it: commands go through the database outbox.
     */
    MQTT_URL: z
      .string()
      .regex(/^mqtts?:\/\/.+/, { error: 'Use mqtts://host:8883 (or mqtt:// locally)' })
      .optional(),
    MQTT_USERNAME: z.string().min(1).optional(),
    MQTT_PASSWORD: z.string().min(1).optional(),
    /** Fixed id so the broker keeps the worker's session across restarts. */
    MQTT_CLIENT_ID: z.string().min(1).default('sl-backend-worker'),

    /**
     * OAuth 2.1 authorization server for AI assistants (MCP, Phase 1, read-only).
     * Off unless `true`; every OAUTH_* value below is then required.
     */
    OAUTH_ENABLED: z.stringbool().optional(),
    /**
     * Public issuer URL. Must end in `/api/oauth` (where the server is mounted) and is
     * normally the web console's origin, reached through its /api proxy, e.g.
     * https://www.aiapplewala.com/api/oauth (locally http://localhost:3001/api/oauth).
     */
    OAUTH_ISSUER: z.url().optional(),
    /** Canonical URL of the MCP server, the only resource tokens can be issued for. */
    OAUTH_MCP_RESOURCE: z.url().optional(),
    /**
     * Private signing keys as a JSON Web Key Set (ES256). Persisted here so keys survive
     * restarts. Generate with: node apps/api/scripts/oauth-keys.mjs
     */
    OAUTH_JWKS: z.string().optional(),
    /** Comma-separated cookie signing keys (each at least 32 characters); newest first. */
    OAUTH_COOKIE_KEYS: z.string().optional(),
    /** Secret of the MCP server's own confidential client (token exchange only). */
    OAUTH_MCP_CLIENT_SECRET: z.string().optional(),
    /** How long a connection lasts before the user must approve it again. */
    OAUTH_GRANT_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  })
  .superRefine((value, context) => {
    if (value.NODE_ENV === NodeEnvironment.Production && !value.MFA_ENCRYPTION_KEY) {
      context.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEY'],
        message: 'Required in production (openssl rand -base64 32)',
      });
    }
    if (
      value.NODE_ENV === NodeEnvironment.Production &&
      value.CHIRPSTACK_MQTT_URL?.startsWith('mqtt://')
    ) {
      context.addIssue({
        code: 'custom',
        path: ['CHIRPSTACK_MQTT_URL'],
        message: 'Production must use TLS (mqtts://)',
      });
    }
    if (value.NODE_ENV === NodeEnvironment.Production && value.PHOTO_STORAGE === 'local') {
      context.addIssue({
        code: 'custom',
        path: ['PHOTO_STORAGE'],
        message: 'Local photo storage is for development only; choose a private object store',
      });
    }
    if (value.NODE_ENV === NodeEnvironment.Production && value.MQTT_URL?.startsWith('mqtt://')) {
      context.addIssue({
        code: 'custom',
        path: ['MQTT_URL'],
        message: 'Production must use TLS (mqtts://)',
      });
    }
    if (value.OAUTH_ENABLED) {
      validateOAuthEnv(value, context);
    }
    if (value.SMS_PROVIDER !== 'msg91') {
      return;
    }
    for (const key of [
      'MSG91_AUTH_KEY',
      'MSG91_TEMPLATE_OTP',
      'MSG91_TEMPLATE_COMPLAINT_RESOLVED',
    ] as const) {
      if (!value[key]) {
        context.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} is required when SMS_PROVIDER=msg91`,
        });
      }
    }
  });

export type ApiEnv = Omit<
  z.infer<typeof apiEnvSchema>,
  'COOKIE_SECURE' | 'API_DOCS_ENABLED' | 'OAUTH_ENABLED'
> & {
  COOKIE_SECURE: boolean;
  API_DOCS_ENABLED: boolean;
  OAUTH_ENABLED: boolean;
};

function parseEnv(): ApiEnv {
  const result = apiEnvSchema.safeParse(process.env);
  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid API environment configuration: ${formatted}`);
  }

  const isProduction = result.data.NODE_ENV === NodeEnvironment.Production;
  return {
    ...result.data,
    COOKIE_SECURE: result.data.COOKIE_SECURE ?? isProduction,
    API_DOCS_ENABLED: result.data.API_DOCS_ENABLED ?? !isProduction,
    OAUTH_ENABLED: result.data.OAUTH_ENABLED ?? false,
  };
}

export const env: ApiEnv = parseEnv();
