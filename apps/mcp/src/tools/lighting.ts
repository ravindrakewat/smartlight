import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  dashboardActivitySchema,
  dashboardSummarySchema,
  DASHBOARD_RANGES,
  deviceCommandDtoSchema,
  deviceListItemSchema,
  LIGHT_STATUSES,
  paginationMetaSchema,
  poleLiveSchema,
  poleSchema,
  scheduleDtoSchema,
  zoneSchema,
} from '@smart-light/shared';
import { z } from 'zod';
import { ToolFailure } from '../backend/errors.js';
import {
  ageSeconds,
  baseOutput,
  connectivity,
  connectivitySchema,
  FRESHNESS_NOTE,
  historyCoverage,
  historyCoverageSchema,
  pageInput,
  pageSizeInput,
  poleRefInput,
  READ_ONLY,
  resolvePoleId,
  runTool,
  success,
  tenantIdInput,
  type ToolContext,
} from './common.js';

const RANGE_MS: Record<(typeof DASHBOARD_RANGES)[number], number> = {
  '24h': 24 * 3_600_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
};

const poleWithFreshness = poleSchema.extend({ connectivity: connectivitySchema });
const POLE_UNTRUSTED = ['address', 'ward', 'zone.name'];

function withConnectivity(pole: z.infer<typeof poleSchema>, nowMs: number) {
  return { ...pole, connectivity: connectivity(pole.device, nowMs) };
}

/** Readings returned by default from the 24-hour live series. */
const DEFAULT_READINGS = 12;
const MEASUREMENT_KEYS = ['voltageV', 'currentA', 'powerW', 'energyWh', 'powerFactor'] as const;

const liveAssessmentSchema = z.object({
  connectivity: connectivitySchema,
  telemetry: z.object({
    /** When the controller measured the values below (not when we fetched them). */
    lastTelemetryAt: z.string().nullable(),
    ageSeconds: z.number().int().nullable(),
    /** True only when connected and measured within the freshness window. */
    isLive: z.boolean(),
  }),
  /** Measurements the controller did not report (null in `device`); never estimated. */
  notReported: z.array(z.enum(MEASUREMENT_KEYS)),
  readingsReturned: z.number().int(),
  readingsAvailable: z.number().int(),
});

export function registerLightingTools(server: McpServer, context: ToolContext): void {
  server.registerTool(
    'get_city_overview',
    {
      title: 'City lighting overview',
      description:
        'Light status totals for the municipality and per zone, controller counts and the load ' +
        'measured right now. Read-only.',
      inputSchema: { tenantId: tenantIdInput },
      outputSchema: baseOutput(dashboardSummarySchema),
      annotations: READ_ONLY,
    },
    async ({ tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const data = await context.api.get(
          '/v1/dashboard/summary',
          { tenantId },
          dashboardSummarySchema,
          context.caller,
        );
        return success(context, data, {
          notes: [
            'devices.online counts the broker connection flag, which can stay true for a controller ' +
              'that stopped reporting; use list_devices for per-controller freshness.',
            'power.currentW is the sum of the latest measured power of online controllers that ' +
              'reported in the last 15 minutes (power.reporting of them). It is measured, not estimated.',
          ],
          untrusted: ['zones[].name'],
        });
      }),
  );

  server.registerTool(
    'get_activity_trend',
    {
      title: 'Controller activity trend',
      description:
        'Controllers reporting, lamps lit and new faults per hour (24h) or per day (7d, 30d). Read-only.',
      inputSchema: {
        range: z.enum(DASHBOARD_RANGES).default('7d').describe('24h, 7d or 30d'),
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(
        z.object({ activity: dashboardActivitySchema, historyCoverage: historyCoverageSchema }),
      ),
      annotations: READ_ONLY,
    },
    async ({ range, tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const activity = await context.api.get(
          '/v1/dashboard/activity',
          { range, tenantId },
          dashboardActivitySchema,
          context.caller,
        );
        const periodFrom = new Date(context.now() - RANGE_MS[range]).toISOString();
        return success(context, {
          activity,
          historyCoverage: historyCoverage(periodFrom, context.historyStartDate),
        });
      }),
  );

  server.registerTool(
    'list_zones',
    {
      title: 'List zones',
      description: 'Zones of the municipality with their pole counts and schedule. Read-only.',
      inputSchema: { tenantId: tenantIdInput },
      outputSchema: baseOutput(z.array(zoneSchema)),
      annotations: READ_ONLY,
    },
    async ({ tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const zones = await context.api.get(
          '/v1/zones',
          { tenantId },
          z.array(zoneSchema),
          context.caller,
        );
        return success(context, zones, { untrusted: ['[].name'] });
      }),
  );

  server.registerTool(
    'search_poles',
    {
      title: 'Search poles',
      description:
        'Find poles by code, address or ward, optionally in one zone or light status. Each pole ' +
        'includes controller connectivity and freshness. Read-only, paginated.',
      inputSchema: {
        search: z.string().trim().max(100).optional().describe('Pole code, address or ward'),
        zoneId: z.uuid().optional(),
        lightStatus: z.enum(LIGHT_STATUSES).optional(),
        page: pageInput,
        pageSize: pageSizeInput,
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(
        z.object({ items: z.array(poleWithFreshness), pagination: paginationMetaSchema }),
      ),
      annotations: READ_ONLY,
    },
    async ({ search, zoneId, lightStatus, page, pageSize, tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const result = await context.api.getPage(
          '/v1/poles',
          { search, zoneId, lightStatus, page, pageSize, tenantId },
          poleSchema,
          context.caller,
        );
        const nowMs = context.now();
        return success(
          context,
          {
            items: result.items.map((pole) => withConnectivity(pole, nowMs)),
            pagination: result.pagination,
          },
          {
            notes: [FRESHNESS_NOTE, 'lightStatus is the last stored status; check lightStatusAt.'],
            untrusted: POLE_UNTRUSTED.map((path) => `items[].${path}`),
          },
        );
      }),
  );

  server.registerTool(
    'get_pole_by_code',
    {
      title: 'Find a pole by its code',
      description:
        'One pole by the code printed on its plate, with controller freshness. Read-only.',
      inputSchema: {
        code: z.string().trim().min(1).max(40).describe('Pole code, e.g. IND-000123-4'),
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(poleWithFreshness),
      annotations: READ_ONLY,
    },
    async ({ code, tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        if (!/^[A-Za-z0-9-]{1,40}$/.test(code)) {
          throw new ToolFailure(
            'INVALID_INPUT',
            'A pole code has only letters, digits and hyphens.',
          );
        }
        const pole = await context.api.get(
          `/v1/poles/by-code/${encodeURIComponent(code.toUpperCase())}`,
          { tenantId },
          poleSchema,
          context.caller,
        );
        return success(context, withConnectivity(pole, context.now()), {
          notes: [FRESHNESS_NOTE],
          untrusted: POLE_UNTRUSTED,
        });
      }),
  );

  server.registerTool(
    'get_pole_details',
    {
      title: 'Pole details',
      description:
        'One pole (by id or code): location, lamp, zone, status and controller freshness. Read-only.',
      inputSchema: { pole: poleRefInput, tenantId: tenantIdInput },
      outputSchema: baseOutput(poleWithFreshness),
      annotations: READ_ONLY,
    },
    async ({ pole, tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const id = await resolvePoleId(context, pole, tenantId);
        const data = await context.api.get(
          `/v1/poles/${id}`,
          { tenantId },
          poleSchema,
          context.caller,
        );
        return success(context, withConnectivity(data, context.now()), {
          notes: [FRESHNESS_NOTE],
          untrusted: POLE_UNTRUSTED,
        });
      }),
  );

  server.registerTool(
    'get_pole_live_status',
    {
      title: 'Live status of a pole',
      description:
        "A pole controller's latest measurements with their measurement time and age, connectivity, " +
        'open alerts, recent commands and schedule. Values are exactly as reported; missing ones ' +
        'stay null. Read-only.',
      inputSchema: {
        pole: poleRefInput,
        readings: z
          .number()
          .int()
          .min(0)
          .max(288)
          .default(DEFAULT_READINGS)
          .describe('How many of the most recent 24-hour readings to include (0-288)'),
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(
        z.object({ live: poleLiveSchema, assessment: liveAssessmentSchema }),
      ),
      annotations: READ_ONLY,
    },
    async ({ pole, readings, tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const id = await resolvePoleId(context, pole, tenantId);
        const live = await context.api.get(
          `/v1/poles/${id}/live`,
          { tenantId },
          poleLiveSchema,
          context.caller,
        );
        const nowMs = context.now();
        const conn = connectivity(live.device, nowMs);
        const telemetryAge = ageSeconds(live.device?.lastTelemetryAt, nowMs);
        const isLive =
          conn.reportedOnline === true && telemetryAge !== null && telemetryAge <= 15 * 60;
        const device = live.device;
        const notReported = device
          ? MEASUREMENT_KEYS.filter((key) => device[key] === null)
          : [...MEASUREMENT_KEYS];
        const recent = readings === 0 ? [] : live.readings.slice(-readings);
        return success(
          context,
          {
            live: { ...live, readings: recent },
            assessment: {
              connectivity: conn,
              telemetry: {
                lastTelemetryAt: device?.lastTelemetryAt ?? null,
                ageSeconds: telemetryAge,
                isLive,
              },
              notReported,
              readingsReturned: recent.length,
              readingsAvailable: live.readings.length,
            },
          },
          {
            notes: [
              FRESHNESS_NOTE,
              isLive
                ? 'The measurements are live (connected, measured within 15 minutes).'
                : 'The measurements are NOT live: report them as the last known values with their age.',
              'Power is the value the controller reported; it is never computed from voltage and current.',
              'powerFactor is null when the controller does not measure it; no power-factor history is stored.',
              'Command status SENT or PENDING means not yet confirmed by the controller.',
            ],
            untrusted: ['live.events[].message', 'live.commands[].reason', 'live.schedule.name'],
          },
        );
      }),
  );

  server.registerTool(
    'get_pole_command_history',
    {
      title: 'Command history of a pole',
      description:
        'Commands sent to a pole controller, newest first, with their delivery status. Read-only, paginated.',
      inputSchema: {
        pole: poleRefInput,
        page: pageInput,
        pageSize: pageSizeInput,
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(
        z.object({ items: z.array(deviceCommandDtoSchema), pagination: paginationMetaSchema }),
      ),
      annotations: READ_ONLY,
    },
    async ({ pole, page, pageSize, tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const id = await resolvePoleId(context, pole, tenantId);
        const result = await context.api.getPage(
          `/v1/poles/${id}/commands`,
          { page, pageSize, tenantId },
          deviceCommandDtoSchema,
          context.caller,
        );
        return success(context, result, {
          notes: [
            'Status meanings: PENDING = queued, SENT = published to the controller but not confirmed, ' +
              'ACCEPTED/COMPLETED = confirmed by the controller, REJECTED/FAILED = refused or failed, ' +
              'EXPIRED = never confirmed in time. Only ACCEPTED or COMPLETED mean the controller acted.',
          ],
          untrusted: ['items[].reason', 'items[].createdBy.name'],
        });
      }),
  );

  server.registerTool(
    'list_devices',
    {
      title: 'List controllers',
      description:
        'Street-light controllers with their pole, connection flag and freshness (offline first). ' +
        'Read-only, paginated.',
      inputSchema: {
        online: z.boolean().optional().describe('Filter by the stored connection flag'),
        search: z.string().trim().max(60).optional().describe('Controller id or pole code'),
        page: pageInput,
        pageSize: pageSizeInput,
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(
        z.object({
          items: z.array(deviceListItemSchema.extend({ connectivity: connectivitySchema })),
          pagination: paginationMetaSchema,
        }),
      ),
      annotations: READ_ONLY,
    },
    async ({ online, search, page, pageSize, tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const result = await context.api.getPage(
          '/v1/devices',
          { online, search, page, pageSize, tenantId },
          deviceListItemSchema,
          context.caller,
        );
        const nowMs = context.now();
        return success(
          context,
          {
            items: result.items.map((item) => ({
              ...item,
              connectivity: connectivity(item, nowMs),
            })),
            pagination: result.pagination,
          },
          { notes: [FRESHNESS_NOTE] },
        );
      }),
  );

  server.registerTool(
    'list_schedules',
    {
      title: 'List lighting schedules',
      description: 'Dimming schedules and the zones that use them. Read-only.',
      inputSchema: { tenantId: tenantIdInput },
      outputSchema: baseOutput(z.array(scheduleDtoSchema)),
      annotations: READ_ONLY,
    },
    async ({ tenantId }) =>
      runTool(context, 'lighting:read', async () => {
        const schedules = await context.api.get(
          '/v1/schedules',
          { tenantId },
          z.array(scheduleDtoSchema),
          context.caller,
        );
        return success(context, schedules, { untrusted: ['[].name', '[].zones[].name'] });
      }),
  );
}
