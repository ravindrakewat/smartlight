import {
  TEST_ISSUER,
  TEST_MCP_CLIENT_SECRET,
  TEST_MCP_RESOURCE,
  TEST_SIGNING_KID,
} from './oauth-env';
import { createHash, randomBytes } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader } from 'jose';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { TOKEN_EXCHANGE } from '@smart-light/shared';
import {
  app,
  bearerFor,
  createTenant,
  createUser,
  loginMobile,
  prisma,
  TEST_PASSWORD,
  totpCodeFor,
  WEB_ORIGIN,
} from './helpers';

const REDIRECT_URI = 'http://localhost:6274/oauth/callback';
const ALL_SCOPES = 'lighting:read alerts:read reports:read workorders:read inventory:read';
const MCP_CLIENT = 'smart-light-mcp';

type Agent = ReturnType<typeof request.agent>;

async function registerClient(redirectUris: string[] = [REDIRECT_URI], extra = {}) {
  return request(app)
    .post('/api/oauth/reg')
    .send({
      redirect_uris: redirectUris,
      token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      client_name: 'Test Assistant',
      ...extra,
    });
}

function pkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

function authorizeUrl(params: Record<string, string>) {
  return `/api/oauth/auth?${new URLSearchParams(params).toString()}`;
}

/** Starts an authorization request and lands on the console page; returns the uid. */
async function startAuthorization(
  agent: Agent,
  clientId: string,
  challenge: string,
  scope = ALL_SCOPES,
  resource = TEST_MCP_RESOURCE,
) {
  const start = await agent.get(
    authorizeUrl({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      scope,
      resource,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'state-123',
    }),
  );
  expect(start.status).toBe(303);
  const interactionPath = start.headers.location as string;
  expect(interactionPath).toMatch(/^\/api\/oauth\/interaction\/[\w-]+$/);
  const toPage = await agent.get(interactionPath);
  expect(toPage.status).toBe(303);
  const uid = /^\/oauth\/([\w-]+)$/.exec(toPage.headers.location as string)?.[1];
  expect(uid).toBeTruthy();
  return uid as string;
}

/** Login (+ two-factor when asked) and consent; returns the authorization code. */
async function authorize(
  email: string,
  options: { scope?: string; clientId?: string } = {},
): Promise<{ code: string; verifier: string; clientId: string; agent: Agent; iss: string | null }> {
  const clientId = options.clientId ?? (await registerClient()).body.client_id;
  const agent = request.agent(app);
  const { verifier, challenge } = pkce();
  const uid = await startAuthorization(agent, clientId, challenge, options.scope);

  let step = await agent
    .post(`/api/oauth/interaction/${uid}/login`)
    .set('Origin', WEB_ORIGIN)
    .send({ email, password: TEST_PASSWORD });
  if (step.status === 200 && step.body.data.step === 'mfa') {
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    step = await agent
      .post(`/api/oauth/interaction/${uid}/mfa`)
      .set('Origin', WEB_ORIGIN)
      .send({ challengeToken: step.body.data.challengeToken, code: await totpCodeFor(user.id) });
  }
  expect(step.status, JSON.stringify(step.body)).toBe(200);
  expect(step.body.data.step).toBe('consent');

  const consent = await agent
    .post(`/api/oauth/interaction/${uid}/consent`)
    .set('Origin', WEB_ORIGIN)
    .send({});
  expect(consent.status, JSON.stringify(consent.body)).toBe(200);
  const resume = await agent.get(new URL(consent.body.data.redirectTo as string).pathname);
  expect(resume.status).toBe(303);
  const callback = new URL(resume.headers.location as string);
  expect(`${callback.origin}${callback.pathname}`).toBe(REDIRECT_URI);
  const code = callback.searchParams.get('code');
  expect(code, callback.toString()).toBeTruthy();
  expect(callback.searchParams.get('state')).toBe('state-123');
  return { code: code as string, verifier, clientId, agent, iss: callback.searchParams.get('iss') };
}

function tokenRequest(form: Record<string, string>) {
  return request(app).post('/api/oauth/token').type('form').send(form);
}

async function connect(email: string, options: { scope?: string; clientId?: string } = {}) {
  const { code, verifier, clientId, iss } = await authorize(email, options);
  const token = await tokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: REDIRECT_URI,
    client_id: clientId,
    code_verifier: verifier,
    resource: TEST_MCP_RESOURCE,
  });
  expect(token.status, JSON.stringify(token.body)).toBe(200);
  return {
    clientId,
    iss,
    code,
    verifier,
    accessToken: token.body.access_token as string,
    refreshToken: token.body.refresh_token as string | undefined,
    scope: token.body.scope as string,
  };
}

function exchange(
  subjectToken: string,
  extra: Record<string, string> = {},
  secret = TEST_MCP_CLIENT_SECRET,
) {
  return request(app)
    .post('/api/oauth/token')
    .auth(MCP_CLIENT, secret)
    .type('form')
    .send({
      grant_type: TOKEN_EXCHANGE.grantType,
      subject_token: subjectToken,
      subject_token_type: TOKEN_EXCHANGE.accessTokenType,
      audience: TOKEN_EXCHANGE.apiAudience,
      ...extra,
    });
}

async function delegatedToken(subjectToken: string, extra: Record<string, string> = {}) {
  const response = await exchange(subjectToken, extra);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body.access_token as string;
}

async function tenantAdmin() {
  const tenant = await createTenant();
  const user = await createUser({ role: 'MUNICIPAL_ADMIN', tenantId: tenant.id });
  return { tenant, user };
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 3_000): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (await check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return check();
}

describe('OAuth discovery', () => {
  it('publishes authorization server metadata MCP clients require', async () => {
    const response = await request(app).get('/api/oauth/.well-known/openid-configuration');
    expect(response.status).toBe(200);
    const meta = response.body;
    expect(meta.issuer).toBe(TEST_ISSUER);
    expect(meta.authorization_endpoint).toBe(`${TEST_ISSUER}/auth`);
    expect(meta.token_endpoint).toBe(`${TEST_ISSUER}/token`);
    expect(meta.registration_endpoint).toBe(`${TEST_ISSUER}/reg`);
    expect(meta.jwks_uri).toBe(`${TEST_ISSUER}/jwks`);
    expect(meta.code_challenge_methods_supported).toEqual(['S256']);
    expect(meta.response_types_supported).toEqual(['code']);
    expect(meta.authorization_response_iss_parameter_supported).toBe(true);
    expect(meta.token_endpoint_auth_methods_supported).toContain('none');
    expect(meta.grant_types_supported).not.toContain('client_credentials');
    expect(meta.grant_types_supported).not.toContain('implicit');
    expect(meta.scopes_supported).toEqual(expect.arrayContaining(ALL_SCOPES.split(' ')));
    expect(meta.scopes_supported.join(' ')).not.toMatch(/write|control|command/);
  });

  it('advertises only the features that are offered', async () => {
    const meta = (await request(app).get('/api/oauth/.well-known/openid-configuration')).body;
    expect(meta.pushed_authorization_request_endpoint).toBeUndefined();
    expect(meta.dpop_signing_alg_values_supported).toBeUndefined();
    expect(meta.introspection_endpoint).toBeUndefined();
    expect(meta.userinfo_endpoint).toBeUndefined();
    expect(meta.end_session_endpoint).toBeUndefined();
    expect(meta.response_modes_supported).toEqual(['query']);
    expect([...meta.token_endpoint_auth_methods_supported].sort()).toEqual([
      'client_secret_basic',
      'client_secret_post',
      'none',
    ]);
    expect(meta.grant_types_supported.sort()).toEqual([
      'authorization_code',
      'refresh_token',
      TOKEN_EXCHANGE.grantType,
    ]);
    expect((await request(app).post('/api/oauth/request')).status).toBe(404);
  });

  it('refuses response modes and request methods it does not advertise', async () => {
    const clientId = (await registerClient()).body.client_id;
    const { challenge } = pkce();
    const base = {
      client_id: clientId,
      response_type: 'code',
      redirect_uri: REDIRECT_URI,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: 'state-123',
    };
    for (const mode of ['form_post', 'fragment']) {
      const response = await request(app).get(authorizeUrl({ ...base, response_mode: mode }));
      expect(response.status, mode).toBe(400);
      expect(response.headers.location).toBeUndefined();
    }
    const post = await request(app).post('/api/oauth/auth').type('form').send(base);
    expect(post.status).toBe(400);
  });

  it('serves the same metadata at the RFC 8414 and OIDC path-inserted locations', async () => {
    for (const path of [
      '/.well-known/oauth-authorization-server/api/oauth',
      '/.well-known/openid-configuration/api/oauth',
      '/api/oauth/.well-known/oauth-authorization-server',
    ]) {
      const response = await request(app).get(path);
      expect(response.status, path).toBe(200);
      expect(response.body.issuer).toBe(TEST_ISSUER);
      expect(response.body.token_endpoint).toBe(`${TEST_ISSUER}/token`);
    }
  });

  it('builds URLs from OAUTH_ISSUER, not from forged forwarding headers', async () => {
    const response = await request(app)
      .get('/api/oauth/.well-known/openid-configuration')
      .set('X-Forwarded-Host', 'evil.example')
      .set('X-Forwarded-Proto', 'https');
    expect(response.body.token_endpoint).toBe(`${TEST_ISSUER}/token`);
  });

  it('publishes only public keys, with the persisted key id', async () => {
    const response = await request(app).get('/api/oauth/jwks');
    expect(response.status).toBe(200);
    expect(response.body.keys).toHaveLength(1);
    expect(response.body.keys[0].kid).toBe(TEST_SIGNING_KID);
    expect(response.body.keys[0].d).toBeUndefined();
  });
});

describe('OAuth client registration', () => {
  it('accepts an approved callback and returns a public client', async () => {
    const response = await registerClient();
    expect(response.status).toBe(201);
    expect(response.body.client_id).toBeTruthy();
    expect(response.body.client_secret).toBeUndefined();
  });

  it('allows browser registration only from loopback developer tools', async () => {
    const preflight = (origin: string) =>
      request(app)
        .options('/api/oauth/reg')
        .set('Origin', origin)
        .set('Access-Control-Request-Method', 'POST')
        .set('Access-Control-Request-Headers', 'content-type');
    const local = await preflight('http://localhost:6274');
    expect(local.status).toBe(204);
    expect(local.headers['access-control-allow-origin']).toBe('http://localhost:6274');
    const foreign = await preflight('https://evil.example');
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined();
    const registered = await request(app)
      .post('/api/oauth/reg')
      .set('Origin', 'http://localhost:6274')
      .send({ redirect_uris: [REDIRECT_URI], token_endpoint_auth_method: 'none' });
    expect(registered.status).toBe(201);
    expect(registered.headers['access-control-allow-origin']).toBe('http://localhost:6274');
  });

  it('accepts the Claude and ChatGPT callbacks', async () => {
    for (const uri of [
      'https://claude.ai/api/mcp/auth_callback',
      'https://claude.com/api/mcp/auth_callback',
      'https://chatgpt.com/connector_platform_oauth_redirect',
    ]) {
      expect((await registerClient([uri])).status, uri).toBe(201);
    }
  });

  it('refuses unapproved redirect URIs', async () => {
    for (const uri of [
      'https://evil.example/callback',
      'https://claude.ai.evil.example/api/mcp/auth_callback',
      'https://claude.ai/api/mcp/auth_callback/../steal',
      'javascript:alert(1)',
    ]) {
      const response = await registerClient([uri]);
      expect(response.status, uri).toBe(400);
      expect(response.body.error).toMatch(/invalid_redirect_uri|invalid_client_metadata/);
    }
  });

  it('refuses grant types beyond authorization code and refresh', async () => {
    for (const grantTypes of [
      ['client_credentials'],
      ['authorization_code', TOKEN_EXCHANGE.grantType],
      ['implicit'],
    ]) {
      const response = await registerClient([REDIRECT_URI], { grant_types: grantTypes });
      expect(response.status, grantTypes.join()).toBe(400);
    }
  });

  it('does not let a client register under the MCP server client id', async () => {
    const response = await registerClient([REDIRECT_URI], { client_id: MCP_CLIENT });
    if (response.status === 201) {
      expect(response.body.client_id).not.toBe(MCP_CLIENT);
    } else {
      expect(response.status).toBe(400);
    }
  });
});

describe('OAuth authorization request', () => {
  it('requires PKCE', async () => {
    const clientId = (await registerClient()).body.client_id;
    const response = await request(app).get(
      authorizeUrl({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        scope: ALL_SCOPES,
        resource: TEST_MCP_RESOURCE,
      }),
    );
    expect(response.status).toBe(303);
    const location = new URL(response.headers.location as string);
    expect(location.searchParams.get('error')).toBe('invalid_request');
  });

  it('refuses the plain PKCE method', async () => {
    const clientId = (await registerClient()).body.client_id;
    const response = await request(app).get(
      authorizeUrl({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        scope: ALL_SCOPES,
        resource: TEST_MCP_RESOURCE,
        code_challenge: 'a'.repeat(43),
        code_challenge_method: 'plain',
      }),
    );
    const location = new URL(response.headers.location as string);
    expect(location.searchParams.get('error')).toBe('invalid_request');
  });

  it('refuses an unknown resource (audience)', async () => {
    const clientId = (await registerClient()).body.client_id;
    const response = await request(app).get(
      authorizeUrl({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: REDIRECT_URI,
        scope: ALL_SCOPES,
        resource: 'https://evil.example/mcp',
        code_challenge: pkce().challenge,
        code_challenge_method: 'S256',
      }),
    );
    const location = new URL(response.headers.location as string);
    expect(location.searchParams.get('error')).toBe('invalid_target');
  });

  it('never redirects to an unregistered redirect URI', async () => {
    const clientId = (await registerClient()).body.client_id;
    const response = await request(app).get(
      authorizeUrl({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: 'http://localhost:6274/oauth/other',
        scope: ALL_SCOPES,
        resource: TEST_MCP_RESOURCE,
        code_challenge: pkce().challenge,
        code_challenge_method: 'S256',
      }),
    );
    expect(response.status).toBe(400);
    expect(response.headers.location).toBeUndefined();
  });

  it('refuses interaction calls without the browser cookie or from another origin', async () => {
    const { user } = await tenantAdmin();
    const clientId = (await registerClient()).body.client_id;
    const agent = request.agent(app);
    const uid = await startAuthorization(agent, clientId, pkce().challenge);

    const stranger = await request(app)
      .post(`/api/oauth/interaction/${uid}/login`)
      .set('Origin', WEB_ORIGIN)
      .send({ email: user.email, password: TEST_PASSWORD });
    expect(stranger.status).toBe(400);
    expect(stranger.body.error.code).toBe('OAUTH_INTERACTION_EXPIRED');

    const crossSite = await agent
      .post(`/api/oauth/interaction/${uid}/login`)
      .set('Origin', 'https://evil.example')
      .send({ email: user.email, password: TEST_PASSWORD });
    expect(crossSite.status).toBe(403);

    const details = await agent.get(`/api/oauth/interaction/${uid}/details`);
    expect(details.status).toBe(200);
    expect(details.body.data.step).toBe('login');
    expect(details.body.data.client.redirectHost).toBe('localhost:6274');
    // Permissions are listed only once the person (and so their role) is known.
    expect(details.body.data.scopes).toHaveLength(0);
  });

  it('refuses consent before the user has signed in', async () => {
    const clientId = (await registerClient()).body.client_id;
    const agent = request.agent(app);
    const uid = await startAuthorization(agent, clientId, pkce().challenge);
    const consent = await agent
      .post(`/api/oauth/interaction/${uid}/consent`)
      .set('Origin', WEB_ORIGIN)
      .send({});
    expect(consent.status).toBe(400);
  });

  it('lets the user decline', async () => {
    const clientId = (await registerClient()).body.client_id;
    const agent = request.agent(app);
    const uid = await startAuthorization(agent, clientId, pkce().challenge);
    const abort = await agent
      .post(`/api/oauth/interaction/${uid}/abort`)
      .set('Origin', WEB_ORIGIN)
      .send({});
    expect(abort.status).toBe(200);
    const resume = await agent.get(new URL(abort.body.data.redirectTo as string).pathname);
    const callback = new URL(resume.headers.location as string);
    expect(callback.searchParams.get('error')).toBe('access_denied');
  });

  it('applies the console password rules and lockout', async () => {
    const { user } = await tenantAdmin();
    const clientId = (await registerClient()).body.client_id;
    const agent = request.agent(app);
    const uid = await startAuthorization(agent, clientId, pkce().challenge);
    const wrong = await agent
      .post(`/api/oauth/interaction/${uid}/login`)
      .set('Origin', WEB_ORIGIN)
      .send({ email: user.email, password: 'wrong-password' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.failedLoginCount).toBe(1);
  });
});

describe('OAuth roles and two-factor', () => {
  it('refuses technicians and disabled users', async () => {
    const tenant = await createTenant();
    const technician = await createUser({ role: 'TECHNICIAN', tenantId: tenant.id });
    const disabled = await createUser({
      role: 'MUNICIPAL_ADMIN',
      tenantId: tenant.id,
      status: 'DISABLED',
    });
    const clientId = (await registerClient()).body.client_id;
    for (const [email, code] of [
      [technician.email, 'ROLE_NOT_ALLOWED'],
      [disabled.email, 'ACCOUNT_DISABLED'],
    ] as const) {
      const agent = request.agent(app);
      const uid = await startAuthorization(agent, clientId, pkce().challenge);
      const response = await agent
        .post(`/api/oauth/interaction/${uid}/login`)
        .set('Origin', WEB_ORIGIN)
        .send({ email, password: TEST_PASSWORD });
      expect(response.status).toBe(403);
      expect(response.body.error.code).toBe(code);
    }
  });

  it('refuses a user whose role requires two-factor but who has not set it up', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    const clientId = (await registerClient()).body.client_id;
    const agent = request.agent(app);
    const uid = await startAuthorization(agent, clientId, pkce().challenge);
    const response = await agent
      .post(`/api/oauth/interaction/${uid}/login`)
      .set('Origin', WEB_ORIGIN)
      .send({ email: admin.email, password: TEST_PASSWORD });
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('MFA_SETUP_REQUIRED');
  });

  it('asks enrolled users for their authenticator code, and the challenge never opens a console session', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    await loginMobile(admin.email); // enrols two-factor through the console flow
    const clientId = (await registerClient()).body.client_id;
    const agent = request.agent(app);
    const uid = await startAuthorization(agent, clientId, pkce().challenge);
    const login = await agent
      .post(`/api/oauth/interaction/${uid}/login`)
      .set('Origin', WEB_ORIGIN)
      .send({ email: admin.email, password: TEST_PASSWORD });
    expect(login.status).toBe(200);
    expect(login.body.data.step).toBe('mfa');
    const challengeToken = login.body.data.challengeToken as string;

    const asConsole = await request(app)
      .post('/api/v1/auth/login/mfa')
      .send({ challengeToken, code: await totpCodeFor(admin.id) });
    expect(asConsole.status).toBe(401);

    const wrong = await agent
      .post(`/api/oauth/interaction/${uid}/mfa`)
      .set('Origin', WEB_ORIGIN)
      .send({ challengeToken, code: '000000' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error.code).toBe('INVALID_MFA_CODE');

    const ok = await agent
      .post(`/api/oauth/interaction/${uid}/mfa`)
      .set('Origin', WEB_ORIGIN)
      .send({ challengeToken, code: await totpCodeFor(admin.id) });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.step).toBe('consent');
    expect(ok.body.data.interaction.signedInAs.role).toBe('SUPER_ADMIN');
  });
});

describe('OAuth tokens', () => {
  it('issues an ES256 JWT for the MCP resource only, with iss in the redirect', async () => {
    const { user } = await tenantAdmin();
    const result = await connect(user.email);
    expect(result.iss).toBe(TEST_ISSUER);
    expect(decodeProtectedHeader(result.accessToken)).toMatchObject({
      alg: 'ES256',
      typ: 'at+jwt',
      kid: TEST_SIGNING_KID,
    });
    const claims = decodeJwt(result.accessToken);
    expect(claims.iss).toBe(TEST_ISSUER);
    expect(claims.aud).toBe(TEST_MCP_RESOURCE);
    expect(claims.sub).toBe(user.id);
    expect(claims.scope).toBe(ALL_SCOPES);
    expect((claims.exp as number) - (claims.iat as number)).toBe(600);
    const session = await prisma.session.findUniqueOrThrow({ where: { id: claims.sid as string } });
    expect(session.client).toBe('mcp');
    expect(session.oauthGrantId).toBeTruthy();
    expect(result.refreshToken).toBeTruthy();
  });

  it('refuses a token request without the PKCE verifier or with a wrong one', async () => {
    const { user } = await tenantAdmin();
    const { code, clientId } = await authorize(user.email);
    const response = await tokenRequest({
      grant_type: 'authorization_code',
      code,
      redirect_uri: REDIRECT_URI,
      client_id: clientId,
      code_verifier: pkce().verifier,
      resource: TEST_MCP_RESOURCE,
    });
    expect(response.status).toBe(400);
    expect(response.body.error).toBe('invalid_grant');
  });

  it('detects authorization code replay and revokes the grant', async () => {
    const { user } = await tenantAdmin();
    const result = await connect(user.email);
    const replay = await tokenRequest({
      grant_type: 'authorization_code',
      code: result.code,
      redirect_uri: REDIRECT_URI,
      client_id: result.clientId,
      code_verifier: result.verifier,
      resource: TEST_MCP_RESOURCE,
    });
    expect(replay.status).toBe(400);
    expect(replay.body.error).toBe('invalid_grant');
    const sid = decodeJwt(result.accessToken).sid as string;
    expect(
      await waitFor(async () =>
        Boolean((await prisma.session.findUniqueOrThrow({ where: { id: sid } })).revokedAt),
      ),
    ).toBe(true);
    expect((await exchange(result.accessToken)).status).toBe(400);
  });

  it('rotates refresh tokens and treats reuse as theft', async () => {
    const { user } = await tenantAdmin();
    const result = await connect(user.email);
    const first = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: result.refreshToken as string,
      client_id: result.clientId,
    });
    expect(first.status, JSON.stringify(first.body)).toBe(200);
    expect(first.body.refresh_token).not.toBe(result.refreshToken);
    expect(decodeJwt(first.body.access_token as string).aud).toBe(TEST_MCP_RESOURCE);

    const reuse = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: result.refreshToken as string,
      client_id: result.clientId,
    });
    expect(reuse.status).toBe(400);
    const next = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: first.body.refresh_token as string,
      client_id: result.clientId,
    });
    expect(next.status).toBe(400);
  });

  it('is never accepted by the API directly (no token passthrough)', async () => {
    const { user } = await tenantAdmin();
    const { accessToken } = await connect(user.email);
    const response = await request(app)
      .get('/api/v1/poles')
      .set('Authorization', `Bearer ${accessToken}`);
    expect(response.status).toBe(401);
  });
});

describe('Token exchange', () => {
  it('returns a short delegated API token for the same user and session', async () => {
    const { user } = await tenantAdmin();
    const { accessToken } = await connect(user.email);
    const response = await exchange(accessToken);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
    expect(response.body.issued_token_type).toBe(TOKEN_EXCHANGE.accessTokenType);
    expect(response.body.expires_in).toBeLessThanOrEqual(300);
    const delegated = decodeJwt(response.body.access_token as string);
    const subject = decodeJwt(accessToken);
    expect(delegated.sub).toBe(user.id);
    expect(delegated.sid).toBe(subject.sid);
    expect(delegated.aud).toBe('smart-light');
    expect(delegated.act).toEqual({ sub: MCP_CLIENT });
    expect(delegated.scope).toBe(ALL_SCOPES);
    expect(delegated.exp as number).toBeLessThanOrEqual(subject.exp as number);
  });

  it('can only narrow scopes, never widen them', async () => {
    const { user } = await tenantAdmin();
    const { accessToken, scope } = await connect(user.email, { scope: 'lighting:read' });
    expect(scope).toBe('lighting:read');

    const widen = await exchange(accessToken, { scope: 'lighting:read alerts:read' });
    expect(widen.status).toBe(400);
    expect(widen.body.error).toBe('invalid_scope');

    const invented = await exchange(accessToken, { scope: 'lighting:write' });
    expect(invented.status).toBe(400);

    const same = await exchange(accessToken, { scope: 'lighting:read' });
    expect(same.status).toBe(200);
    expect(decodeJwt(same.body.access_token as string).scope).toBe('lighting:read');
  });

  it('is reserved for the MCP server client with its secret', async () => {
    const { user } = await tenantAdmin();
    const { accessToken, clientId } = await connect(user.email);

    const wrongSecret = await exchange(accessToken, {}, 'not-the-secret-not-the-secret-123');
    expect(wrongSecret.status).toBe(401);
    expect(wrongSecret.body.error).toBe('invalid_client');

    const publicClient = await tokenRequest({
      grant_type: TOKEN_EXCHANGE.grantType,
      client_id: clientId,
      subject_token: accessToken,
      subject_token_type: TOKEN_EXCHANGE.accessTokenType,
      audience: TOKEN_EXCHANGE.apiAudience,
    });
    expect(publicClient.status).toBe(400);
    expect(publicClient.body.error).toBe('unauthorized_client');
  });

  it('refuses wrong audiences and subject tokens that are not MCP access tokens', async () => {
    const { user } = await tenantAdmin();
    const { accessToken } = await connect(user.email);
    expect((await exchange(accessToken, { audience: 'something-else' })).body.error).toBe(
      'invalid_target',
    );

    const consoleToken = (await loginMobile(user.email)).accessToken;
    expect((await exchange(consoleToken)).body.error).toBe('invalid_grant');

    const delegated = await delegatedToken(accessToken);
    expect((await exchange(delegated)).body.error).toBe('invalid_grant');

    const tampered = `${accessToken.slice(0, -4)}AAAA`;
    expect((await exchange(tampered)).body.error).toBe('invalid_grant');
  });
});

describe('Delegated API access', () => {
  it('reaches the read-only endpoints on the allowlist', async () => {
    const { user } = await tenantAdmin();
    const token = await delegatedToken((await connect(user.email)).accessToken);
    for (const path of [
      '/api/v1/dashboard/summary',
      '/api/v1/dashboard/activity',
      '/api/v1/zones',
      '/api/v1/poles?pageSize=5',
      '/api/v1/devices',
      '/api/v1/schedules',
      '/api/v1/alerts',
      '/api/v1/reports/summary',
      '/api/v1/reports/breakdown',
      '/api/v1/work-orders',
      '/api/v1/spare-parts',
    ]) {
      const response = await request(app).get(path).set('Authorization', `Bearer ${token}`);
      expect(response.status, `${path} ${JSON.stringify(response.body)}`).toBe(200);
    }
  });

  it('is refused on authentication, session, user, write and other endpoints', async () => {
    const { user } = await tenantAdmin();
    const token = await delegatedToken((await connect(user.email)).accessToken);
    const auth = { Authorization: `Bearer ${token}` };
    const cases: [string, string][] = [
      ['get', '/api/v1/auth/me'],
      ['get', '/api/v1/auth/sessions'],
      ['post', '/api/v1/auth/sessions/revoke-others'],
      ['post', '/api/v1/auth/change-password'],
      ['post', '/api/v1/auth/logout'],
      ['get', '/api/v1/auth/mfa'],
      ['get', '/api/v1/users'],
      ['get', '/api/v1/agencies'],
      ['get', '/api/v1/audit'],
      ['get', '/api/v1/complaints'],
      ['get', '/api/v1/poles/map'],
      ['get', '/api/v1/reports/work-orders.csv'],
      ['get', '/api/v1/notifications'],
      ['get', '/api/v1/tenants'],
      ['post', '/api/v1/poles'],
      ['post', '/api/v1/lighting/commands'],
      ['post', '/api/v1/work-orders'],
      ['patch', `/api/v1/users/${user.id}`],
      ['delete', `/api/v1/schedules/${user.id}`],
    ];
    for (const [method, path] of cases) {
      const response = await (
        request(app) as unknown as Record<string, (p: string) => request.Test>
      )[method]!(path)
        .set(auth)
        .send({});
      expect(response.status, `${method} ${path}`).toBe(403);
      expect(response.body.error.code, `${method} ${path}`).toBe('DELEGATED_ACCESS_DENIED');
    }
  });

  it('enforces the endpoint scope', async () => {
    const { user } = await tenantAdmin();
    const token = await delegatedToken(
      (await connect(user.email, { scope: 'lighting:read' })).accessToken,
    );
    const alerts = await request(app).get('/api/v1/alerts').set('Authorization', `Bearer ${token}`);
    expect(alerts.status).toBe(403);
    expect(alerts.body.error.code).toBe('INSUFFICIENT_SCOPE');
    const poles = await request(app).get('/api/v1/poles').set('Authorization', `Bearer ${token}`);
    expect(poles.status).toBe(200);
  });

  it('is only accepted as a Bearer header, never as a cookie', async () => {
    const { user } = await tenantAdmin();
    const token = await delegatedToken((await connect(user.email)).accessToken);
    const response = await request(app).get('/api/v1/poles').set('Cookie', `sl_at=${token}`);
    expect(response.status).toBe(401);
  });

  it('keeps tenant isolation', async () => {
    const { user } = await tenantAdmin();
    const other = await createTenant();
    const token = await delegatedToken((await connect(user.email)).accessToken);
    for (const path of [
      `/api/v1/poles?tenantId=${other.id}`,
      `/api/v1/dashboard/summary?tenantId=${other.id}`,
      `/api/v1/alerts?tenantId=${other.id}`,
    ]) {
      const response = await request(app).get(path).set('Authorization', `Bearer ${token}`);
      expect(response.status, path).toBe(403);
    }
  });

  it('makes a SUPER_ADMIN name the municipality', async () => {
    const admin = await createUser({ role: 'SUPER_ADMIN' });
    await loginMobile(admin.email); // enrol two-factor
    const tenant = await createTenant();
    const token = await delegatedToken((await connect(admin.email)).accessToken);
    const without = await request(app).get('/api/v1/poles').set('Authorization', `Bearer ${token}`);
    expect(without.status).toBe(400);
    expect(without.body.error.code).toBe('TENANT_REQUIRED');
    const named = await request(app)
      .get(`/api/v1/poles?tenantId=${tenant.id}`)
      .set('Authorization', `Bearer ${token}`);
    expect(named.status).toBe(200);
  });

  it('keeps agency-manager limits', async () => {
    const tenant = await createTenant();
    const agency = await prisma.agency.create({
      data: { tenantId: tenant.id, name: 'Contractor A', type: 'CONTRACTOR' },
    });
    const manager = await createUser({
      role: 'AGENCY_MANAGER',
      tenantId: tenant.id,
      agencyId: agency.id,
    });
    const token = await delegatedToken((await connect(manager.email)).accessToken);
    const auth = { Authorization: `Bearer ${token}` };
    expect((await request(app).get('/api/v1/reports/summary').set(auth)).status).toBe(403);
    expect((await request(app).get('/api/v1/devices').set(auth)).status).toBe(403);
    expect((await request(app).get('/api/v1/work-orders').set(auth)).status).toBe(200);
  });
});

describe('Consent follows the role', () => {
  async function agencyManager() {
    const tenant = await createTenant();
    const agency = await prisma.agency.create({
      data: { tenantId: tenant.id, name: 'Contractor B', type: 'CONTRACTOR' },
    });
    return createUser({ role: 'AGENCY_MANAGER', tenantId: tenant.id, agencyId: agency.id });
  }

  async function consentScreen(email: string) {
    const clientId = (await registerClient()).body.client_id;
    const agent = request.agent(app);
    const uid = await startAuthorization(agent, clientId, pkce().challenge, ALL_SCOPES);
    const step = await agent
      .post(`/api/oauth/interaction/${uid}/login`)
      .set('Origin', WEB_ORIGIN)
      .send({ email, password: TEST_PASSWORD });
    expect(step.status, JSON.stringify(step.body)).toBe(200);
    return step.body.data.interaction;
  }

  it('shows a municipal admin every requested read permission', async () => {
    const { user } = await tenantAdmin();
    const screen = await consentScreen(user.email);
    expect(screen.scopes.map((item: { scope: string }) => item.scope)).toEqual(
      ALL_SCOPES.split(' '),
    );
    expect(screen.withheldScopes).toEqual([]);
    expect(screen.roleLimits).toEqual([]);
  });

  it('shows an agency manager only what the role can read, and grants only that', async () => {
    const manager = await agencyManager();
    const screen = await consentScreen(manager.email);
    expect(screen.scopes.map((item: { scope: string }) => item.scope)).toEqual([
      'lighting:read',
      'alerts:read',
      'workorders:read',
      'inventory:read',
    ]);
    expect(screen.withheldScopes).toEqual(['reports:read']);
    expect(screen.roleLimits).toEqual(['controllerList']);

    const result = await connect(manager.email, { scope: ALL_SCOPES });
    expect(result.scope.split(' ')).not.toContain('reports:read');
    expect(decodeJwt(result.accessToken).scope).not.toMatch(/reports:read/);
    const delegated = await exchange(result.accessToken);
    expect(delegated.body.scope).not.toMatch(/reports:read/);
    expect((await exchange(result.accessToken, { scope: 'reports:read' })).body.error).toBe(
      'invalid_scope',
    );
    const reports = await request(app)
      .get('/api/v1/reports/summary')
      .set('Authorization', `Bearer ${delegated.body.access_token as string}`);
    expect(reports.status).toBe(403);
    expect(reports.body.error.code).toBe('INSUFFICIENT_SCOPE');
  });

  it('refuses consent when the role can grant none of the requested permissions', async () => {
    const manager = await agencyManager();
    const clientId = (await registerClient()).body.client_id;
    const agent = request.agent(app);
    const uid = await startAuthorization(agent, clientId, pkce().challenge, 'reports:read');
    const step = await agent
      .post(`/api/oauth/interaction/${uid}/login`)
      .set('Origin', WEB_ORIGIN)
      .send({ email: manager.email, password: TEST_PASSWORD });
    expect(step.body.data.interaction.scopes).toEqual([]);
    expect(step.body.data.interaction.withheldScopes).toEqual(['reports:read']);
    const consent = await agent
      .post(`/api/oauth/interaction/${uid}/consent`)
      .set('Origin', WEB_ORIGIN)
      .send({});
    expect(consent.status).toBe(400);
    expect(consent.body.error.code).toBe('OAUTH_NO_SCOPE');
  });

  it('narrows delegated access when the role is lowered after consent', async () => {
    const { tenant, user } = await tenantAdmin();
    const result = await connect(user.email);
    const agency = await prisma.agency.create({
      data: { tenantId: tenant.id, name: 'Contractor C', type: 'CONTRACTOR' },
    });
    await prisma.user.update({
      where: { id: user.id },
      data: { role: 'AGENCY_MANAGER', agencyId: agency.id },
    });
    const delegated = await exchange(result.accessToken);
    expect(delegated.status).toBe(200);
    expect(delegated.body.scope.split(' ')).not.toContain('reports:read');
  });
});

describe('AI assistant connections in Settings', () => {
  it('lists connections separately from signed-in devices', async () => {
    const { user } = await tenantAdmin();
    const clientId = (await registerClient([REDIRECT_URI], { client_name: 'Test assistant' })).body
      .client_id;
    await connect(user.email, { clientId });
    const consoleAuth = await bearerFor(user.email);
    const list = await request(app).get('/api/v1/auth/mcp-connections').set(consoleAuth);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0].clientName).toBe('Test assistant');
    expect(list.body.data[0].scopes).toEqual(ALL_SCOPES.split(' '));
    const devices = await request(app).get('/api/v1/auth/sessions').set(consoleAuth);
    expect(devices.body.data.every((row: { client: string }) => row.client !== 'mcp')).toBe(true);
  });

  it('disconnects one assistant at once, including cached delegated tokens', async () => {
    const { user } = await tenantAdmin();
    const first = await connect(user.email);
    const second = await connect(user.email);
    const cached = await delegatedToken(first.accessToken);
    const consoleAuth = await bearerFor(user.email);
    const list = await request(app).get('/api/v1/auth/mcp-connections').set(consoleAuth);
    expect(list.body.data).toHaveLength(2);
    const firstSid = decodeJwt(first.accessToken).sid as string;

    const revoke = await request(app)
      .post(`/api/v1/auth/mcp-connections/${firstSid}/revoke`)
      .set(consoleAuth);
    expect(revoke.status).toBe(200);

    expect(
      (await request(app).get('/api/v1/poles').set('Authorization', `Bearer ${cached}`)).status,
    ).toBe(401);
    expect((await exchange(first.accessToken)).body.error).toBe('invalid_grant');
    if (first.refreshToken) {
      const refresh = await tokenRequest({
        grant_type: 'refresh_token',
        refresh_token: first.refreshToken,
        client_id: first.clientId,
      });
      expect(refresh.body.error).toBe('invalid_grant');
    }
    // The other connection keeps working.
    expect((await exchange(second.accessToken)).status).toBe(200);
    const after = await request(app).get('/api/v1/auth/mcp-connections').set(consoleAuth);
    expect(after.body.data).toHaveLength(1);
    const audit = await prisma.auditLog.findFirst({
      where: { actorId: user.id, action: 'oauth.grant_revoked' },
    });
    expect(audit).not.toBeNull();
  });

  it("cannot touch another person's connection", async () => {
    const { user } = await tenantAdmin();
    const other = await tenantAdmin();
    const result = await connect(user.email);
    const sid = decodeJwt(result.accessToken).sid as string;
    const revoke = await request(app)
      .post(`/api/v1/auth/mcp-connections/${sid}/revoke`)
      .set(await bearerFor(other.user.email));
    expect(revoke.status).toBe(404);
    expect((await exchange(result.accessToken)).status).toBe(200);
  });

  it('is out of reach for delegated assistant tokens', async () => {
    const { user } = await tenantAdmin();
    const result = await connect(user.email);
    const sid = decodeJwt(result.accessToken).sid as string;
    const auth = { Authorization: `Bearer ${await delegatedToken(result.accessToken)}` };
    const list = await request(app).get('/api/v1/auth/mcp-connections').set(auth);
    expect(list.status).toBe(403);
    expect(list.body.error.code).toBe('DELEGATED_ACCESS_DENIED');
    const revoke = await request(app).post(`/api/v1/auth/mcp-connections/${sid}/revoke`).set(auth);
    expect(revoke.status).toBe(403);
  });
});

describe('Revocation takes effect immediately, including cached delegated tokens', () => {
  it('when the user signs out other devices', async () => {
    const { user } = await tenantAdmin();
    const { accessToken } = await connect(user.email);
    const cached = await delegatedToken(accessToken);
    const consoleAuth = await bearerFor(user.email);
    const revoke = await request(app).post('/api/v1/auth/sessions/revoke-others').set(consoleAuth);
    expect(revoke.status).toBe(200);
    expect(
      (await request(app).get('/api/v1/poles').set('Authorization', `Bearer ${cached}`)).status,
    ).toBe(401);
    expect((await exchange(accessToken)).body.error).toBe('invalid_grant');
  });

  it('when the grant is revoked through the revocation endpoint', async () => {
    const { user } = await tenantAdmin();
    const result = await connect(user.email);
    const cached = await delegatedToken(result.accessToken);
    const revoke = await request(app)
      .post('/api/oauth/token/revocation')
      .type('form')
      .send({ token: result.refreshToken as string, client_id: result.clientId });
    expect(revoke.status).toBe(200);
    expect(
      await waitFor(
        async () =>
          (await request(app).get('/api/v1/poles').set('Authorization', `Bearer ${cached}`))
            .status === 401,
      ),
    ).toBe(true);
    expect((await exchange(result.accessToken)).body.error).toBe('invalid_grant');
  });

  it('when the user is disabled', async () => {
    const { user } = await tenantAdmin();
    const result = await connect(user.email);
    const cached = await delegatedToken(result.accessToken);
    await prisma.user.update({ where: { id: user.id }, data: { status: 'DISABLED' } });
    expect(
      (await request(app).get('/api/v1/poles').set('Authorization', `Bearer ${cached}`)).status,
    ).toBe(401);
    expect((await exchange(result.accessToken)).body.error).toBe('invalid_grant');
    const refresh = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: result.refreshToken as string,
      client_id: result.clientId,
    });
    expect(refresh.status).toBe(400);
  });

  it('when the municipality is suspended', async () => {
    const { user, tenant } = await tenantAdmin();
    const result = await connect(user.email);
    const cached = await delegatedToken(result.accessToken);
    await prisma.tenant.update({ where: { id: tenant.id }, data: { status: 'SUSPENDED' } });
    expect(
      (await request(app).get('/api/v1/poles').set('Authorization', `Bearer ${cached}`)).status,
    ).toBe(401);
    expect((await exchange(result.accessToken)).body.error).toBe('invalid_grant');
    const refresh = await tokenRequest({
      grant_type: 'refresh_token',
      refresh_token: result.refreshToken as string,
      client_id: result.clientId,
    });
    expect(refresh.status).toBe(400);
  });

  it('when the user role changes to one that cannot connect', async () => {
    const { user } = await tenantAdmin();
    const result = await connect(user.email);
    await prisma.user.update({ where: { id: user.id }, data: { role: 'TECHNICIAN' } });
    expect((await exchange(result.accessToken)).body.error).toBe('invalid_grant');
  });
});
