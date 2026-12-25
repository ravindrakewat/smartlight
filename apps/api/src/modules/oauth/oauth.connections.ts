/**
 * The signed-in person's connected AI assistants (MCP OAuth grants), listed and
 * disconnected one at a time from Settings. Works whether or not the OAuth server
 * is enabled: it only reads and ends the person's own `mcp` sessions.
 *
 * Delegated (assistant) tokens can never reach these routes: `/v1/auth/**` is not
 * on the delegated-access allowlist.
 */
import {
  mcpConnectionSchema,
  parseMcpScopes,
  successEnvelope,
  type McpConnection,
} from '@smart-light/shared';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { sendData } from '../../lib/http';
import { prisma } from '../../lib/prisma';
import { AUTHENTICATED, errorResponses, jsonContent, registry } from '../../lib/openapi';
import { authenticate } from '../../middlewares/authenticate';
import { errors } from '../../utils/errors';
import { recordAudit } from '../audit/audit.service';
import { getAuth } from '../auth/auth.context';

const grantPayloadSchema = z.object({
  clientId: z.string().optional(),
  resources: z.record(z.string(), z.string()).optional(),
});
const clientPayloadSchema = z.object({ client_name: z.string().optional() });

export const mcpConnectionsService = {
  async list(userId: string): Promise<McpConnection[]> {
    const sessions = await prisma.session.findMany({
      where: {
        userId,
        client: 'mcp',
        revokedAt: null,
        expiresAt: { gt: new Date() },
        oauthGrantId: { not: null },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, oauthGrantId: true, createdAt: true, expiresAt: true },
    });
    const grantIds = sessions.flatMap((session) =>
      session.oauthGrantId ? [session.oauthGrantId] : [],
    );
    const grants = await prisma.oAuthRecord.findMany({
      where: { model: 'Grant', id: { in: grantIds } },
      select: { id: true, payload: true },
    });
    const grantById = new Map(
      grants.map((row) => [row.id, grantPayloadSchema.safeParse(row.payload).data]),
    );
    const clientIds = [
      ...new Set([...grantById.values()].flatMap((grant) => grant?.clientId ?? [])),
    ];
    const clients = await prisma.oAuthRecord.findMany({
      where: { model: 'Client', id: { in: clientIds } },
      select: { id: true, payload: true },
    });
    const clientNameById = new Map(
      clients.map((row) => [row.id, clientPayloadSchema.safeParse(row.payload).data?.client_name]),
    );

    return sessions.map((session) => {
      const grant = session.oauthGrantId ? grantById.get(session.oauthGrantId) : undefined;
      const name = grant?.clientId ? clientNameById.get(grant.clientId) : undefined;
      return {
        id: session.id,
        clientName: name ? name.slice(0, 80) : null,
        scopes: parseMcpScopes(Object.values(grant?.resources ?? {}).join(' ')),
        createdAt: session.createdAt.toISOString(),
        expiresAt: session.expiresAt.toISOString(),
      };
    });
  },

  /** Ends one connection: its session, grant, refresh tokens and codes. */
  async revoke(userId: string, sessionId: string): Promise<{ grantId: string }> {
    const session = await prisma.session.findFirst({
      where: { id: sessionId, userId, client: 'mcp', oauthGrantId: { not: null } },
      select: { id: true, oauthGrantId: true },
    });
    if (!session?.oauthGrantId) {
      throw errors.notFound('Connection');
    }
    const grantId = session.oauthGrantId;
    await prisma.$transaction([
      prisma.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      prisma.oAuthRecord.deleteMany({ where: { grantId } }),
      prisma.oAuthRecord.deleteMany({ where: { model: 'Grant', id: grantId } }),
    ]);
    return { grantId };
  },
};

/** Mounted at /v1/auth/mcp-connections */
export const mcpConnectionsRouter = Router();
mcpConnectionsRouter.use(authenticate);

mcpConnectionsRouter.get('/', async (_req: Request, res: Response) => {
  res.set('Cache-Control', 'no-store');
  sendData(res, await mcpConnectionsService.list(getAuth(res).userId));
});

mcpConnectionsRouter.post('/:id/revoke', async (req: Request, res: Response) => {
  const auth = getAuth(res);
  const id = z.uuid().safeParse(req.params.id);
  if (!id.success) {
    throw errors.notFound('Connection');
  }
  const { grantId } = await mcpConnectionsService.revoke(auth.userId, id.data);
  await recordAudit({
    tenantId: auth.tenantId,
    actorType: 'USER',
    actorId: auth.userId,
    action: 'oauth.grant_revoked',
    metadata: { grantId },
    request: req,
  });
  sendData(res, { revoked: true });
});

registry.registerPath({
  method: 'get',
  path: '/api/v1/auth/mcp-connections',
  tags: ['Auth'],
  summary: 'AI assistants connected to my account (read-only MCP)',
  security: AUTHENTICATED,
  responses: {
    200: {
      description: 'Connections',
      content: jsonContent(successEnvelope(z.array(mcpConnectionSchema))),
    },
    ...errorResponses(401),
  },
});
registry.registerPath({
  method: 'post',
  path: '/api/v1/auth/mcp-connections/{id}/revoke',
  tags: ['Auth'],
  summary: 'Disconnect one AI assistant',
  security: AUTHENTICATED,
  request: { params: z.object({ id: z.uuid() }) },
  responses: { 200: { description: 'Disconnected' }, ...errorResponses(401, 404) },
});
