import express, {
  Router,
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import type { Provider } from 'oidc-provider';
import { env } from '../../config/env';
import { apiRateLimit } from '../../middlewares/rate-limit';
import { createInteractionRouter } from './oauth.interaction';
import { isAllowedCorsOrigin } from './oauth.policy';
import { createOAuthProvider, oauthSettings, type OAuthSettings } from './oauth.provider';

let providerPromise: Promise<Provider> | null = null;
let settingsCache: OAuthSettings | null = null;

function settings(): OAuthSettings {
  settingsCache ??= oauthSettings();
  return settingsCache;
}

/** The provider is created on first use, so the API starts normally without OAuth. */
export function getOAuthProvider(): Promise<Provider> {
  providerPromise ??= createOAuthProvider(settings());
  return providerPromise;
}

/**
 * Public URLs are always built from OAUTH_ISSUER, never from request headers a
 * caller could forge: the forwarded host and scheme are overwritten here.
 */
function pinIssuerHost(req: Request): void {
  const issuer = new URL(settings().issuer);
  req.headers['x-forwarded-host'] = issuer.host;
  req.headers['x-forwarded-proto'] = issuer.protocol.replace(':', '');
}

async function handleWithProvider(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    pinIssuerHost(req);
    const provider = await getOAuthProvider();
    provider.callback()(req, res);
  } catch (error) {
    next(error);
  }
}

/**
 * oidc-provider answers CORS on its public endpoints but not on registration.
 * Browser-based developer tools (MCP Inspector on a loopback origin) register
 * from the browser, so registration gets the same CORS policy: loopback origins
 * outside production only. Claude and ChatGPT register server-side; in production
 * no origin is allowed.
 */
function registrationCors(req: Request, res: Response, next: NextFunction): void {
  const origin = req.get('origin');
  if (!origin || !isAllowedCorsOrigin(origin, env.NODE_ENV === 'production')) {
    next();
    return;
  }
  res.vary('Origin');
  res.set('Access-Control-Allow-Origin', origin);
  if (req.method === 'OPTIONS') {
    res.set('Access-Control-Allow-Methods', 'POST');
    res.set('Access-Control-Allow-Headers', 'content-type');
    res.set('Access-Control-Max-Age', '600');
    res.status(204).end();
    return;
  }
  next();
}

/** Paths where MCP clients look for the metadata of issuer `<origin>/api/oauth`. */
const ISSUER_METADATA_PATH = '/api/oauth/.well-known/openid-configuration';
export const ROOT_METADATA_ALIASES = [
  '/.well-known/oauth-authorization-server/api/oauth',
  '/.well-known/openid-configuration/api/oauth',
  '/api/oauth/.well-known/oauth-authorization-server',
];

/**
 * Mounts the authorization server at /api/oauth. Must run before the global body
 * parsers and CORS: oidc-provider reads its own request bodies and answers CORS
 * for its public endpoints itself.
 */
export function mountOAuth(app: Express): void {
  // RFC 8414 / OIDC discovery aliases (the web console forwards the root ones).
  app.get(ROOT_METADATA_ALIASES, (req: Request, _res: Response, next: NextFunction) => {
    req.url = ISSUER_METADATA_PATH;
    req.originalUrl = ISSUER_METADATA_PATH;
    next();
  });

  const router = Router();
  router.use(
    '/interaction',
    express.json({ limit: '16kb' }),
    createInteractionRouter(getOAuthProvider, settings()),
  );
  router.use('/reg', registrationCors);
  router.use(handleWithProvider);
  app.use('/api/oauth', apiRateLimit, router);
}
