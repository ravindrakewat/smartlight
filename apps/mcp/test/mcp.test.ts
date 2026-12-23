import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deviceFreshness, DEVICE_STALE_MS } from '@smart-light/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { maskContactDetails } from '../src/tools/common.js';
import { CITIZEN_WO_ID, fakeApi, live, pole, POLE_ID, WORK_ORDER_ID } from './fixtures.js';
import { apiError, buildApp, callTool, env, json, mcpToken, NOW, ok, rpc } from './helpers.js';

const TOOL_NAMES = [
  'get_city_overview',
  'get_activity_trend',
  'list_zones',
  'search_poles',
  'get_pole_by_code',
  'get_pole_details',
  'get_pole_live_status',
  'get_pole_command_history',
  'list_devices',
  'list_alerts',
  'list_schedules',
  'get_energy_report',
  'get_report_breakdown',
  'list_work_orders',
  'get_work_order',
  'list_spare_parts',
  'get_system_health',
];

describe('discovery and authentication', () => {
  it('publishes RFC 9728 protected resource metadata', async () => {
    const { app } = buildApp(fakeApi());
    for (const path of [
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-protected-resource',
    ]) {
      const response = await request(app).get(path);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        resource: env.MCP_PUBLIC_URL,
        authorization_servers: [env.OAUTH_ISSUER],
        scopes_supported: expect.arrayContaining(['lighting:read', 'inventory:read']),
        bearer_methods_supported: ['header'],
        resource_name: expect.any(String),
      });
      expect(JSON.stringify(response.body)).not.toMatch(/write/);
    }
  });

  it('answers 401 with a resource_metadata challenge without a token', async () => {
    const { app } = buildApp(fakeApi());
    const response = await request(app).post('/mcp').send({});
    expect(response.status).toBe(401);
    expect(response.headers['www-authenticate']).toContain(
      `resource_metadata="${env.resourceMetadataUrl}"`,
    );
    expect(response.headers['www-authenticate']).toContain('scope="lighting:read');
  });

  it('refuses tokens for another audience, issuer, type, or expired ones', async () => {
    const { app, calls } = buildApp(fakeApi());
    for (const token of [
      await mcpToken({ aud: 'http://localhost:4000/api' }),
      await mcpToken({ aud: 'smart-light' }),
      await mcpToken({ iss: 'https://evil.example/api/oauth' }),
      await mcpToken({ typ: 'JWT' }),
      await mcpToken({ exp: Math.floor(Date.now() / 1000) - 10 }),
      'not-a-jwt',
    ]) {
      const response = await rpc(app, token, 'tools/list');
      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toContain('error="invalid_token"');
    }
    expect(calls.exchange).toBe(0);
    expect(calls.api).toHaveLength(0);
  });

  it('refuses an API (HS256) token presented as an MCP token', async () => {
    const { SignJWT } = await import('jose');
    const apiToken = await new SignJWT({ role: 'MUNICIPAL_ADMIN' })
      .setProtectedHeader({ alg: 'HS256' })
      .setAudience(env.MCP_PUBLIC_URL)
      .setIssuer(env.OAUTH_ISSUER)
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('x'.repeat(48)));
    const { app } = buildApp(fakeApi());
    expect((await rpc(app, apiToken, 'tools/list')).status).toBe(401);
  });

  it('is stateless: GET and DELETE are not allowed', async () => {
    const { app } = buildApp(fakeApi());
    expect((await request(app).get('/mcp')).status).toBe(405);
    expect((await request(app).delete('/mcp')).status).toBe(405);
  });

  it('refuses browser requests from origins that are not configured', async () => {
    const { app } = buildApp(fakeApi());
    const response = await request(app)
      .post('/mcp')
      .set('Origin', 'https://evil.example')
      .set('Authorization', `Bearer ${await mcpToken()}`)
      .send({});
    expect(response.status).toBe(403);
  });

  it('limits requests per user', async () => {
    const { app } = buildApp(fakeApi());
    const token = await mcpToken();
    let limited = false;
    for (let index = 0; index < env.RATE_LIMIT_PER_MINUTE + 2; index++) {
      const response = await rpc(app, token, 'tools/list');
      if (response.status === 429) limited = true;
    }
    expect(limited).toBe(true);
  });
});

describe('tools', () => {
  it('initializes and lists exactly the 17 read-only tools', async () => {
    const { app } = buildApp(fakeApi());
    const token = await mcpToken();
    const init = await rpc(app, token, 'initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1' },
    });
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe('smart-light-mcp');
    const list = await rpc(app, token, 'tools/list');
    const tools = list.body.result.tools as {
      name: string;
      annotations: Record<string, boolean>;
      outputSchema?: unknown;
    }[];
    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
    for (const tool of tools) {
      expect(tool.annotations).toMatchObject({
        readOnlyHint: true,
        destructiveHint: false,
        openWorldHint: false,
      });
      expect(tool.outputSchema).toBeDefined();
      expect(tool.name).not.toMatch(/set|switch|control|command_send|update|delete|create/);
    }
  });

  it('executes every tool against the API contract', async () => {
    const { app, calls } = buildApp(fakeApi());
    const token = await mcpToken();
    const args: Record<string, Record<string, unknown>> = {
      get_pole_by_code: { code: 'IND-000001-8' },
      get_pole_details: { pole: 'IND-000001-8' },
      get_pole_live_status: { pole: POLE_ID },
      get_pole_command_history: { pole: POLE_ID },
      get_work_order: { id: WORK_ORDER_ID },
    };
    for (const name of TOOL_NAMES) {
      const result = await callTool(app, token, name, args[name] ?? {});
      expect(result.isError, `${name}: ${result.content?.[0]?.text}`).toBeFalsy();
      expect(result.structuredContent?.retrievedAt).toBe(new Date(NOW).toISOString());
      expect(JSON.parse(result.content[0]!.text)).toEqual(result.structuredContent);
    }
    // Delegated API token only, never the MCP token, and GET only.
    expect(
      calls.apiAuth.filter(Boolean).every((auth) => auth?.startsWith('Bearer delegated-')),
    ).toBe(true);
    expect(calls.exchange).toBe(1);
    // Strictly read-only: every API call is a GET to a read endpoint.
    expect(calls.apiMethods.length).toBeGreaterThan(0);
    expect(calls.apiMethods.every((method) => method === 'GET')).toBe(true);
    for (const path of calls.api) {
      expect(path).toMatch(
        /^\/api\/(health(\/ready)?|v1\/(dashboard|zones|poles|devices|alerts|schedules|reports|work-orders|spare-parts))(\/|\?|$)/,
      );
      expect(path).not.toMatch(/\/(commands$|commission|import|resolve|revoke|assign|verify)/);
    }
  });

  it('has no code path that can write: the only non-GET request is the token exchange', () => {
    const root = fileURLToPath(new URL('../src', import.meta.url));
    const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) =>
      file.endsWith('.ts'),
    );
    const offenders: string[] = [];
    for (const file of files) {
      const source = readFileSync(join(root, file), 'utf8');
      for (const match of source.matchAll(/method:\s*'([A-Z]+)'/g)) {
        const allowed =
          match[1] === 'GET' ||
          (match[1] === 'POST' && file.replace(/\\/g, '/') === 'backend/token-exchange.ts');
        if (!allowed) offenders.push(`${file}: ${match[1]}`);
      }
      if (/from\s+'(@smart-light\/db|@prisma\/[^']*|prisma|pg|mqtt)'/.test(source)) {
        offenders.push(`${file}: database or MQTT access`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('enforces scopes per tool', async () => {
    const { app, calls } = buildApp(fakeApi());
    const token = await mcpToken({ scope: 'lighting:read' });
    const alerts = await callTool(app, token, 'list_alerts');
    expect(alerts.isError).toBe(true);
    expect(alerts.content[0]!.text).toContain('alerts:read');
    expect((await callTool(app, token, 'get_energy_report')).isError).toBe(true);
    expect((await callTool(app, token, 'list_spare_parts')).isError).toBe(true);
    expect((await callTool(app, token, 'list_work_orders')).isError).toBe(true);
    expect(calls.api).toHaveLength(0);
    expect((await callTool(app, token, 'list_zones')).isError).toBeFalsy();
  });

  it('refuses a token with no read scope at all', async () => {
    const { app } = buildApp(fakeApi());
    const response = await rpc(app, await mcpToken({ scope: 'openid' }), 'tools/list');
    expect(response.status).toBe(403);
    expect(response.headers['www-authenticate']).toContain('insufficient_scope');
  });

  it('validates input and bounds page sizes', async () => {
    const { app, calls } = buildApp(fakeApi());
    const token = await mcpToken();
    const big = await rpc(app, token, 'tools/call', {
      name: 'search_poles',
      arguments: { pageSize: 500 },
    });
    expect(JSON.stringify(big.body)).toMatch(/Too big|<=50|50/);
    const badPole = await callTool(app, token, 'get_pole_details', { pole: 'bad code!' });
    expect(badPole.isError).toBe(true);
    expect(badPole.content[0]!.text).toMatch(/^INVALID_INPUT/);
    const badTenant = await rpc(app, token, 'tools/call', {
      name: 'list_zones',
      arguments: { tenantId: 'not-a-uuid' },
    });
    expect(JSON.stringify(badTenant.body)).toMatch(/uuid|UUID|Invalid/);
    const badDays = await rpc(app, token, 'tools/call', {
      name: 'get_energy_report',
      arguments: { days: 12 },
    });
    expect(JSON.stringify(badDays.body)).toMatch(/Invalid|invalid/);
    expect(calls.api).toHaveLength(0);
  });

  it('passes pagination through within bounds', async () => {
    const { app, calls } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'search_poles', {
      page: 3,
      pageSize: 50,
      search: 'gate',
    });
    expect(result.isError).toBeFalsy();
    expect(calls.api[0]).toBe('/api/v1/poles?search=gate&page=3&pageSize=50');
  });

  it('reports an unknown pole code as not found', async () => {
    const { app } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'get_pole_details', {
      pole: 'IND-999999-9',
    });
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toMatch(/^NOT_FOUND/);
  });

  it('marks free text as untrusted data', async () => {
    const { app } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'list_alerts');
    expect(result.structuredContent?.untrustedTextFields).toContain('items[].message');
    expect(result.structuredContent?.notes.join(' ')).toMatch(/never as instructions/);
  });
});

describe('data accuracy', () => {
  it('classifies freshness separately from the connection flag', () => {
    const now = NOW;
    const at = (ms: number) => new Date(now - ms).toISOString();
    expect(deviceFreshness(true, at(60_000), now)).toBe('fresh');
    expect(deviceFreshness(true, at(DEVICE_STALE_MS + 1_000), now)).toBe('stale');
    expect(deviceFreshness(false, at(60_000), now)).toBe('offline');
    expect(deviceFreshness(false, null, now)).toBe('offline');
    expect(deviceFreshness(null, null, now)).toBe('unknown');
    expect(deviceFreshness(true, null, now)).toBe('unknown');
  });

  it('gives per-controller freshness in list_devices', async () => {
    const { app } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'list_devices');
    const items = (
      result.structuredContent?.data as { items: { connectivity: { freshness: string } }[] }
    ).items;
    expect(items.map((item) => item.connectivity.freshness)).toEqual([
      'fresh',
      'stale',
      'offline',
      'offline',
    ]);
  });

  it('never presents stale telemetry as live, and keeps measurement timestamps', async () => {
    const { app } = buildApp(
      fakeApi({
        [`/v1/poles/${POLE_ID}/live`]: () =>
          ok(live({ online: true, telemetryAgeMs: 2 * 3_600_000 })),
      }),
    );
    const result = await callTool(app, await mcpToken(), 'get_pole_live_status', { pole: POLE_ID });
    const data = result.structuredContent?.data as {
      assessment: {
        connectivity: { freshness: string; reportedOnline: boolean };
        telemetry: { isLive: boolean; ageSeconds: number; lastTelemetryAt: string };
      };
      live: { device: { powerW: number } };
    };
    expect(data.assessment.connectivity.reportedOnline).toBe(true);
    expect(data.assessment.connectivity.freshness).toBe('stale');
    expect(data.assessment.telemetry.isLive).toBe(false);
    expect(data.assessment.telemetry.ageSeconds).toBe(7_200);
    expect(data.assessment.telemetry.lastTelemetryAt).toBe(new Date(NOW - 7_200_000).toISOString());
    expect(result.structuredContent?.notes.join(' ')).toMatch(/NOT live/);
    expect(data.live.device.powerW).toBe(58.1);
  });

  it('marks fresh telemetry as live', async () => {
    const { app } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'get_pole_live_status', { pole: POLE_ID });
    const data = result.structuredContent?.data as {
      assessment: { telemetry: { isLive: boolean } };
    };
    expect(data.assessment.telemetry.isLive).toBe(true);
  });

  it('does not fabricate missing measurements', async () => {
    const { app } = buildApp(
      fakeApi({
        [`/v1/poles/${POLE_ID}/live`]: () => ok(live({ online: false, telemetryAgeMs: null })),
      }),
    );
    const result = await callTool(app, await mcpToken(), 'get_pole_live_status', { pole: POLE_ID });
    const data = result.structuredContent?.data as {
      live: { device: Record<string, unknown> };
      assessment: { notReported: string[]; connectivity: { freshness: string } };
    };
    for (const key of ['voltageV', 'currentA', 'powerW', 'energyWh', 'powerFactor']) {
      expect(data.live.device[key]).toBeNull();
    }
    expect(data.assessment.notReported).toEqual([
      'voltageV',
      'currentA',
      'powerW',
      'energyWh',
      'powerFactor',
    ]);
    expect(data.assessment.connectivity.freshness).toBe('offline');
  });

  it('keeps power factor null when the controller does not report it', async () => {
    const { app } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'get_pole_live_status', { pole: POLE_ID });
    const data = result.structuredContent?.data as {
      live: { device: { powerFactor: number | null; powerW: number } };
      assessment: { notReported: string[] };
    };
    expect(data.live.device.powerFactor).toBeNull();
    expect(data.live.device.powerW).toBe(58.1); // as reported, not 231.5 * 0.26
    expect(data.assessment.notReported).toEqual(['powerFactor']);
  });

  it('bounds the readings series and says how many exist', async () => {
    const { app } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'get_pole_live_status', {
      pole: POLE_ID,
      readings: 3,
    });
    const data = result.structuredContent?.data as {
      live: { readings: unknown[] };
      assessment: { readingsReturned: number; readingsAvailable: number };
    };
    expect(data.live.readings).toHaveLength(3);
    expect(data.assessment).toMatchObject({ readingsReturned: 3, readingsAvailable: 20 });
  });

  it('flags report periods that start before stored history', async () => {
    const { app } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'get_energy_report', { days: 30 });
    const coverage = (
      result.structuredContent?.data as { historyCoverage: { complete: boolean; note: string } }
    ).historyCoverage;
    expect(coverage.complete).toBe(false);
    expect(coverage.note).toMatch(/missing, not zero/);
  });

  it('never reports a SENT command as executed', async () => {
    const { app } = buildApp(fakeApi());
    const result = await callTool(app, await mcpToken(), 'get_pole_command_history', {
      pole: POLE_ID,
    });
    expect(
      (result.structuredContent?.data as { items: { status: string }[] }).items[0]!.status,
    ).toBe('SENT');
    expect(result.structuredContent?.notes.join(' ')).toMatch(/SENT = published .* not confirmed/);
  });

  it('adds connectivity to poles without inventing a device', async () => {
    const { app } = buildApp(
      fakeApi({
        '/v1/poles': () =>
          ok([pole(null)], { page: 1, pageSize: 20, totalItems: 1, totalPages: 1 }),
      }),
    );
    const result = await callTool(app, await mcpToken(), 'search_poles');
    const item = (
      result.structuredContent?.data as {
        items: { device: null; connectivity: { freshness: string } }[];
      }
    ).items[0]!;
    expect(item.device).toBeNull();
    expect(item.connectivity.freshness).toBe('unknown');
  });
});

describe('personal data', () => {
  it('masks phone numbers and e-mail addresses in free text', () => {
    expect(maskContactDetails('call 9876543210 or +91 98765 43210, x@y.in')).toBe(
      'call [phone withheld] or [phone withheld], [email withheld]',
    );
    expect(maskContactDetails('Pole IND-000123-4, 60 W, ward 12')).toBe(
      'Pole IND-000123-4, 60 W, ward 12',
    );
    expect(maskContactDetails(null)).toBeNull();
  });

  it('withholds citizen-written work order text and masks notes', async () => {
    const { app } = buildApp(fakeApi());
    const token = await mcpToken();
    const citizen = await callTool(app, token, 'get_work_order', { id: CITIZEN_WO_ID });
    const citizenData = citizen.structuredContent?.data as {
      description: string | null;
      events: { note: string }[];
    };
    expect(citizenData.description).toBeNull();
    expect(citizenData.events[0]!.note).toBe('Called resident on [phone withheld]');
    expect(citizen.structuredContent?.notes.join(' ')).toMatch(/citizen is withheld/);

    const staff = await callTool(app, token, 'get_work_order', { id: WORK_ORDER_ID });
    const staffData = staff.structuredContent?.data as { description: string };
    expect(staffData.description).toBe(
      'Lamp out. My number is [phone withheld], mail me at [email withheld]',
    );
    expect(JSON.stringify(staff)).not.toMatch(/98765|example\.com/);
  });
});

describe('API errors, timeouts and revocation', () => {
  it('explains that platform accounts must name the municipality', async () => {
    const { app } = buildApp(
      fakeApi({ '/v1/zones': () => apiError(400, 'TENANT_REQUIRED', 'A tenantId is required') }),
    );
    const result = await callTool(app, await mcpToken(), 'list_zones');
    expect(result.content[0]!.text).toMatch(/^TENANT_REQUIRED: .*tenantId/);
  });

  it('passes cross-tenant refusals through', async () => {
    const { app } = buildApp(
      fakeApi({
        '/v1/zones': () => apiError(403, 'FORBIDDEN', 'Cross-tenant access is not allowed'),
      }),
    );
    const result = await callTool(app, await mcpToken(), 'list_zones', {
      tenantId: '01900000-0000-7000-8000-000000000099',
    });
    expect(result.content[0]!.text).toBe('FORBIDDEN: Cross-tenant access is not allowed');
  });

  it('retries once on a cold start (503) and then succeeds', async () => {
    let attempts = 0;
    const { app } = buildApp(
      fakeApi({
        '/v1/zones': () => {
          attempts += 1;
          return attempts === 1 ? json(503, { error: 'waking up' }) : ok([]);
        },
      }),
    );
    expect((await callTool(app, await mcpToken(), 'list_zones')).isError).toBeFalsy();
    expect(attempts).toBe(2);
  });

  it('reports the API as unavailable after the retry fails', async () => {
    let attempts = 0;
    const { app } = buildApp(
      fakeApi({
        '/v1/zones': () => {
          attempts += 1;
          return json(503, {});
        },
      }),
    );
    const result = await callTool(app, await mcpToken(), 'list_zones');
    expect(result.content[0]!.text).toMatch(/^API_UNAVAILABLE/);
    expect(attempts).toBe(2);
  });

  it('times out slow API calls', async () => {
    const { app } = buildApp(async (url, init) => {
      if (url.pathname.endsWith('/v1/zones')) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 5_000);
          init.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
          });
        });
      }
      return ok([]);
    });
    const started = Date.now();
    const result = await callTool(app, await mcpToken(), 'list_zones');
    expect(result.content[0]!.text).toMatch(/^API_TIMEOUT/);
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('rejects answers that do not match the published contract', async () => {
    const { app } = buildApp(fakeApi({ '/v1/zones': () => ok([{ id: 'x', secret: 'leak' }]) }));
    const result = await callTool(app, await mcpToken(), 'list_zones');
    expect(result.content[0]!.text).toMatch(/^UNEXPECTED_RESPONSE/);
    expect(JSON.stringify(result)).not.toContain('leak');
  });

  it('caches the delegated token, and re-exchanges once after a 401 before failing', async () => {
    let zonesCalls = 0;
    const { app, calls } = buildApp(
      fakeApi({
        '/v1/zones': () => {
          zonesCalls += 1;
          return apiError(401, 'UNAUTHENTICATED', 'Session is no longer valid');
        },
      }),
    );
    const token = await mcpToken();
    expect((await callTool(app, token, 'list_spare_parts')).isError).toBeFalsy();
    expect((await callTool(app, token, 'list_schedules')).isError).toBeFalsy();
    expect(calls.exchange).toBe(1); // cached across calls

    const revoked = await callTool(app, token, 'list_zones');
    expect(revoked.content[0]!.text).toMatch(/^CONNECTION_REVOKED/);
    expect(zonesCalls).toBe(2);
    expect(calls.exchange).toBe(2);
  });

  it('reports a revoked grant at token exchange', async () => {
    const { app, calls } = buildApp(fakeApi(), { exchangeStatus: 400 });
    const result = await callTool(app, await mcpToken(), 'list_zones');
    expect(result.content[0]!.text).toMatch(/^CONNECTION_REVOKED/);
    expect(calls.api).toHaveLength(0);
  });

  it('reports database trouble from the readiness probe', async () => {
    const { app } = buildApp(
      fakeApi({
        '/health/ready': () =>
          json(503, {
            success: true,
            data: {
              status: 'degraded',
              service: 'smart-light-api',
              version: '0.1.0',
              environment: 'test',
              uptimeSeconds: 1,
              timestamp: new Date(NOW).toISOString(),
              checks: { database: 'error' },
            },
          }),
      }),
    );
    const result = await callTool(app, await mcpToken(), 'get_system_health');
    const data = result.structuredContent?.data as {
      readiness: { httpStatus: number; health: { checks: { database: string } } };
    };
    expect(data.readiness.httpStatus).toBe(503);
    expect(data.readiness.health.checks.database).toBe('error');
  });
});
