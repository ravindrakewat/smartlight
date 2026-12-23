/**
 * JSON endpoints behind the console's AI-assistant sign-in page (/oauth/[uid]).
 *
 * The page always asks for e-mail + password (and the authenticator code when the
 * account uses two-factor), with the console's lockout and audit rules, then shows
 * what the assistant will be able to read. Approving creates the OAuth grant and a
 * matching API session (`client` = `mcp`) that the user can sign out like any device.
 *
 * Every call needs the signed interaction cookie oidc-provider set for this uid and
 * must come from the issuer's own origin.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import {
  MCP_SCOPE_DESCRIPTIONS,
  mcpScopeSchema,
  mcpRoleLimits,
  mcpScopesForRole,
  oauthLoginRequestSchema,
  oauthMfaRequestSchema,
  type McpScope,
  type OAuthInteraction,
  type OAuthStepResponse,
} from '@smart-light/shared';
import { Router, type NextFunction, type Request, type Response } from 'express';
import type { Provider } from 'oidc-provider';
import { clientInfo, sendData } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { authRateLimit } from '../../middlewares/rate-limit';
import { AppError } from '../../utils/app-error';
import { errors } from '../../utils/errors';
import { recordAudit } from '../audit/audit.service';
import { authRepository } from '../auth/auth.repository';
import { verifyCredentials } from '../auth/auth.service';
import { mfaService } from '../auth/mfa.service';
import { hashToken } from '../auth/tokens';
import { isMcpRole } from './oauth.accounts';
import type { OAuthSettings } from './oauth.provider';

type Interaction = Awaited<ReturnType<Provider['interactionDetails']>>;

const UID_PATTERN = /^[A-Za-z0-9_-]{10,64}$/;

const interactionExpired = () =>
  new AppError({
    statusCode: 400,
    code: 'OAUTH_INTERACTION_EXPIRED',
    message: 'This sign-in request has expired. Start the connection again from the assistant.',
  });

function requestedScopes(interaction: Interaction): McpScope[] {
  const raw = typeof interaction.params.scope === 'string' ? interaction.params.scope : '';
  return [...new Set(raw.split(' '))].filter(
    (scope): scope is McpScope => mcpScopeSchema.safeParse(scope).success,
  );
}

/** Splits the requested scopes into those the role may grant and those it may not. */
function scopesForRole(
  interaction: Interaction,
  role: string,
): { granted: McpScope[]; withheld: McpScope[] } {
  const allowed = new Set(mcpScopesForRole(role));
  const requested = requestedScopes(interaction);
  return {
    granted: requested.filter((scope) => allowed.has(scope)),
    withheld: requested.filter((scope) => !allowed.has(scope)),
  };
}

/**
 * Account already verified for this interaction: signed in on this page, or (when
 * only consent is pending) by a sign-in on this browser in the last 10 minutes.
 */
function verifiedAccountId(interaction: Interaction): string | undefined {
  const login = (interaction.result as { login?: { accountId?: unknown } } | undefined)?.login;
  if (typeof login?.accountId === 'string') {
    return login.accountId;
  }
  return interaction.prompt.name === 'consent' ? interaction.session?.accountId : undefined;
}

export function createInteractionRouter(
  getProvider: () => Promise<Provider>,
  settings: OAuthSettings,
): Router {
  const router = Router();
  const issuerOrigin = new URL(settings.issuer).origin;

  /** Loads the interaction named in the URL, bound to this browser's cookie. */
  async function load(req: Request, res: Response): Promise<Interaction> {
    const uid = String(req.params.uid ?? '');
    if (!UID_PATTERN.test(uid)) {
      throw interactionExpired();
    }
    try {
      const interaction = await (await getProvider()).interactionDetails(req, res);
      if (interaction.uid !== uid) {
        throw interactionExpired();
      }
      return interaction;
    } catch {
      throw interactionExpired();
    }
  }

  function sameOrigin(req: Request, _res: Response, next: NextFunction): void {
    if (req.get('origin') !== issuerOrigin) {
      throw errors.forbidden('Request origin is not allowed');
    }
    next();
  }

  async function describe(interaction: Interaction): Promise<OAuthInteraction> {
    const provider = await getProvider();
    const clientId = String(interaction.params.client_id ?? '');
    const client = await provider.Client.find(clientId);
    const redirectUri = String(interaction.params.redirect_uri ?? '');
    let redirectHost = '';
    try {
      redirectHost = new URL(redirectUri).host;
    } catch {
      redirectHost = '';
    }
    const accountId = verifiedAccountId(interaction);
    const user = accountId ? await authRepository.findUserById(accountId) : null;
    // Permissions are only listed once the person (and so their role) is known.
    const { granted, withheld } = user
      ? scopesForRole(interaction, user.role)
      : { granted: [], withheld: [] };
    return {
      step: user ? 'consent' : 'login',
      client: {
        name: typeof client?.clientName === 'string' ? client.clientName.slice(0, 80) : null,
        redirectHost,
      },
      scopes: granted.map((scope) => ({ scope, description: MCP_SCOPE_DESCRIPTIONS[scope] })),
      withheldScopes: withheld,
      roleLimits: user ? mcpRoleLimits(user.role) : [],
      signedInAs: user
        ? {
            name: user.name,
            email: user.email,
            role: user.role,
            tenantName: user.tenant?.name ?? null,
          }
        : null,
    };
  }

  async function completeLogin(
    req: Request,
    res: Response,
    userId: string,
  ): Promise<OAuthStepResponse> {
    const provider = await getProvider();
    await provider.interactionResult(req, res, { login: { accountId: userId, remember: false } });
    return { step: 'consent', interaction: await describe(await load(req, res)) };
  }

  /** The assistant's redirect lands here; the browser is sent to the console page. */
  router.get('/:uid', (req: Request, res: Response) => {
    const uid = String(req.params.uid ?? '');
    if (!UID_PATTERN.test(uid)) {
      throw interactionExpired();
    }
    res.redirect(303, `/oauth/${uid}`);
  });

  router.get('/:uid/details', async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    sendData(res, await describe(await load(req, res)));
  });

  router.post('/:uid/login', sameOrigin, authRateLimit, async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    await load(req, res);
    const input = oauthLoginRequestSchema.parse(req.body);
    const user = await verifyCredentials(input.email, input.password, req);
    if (!isMcpRole(user.role)) {
      throw new AppError({
        statusCode: 403,
        code: 'ROLE_NOT_ALLOWED',
        message: 'This account cannot connect an AI assistant.',
      });
    }
    if (user.totpEnabled) {
      const challenge = await mfaService.createChallenge(user, 'verify', 'mcp', req);
      sendData(res, { step: 'mfa', challengeToken: challenge.mfa.challengeToken });
      return;
    }
    if (mfaService.isRequired(user.role)) {
      throw new AppError({
        statusCode: 403,
        code: 'MFA_SETUP_REQUIRED',
        message: 'Turn on two-factor sign-in in the Control Centre first, then connect again.',
      });
    }
    await authRepository.recordSuccessfulLogin(user.id);
    sendData(res, await completeLogin(req, res, user.id));
  });

  router.post('/:uid/mfa', sameOrigin, authRateLimit, async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    await load(req, res);
    const input = oauthMfaRequestSchema.parse(req.body);
    const user = await mfaService.verifyChallengeCode(input.challengeToken, input.code, req);
    if (!isMcpRole(user.role)) {
      throw errors.forbidden('This account cannot connect an AI assistant.');
    }
    sendData(res, await completeLogin(req, res, user.id));
  });

  router.post('/:uid/consent', sameOrigin, async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const provider = await getProvider();
    const interaction = await load(req, res);
    const accountId = verifiedAccountId(interaction);
    if (!accountId) {
      throw interactionExpired();
    }
    const user = await authRepository.findUserById(accountId);
    if (
      !user ||
      user.status !== 'ACTIVE' ||
      user.tenant?.status === 'SUSPENDED' ||
      !isMcpRole(user.role)
    ) {
      throw errors.forbidden('This account cannot connect an AI assistant.');
    }
    const clientId = String(interaction.params.client_id ?? '');
    const { granted: scopes, withheld } = scopesForRole(interaction, user.role);
    if (scopes.length === 0) {
      throw errors.badRequest(
        'OAUTH_NO_SCOPE',
        'The assistant did not ask for any permission your role can grant.',
      );
    }

    const grant = new provider.Grant({ accountId, clientId });
    grant.addResourceScope(settings.mcpResource, scopes.join(' '));
    if (withheld.length > 0) {
      // Recorded as refused so the token carries only what the role may read and
      // oidc-provider does not ask for consent again.
      grant.rejectResourceScope(settings.mcpResource, withheld.join(' '));
      grant.rejectOIDCScope(withheld.join(' '));
    }
    // oidc-provider also tracks the requested scopes at the authorization-server
    // level; record the same approved set there (plus `offline_access` / `openid`,
    // which carry no data access) so the flow does not loop back to consent.
    const rawScope = typeof interaction.params.scope === 'string' ? interaction.params.scope : '';
    const extraScopes = rawScope
      .split(' ')
      .filter((scope) => scope === 'offline_access' || scope === 'openid');
    grant.addOIDCScope([...scopes, ...extraScopes].join(' '));
    const grantId = await grant.save();

    // The API session that stands for this connection (revocable like any device).
    const { ip, userAgent } = clientInfo(req);
    await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(randomBytes(32).toString('base64url')),
        familyId: randomUUID(),
        client: 'mcp',
        ip,
        userAgent,
        expiresAt: new Date(Date.now() + settings.grantTtlSeconds * 1000),
        oauthGrantId: grantId,
      },
    });
    await recordAudit({
      tenantId: user.tenantId,
      actorType: 'USER',
      actorId: user.id,
      action: 'oauth.grant_created',
      metadata: { clientId, scopes, withheld },
      request: req,
    });

    const redirectTo = await provider.interactionResult(
      req,
      res,
      { login: { accountId, remember: false }, consent: { grantId } },
      { mergeWithLastSubmission: true },
    );
    sendData(res, { step: 'redirect', redirectTo } satisfies OAuthStepResponse);
  });

  router.post('/:uid/abort', sameOrigin, async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    await load(req, res);
    const redirectTo = await (
      await getProvider()
    ).interactionResult(
      req,
      res,
      { error: 'access_denied', error_description: 'The user declined the connection' },
      { mergeWithLastSubmission: false },
    );
    sendData(res, { step: 'redirect', redirectTo } satisfies OAuthStepResponse);
  });

  return router;
}
