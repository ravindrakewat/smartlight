import type { Prisma } from '@smart-light/db';
import type { Adapter, AdapterPayload } from 'oidc-provider';
import { prisma } from '../../lib/prisma';

/**
 * oidc-provider storage on the existing database (table `oauth_records`), through
 * the API's single Prisma client: no second connection pool.
 *
 * A `Grant` is only returned while the API session bound to it is usable (not
 * revoked or expired, user active, municipality not suspended). Refresh, code
 * exchange and token exchange all load the grant, so signing out, disabling the
 * user or suspending the municipality stops an AI assistant at once.
 */
export async function isGrantSessionActive(grantId: string): Promise<boolean> {
  const session = await prisma.session.findUnique({
    where: { oauthGrantId: grantId },
    select: {
      revokedAt: true,
      expiresAt: true,
      user: { select: { status: true, tenant: { select: { status: true } } } },
    },
  });
  return (
    session !== null &&
    session.revokedAt === null &&
    session.expiresAt > new Date() &&
    session.user.status === 'ACTIVE' &&
    session.user.tenant?.status !== 'SUSPENDED'
  );
}

function toPayload(row: { payload: Prisma.JsonValue; consumedAt: Date | null }): AdapterPayload {
  const payload = row.payload as AdapterPayload;
  return row.consumedAt
    ? { ...payload, consumed: Math.floor(row.consumedAt.getTime() / 1000) }
    : payload;
}

function isLive(row: { expiresAt: Date | null }): boolean {
  return row.expiresAt === null || row.expiresAt > new Date();
}

export class PrismaOAuthAdapter implements Adapter {
  constructor(private readonly model: string) {}

  async upsert(id: string, payload: AdapterPayload, expiresIn: number): Promise<void> {
    const data = {
      payload: payload as Prisma.InputJsonValue,
      grantId: payload.grantId ?? null,
      userCode: payload.userCode ?? null,
      uid: payload.uid ?? null,
      expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
    };
    await prisma.oAuthRecord.upsert({
      where: { model_id: { model: this.model, id } },
      create: { model: this.model, id, ...data },
      update: data,
    });
  }

  async find(id: string): Promise<AdapterPayload | undefined> {
    const row = await prisma.oAuthRecord.findUnique({
      where: { model_id: { model: this.model, id } },
    });
    if (!row || !isLive(row)) {
      return undefined;
    }
    if (this.model === 'Grant' && !(await isGrantSessionActive(id))) {
      return undefined;
    }
    return toPayload(row);
  }

  async findByUid(uid: string): Promise<AdapterPayload | undefined> {
    const row = await prisma.oAuthRecord.findFirst({ where: { model: this.model, uid } });
    return row && isLive(row) ? toPayload(row) : undefined;
  }

  async findByUserCode(userCode: string): Promise<AdapterPayload | undefined> {
    const row = await prisma.oAuthRecord.findFirst({ where: { model: this.model, userCode } });
    return row && isLive(row) ? toPayload(row) : undefined;
  }

  async consume(id: string): Promise<void> {
    await prisma.oAuthRecord.updateMany({
      where: { model: this.model, id },
      data: { consumedAt: new Date() },
    });
  }

  async destroy(id: string): Promise<void> {
    await prisma.oAuthRecord.deleteMany({ where: { model: this.model, id } });
  }

  async revokeByGrantId(grantId: string): Promise<void> {
    await prisma.oAuthRecord.deleteMany({ where: { grantId } });
  }
}
