import { MCP_ALLOWED_ROLES } from '@smart-light/shared';
import type { Account, FindAccount } from 'oidc-provider';
import { prisma } from '../../lib/prisma';

/** True when this role may connect an AI assistant in Phase 1. */
export function isMcpRole(role: string): boolean {
  return (MCP_ALLOWED_ROLES as readonly string[]).includes(role);
}

/**
 * The OAuth "account" is the staff user. It disappears (so codes and refresh
 * tokens stop working) as soon as the user is disabled, the municipality is
 * suspended, or the role is no longer allowed.
 */
export const findOAuthAccount: FindAccount = async (_ctx, id): Promise<Account | undefined> => {
  const user = await prisma.user.findUnique({
    where: { id },
    select: { id: true, role: true, status: true, tenant: { select: { status: true } } },
  });
  if (
    !user ||
    user.status !== 'ACTIVE' ||
    user.tenant?.status === 'SUSPENDED' ||
    !isMcpRole(user.role)
  ) {
    return undefined;
  }
  return { accountId: user.id, claims: () => ({ sub: user.id }) };
};
