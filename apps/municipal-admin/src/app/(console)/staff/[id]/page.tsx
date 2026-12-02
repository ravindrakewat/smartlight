'use client';

import {
  ApiClientError,
  TECHNICIAN_ACTIVITY_DAYS,
  type TechnicianActivityDto,
  type WorkOrderSummaryDto,
} from '@smart-light/shared';
import {
  Alert,
  Badge,
  EmptyState,
  Pagination,
  Panel,
  Select,
  Skeleton,
  StatTile,
} from '@smart-light/ui';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  CircleCheck,
  ClipboardList,
  History,
  Hourglass,
  MapPin,
  Timer,
  Undo2,
  UserRound,
} from 'lucide-react';
import Link from 'next/link';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { Suspense, useId } from 'react';
import { parseDays } from '@/components/reports/useReport';
import { DeadlineLabel, useFaultLabel, WorkOrderStatusBadge } from '@/components/labels';
import { useSessionUser } from '@/components/Session';
import { ConsoleHero } from '@/components/shell/ConsoleHero';
import { api } from '@/lib/api';

/** Roles that may open a technician's page (the API checks this again). */
const VIEWERS = new Set(['SUPER_ADMIN', 'MUNICIPAL_ADMIN', 'AGENCY_MANAGER', 'SUPERVISOR']);
const PAGE_SIZE = 25;
/** Start and complete are checked against the pole's position; show how close they were. */
const LOCATED_STEPS = new Set(['STARTED', 'COMPLETED']);

function TechnicianView() {
  const t = useTranslations('Technician');
  const tCommon = useTranslations('Common');
  const tEvent = useTranslations('Event');
  const tResolution = useTranslations('Resolution');
  const tStatus = useTranslations('Staff.status');
  const faultLabel = useFaultLabel();
  const format = useFormatter();
  const router = useRouter();
  const params = useSearchParams();
  const { id } = useParams<{ id: string }>();
  const user = useSessionUser();
  const periodId = useId();
  const allowed = VIEWERS.has(user.role);

  const days = parseDays(params.get('days'), TECHNICIAN_ACTIVITY_DAYS);
  const page = Math.max(1, Number(params.get('page')) || 1);

  const activity = useQuery({
    queryKey: ['technician-activity', id, days, page],
    queryFn: () =>
      api.request<TechnicianActivityDto>(`/v1/technicians/${id}/activity`, {
        query: { days, page, pageSize: PAGE_SIZE },
      }),
    enabled: allowed,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  });
  const openJobs = useQuery({
    queryKey: ['work-orders', 'technician', id, 'open'],
    queryFn: () =>
      api.page<WorkOrderSummaryDto>('/v1/work-orders', {
        query: { technicianId: id, open: true, pageSize: 50 },
      }),
    enabled: allowed && activity.isSuccess,
    refetchInterval: 60_000,
  });

  function navigate(next: { days?: number; page?: number }) {
    const search = new URLSearchParams(params);
    if (next.days) {
      search.set('days', String(next.days));
      search.delete('page');
    }
    if (next.page) search.set('page', String(next.page));
    router.replace(`?${search.toString()}`);
  }

  const back = (
    <Link
      href="/staff"
      className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary hover:underline"
    >
      <ArrowLeft aria-hidden="true" className="size-4" />
      {t('back')}
    </Link>
  );

  if (!allowed) {
    return (
      <>
        <ConsoleHero title={t('title')} description={t('description')} icon={<UserRound />} />
        <EmptyState icon={<UserRound />} title={t('noAccess')} />
      </>
    );
  }

  const data = activity.data;
  const technician = data?.technician;
  const stats = data?.stats;
  const loading = activity.isPending;
  const dateTime = (value: string) =>
    format.dateTime(new Date(value), { dateStyle: 'medium', timeStyle: 'short' });
  const onTime = stats && stats.verified > 0 ? stats.verifiedWithinSla / stats.verified : null;

  if (activity.error) {
    const missing = activity.error instanceof ApiClientError && activity.error.status === 404;
    return (
      <>
        <ConsoleHero title={t('title')} description={t('description')} icon={<UserRound />} />
        {back}
        <Alert tone="danger" title={missing ? t('notFound') : tCommon('errorTitle')}>
          {missing ? t('notFoundBody') : tCommon('errorBody')}
        </Alert>
      </>
    );
  }

  return (
    <>
      <ConsoleHero
        title={technician ? technician.name : t('title')}
        description={t('description')}
        icon={<UserRound />}
        actions={
          <div className="flex items-center gap-2">
            <label htmlFor={periodId} className="text-sm font-medium">
              {t('period')}
            </label>
            <Select
              id={periodId}
              value={days}
              onChange={(event) => navigate({ days: Number(event.target.value) })}
              className="w-auto"
            >
              {TECHNICIAN_ACTIVITY_DAYS.map((value) => (
                <option key={value} value={value}>
                  {t('lastDays', { days: value })}
                </option>
              ))}
            </Select>
          </div>
        }
      />
      {back}

      {/* Who */}
      <section
        aria-label={t('profile')}
        className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm"
      >
        {technician ? (
          <>
            <span className="font-semibold">{technician.name}</span>
            <Badge tone={technician.status === 'ACTIVE' ? 'success' : 'neutral'}>
              {tStatus(technician.status as 'ACTIVE' | 'DISABLED')}
            </Badge>
            <span className="text-muted-foreground">
              {technician.agency ? technician.agency.name : t('noAgency')}
            </span>
            <span className="break-all text-muted-foreground">{technician.email}</span>
            {technician.phone ? (
              <a href={`tel:${technician.phone}`} className="text-primary hover:underline">
                {technician.phone}
              </a>
            ) : null}
            <span className="text-muted-foreground">
              {t('lastLogin', {
                when: technician.lastLoginAt ? dateTime(technician.lastLoginAt) : t('never'),
              })}
            </span>
          </>
        ) : (
          <Skeleton className="h-6 w-full" />
        )}
      </section>

      {/* How much */}
      <section aria-label={t('summary')} className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        <StatTile
          tone="blue"
          icon={<ClipboardList />}
          label={t('stats.openNow')}
          value={stats ? format.number(stats.openNow) : '—'}
          note={
            stats && stats.overdueNow > 0 ? (
              <span className="text-danger">{t('stats.overdue', { count: stats.overdueNow })}</span>
            ) : undefined
          }
          loading={loading}
        />
        <StatTile
          tone="orange"
          icon={<Hourglass />}
          label={t('stats.completed')}
          value={stats ? format.number(stats.completed) : '—'}
          note={stats ? t('stats.started', { count: stats.started }) : undefined}
          loading={loading}
        />
        <StatTile
          tone="green"
          icon={<CircleCheck />}
          label={t('stats.verified')}
          value={stats ? format.number(stats.verified) : '—'}
          note={
            onTime === null
              ? undefined
              : t('stats.onTime', { share: format.number(onTime, { style: 'percent' }) })
          }
          loading={loading}
        />
        <StatTile
          tone="cyan"
          icon={<Timer />}
          label={t('stats.repairTime')}
          value={
            stats?.averageRepairHours === null || stats === undefined
              ? '—'
              : format.number(stats.averageRepairHours, { maximumFractionDigits: 1 })
          }
          unit={stats?.averageRepairHours !== null && stats ? t('stats.hours') : undefined}
          loading={loading}
        />
        <StatTile
          tone="red"
          icon={<Undo2 />}
          label={t('stats.sentBack')}
          value={stats ? format.number(stats.sentBack) : '—'}
          note={t('stats.sentBackNote')}
          loading={loading}
        />
        <StatTile
          tone="purple"
          icon={<History />}
          label={t('stats.steps')}
          value={data ? format.number(data.eventsPagination.totalItems) : '—'}
          note={t('lastDays', { days })}
          loading={loading}
        />
      </section>

      <div className="grid gap-4">
        {/* Jobs in hand */}
        <Panel
          id="technician-open"
          title={t('open.title')}
          icon={<ClipboardList />}
          link={{ href: `/work-orders?filter=all&technician=${id}`, label: t('open.all') }}
          bodyClassName="p-0"
        >
          {openJobs.isPending ? (
            <div className="p-4">
              <Skeleton className="h-24" />
            </div>
          ) : !openJobs.data || openJobs.data.items.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t('open.empty')}</p>
          ) : (
            <div className="relative overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left text-sm">
                <caption className="sr-only">{t('open.title')}</caption>
                <thead className="bg-surface-subtle text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      {t('columns.job')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('columns.pole')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('columns.fault')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('columns.status')}
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      {t('columns.due')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {openJobs.data.items.map((job) => (
                    <tr key={job.id} className="hover:bg-surface-subtle/60">
                      <th scope="row" className="px-4 py-2 font-medium">
                        <Link
                          href={`/work-orders/${job.id}`}
                          className="whitespace-nowrap text-primary hover:underline"
                        >
                          {job.number}
                        </Link>
                      </th>
                      <td className="px-3 py-2">
                        <span className="font-mono whitespace-nowrap">{job.pole.code}</span>
                        {job.pole.zoneName ? (
                          <span className="block text-xs text-muted-foreground">
                            {job.pole.zoneName}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">{faultLabel(job.faultType)}</td>
                      <td className="px-3 py-2">
                        <WorkOrderStatusBadge status={job.status} />
                      </td>
                      <td className="px-4 py-2">
                        <DeadlineLabel dueAt={job.slaDueAt} overdue={job.overdue} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* What they did, step by step */}
        <Panel
          id="technician-steps"
          title={t('steps.title')}
          icon={<History />}
          bodyClassName="p-0"
        >
          <p className="px-4 pt-3 text-sm text-muted-foreground">{t('steps.hint')}</p>
          {loading ? (
            <div className="p-4">
              <Skeleton className="h-40" />
            </div>
          ) : !data || data.events.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">{t('steps.empty')}</p>
          ) : (
            <div className="relative mt-2 overflow-x-auto">
              <table className="w-full min-w-[52rem] text-left text-sm">
                <caption className="sr-only">{t('steps.title')}</caption>
                <thead className="bg-surface-subtle text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">
                      {t('columns.when')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('columns.step')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('columns.job')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('columns.pole')}
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('columns.place')}
                    </th>
                    <th scope="col" className="px-4 py-2 font-medium">
                      {t('columns.note')}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.events.map((event) => (
                    <tr key={event.id} className="align-top hover:bg-surface-subtle/60">
                      <td className="px-4 py-2 whitespace-nowrap tabular-nums">
                        {dateTime(event.createdAt)}
                      </td>
                      <th scope="row" className="px-3 py-2 font-medium">
                        {tEvent(event.type)}
                        {event.resolutionCode ? (
                          <span className="block text-xs font-normal text-muted-foreground">
                            {tResolution(event.resolutionCode)}
                          </span>
                        ) : null}
                      </th>
                      <td className="px-3 py-2">
                        <Link
                          href={`/work-orders/${event.workOrder.id}`}
                          className="whitespace-nowrap text-primary hover:underline"
                        >
                          {event.workOrder.number}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {faultLabel(event.workOrder.faultType)}
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <span className="font-mono whitespace-nowrap">{event.pole.code}</span>
                        {event.pole.address || event.pole.zoneName ? (
                          <span className="block max-w-[14rem] truncate text-xs text-muted-foreground">
                            {[event.pole.zoneName, event.pole.address].filter(Boolean).join(' · ')}
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2">
                        {LOCATED_STEPS.has(event.type) && event.distanceM !== null ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin aria-hidden="true" className="size-4 text-success" />
                            {t('atPole', { metres: format.number(event.distanceM) })}
                          </span>
                        ) : event.latitude !== null && event.longitude !== null ? (
                          <span className="inline-flex items-center gap-1">
                            <MapPin aria-hidden="true" className="size-4 text-muted-foreground" />
                            {t('gpsRecorded')}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                        {event.latitude !== null && event.longitude !== null ? (
                          <a
                            href={`https://www.google.com/maps?q=${event.latitude},${event.longitude}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="block text-xs text-primary hover:underline"
                          >
                            {t('openMap')}
                          </a>
                        ) : null}
                      </td>
                      <td className="max-w-[18rem] px-4 py-2 break-words">
                        {event.note ?? <span className="text-muted-foreground">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data && data.eventsPagination.totalPages > 1 ? (
            <Pagination
              className="p-4"
              page={data.eventsPagination.page}
              totalPages={data.eventsPagination.totalPages}
              onChange={(next) => navigate({ page: next })}
              labels={{
                previous: tCommon('previous'),
                next: tCommon('next'),
                status: tCommon('pageStatus', {
                  page: data.eventsPagination.page,
                  total: data.eventsPagination.totalPages,
                }),
              }}
            />
          ) : null}
        </Panel>
      </div>
    </>
  );
}

export default function TechnicianPage() {
  return (
    <Suspense>
      <TechnicianView />
    </Suspense>
  );
}
