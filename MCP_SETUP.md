# MCP Setup — AI assistant access (Phase 1, read-only)

**Decision (2026-12-24): the MCP integration is strictly read-only, permanently.** AI assistants
only retrieve, analyse and report. Every operational decision and every device control stays in
the SmartLight application. No write scope, write tool or control endpoint exists or is planned.

Status: implemented and tested **locally only** on branch `feat/mcp-phase1` (worktree
`SmartLight-mcp`). Nothing is deployed, no production database is migrated, and no
device can be controlled through MCP.

---

## 1. Architecture

```text
 Claude / ChatGPT (cloud)                 Browser of the municipal user
        │  MCP over HTTPS (Bearer = MCP token, aud = MCP URL)     │ OAuth sign-in + consent
        ▼                                                          ▼
 ┌──────────────────────┐   token exchange (RFC 8693)   ┌──────────────────────────────────┐
 │ apps/mcp             │ ─────────────────────────────▶│ www.aiapplewala.com (Vercel)      │
 │ Express + MCP SDK    │   client_secret_basic          │  /oauth/[uid]  sign-in + consent  │
 │ stateless Streamable │                                │  /api/*  ──proxy──┐               │
 │ HTTP, 17 GET tools   │                                └───────────────────│───────────────┘
 │ no DB, no MQTT       │  GET /api/v1/... (Bearer =                          ▼
 └──────────┬───────────┘  delegated API token, 5 min)   ┌──────────────────────────────────┐
            └───────────────────────────────────────────▶│ apps/api (Render)                 │
                                                          │  /api/oauth  oidc-provider (AS)   │
                                                          │  authenticate: session + user +   │
                                                          │  tenant checks, delegated-token   │
                                                          │  endpoint allowlist + scopes      │
                                                          └──────────────┬───────────────────┘
                                                                         ▼
                                                              PostgreSQL (Neon)  ← MQTT worker (unchanged)
```

- The **API is the only authorization server and the only data owner.** `apps/mcp` is a
  thin adapter: it verifies MCP tokens, exchanges them, calls the REST API and shapes answers.
- The MCP token is **never** accepted by the API (different audience, algorithm and key).
  The API only accepts the short delegated token from the token exchange: no token passthrough.

## 2. Files

Created:

| Path                                                                       | Purpose                                                                                    |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `apps/api/src/modules/oauth/oauth.provider.ts`                             | oidc-provider configuration (PKCE S256, RFC 8707, DCR policy, JWT access tokens, rotation) |
| `apps/api/src/modules/oauth/oauth.module.ts`                               | Mounts `/api/oauth`, pins public URLs to `OAUTH_ISSUER`, RFC 8414 aliases                  |
| `apps/api/src/modules/oauth/oauth.interaction.ts`                          | Sign-in, two-factor, consent, decline endpoints for the console page                       |
| `apps/api/src/modules/oauth/oauth.token-exchange.ts`                       | RFC 8693 grant (MCP server client only, scopes can only narrow)                            |
| `apps/api/src/modules/oauth/oauth.adapter.ts`                              | Prisma storage; a grant only exists while its API session is usable                        |
| `apps/api/src/modules/oauth/oauth.accounts.ts`                             | Account lookup (active user, active tenant, allowed role)                                  |
| `apps/api/src/modules/oauth/oauth.policy.ts`                               | Redirect-URI allowlist, CORS for local tools                                               |
| `apps/api/src/modules/oauth/oauth.connections.ts`                          | `GET /v1/auth/mcp-connections`, `POST /v1/auth/mcp-connections/{id}/revoke`                |
| `packages/ui/src/components/McpConnections.tsx`                            | `McpConnectionsList` (list + per-connection disconnect with confirmation)                  |
| `apps/{municipal-admin,super-admin}/src/components/McpConnectionsCard.tsx` | Settings card "AI assistant connections" (one extra card, nothing else changed)            |
| `apps/api/src/middlewares/delegated-access.ts`                             | Explicit endpoint allowlist with per-endpoint scope                                        |
| `apps/api/scripts/oauth-keys.mjs`                                          | Generates/persists signing key, cookie key, client secret into `.env` without printing     |
| `apps/api/test/oauth.test.ts`, `oauth-env.ts`                              | 52 OAuth / delegation / revocation tests                                                   |
| `packages/db/prisma/migrations/20261224120000_mcp_oauth/`                  | Additive migration: `oauth_records` table + nullable `sessions.oauthGrantId`               |
| `packages/shared/src/api/mcp.ts`                                           | Scopes, allowed roles, `DEVICE_STALE_MS`, freshness rule, OAuth page contracts             |
| `apps/municipal-admin/src/app/oauth/[uid]/page.tsx`                        | Sign-in + consent page (English/Hindi)                                                     |
| `apps/mcp/**`                                                              | MCP server workspace (`src/`, `test/`, `.env.example`)                                     |
| `infra/deployment/render.mcp.example.yaml`                                 | Render plan (not a blueprint, not deployed)                                                |
| `MCP_SETUP.md`                                                             | This document                                                                              |

Modified (minimal, backward compatible):

| Path                                                                     | Change                                                                                                         |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/app.ts`                                                    | Mount OAuth only when `OAUTH_ENABLED=true`                                                                     |
| `apps/api/src/config/env.ts`                                             | `OAUTH_*` variables, validated together at startup                                                             |
| `apps/api/src/middlewares/authenticate.ts`                               | Delegated tokens: Bearer only, allowlist + scope, must belong to an `mcp` session                              |
| `apps/api/src/modules/auth/tokens.ts`, `auth.context.ts`                 | Optional `scope` + `act` claims (`signDelegatedAccessToken`)                                                   |
| `apps/api/src/modules/auth/auth.service.ts`                              | `verifyCredentials` extracted from `login` (same behaviour)                                                    |
| `apps/api/src/modules/auth/mfa.service.ts`                               | Shared code check extracted; `verifyChallengeCode` for OAuth; MCP challenges can never become console sessions |
| `packages/db/prisma/schema.prisma`                                       | `OAuthRecord` model, `Session.oauthGrantId`                                                                    |
| `apps/municipal-admin/next.config.ts`                                    | Two root well-known rewrites (only when `API_PROXY_TARGET` is set)                                             |
| `apps/municipal-admin/src/lib/freshness.ts`                              | `STALE_MS` now re-exports the shared `DEVICE_STALE_MS` (same 15 min)                                           |
| `apps/municipal-admin/messages/{en,hi}.json`                             | `OAuth` and `AiConnections` strings (additions only)                                                           |
| `apps/super-admin/messages/{en,hi}.json`                                 | `AiConnections` strings (additions only)                                                                       |
| `apps/{municipal-admin,super-admin}/src/app/(console)/settings/page.tsx` | One line: the AI connections card after the security cards                                                     |
| `apps/api/src/modules/auth/mfa.service.ts` (sessions)                    | Signed-in devices list no longer shows `mcp` sessions (they have their own card)                               |
| `apps/api/src/routes/index.ts`                                           | Mounts the connections router                                                                                  |
| `packages/ui/src/index.ts`                                               | Exports `McpConnectionsList`                                                                                   |
| `*.env.example`, root `package.json`                                     | Documentation; `dev:mcp`, `build:mcp` scripts                                                                  |

Not touched: dashboard UI/UX, MQTT topics/payloads, firmware, IoT worker, existing records,
`infra/deployment/render.yaml`.

## 3. Dependencies (versions verified on this laptop, Node v22.14.0)

| Package                           | Version                           | Where    | Notes                                                                                                   |
| --------------------------------- | --------------------------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `oidc-provider`                   | 9.16.3 (exact)                    | apps/api | MIT. ESM-only: loaded lazily, only when `OAUTH_ENABLED=true`, via Node's `require(esm)` (Node ≥ 22.12). |
| `@types/oidc-provider`            | 9.16.1 (exact, dev)               | apps/api |                                                                                                         |
| `@modelcontextprotocol/sdk`       | 1.32.3 (exact)                    | apps/mcp | Node ≥ 18, zod ^3.25 \|\| ^4 (repo uses zod 4.6).                                                       |
| `@modelcontextprotocol/inspector` | 0.21.2 (via `npx`, not installed) | testing  | 2.x needs Node ≥ 22.23; 0.21.x supports 22.14.                                                          |

Everything else (`express`, `jose`, `zod`, `dotenv`, `supertest`, `vitest`, `tsx`) already existed
in the monorepo.

## 4. Authentication and authorization

**Flow** (OAuth 2.1, authorization code + PKCE S256 only):

1. The assistant calls `POST /mcp` without a token → `401` with
   `WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp", scope="..."`.
2. It reads the protected-resource metadata (RFC 9728) → `authorization_servers: [OAUTH_ISSUER]`.
3. It reads authorization-server metadata, available at all three discovery locations:
   `/.well-known/oauth-authorization-server/api/oauth`, `/.well-known/openid-configuration/api/oauth`,
   `/api/oauth/.well-known/openid-configuration` (issuer matches exactly).
4. Dynamic client registration (`/api/oauth/reg`); only approved redirect URIs are accepted.
5. Browser → `/api/oauth/auth?...&resource=<MCP URL>&code_challenge=...` → console page `/oauth/<uid>`.
6. The user signs in with the **console password rules** (lockout after 5 failures, audit log) and,
   if enrolled, their **authenticator code**. Accounts whose role requires two-factor but who have
   not enrolled are refused (`MFA_SETUP_REQUIRED`); enrolment is only possible in the console.
7. Consent screen shows the municipality, the return host and **only the permissions the person's
   role can grant** (requested ∩ role). Requested permissions the role lacks are listed under "Not
   included for your role" and recorded as rejected; parts of a granted permission the API still
   refuses for the role are listed too. Approving creates the OAuth grant **and an API session**
   (`client = mcp`, `oauthGrantId = grant`). If nothing is left to grant, "Allow" is disabled and the
   API refuses (`OAUTH_NO_SCOPE`).
8. Redirect back with `code`, `state` and `iss` (RFC 9207); code + verifier → MCP access token
   (ES256 JWT, `aud` = MCP URL, 10 min, `sid` = the API session) + rotating refresh token.
9. Per tool call, `apps/mcp` exchanges the MCP token (cached ≤ 5 min) for a delegated API token
   (HS256, existing format, plus `scope` and `act: {sub: "smart-light-mcp"}`).

**Who can connect, and what each role can grant** (`MCP_ROLE_SCOPES` in `packages/shared`, mirroring
the API's route guards in `apps/api/src/lib/roles.ts`):

| Role                                               | Grantable scopes                                            | Still refused by the API inside a scope |
| -------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------- |
| SUPER_ADMIN, MUNICIPAL_ADMIN, SUPERVISOR, OPERATOR | all five                                                    | —                                       |
| AGENCY_MANAGER                                     | lighting:read, alerts:read, workorders:read, inventory:read | controller list (`/devices`)            |
| TECHNICIAN, citizens                               | cannot connect (`ROLE_NOT_ALLOWED`)                         | —                                       |

The role is applied three times: at consent, at every token exchange (a role lowered after consent
narrows the delegated token at once), and by the API's own role checks on every request. Tenant users
are pinned to their tenant, agency managers to their agency's data, SUPER_ADMIN must pass `tenantId`.

**Scopes (read only; no write scope exists):** `lighting:read`, `alerts:read`, `reports:read`,
`workorders:read`, `inventory:read`.

**Delegated-token allowlist** (everything else → `403 DELEGATED_ACCESS_DENIED`):

| Method + path (`/api/v1`)                                                                                                                                                               | Scope           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| GET `/dashboard/summary`, `/dashboard/activity`, `/zones`, `/poles`, `/poles/by-code/{code}`, `/poles/{uuid}`, `/poles/{uuid}/live`, `/poles/{uuid}/commands`, `/devices`, `/schedules` | lighting:read   |
| GET `/alerts`                                                                                                                                                                           | alerts:read     |
| GET `/reports/summary`, `/reports/breakdown`                                                                                                                                            | reports:read    |
| GET `/work-orders`, `/work-orders/{uuid}`                                                                                                                                               | workorders:read |
| GET `/spare-parts`                                                                                                                                                                      | inventory:read  |

Auth, password, sessions, MFA, users, agencies, audit, complaints, notifications, tenants, CSV
export, `/poles/map`, every POST/PATCH/PUT/DELETE and any future endpoint are refused by default.

**Revocation is immediate**, including cached delegated tokens, because the API checks the session,
user status and tenant status on every request and the OAuth adapter hides a grant whose session is
unusable:

| Event                                                         | Effect                                                                                                                                                    |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings → AI assistant connections → Disconnect (one)        | That session, grant, refresh tokens and codes removed → API 401, exchange and refresh fail; other connections keep working; audited `oauth.grant_revoked` |
| "Sign out other devices" in the console                       | All MCP sessions revoked → API 401, exchange and refresh fail                                                                                             |
| Token revocation endpoint / refresh-token reuse / code replay | Grant revoked → its API session revoked                                                                                                                   |
| User disabled, role changed to TECHNICIAN                     | Exchange, refresh and API calls fail                                                                                                                      |
| Municipality suspended                                        | Same                                                                                                                                                      |

**Discovery metadata** advertises only what is offered and tested: `response_types` `code`,
`response_modes` `query` (other modes and POST to `/auth` are refused), PKCE `S256`, grants
`authorization_code` / `refresh_token` / token exchange, client auth `none` / `client_secret_basic` /
`client_secret_post`, revocation, registration, `iss` in the response. Pushed authorization requests,
DPoP, JWT client authentication, introspection, userinfo and logout are switched off. The `openid`
scope and ID-token fields remain because oidc-provider always supports OpenID Connect sign-in; an ID
token carries only `sub`, `sid` and standard times, no personal data.

**Keys:** the ES256 signing key (`OAUTH_JWKS`) and cookie keys are read from the environment, so they
survive restarts; the public key id is stable (tested).

## 5. Tool inventory and API mapping

All tools: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`,
`openWorldHint: false`; output schemas built from the shared Zod contracts; answers are validated
against those contracts (unknown fields dropped; mismatches become `UNEXPECTED_RESPONSE`).

| Tool                     | API call                              | Scope           | Added by the MCP layer                                                                 |
| ------------------------ | ------------------------------------- | --------------- | -------------------------------------------------------------------------------------- |
| get_city_overview        | GET /v1/dashboard/summary             | lighting:read   | notes on `devices.online` and measured power                                           |
| get_activity_trend       | GET /v1/dashboard/activity            | lighting:read   | `historyCoverage`                                                                      |
| list_zones               | GET /v1/zones                         | lighting:read   |                                                                                        |
| search_poles             | GET /v1/poles (pageSize ≤ 50)         | lighting:read   | per-pole `connectivity.freshness`                                                      |
| get_pole_by_code         | GET /v1/poles/by-code/{code}          | lighting:read   | freshness                                                                              |
| get_pole_details         | GET /v1/poles/{id} (id or code)       | lighting:read   | freshness                                                                              |
| get_pole_live_status     | GET /v1/poles/{id}/live               | lighting:read   | `assessment`: connectivity vs telemetry age, `isLive`, `notReported`, bounded readings |
| get_pole_command_history | GET /v1/poles/{id}/commands           | lighting:read   | status meanings (SENT ≠ executed)                                                      |
| list_devices             | GET /v1/devices                       | lighting:read   | per-controller freshness                                                               |
| list_alerts              | GET /v1/alerts                        | alerts:read     | pole code → id                                                                         |
| list_schedules           | GET /v1/schedules                     | lighting:read   |                                                                                        |
| get_energy_report        | GET /v1/reports/summary (7/30/90/365) | reports:read    | `historyCoverage`                                                                      |
| get_report_breakdown     | GET /v1/reports/breakdown             | reports:read    | `historyCoverage`                                                                      |
| list_work_orders         | GET /v1/work-orders                   | workorders:read | contact details masked                                                                 |
| get_work_order           | GET /v1/work-orders/{id}              | workorders:read | citizen text withheld, contact details masked                                          |
| list_spare_parts         | GET /v1/spare-parts                   | inventory:read  |                                                                                        |
| get_system_health        | GET /api/health + /api/health/ready   | lighting:read   | worker/broker state reported as unknown                                                |

**Data accuracy rules**

- Freshness (`DEVICE_STALE_MS` = 15 min, shared with the consoles): `fresh` (flagged online and
  reported ≤ 15 min ago), `stale` (flagged online but silent longer), `offline`, `unknown`.
- Live status separates **connectivity** (`lastSeenAt`) from **telemetry** (`lastTelemetryAt`,
  the measurement time) and gives the age in seconds; `isLive` is true only when both are fresh.
- Values are passed through as reported. Power is never computed from V × I; `powerFactor` stays null
  when not reported; missing measurements are listed in `notReported`.
- History before `HISTORY_START_DATE` (2026-12-23, the move to Neon) is reported as **missing, not
  zero** (`historyCoverage.complete = false`).
- Free text is listed in `untrustedTextFields` and the server instructions tell the model it is data.
- Citizen-written work-order descriptions are withheld; phone numbers and e-mail addresses in other
  free text are masked. Complaints (citizen phone numbers) are not exposed at all.

## 6. Local development

Prerequisites: Node 22.14+, `npm ci` in the worktree.

```bash
# 1. Isolated local database for this worktree (port 5434), keep this terminal open
DEV_DB_PORT=5434 node packages/db/scripts/dev-db.mjs
# packages/db/.env  → DATABASE_URL=postgresql://smart_light:smart_light_dev@localhost:5434/smart_light_dev
npm run migrate:deploy
cd packages/db && npx tsx prisma/seed.ts && npx tsx prisma/demo-data.ts && cd ../..

# 2. API (.env from apps/api/.env.example with DATABASE_URL on 5434, OAUTH_ENABLED=true,
#    OAUTH_ISSUER=http://localhost:3001/api/oauth, OAUTH_MCP_RESOURCE=http://localhost:4100/mcp)
node apps/api/scripts/oauth-keys.mjs --api apps/api/.env --mcp apps/mcp/.env
npm run dev:api                                   # http://localhost:4000

# 3. Console with the production-like proxy (apps/municipal-admin/.env.local:
#    NEXT_PUBLIC_API_BASE_URL=/api, API_PROXY_TARGET=http://localhost:4000)
npm run dev:municipal                             # http://localhost:3001

# 4. MCP server (apps/mcp/.env from .env.example)
npm run build -w @smart-light/shared
npm run dev:mcp                                   # http://localhost:4100/mcp
```

Local MCP endpoint: **`http://localhost:4100/mcp`**. Demo sign-in: any seeded staff account
(e.g. `admin@indore.smartlight.local`; password is the local seed default, see `prisma/seed.ts`).

### Manual browser test with MCP Inspector (OAuth login + consent)

Requires the four local servers above (database 5434, API 4000, console 3001, MCP 4100).

1. In a new terminal run `npx @modelcontextprotocol/inspector@0.21.2`. It prints a URL like
   `http://localhost:6274/?MCP_PROXY_AUTH_TOKEN=...`; open **that exact URL** (use `localhost`, not
   `127.0.0.1`, because the allowed origin and callback are `http://localhost:6274`).
2. Left panel: **Transport Type** = `Streamable HTTP`, **URL** = `http://localhost:4100/mcp`,
   **Connection Type** = `Direct` or `Via Proxy` (both were tested).
3. Click **Open Auth Settings** → **Quick OAuth Flow** (or **Guided OAuth Flow** to watch each step:
   metadata discovery → client registration → authorization → token).
4. The browser goes to `http://localhost:3001/oauth/<id>` (the Smart Light page). Sign in, for example
   with `admin@indore.smartlight.local` and the local seed password. Accounts with two-factor are
   asked for the authenticator code.
5. Check the consent screen: municipality, return host `localhost:6274`, five read permissions and the
   read-only notice. Click **Allow**. You return to the Inspector with "Authentication successful".
6. Click **Connect**, then **Tools → List Tools**: 17 tools. Run for example `get_city_overview`,
   `list_zones`, `get_pole_live_status` with `pole` = `IND-000001-8`, `list_alerts`.
7. Role test: clear the OAuth state in the Inspector (**Clear OAuth State**), repeat with
   `manager@prakash.smartlight.local`. The sign-in of step 4 is remembered for about 10 minutes, so
   the consent page would show the previous person again: run this step in a private (InPrivate /
   incognito) window opened on the full Inspector URL, or wait 10 minutes. The consent screen shows four permissions and, under "Not
   included for your role", energy reports and the controller list. `get_energy_report` then answers
   "not granted the reports:read permission"; `list_devices` answers FORBIDDEN.
8. Revocation test: sign in to the console at `http://localhost:3001` as the same user → **Settings**
   → **AI assistant connections** → **Disconnect** → **Yes, disconnect**. Run any tool again in the
   Inspector: it now fails (session ended). Reconnecting needs a new sign-in and consent.
9. Decline test: start the flow again and click **Deny**; the Inspector reports `access_denied`.

If the Inspector reports a CORS or "failed to fetch" error, check that the console runs on 3001 with
the `.env.local` proxy and that you opened the Inspector on `localhost:6274`. If it reports
`spawn mcp-server-everything ENOENT` or "Cannot POST /register", the Transport Type has fallen back to
`STDIO` (clearing site data resets it): choose `Streamable HTTP` and the URL again before connecting.
"Did you add the proxy session token" means the page was opened without the `MCP_PROXY_AUTH_TOKEN`
part of the URL.

## 7. Test results (executed locally on 2026-12-24 and 2026-12-25)

| Check                                                                  | Result                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` (11 workspaces)                                    | pass                                                                                                                                                                                                                                                           |
| `npm run lint`                                                         | pass, 0 warnings                                                                                                                                                                                                                                               |
| `npm run check:i18n`                                                   | pass                                                                                                                                                                                                                                                           |
| `npm run test`                                                         | API 176/176 (124 existing + 52 OAuth), MCP 37/37, shared 23/23                                                                                                                                                                                                 |
| `npm run build` + `build:mcp`                                          | pass (3 Next apps, API, MCP)                                                                                                                                                                                                                                   |
| Local end-to-end through the Next proxy (scripted browser + client)    | MUNICIPAL_ADMIN: 5 scopes, 17/17 tools pass. AGENCY_MANAGER: consent shows 4 scopes + withheld reports + controller-list limit, token has 4 scopes; reports and controller list refused, other tools pass                                                      |
| Browser CORS for the Inspector (origin `http://localhost:6274`)        | discovery, registration, token and MCP preflights allowed; foreign origins refused                                                                                                                                                                             |
| Settings connections API on local data                                 | lists connections with name and scopes; device list shows no `mcp` sessions                                                                                                                                                                                    |
| MCP Inspector 0.21.2 (CLI mode, token from the local OAuth flow)       | `tools/list` = 17 read-only tools; 5 tool calls OK; invalid token refused                                                                                                                                                                                      |
| MCP Inspector UI OAuth flow (manual, by the project owner, 2026-12-25) | all passed: admin sign-in + consent (5 scopes), 17 tools, `get_city_overview` data; Settings → Disconnect ended access at once (`invalid_token`); Deny → `access_denied`; agency manager consent 4 scopes + "Not included" list, `get_energy_report` FORBIDDEN |

The "Vercel proxy" checks ran against the **local Next.js rewrite**, which uses the same
configuration as Vercel. They have not been run on Vercel itself.

## 8. Render deployment plan (not done; needs your approval)

See `infra/deployment/render.mcp.example.yaml`. Steps, in order:

1. Merge after review. Set `NODE_VERSION=22.14.0` on the API (oidc-provider needs Node ≥ 22.12).
2. **Back up the Neon database**, then run `npm run migrate:deploy` (one additive
   migration: new table + nullable column).
3. Generate secrets locally with `oauth-keys.mjs` into a private file, then paste into the Render
   dashboard: API → `OAUTH_ENABLED=true`, `OAUTH_ISSUER=https://www.aiapplewala.com/api/oauth`,
   `OAUTH_MCP_RESOURCE=https://smart-light-mcp.onrender.com/mcp`, `OAUTH_JWKS`, `OAUTH_COOKIE_KEYS`,
   `OAUTH_MCP_CLIENT_SECRET`.
4. Create web service `smart-light-mcp` (free plan is enough for a pilot; Starter ~$7/month avoids
   cold starts). `MCP_CLIENT_SECRET` = the API's `OAUTH_MCP_CLIENT_SECRET`.
5. Redeploy the municipal console on Vercel (the two well-known rewrites ship with it).
6. Verify: `/.well-known/oauth-authorization-server/api/oauth` on www.aiapplewala.com returns the
   issuer; `POST https://smart-light-mcp.onrender.com/mcp` without a token returns 401 with
   `resource_metadata`.

Free-tier limits: free web services sleep after ~15 minutes idle (first call waits ~30–60 s; the
MCP server retries once within 30 s), 750 free hours/month per workspace. The IoT worker move to a
Render background worker is a separate, paid step (Starter) and must not run alongside the laptop
worker (stop the laptop worker first; one MQTT client id).

## 9. Connecting the assistants (after deployment)

- **Claude** (claude.ai → Settings → Connectors → Add custom connector): URL
  `https://smart-light-mcp.onrender.com/mcp`. Claude registers itself (DCR) with callback
  `https://claude.ai/api/mcp/auth_callback` (the `claude.com` variant is also allowed). Sign in on
  the Smart Light page and approve.
- **ChatGPT** (Settings → Apps & Connectors → developer mode → Create): MCP URL as above,
  authentication OAuth. ChatGPT registers itself and, because the server returns `iss`, uses
  `https://chatgpt.com/connector_platform_oauth_redirect`.
- To disconnect: Control Centre → **Settings → AI assistant connections → Disconnect** (one
  assistant), or "Sign out other devices" (everything). Removing the connector inside the assistant
  does not end the grant on our side; use Disconnect.

## 10. Security checklist

- [x] Authorization code + PKCE S256 only; `plain` and missing PKCE refused
- [x] Exact redirect-URI allowlist; loopback only outside production
- [x] Tokens bound to the MCP resource (RFC 8707); wrong audience refused on both sides
- [x] No token passthrough; delegated tokens on an explicit allowlist with per-endpoint scope
- [x] Token exchange only for the confidential MCP client; scopes can only narrow; lifetime capped
- [x] Refresh-token rotation with reuse detection; authorization-code replay revokes the grant
- [x] Revocation, disabled users and suspended tenants take effect on the next request
- [x] Existing JWT, MFA, lockout, sessions, RBAC and tenant isolation unchanged (124 existing tests pass)
- [x] Signing/cookie keys persisted in env; public URLs pinned to `OAUTH_ISSUER` (forged forwarding headers ignored)
- [x] Interaction endpoints require the signed interaction cookie and the issuer origin
- [x] No tokens, arguments or results in MCP logs; API logger already redacts auth headers
- [x] Citizen PII withheld/masked; free text marked untrusted
- [x] Consent and every token exchange limited to the scopes the person's role can grant
- [x] Per-connection disconnect in Settings (both consoles); unreachable with assistant tokens
- [x] Discovery advertises only offered features (no PAR, DPoP, JWT client auth, form_post)
- [x] All 17 tools read-only: annotations, GET-only client, path check, source scan (tests)
- [x] Registration CORS only for loopback developer tools and never in production
- [ ] Production pen-test of the deployed flow (after deployment)

**Credential rotation checklist (names only, nothing rotated without approval):** EMQX device
credentials (`sl-ind-*` to delete, `sl-del-*`), EMQX backend worker credential, Wi-Fi password on the
bench boards, Neon database password, `JWT_ACCESS_SECRET`, `MFA_ENCRYPTION_KEY` (forces re-enrolment),
`OAUTH_JWKS` (new key signs out assistants within 10 min), `OAUTH_COOKIE_KEYS`,
`OAUTH_MCP_CLIENT_SECRET` (API and MCP together), MSG91 key when enabled.

## 11. Known limitations

- No per-pole/per-zone energy or power-factor history APIs; the server says so instead of guessing.
- Online state comes from the broker flag; there is no server-side offline sweep (freshness covers it).
- No API to look up one command by id, so command delivery is only visible through history.
- AGENCY_MANAGER can grant `lighting:read` but the API still refuses the controller list inside it;
  the consent screen says so and the tool answers FORBIDDEN.
- The connection name shown in Settings is the name the assistant registered itself with (marked
  unverified).
- Grants last 30 days (`OAUTH_GRANT_TTL_DAYS`); the person must sign in and approve again after that.
- The consent page has no "Not you? Use another account" option. The OAuth sign-in is remembered for
  about 10 minutes (browser session), so switching accounts on one browser needs a private window or
  a short wait. Found in the manual test; not fixed in Phase 1.
- Vercel itself has not been tested; the same rewrite was tested through the local Next.js proxy.
- DCR is open to the approved callbacks (required by Claude/ChatGPT); Client ID Metadata Documents
  are not enabled yet.
- Rate limits are in memory (one instance each).
- `apps/api/.env.example` empty values (e.g. `MQTT_URL=`) fail validation if copied unchanged — this
  predates Phase 1.

## 12. Roadmap (not implemented)

- **No device control through AI, by decision.** The earlier Phase 2 control design is withdrawn.
  The MCP server keeps a GET-only client and tests that fail if a non-GET request or a write tool is
  added. Light switching, dimming, schedules and every other operation stay in the SmartLight
  consoles and mobile app.
- **Possible read-only additions (need new read APIs first):** command status by id, telemetry history with downsampling, per-pole/zone energy,
  power-factor storage, server-side offline detection.
- **Worker:** move the laptop IoT worker to a Render background worker (one instance, no duplicate).
