import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  deviceEventDtoSchema,
  healthCheckDataSchema,
  paginationMetaSchema,
  REPORT_PERIODS,
  reportBreakdownSchema,
  reportSummarySchema,
  sparePartSchema,
  workOrderDetailSchema,
  workOrderStatusSchema,
  workOrderSummarySchema,
} from '@smart-light/shared';
import { z } from 'zod';
import {
  baseOutput,
  historyCoverage,
  historyCoverageSchema,
  maskContactDetails,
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

const daysInput = z
  .union(
    REPORT_PERIODS.map((days) => z.literal(days)) as [z.ZodLiteral<7>, ...z.ZodLiteral<number>[]],
  )
  .default(30)
  .describe('Report period in days: 7, 30, 90 or 365');

const CITIZEN_TEXT_WITHHELD = 'Text written by a citizen is withheld from AI assistants.';

/** Citizens' own words can carry personal details; only staff and device text is passed on. */
function protectWorkOrder<T extends z.infer<typeof workOrderSummarySchema>>(
  order: T & { description?: string | null; resolutionNotes?: string | null },
): T {
  const fromCitizen = order.source === 'CITIZEN_COMPLAINT';
  return {
    ...order,
    pole: { ...order.pole, address: maskContactDetails(order.pole.address) },
    ...('description' in order
      ? { description: fromCitizen ? null : maskContactDetails(order.description ?? null) }
      : {}),
    ...('resolutionNotes' in order
      ? { resolutionNotes: maskContactDetails(order.resolutionNotes ?? null) }
      : {}),
  };
}

export function registerOperationsTools(server: McpServer, context: ToolContext): void {
  server.registerTool(
    'list_alerts',
    {
      title: 'List alerts',
      description:
        'Faults and warnings raised by pole controllers (open ones by default), newest first. ' +
        'Read-only, paginated.',
      inputSchema: {
        open: z.boolean().default(true).describe('Only alerts that have not cleared'),
        severity: z.enum(['info', 'warning', 'critical']).optional(),
        pole: poleRefInput.optional(),
        page: pageInput,
        pageSize: pageSizeInput,
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(
        z.object({ items: z.array(deviceEventDtoSchema), pagination: paginationMetaSchema }),
      ),
      annotations: READ_ONLY,
    },
    async ({ open, severity, pole, page, pageSize, tenantId }) =>
      runTool(context, 'alerts:read', async () => {
        const poleId = pole ? await resolvePoleId(context, pole, tenantId) : undefined;
        const result = await context.api.getPage(
          '/v1/alerts',
          { open, severity, poleId, page, pageSize, tenantId },
          deviceEventDtoSchema,
          context.caller,
        );
        return success(context, result, {
          notes: ['receivedAt is when the platform received the alert from the controller.'],
          untrusted: ['items[].message', 'items[].pole.address'],
        });
      }),
  );

  server.registerTool(
    'get_energy_report',
    {
      title: 'Energy and operations report',
      description:
        'Energy measured by the controllers, repair jobs, complaints and pole health over a period. ' +
        'Read-only.',
      inputSchema: { days: daysInput, tenantId: tenantIdInput },
      outputSchema: baseOutput(
        z.object({ report: reportSummarySchema, historyCoverage: historyCoverageSchema }),
      ),
      annotations: READ_ONLY,
    },
    async ({ days, tenantId }) =>
      runTool(context, 'reports:read', async () => {
        const report = await context.api.get(
          '/v1/reports/summary',
          { days, tenantId },
          reportSummarySchema,
          context.caller,
        );
        return success(
          context,
          { report, historyCoverage: historyCoverage(report.from, context.historyStartDate) },
          {
            notes: [
              'energy.kWh is the energy measured by controllers that reported in the period ' +
                '(energy.controllersReporting of them); controllers that did not report add nothing.',
              'Per-pole and per-zone energy and power-factor history are not available.',
            ],
          },
        );
      }),
  );

  server.registerTool(
    'get_report_breakdown',
    {
      title: 'Report breakdown',
      description:
        'Daily or monthly trend, faults by type, and ward, technician and agency performance over a ' +
        'period. Read-only.',
      inputSchema: { days: daysInput, tenantId: tenantIdInput },
      outputSchema: baseOutput(
        z.object({ breakdown: reportBreakdownSchema, historyCoverage: historyCoverageSchema }),
      ),
      annotations: READ_ONLY,
    },
    async ({ days, tenantId }) =>
      runTool(context, 'reports:read', async () => {
        const breakdown = await context.api.get(
          '/v1/reports/breakdown',
          { days, tenantId },
          reportBreakdownSchema,
          context.caller,
        );
        return success(
          context,
          { breakdown, historyCoverage: historyCoverage(breakdown.from, context.historyStartDate) },
          {
            notes: [
              'trend[].energyKWh counts only energy measured inside one bucket.',
              'dataSources.simulatedControllersReporting > 0 means part of the energy came from simulated controllers.',
            ],
            untrusted: [
              'breakdown.wards[].name',
              'breakdown.technicians[].name',
              'breakdown.technicians[].agency',
              'breakdown.agencies[].name',
              'breakdown.faults[].faultType',
            ],
          },
        );
      }),
  );

  server.registerTool(
    'list_work_orders',
    {
      title: 'List repair jobs',
      description:
        'Repair jobs (work orders) with status, priority, SLA and assignee. Read-only, paginated.',
      inputSchema: {
        status: workOrderStatusSchema.optional(),
        open: z.boolean().optional().describe('Only jobs not resolved or cancelled'),
        overdue: z.boolean().optional().describe('Only jobs past their SLA deadline'),
        page: pageInput,
        pageSize: pageSizeInput,
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(
        z.object({ items: z.array(workOrderSummarySchema), pagination: paginationMetaSchema }),
      ),
      annotations: READ_ONLY,
    },
    async ({ status, open, overdue, page, pageSize, tenantId }) =>
      runTool(context, 'workorders:read', async () => {
        const result = await context.api.getPage(
          '/v1/work-orders',
          { status, open, overdue, page, pageSize, tenantId },
          workOrderSummarySchema,
          context.caller,
        );
        return success(
          context,
          { items: result.items.map(protectWorkOrder), pagination: result.pagination },
          { untrusted: ['items[].faultType', 'items[].pole.address'] },
        );
      }),
  );

  server.registerTool(
    'get_work_order',
    {
      title: 'Repair job details',
      description: 'One repair job with its timeline, checklist and parts used. Read-only.',
      inputSchema: { id: z.uuid().describe('Work order id'), tenantId: tenantIdInput },
      outputSchema: baseOutput(workOrderDetailSchema),
      annotations: READ_ONLY,
    },
    async ({ id, tenantId }) =>
      runTool(context, 'workorders:read', async () => {
        const order = await context.api.get(
          `/v1/work-orders/${id}`,
          { tenantId },
          workOrderDetailSchema,
          context.caller,
        );
        const protectedOrder = protectWorkOrder(order);
        return success(
          context,
          {
            ...protectedOrder,
            events: protectedOrder.events.map((event) => ({
              ...event,
              note: maskContactDetails(event.note),
            })),
          },
          {
            notes: [
              ...(order.source === 'CITIZEN_COMPLAINT' ? [CITIZEN_TEXT_WITHHELD] : []),
              'Phone numbers and e-mail addresses inside free text are masked.',
            ],
            untrusted: [
              'description',
              'resolutionNotes',
              'faultType',
              'pole.address',
              'events[].note',
              'checklist[]',
            ],
          },
        );
      }),
  );

  server.registerTool(
    'list_spare_parts',
    {
      title: 'Spare-part stock',
      description: 'Spare parts with stock, reorder level and use in the last 30 days. Read-only.',
      inputSchema: {
        includeInactive: z.boolean().default(false).describe('Include parts no longer stocked'),
        tenantId: tenantIdInput,
      },
      outputSchema: baseOutput(z.array(sparePartSchema)),
      annotations: READ_ONLY,
    },
    async ({ includeInactive, tenantId }) =>
      runTool(context, 'inventory:read', async () => {
        const parts = await context.api.get(
          '/v1/spare-parts',
          { all: includeInactive ? true : undefined, tenantId },
          z.array(sparePartSchema),
          context.caller,
        );
        return success(context, parts, { untrusted: ['[].name', '[].nameHi'] });
      }),
  );

  server.registerTool(
    'get_system_health',
    {
      title: 'Platform health',
      description: 'Whether the Smart Light API and its database are up. Read-only.',
      inputSchema: {},
      outputSchema: baseOutput(
        z.object({
          api: z.object({ httpStatus: z.number().int(), health: healthCheckDataSchema.nullable() }),
          readiness: z.object({
            httpStatus: z.number().int(),
            health: healthCheckDataSchema.nullable(),
          }),
        }),
      ),
      annotations: READ_ONLY,
    },
    async () =>
      runTool(context, 'lighting:read', async () => {
        const [live, ready] = await Promise.all([
          context.api.health('/health', healthCheckDataSchema),
          context.api.health('/health/ready', healthCheckDataSchema),
        ]);
        return success(
          context,
          {
            api: { httpStatus: live.status, health: live.data },
            readiness: { httpStatus: ready.status, health: ready.data },
          },
          {
            notes: [
              'The IoT worker and MQTT broker are not reported by these endpoints; their state is unknown here.',
            ],
          },
        );
      }),
  );
}
