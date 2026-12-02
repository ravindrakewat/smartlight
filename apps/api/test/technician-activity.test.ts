import { formatPoleCode } from '@smart-light/shared';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, bearerFor, createTenant, createUser, prisma, uniqueSuffix } from './helpers';

const POLE = { latitude: 22.7196, longitude: 75.8577 };

async function setup() {
  const tenant = await createTenant();
  const agency = await prisma.agency.create({
    data: { tenantId: tenant.id, name: `Dept ${uniqueSuffix()}`, type: 'MUNICIPAL' },
  });
  const otherAgency = await prisma.agency.create({
    data: { tenantId: tenant.id, name: `Contractor ${uniqueSuffix()}`, type: 'CONTRACTOR' },
  });
  const technician = await createUser({
    role: 'TECHNICIAN',
    tenantId: tenant.id,
    agencyId: agency.id,
  });
  const otherTechnician = await createUser({
    role: 'TECHNICIAN',
    tenantId: tenant.id,
    agencyId: agency.id,
  });
  const supervisor = await createUser({ role: 'SUPERVISOR', tenantId: tenant.id });
  const otherManager = await createUser({
    role: 'AGENCY_MANAGER',
    tenantId: tenant.id,
    agencyId: otherAgency.id,
  });
  const pole = await prisma.pole.create({
    data: { tenantId: tenant.id, serial: 1, code: formatPoleCode(tenant.code, 1), ...POLE },
  });
  const workOrder = await prisma.workOrder.create({
    data: {
      tenantId: tenant.id,
      number: `T-${uniqueSuffix()}`,
      poleId: pole.id,
      source: 'MANUAL',
      status: 'ASSIGNED',
      faultType: 'LAMP_FAILURE',
      assignedTechnicianId: technician.id,
      slaDueAt: new Date(Date.now() + 86_400_000),
    },
  });
  return {
    technician,
    workOrder,
    tech: await bearerFor(technician.email),
    other: await bearerFor(otherTechnician.email),
    sup: await bearerFor(supervisor.email),
    manager: await bearerFor(otherManager.email),
  };
}

describe('technician activity', () => {
  it('records each step with place and time, and shows it to the right people', async () => {
    const city = await setup();
    const job = `/api/v1/work-orders/${city.workOrder.id}`;

    // Too far away: refused, with the distance as data for the app's own language.
    const far = await request(app)
      .post(`${job}/start`)
      .set(city.tech)
      .send({ latitude: 22.78, longitude: 75.8577, accuracyM: 10 });
    expect(far.status).toBe(400);
    expect(far.body.error.code).toBe('TOO_FAR_FROM_POLE');
    expect(far.body.error.details[0].field).toBe('distanceM');
    expect(Number(far.body.error.details[0].message)).toBeGreaterThan(6000);

    const started = await request(app)
      .post(`${job}/start`)
      .set(city.tech)
      .send({ ...POLE, accuracyM: 10 });
    expect(started.status).toBe(200);
    const completed = await request(app)
      .post(`${job}/complete`)
      .set(city.tech)
      .send({ ...POLE, accuracyM: 10, resolutionCode: 'LAMP_REPLACED', notes: 'New lamp' });
    expect(completed.status).toBe(200);

    const mine = await request(app).get('/api/v1/technicians/me/activity?days=7').set(city.tech);
    expect(mine.status).toBe(200);
    const activity = mine.body.data;
    expect(activity.technician.id).toBe(city.technician.id);
    expect(activity.stats).toMatchObject({ started: 1, completed: 1, openNow: 1, verified: 0 });
    expect(activity.events.map((event: { type: string }) => event.type)).toEqual([
      'COMPLETED',
      'STARTED',
    ]);
    expect(activity.events[0]).toMatchObject({
      resolutionCode: 'LAMP_REPLACED',
      distanceM: 0,
      note: 'New lamp',
      workOrder: { number: city.workOrder.number },
    });
    expect(activity.eventsPagination.totalItems).toBe(2);

    // The supervisor sees the same; another technician and another agency's manager do not.
    const bySupervisor = await request(app)
      .get(`/api/v1/technicians/${city.technician.id}/activity`)
      .set(city.sup);
    expect(bySupervisor.status).toBe(200);
    expect(bySupervisor.body.data.stats.completed).toBe(1);
    const byOther = await request(app)
      .get(`/api/v1/technicians/${city.technician.id}/activity`)
      .set(city.other);
    expect(byOther.status).toBe(403);
    const byManager = await request(app)
      .get(`/api/v1/technicians/${city.technician.id}/activity`)
      .set(city.manager);
    expect(byManager.status).toBe(404);

    // Approval counts as verified within the deadline.
    const verified = await request(app)
      .post(`${job}/verify`)
      .set(city.sup)
      .send({ approved: true });
    expect(verified.status).toBe(200);
    const after = await request(app).get('/api/v1/technicians/me/activity').set(city.tech);
    expect(after.body.data.stats).toMatchObject({ verified: 1, verifiedWithinSla: 1, openNow: 0 });
  });
});
