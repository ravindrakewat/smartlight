import { REPORT_PERIODS, type HealthCheckData } from '@smart-light/shared';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ActionTile,
  Figure,
  MiniColumns,
  Panel,
  SegmentBar,
  Shortcut,
  useNumber,
  type Segment,
} from '../../../src/components/control';
import { HeaderButton, Icon, NightStreet } from '../../../src/components/kit';
import { Segmented } from '../../../src/components/smart';
import { PulseDot, Reveal, useCountUp } from '../../../src/components/motion';
import { Message } from '../../../src/components/ui';
import { useI18n, useRelativeTime } from '../../../src/i18n';
import { api } from '../../../src/lib/api';
import {
  needsAction,
  useCityActivity,
  useCityJobs,
  useCityReport,
  useCitySummary,
} from '../../../src/lib/control-queries';
import { useOpenAlertCount, useUnreadNotifications } from '../../../src/lib/queries';
import { canSeeStaff } from '../../../src/lib/roles';
import { useSession } from '../../../src/lib/session';
import { colors, radius, spacing } from '../../../src/theme';

const PERIODS = REPORT_PERIODS.filter((days) => days <= 90);
/** Zones listed before "show all": the ones with the most trouble first. */
const ZONES_SHOWN = 5;

/** The city at a glance: lights, money-relevant numbers, and what needs a decision. */
export default function OverviewScreen() {
  const { messages, format, locale } = useI18n();
  const m = messages.control;
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const relative = useRelativeTime();
  const number = useNumber();
  const { user } = useSession();
  const [days, setDays] = useState<number>(30);
  const [allZones, setAllZones] = useState(false);

  const summary = useCitySummary();
  const report = useCityReport(days);
  const activity = useCityActivity();
  const jobs = useCityJobs('all');
  const alertCount = useOpenAlertCount();
  const unread = useUnreadNotifications();
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api.request<HealthCheckData>('/health/ready'),
    refetchInterval: 60_000,
    retry: false,
  });

  const poles = summary.data?.poles;
  const share = poles && poles.total > 0 ? Math.round((poles.working / poles.total) * 100) : null;
  const shownShare = useCountUp(share);
  const segments: Segment[] = poles
    ? [
        { key: 'working', label: m.overview.workingLegend, value: poles.working, tone: 'success' },
        { key: 'fault', label: messages.light.FAULT, value: poles.fault, tone: 'danger' },
        { key: 'offline', label: messages.light.OFFLINE, value: poles.offline, tone: 'warning' },
        { key: 'unknown', label: m.overview.noController, value: poles.unknown, tone: 'neutral' },
      ]
    : [];

  const open = jobs.data?.items ?? [];
  const count = (predicate: (job: (typeof open)[number]) => boolean) =>
    jobs.data ? number(open.filter(predicate).length) : '—';
  const openJobs = (filter: string) =>
    router.push({ pathname: '/control/jobs', params: { filter } });

  const work = report.data?.workOrders;
  const sla = work?.slaCompliance;
  const dayLabel = (iso: string) =>
    new Date(iso).toLocaleDateString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
      weekday: 'short',
      timeZone: 'Asia/Kolkata',
    });
  const faultPoints = (activity.data?.points ?? []).map((point) => ({
    key: point.at,
    label: dayLabel(point.at),
    value: point.faults,
  }));
  const faultsTotal = faultPoints.reduce((sum, point) => sum + point.value, 0);

  const zones = [...(summary.data?.zones ?? [])].sort(
    (a, b) => b.fault + b.offline - (a.fault + a.offline) || a.name.localeCompare(b.name),
  );
  const visibleZones = allZones ? zones : zones.slice(0, ZONES_SHOWN);

  const city = user?.tenant ? (locale === 'hi' ? user.tenant.nameHi : user.tenant.name) : '';
  const online = health.isSuccess;
  const refreshing = summary.isRefetching || report.isRefetching || jobs.isRefetching;

  return (
    <ScrollView
      contentContainerStyle={{ paddingBottom: spacing.xxl }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            void summary.refetch();
            void report.refetch();
            void activity.refetch();
            void jobs.refetch();
          }}
        />
      }
    >
      <View style={[styles.header, { paddingTop: insets.top + spacing.md }]}>
        <View style={styles.headerRow}>
          <View style={styles.logo}>
            <Icon name="bulb" size={24} color={colors.lampCore} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.appName} numberOfLines={2}>
              {m.appName}
            </Text>
            <Text style={styles.hello} numberOfLines={1}>
              {user ? `${messages.home.hello}, ${user.name}` : ''}
            </Text>
          </View>
          <HeaderButton
            icon="mail-outline"
            label={messages.notifications.title}
            badge={unread.data?.unread || undefined}
            onPress={() => router.push('/notifications')}
          />
          <HeaderButton
            icon="notifications-outline"
            label={m.nav.alerts}
            badge={alertCount ?? undefined}
            onPress={() => router.push('/control/alerts')}
          />
        </View>

        <View style={styles.hero}>
          <View style={styles.heroText}>
            <View style={styles.heroTop}>
              <Text style={styles.city} accessibilityRole="header" numberOfLines={1}>
                {city || m.appName}
              </Text>
              <View style={[styles.statusPill, !online && { backgroundColor: colors.danger }]}>
                <PulseDot color={online ? colors.live : colors.onPrimary} active={online} />
                <Text style={styles.statusText}>
                  {health.isPending
                    ? messages.common.loading
                    : online
                      ? messages.home.online
                      : messages.home.offline}
                </Text>
              </View>
            </View>
            <Text style={styles.heroLabel}>{m.overview.working}</Text>
            <Text
              style={styles.heroValue}
              accessibilityLabel={
                share === null ? undefined : format(m.overview.workingShare, { share })
              }
            >
              {shownShare === null
                ? '—'
                : format(m.overview.workingShare, { share: Math.round(shownShare) })}
            </Text>
            {poles ? (
              <Text style={styles.heroHint}>
                {format(m.overview.ofPoles, {
                  working: number(poles.working),
                  total: number(poles.total),
                })}
              </Text>
            ) : null}
          </View>
          <NightStreet height={96} lit={share === null ? 7 : Math.round((share / 100) * 7)} />
        </View>
      </View>

      <View style={styles.body}>
        {summary.error || report.error ? <Message text={messages.common.error} /> : null}

        <Reveal index={0}>
          <Panel>
            <SegmentBar segments={segments} label={m.overview.legend} />
            <View style={styles.figures}>
              <Figure
                label={m.overview.load}
                value={
                  summary.data
                    ? format(m.overview.kw, {
                        value: number(summary.data.power.currentW / 1000, 1),
                      })
                    : '—'
                }
                hint={
                  summary.data
                    ? format(m.overview.reporting, {
                        count: number(summary.data.power.reporting),
                      })
                    : undefined
                }
              />
              <Figure
                label={m.overview.controllers}
                value={
                  summary.data
                    ? format(m.overview.controllersValue, {
                        online: number(summary.data.devices.online),
                        total: number(summary.data.devices.total),
                      })
                    : '—'
                }
                hint={
                  summary.dataUpdatedAt
                    ? format(m.overview.updated, {
                        time: relative(new Date(summary.dataUpdatedAt).toISOString()),
                      })
                    : undefined
                }
              />
            </View>
          </Panel>
        </Reveal>

        <Reveal index={1} style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>
            {m.overview.needsAction}
          </Text>
          <View style={styles.grid}>
            <ActionTile
              icon="flash"
              tone="danger"
              label={m.jobs.filters.action}
              value={count(needsAction)}
              onPress={() => openJobs('action')}
            />
            <ActionTile
              icon="person-add"
              tone="warning"
              label={m.overview.unassigned}
              value={count((job) => job.status === 'OPEN')}
              onPress={() => openJobs('unassigned')}
            />
            <ActionTile
              icon="shield-checkmark"
              tone="info"
              label={m.overview.toVerify}
              value={count((job) => job.status === 'PENDING_VERIFICATION')}
              onPress={() => openJobs('verify')}
            />
            <ActionTile
              icon="alarm"
              tone="danger"
              label={m.overview.overdue}
              value={count((job) => job.overdue)}
              onPress={() => openJobs('overdue')}
            />
          </View>
        </Reveal>

        <Reveal index={2}>
          <Panel>
            <View style={styles.shortcuts}>
              <Shortcut
                icon="power"
                tone="warning"
                label={m.overview.switchLights}
                onPress={() => router.push('/control/remote')}
              />
              <Shortcut
                icon="add-circle"
                tone="info"
                label={m.overview.newJob}
                onPress={() => router.push('/manage/new-job')}
              />
              {canSeeStaff(user?.role) ? (
                <Shortcut
                  icon="people"
                  tone="success"
                  label={m.overview.team}
                  onPress={() => router.push('/manage/team')}
                />
              ) : null}
              <Shortcut
                icon="bar-chart"
                tone="neutral"
                label={m.overview.reports}
                onPress={() => router.push('/manage/reports')}
              />
            </View>
          </Panel>
        </Reveal>

        <Reveal index={3}>
          <Panel title={m.overview.performance}>
            <Segmented<number>
              label={m.overview.performance}
              value={days}
              onChange={setDays}
              options={PERIODS.map((value) => ({
                value,
                label: format(m.overview.period, { days: value }),
              }))}
            />
            <View style={styles.figures}>
              <Figure
                label={m.overview.sla}
                value={
                  sla === null || sla === undefined
                    ? '—'
                    : format(m.overview.slaValue, { share: Math.round(sla * 100) })
                }
              />
              <Figure
                label={m.overview.repairTime}
                value={
                  work && work.averageRepairHours !== null
                    ? format(m.overview.hours, { hours: number(work.averageRepairHours, 1) })
                    : '—'
                }
              />
              <Figure
                label={m.overview.jobsDone}
                value={work ? number(work.resolved) : '—'}
                hint={
                  work ? format(m.overview.jobsDoneHint, { created: number(work.created) }) : ''
                }
              />
              <Figure
                label={m.overview.complaints}
                value={report.data ? number(report.data.complaints.received) : '—'}
                hint={
                  report.data
                    ? format(m.overview.complaintsHint, {
                        resolved: number(report.data.complaints.resolved),
                      })
                    : ''
                }
              />
              <Figure
                label={m.overview.energy}
                value={
                  report.data
                    ? format(m.overview.kwh, { value: number(report.data.energy.kWh, 1) })
                    : '—'
                }
              />
            </View>
          </Panel>
        </Reveal>

        <Reveal index={4}>
          <Panel title={m.overview.faultsWeek}>
            {faultPoints.length ? (
              <>
                <Text style={styles.muted}>
                  {faultsTotal === 0
                    ? m.overview.noFaults
                    : format(m.overview.faultsTotal, { count: number(faultsTotal) })}
                </Text>
                {faultsTotal > 0 ? (
                  <MiniColumns points={faultPoints} label={m.overview.faultsWeek} tone="danger" />
                ) : null}
              </>
            ) : (
              <Text style={styles.muted}>{messages.common.loading}</Text>
            )}
          </Panel>
        </Reveal>

        <Reveal index={5}>
          <Panel
            title={m.overview.zones}
            action={{ label: m.overview.allZones, onPress: () => router.push('/control/remote') }}
          >
            {visibleZones.map((zone) => (
              <Pressable
                key={zone.id}
                accessibilityRole="button"
                accessibilityHint={format(m.overview.openZone, { name: zone.name })}
                onPress={() =>
                  router.push({ pathname: '/manage/zone/[id]', params: { id: zone.id } })
                }
                style={({ pressed }) => [styles.zone, pressed && { opacity: 0.7 }]}
              >
                <View style={styles.zoneHead}>
                  <Text style={styles.zoneName} numberOfLines={1}>
                    {zone.name}
                  </Text>
                  <Text style={styles.zoneLine}>
                    {format(m.overview.zoneLine, {
                      working: number(zone.working),
                      total: number(zone.total),
                    })}
                  </Text>
                  <Icon name="chevron-forward" size={18} color={colors.muted} />
                </View>
                <SegmentBar
                  height={10}
                  legend={false}
                  label={zone.name}
                  segments={[
                    {
                      key: 'working',
                      label: m.overview.workingLegend,
                      value: zone.working,
                      tone: 'success',
                    },
                    {
                      key: 'fault',
                      label: messages.light.FAULT,
                      value: zone.fault,
                      tone: 'danger',
                    },
                    {
                      key: 'offline',
                      label: messages.light.OFFLINE,
                      value: zone.offline,
                      tone: 'warning',
                    },
                    {
                      key: 'unknown',
                      label: m.overview.noController,
                      value: zone.unknown,
                      tone: 'neutral',
                    },
                  ]}
                />
                {zone.fault > 0 || zone.offline > 0 ? (
                  <Text style={styles.zoneIssues}>
                    {[
                      zone.fault > 0
                        ? format(m.overview.zoneFaults, { count: number(zone.fault) })
                        : null,
                      zone.offline > 0
                        ? format(m.overview.zoneOffline, { count: number(zone.offline) })
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                ) : null}
              </Pressable>
            ))}
            {zones.length > ZONES_SHOWN ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setAllZones((value) => !value)}
                style={styles.more}
              >
                <Text style={styles.moreText}>
                  {allZones
                    ? m.overview.showFewerZones
                    : format(m.overview.showAllZones, { count: number(zones.length) })}
                </Text>
                <Icon
                  name={allZones ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={colors.primary}
                />
              </Pressable>
            ) : null}
            {summary.isPending ? <Text style={styles.muted}>{messages.common.loading}</Text> : null}
          </Panel>
        </Reveal>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: colors.navy,
    paddingHorizontal: spacing.lg,
    paddingBottom: 48,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    gap: spacing.lg,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  logo: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.navySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  appName: { fontSize: 18, fontWeight: '800', color: colors.onNavy },
  hello: { fontSize: 14, color: colors.onNavyMuted },
  hero: { borderRadius: radius.xl, overflow: 'hidden', backgroundColor: colors.navySoft },
  heroText: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  city: { flex: 1, fontSize: 15, fontWeight: '800', color: colors.navyAccent },
  heroLabel: { fontSize: 14, color: colors.onNavyMuted, marginTop: 2 },
  heroValue: { fontSize: 44, fontWeight: '900', color: colors.lamp, lineHeight: 50 },
  heroHint: { fontSize: 14, color: colors.onNavy, fontWeight: '600' },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: '#065f46',
  },
  section: { gap: spacing.lg },
  statusText: { color: colors.onPrimary, fontSize: 12, fontWeight: '800' },
  body: { paddingHorizontal: spacing.lg, marginTop: -32, gap: spacing.lg },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: colors.foreground },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  figures: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md, columnGap: spacing.lg },
  shortcuts: { flexDirection: 'row', justifyContent: 'space-between' },
  muted: { fontSize: 14, color: colors.muted },
  zone: {
    gap: 6,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  zoneHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  zoneName: { flex: 1, fontSize: 15, fontWeight: '700', color: colors.foreground },
  zoneLine: { fontSize: 13, color: colors.muted },
  zoneIssues: { fontSize: 13, fontWeight: '700', color: colors.danger },
  more: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  moreText: { fontSize: 15, fontWeight: '800', color: colors.primary },
});
