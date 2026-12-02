/**
 * What one technician did and when:
 *   GET /v1/technicians/:id/activity?days=30&page=1   (`:id` may be `me`)
 *
 * Supervisors and the control room see every technician of their city, an agency
 * manager only their own agency's, and a technician only themselves.
 */
import type { Prisma } from '@smart-light/db';
import {
  RESOLUTION_CODES,
  successEnvelope,
  technicianActivityQuerySchema,
  technicianActivitySchema,
  type TechnicianActivityDto,
} from '@smart-light/shared';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { sendData } from '../../lib/http';
import { AUTHENTICATED, errorResponses, jsonContent, registry } from '../../lib/openapi';
import { paginationMeta, toSkipTake } from '../../lib/pagination';
import { prisma } from '../../lib/prisma';
import { toIso } from '../../lib/roles';
import { authenticate } from '../../middlewares/authenticate';
import { requireRoles } from '../../middlewares/authorize';
import { errors } from '../../utils/errors';
import { getAuth, requireTenantId, type AuthContext } from '../auth/auth.context';
import { OPEN_STATUSES } from './work-orders.repository';

const DAY_MS = 24 * 60 * 60 * 1000;
const idParams = z.object({ id: z.union([z.literal('me'), z.uuid()]) });

type Resolution = (typeof RESOLUTION_CODES)[number];

function metadataOf(value: Prisma.JsonValue | null): {
  distanceM?: unknown;
  resolutionCode?: unknown;
} {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

async function findTechnician(auth: AuthContext, id: string, tenantId: string) {
  const technicianId = id === 'me' ? auth.userId : id;
  if (auth.role === 'TECHNICIAN' && technicianId !== auth.userId) {
    throw errors.forbidden('Technicians can only see their own activity');
  }
  const technician = await prisma.user.findFirst({
    where: {
      id: technicianId,
      tenantId,
      role: 'TECHNICIAN',
      ...(auth.role === 'AGENCY_MANAGER' ? { agencyId: auth.agencyId ?? '' } : {}),
    },
    select: {
      id: true,
      name: true,
      email: true,
      phone: true,
      status: true,
      lastLoginAt: true,
      agency: { select: { id: true, name: true } },
    },
  });
  if (!technician) {
    throw errors.notFound('Technician');
  }
  return technician;
}

export async function technicianActivity(
  auth: AuthContext,
  id: string,
  query: z.output<typeof technicianActivityQuerySchema>,
): Promise<TechnicianActivityDto> {
  const tenantId = requireTenantId(auth, query.tenantId);
  const technician = await findTechnician(auth, id, tenantId);
  const to = new Date();
  const from = new Date(to.getTime() - query.days * DAY_MS);
  const mine: Prisma.WorkOrderWhereInput = { tenantId, assignedTechnicianId: technician.id };
  const ownEvents: Prisma.WorkOrderEventWhereInput = {
    actorUserId: technician.id,
    createdAt: { gte: from },
    workOrder: { tenantId },
  };

  const [openNow, overdueNow, started, completed, sentBack, verifiedJobs, completedJobs] =
    await Promise.all([
      prisma.workOrder.count({ where: { ...mine, status: { in: OPEN_STATUSES } } }),
      prisma.workOrder.count({
        where: { ...mine, status: { in: OPEN_STATUSES }, slaDueAt: { lt: to } },
      }),
      prisma.workOrderEvent.count({ where: { ...ownEvents, type: 'STARTED' } }),
      prisma.workOrderEvent.count({ where: { ...ownEvents, type: 'COMPLETED' } }),
      prisma.workOrderEvent.count({
        where: { type: 'VERIFICATION_FAILED', createdAt: { gte: from }, workOrder: mine },
      }),
      prisma.workOrder.findMany({
        where: { ...mine, status: 'RESOLVED', verifiedAt: { gte: from } },
        select: { completedAt: true, verifiedAt: true, slaDueAt: true },
      }),
      prisma.workOrder.findMany({
        where: { ...mine, completedAt: { gte: from }, startedAt: { not: null } },
        select: { startedAt: true, completedAt: true },
      }),
    ]);

  const verifiedWithinSla = verifiedJobs.filter(
    (job) => (job.completedAt ?? job.verifiedAt ?? to).getTime() <= job.slaDueAt.getTime(),
  ).length;
  const repairHours = completedJobs.flatMap((job) =>
    job.startedAt && job.completedAt
      ? [(job.completedAt.getTime() - job.startedAt.getTime()) / 3_600_000]
      : [],
  );
  const averageRepairHours =
    repairHours.length === 0
      ? null
      : Math.round((repairHours.reduce((sum, hours) => sum + hours, 0) / repairHours.length) * 10) /
        10;

  const [events, totalEvents] = await Promise.all([
    prisma.workOrderEvent.findMany({
      where: ownEvents,
      orderBy: { createdAt: 'desc' },
      ...toSkipTake(query),
      include: {
        workOrder: {
          select: {
            id: true,
            number: true,
            status: true,
            faultType: true,
            pole: { select: { code: true, address: true, zone: { select: { name: true } } } },
          },
        },
      },
    }),
    prisma.workOrderEvent.count({ where: ownEvents }),
  ]);

  return {
    technician: {
      id: technician.id,
      name: technician.name,
      email: technician.email,
      phone: technician.phone,
      status: technician.status,
      agency: technician.agency,
      lastLoginAt: toIso(technician.lastLoginAt),
    },
    from: from.toISOString(),
    to: to.toISOString(),
    stats: {
      openNow,
      overdueNow,
      started,
      completed,
      verified: verifiedJobs.length,
      verifiedWithinSla,
      sentBack,
      averageRepairHours,
    },
    events: events.map((event) => {
      const metadata = metadataOf(event.metadata);
      const resolution = metadata.resolutionCode;
      return {
        id: event.id,
        type: event.type,
        createdAt: event.createdAt.toISOString(),
        note: event.note,
        latitude: event.latitude,
        longitude: event.longitude,
        distanceM: typeof metadata.distanceM === 'number' ? metadata.distanceM : null,
        resolutionCode: (RESOLUTION_CODES as readonly unknown[]).includes(resolution)
          ? (resolution as Resolution)
          : null,
        workOrder: {
          id: event.workOrder.id,
          number: event.workOrder.number,
          status: event.workOrder.status,
          faultType: event.workOrder.faultType,
        },
        pole: {
          code: event.workOrder.pole.code,
          address: event.workOrder.pole.address,
          zoneName: event.workOrder.pole.zone?.name ?? null,
        },
      };
    }),
    eventsPagination: paginationMeta(query, totalEvents),
  };
}

export const techniciansRouter = Router();
techniciansRouter.get(
  '/:id/activity',
  authenticate,
  requireRoles(
    'SUPER_ADMIN',
    'MUNICIPAL_ADMIN',
    'SUPERVISOR',
    'OPERATOR',
    'AGENCY_MANAGER',
    'TECHNICIAN',
  ),
  async (req: Request, res: Response) => {
    const { id } = idParams.parse(req.params);
    const query = technicianActivityQuerySchema.parse(req.query);
    sendData(res, await technicianActivity(getAuth(res), id, query));
  },
);

registry.registerPath({
  method: 'get',
  path: '/api/v1/technicians/{id}/activity',
  tags: ['Work orders'],
  summary:
    "A technician's work in a period: totals and every step they recorded (`me` for yourself)",
  security: AUTHENTICATED,
  request: { params: idParams, query: technicianActivityQuerySchema },
  responses: {
    200: {
      description: 'Technician activity',
      content: jsonContent(successEnvelope(technicianActivitySchema)),
    },
    ...errorResponses(400, 401, 403, 404),
  },
});
