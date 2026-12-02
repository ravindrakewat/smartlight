import { CLIENT_ROLES, type UserRoleName } from '@smart-light/shared';

const CONTROL = new Set<string>(CLIENT_ROLES.mobileControl);

/**
 * Municipal administrators and control-room operators get the control side of the
 * app (city overview, all jobs, remote control); field roles get the field side.
 * The API still decides every permission; this only picks the screens.
 */
export function isControlRole(role: UserRoleName | undefined): boolean {
  return role !== undefined && CONTROL.has(role);
}

/** Mirrors the API: who may approve repairs, assign jobs and see staff. */
export const canVerify = (role: UserRoleName | undefined): boolean =>
  role === 'MUNICIPAL_ADMIN' || role === 'SUPERVISOR';
export const canSeeStaff = (role: UserRoleName | undefined): boolean =>
  role === 'MUNICIPAL_ADMIN' || role === 'SUPERVISOR' || role === 'AGENCY_MANAGER';
