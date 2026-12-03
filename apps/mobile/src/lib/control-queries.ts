import type {
  ComplaintDto,
  ComplaintStatusName,
  DashboardActivityDto,
  DashboardSummaryDto,
  PoleDto,
  PoleLiveDto,
  ReportSummaryDto,
  StaffUserDto,
  TechnicianActivityDto,
  WorkOrderStatusName,
  WorkOrderSummaryDto,
  ZoneDto,
} from '@smart-light/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from './api';

/** Data for the control-room side of the app (municipal admins and operators). */

const LIVE = 60_000;

export function useCitySummary() {
  return useQuery({
    queryKey: ['control', 'summary'],
    queryFn: () => api.request<DashboardSummaryDto>('/v1/dashboard/summary'),
    refetchInterval: LIVE,
  });
}

export function useCityReport(days: number) {
  return useQuery({
    queryKey: ['control', 'report', days],
    queryFn: () => api.request<ReportSummaryDto>('/v1/reports/summary', { query: { days } }),
    placeholderData: keepPreviousData,
  });
}

export function useCityActivity() {
  return useQuery({
    queryKey: ['control', 'activity', '7d'],
    queryFn: () =>
      api.request<DashboardActivityDto>('/v1/dashboard/activity', { query: { range: '7d' } }),
    refetchInterval: 5 * LIVE,
  });
}

export const JOB_FILTERS = [
  'action',
  'unassigned',
  'verify',
  'overdue',
  'progress',
  'all',
] as const;
export type JobFilter = (typeof JOB_FILTERS)[number];

const JOB_QUERIES: Record<
  JobFilter,
  { status?: WorkOrderStatusName; open?: boolean; overdue?: boolean }
> = {
  // "Needs action" is worked out on the client from all open jobs.
  action: { open: true },
  unassigned: { status: 'OPEN' },
  verify: { status: 'PENDING_VERIFICATION' },
  overdue: { open: true, overdue: true },
  progress: { status: 'IN_PROGRESS' },
  all: { open: true },
};

/** Jobs that wait for the control room: nobody assigned, repair to approve, or overdue. */
export function needsAction(job: WorkOrderSummaryDto): boolean {
  return job.status === 'OPEN' || job.status === 'PENDING_VERIFICATION' || job.overdue;
}

export function useCityJobs(filter: JobFilter) {
  return useQuery({
    queryKey: ['control', 'jobs', filter],
    queryFn: () =>
      api.page<WorkOrderSummaryDto>('/v1/work-orders', {
        query: { ...JOB_QUERIES[filter], pageSize: 100 },
      }),
    refetchInterval: LIVE,
    placeholderData: keepPreviousData,
  });
}

export function useZones() {
  return useQuery({
    queryKey: ['control', 'zones'],
    queryFn: () => api.request<ZoneDto[]>('/v1/zones'),
    staleTime: 5 * LIVE,
  });
}

export function usePoleSearch(search: string) {
  const term = search.trim();
  return useQuery({
    queryKey: ['control', 'poles', term],
    queryFn: () =>
      api.page<PoleDto>('/v1/poles', { query: { search: term || undefined, pageSize: 20 } }),
    placeholderData: keepPreviousData,
  });
}

export function usePole(id: string, enabled = true) {
  return useQuery({
    queryKey: ['control', 'pole', id],
    queryFn: () => api.request<PoleDto>(`/v1/poles/${id}`),
    enabled,
  });
}

/** Live state of one pole; poll faster (`fast`) while waiting for a command's answer. */
export function usePoleLive(id: string, enabled = true, fast = false) {
  return useQuery({
    queryKey: ['control', 'pole-live', id],
    queryFn: () => api.request<PoleLiveDto>(`/v1/poles/${id}/live`),
    refetchInterval: fast ? 3_000 : 15_000,
    enabled,
  });
}

/** Every pole in a zone (first 100), refreshed like the rest of the live screens. */
export function useZonePoles(zoneId: string) {
  return useQuery({
    queryKey: ['control', 'zone-poles', zoneId],
    queryFn: () => api.page<PoleDto>('/v1/poles', { query: { zoneId, pageSize: 100 } }),
    refetchInterval: LIVE,
    enabled: Boolean(zoneId),
  });
}

export function useTechnicians(enabled: boolean) {
  return useQuery({
    queryKey: ['control', 'technicians'],
    queryFn: () =>
      api.page<StaffUserDto>('/v1/users', { query: { role: 'TECHNICIAN', pageSize: 100 } }),
    enabled,
    staleTime: 5 * LIVE,
  });
}

/** Open jobs of everyone, used to show how many each technician has in hand. */
export function useOpenJobs(enabled = true) {
  return useQuery({
    queryKey: ['control', 'jobs', 'all'],
    queryFn: () =>
      api.page<WorkOrderSummaryDto>('/v1/work-orders', { query: { open: true, pageSize: 100 } }),
    enabled,
    refetchInterval: LIVE,
  });
}

export function useTechnicianActivity(id: string, days: number, pageSize: number) {
  return useQuery({
    queryKey: ['control', 'technician', id, days, pageSize],
    queryFn: () =>
      api.request<TechnicianActivityDto>(`/v1/technicians/${id}/activity`, {
        query: { days, pageSize },
      }),
    placeholderData: keepPreviousData,
  });
}

export function useComplaints(status: ComplaintStatusName | '') {
  return useQuery({
    queryKey: ['control', 'complaints', status],
    queryFn: () =>
      api.page<ComplaintDto>('/v1/complaints', {
        query: { status: status || undefined, pageSize: 50 },
      }),
    placeholderData: keepPreviousData,
  });
}
