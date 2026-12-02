import { TECHNICIAN_ACTIVITY_DAYS } from '@smart-light/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ActivityStep } from '../../src/components/ActivityStep';
import { JobCard } from '../../src/components/JobCard';
import { ChipRow, EmptyState, SearchField, StatTile } from '../../src/components/kit';
import { AppButton, Message } from '../../src/components/ui';
import { useI18n } from '../../src/i18n';
import { useJobHistory, useMyActivity } from '../../src/lib/queries';
import { useSession } from '../../src/lib/session';
import { colors, spacing } from '../../src/theme';

type Filter = 'all' | 'verified' | 'waiting';
type View_ = 'jobs' | 'steps';

const STEP_PAGE = 30;

/** Your work in numbers, every step you recorded, and the jobs you finished. */
export default function HistoryScreen() {
  const { messages: m, format, locale } = useI18n();
  const router = useRouter();
  const { user } = useSession();
  const isTechnician = user?.role === 'TECHNICIAN';
  const [view, setView] = useState<View_>('jobs');
  const [days, setDays] = useState<number>(30);
  const [stepCount, setStepCount] = useState(STEP_PAGE);
  const history = useJobHistory();
  const activity = useMyActivity(days, stepCount, isTechnician);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  const number = (value: number) => value.toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN');

  const items = history.data ?? [];
  const query = search.trim().toLowerCase();
  const visible = items
    .filter((job) =>
      filter === 'verified'
        ? job.status === 'RESOLVED'
        : filter === 'waiting'
          ? job.status === 'PENDING_VERIFICATION'
          : true,
    )
    .filter(
      (job) =>
        !query ||
        job.number.toLowerCase().includes(query) ||
        job.pole.code.toLowerCase().includes(query) ||
        (job.pole.address ?? '').toLowerCase().includes(query),
    );

  const stats = activity.data?.stats;
  const onTime =
    stats && stats.verified > 0
      ? Math.round((stats.verifiedWithinSla / stats.verified) * 100)
      : null;
  const steps = activity.data?.events ?? [];
  const moreSteps =
    activity.data !== undefined &&
    activity.data.eventsPagination.totalItems > steps.length &&
    stepCount < 100;

  const summary = isTechnician ? (
    <View style={{ gap: spacing.sm }}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {m.history.summary}
      </Text>
      <View style={{ marginHorizontal: -spacing.lg }}>
        <ChipRow<string>
          label={m.history.summary}
          value={String(days)}
          onChange={(next) => {
            setDays(Number(next));
            setStepCount(STEP_PAGE);
          }}
          options={TECHNICIAN_ACTIVITY_DAYS.map((value) => ({
            value: String(value),
            label: format(m.history.period, { days: value }),
          }))}
        />
      </View>
      {activity.error ? <Message text={m.common.error} /> : null}
      <View style={styles.grid}>
        <StatTile
          style={styles.tile}
          icon="briefcase"
          tone="info"
          label={m.history.openNow}
          value={stats ? number(stats.openNow) : '—'}
          hint={
            stats && stats.overdueNow > 0
              ? format(m.history.overdue, { count: stats.overdueNow })
              : undefined
          }
        />
        <StatTile
          style={styles.tile}
          icon="checkmark-done"
          tone="warning"
          label={m.history.completed}
          value={stats ? number(stats.completed) : '—'}
          hint={stats ? format(m.history.started, { count: stats.started }) : undefined}
        />
        <StatTile
          style={styles.tile}
          icon="shield-checkmark"
          tone="success"
          label={m.history.approved}
          value={stats ? number(stats.verified) : '—'}
          hint={onTime === null ? undefined : format(m.history.onTime, { share: onTime })}
        />
        <StatTile
          style={styles.tile}
          icon="timer-outline"
          tone="info"
          label={m.history.repairTime}
          value={
            stats && stats.averageRepairHours !== null
              ? format(m.history.hours, { hours: stats.averageRepairHours })
              : '—'
          }
        />
        <StatTile
          style={styles.tile}
          icon="arrow-undo"
          tone="danger"
          label={m.history.sentBack}
          value={stats ? number(stats.sentBack) : '—'}
          hint={m.history.sentBackHint}
        />
      </View>
      <View style={{ marginHorizontal: -spacing.lg, marginTop: spacing.sm }}>
        <ChipRow<View_>
          label={m.history.title}
          value={view}
          onChange={setView}
          options={[
            { value: 'jobs', label: m.history.jobsTab },
            { value: 'steps', label: m.history.stepsTab },
          ]}
        />
      </View>
    </View>
  ) : null;

  const refresh = () => {
    void history.refetch();
    if (isTechnician) void activity.refetch();
  };
  const refreshing = history.isRefetching || (isTechnician && activity.isRefetching);
  const openJob = (id: string) => router.push({ pathname: '/job/[id]', params: { id } });

  if (isTechnician && view === 'steps') {
    return (
      <FlatList
        data={steps}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
        ListHeaderComponent={<View style={{ marginBottom: spacing.xs }}>{summary}</View>}
        ListEmptyComponent={
          activity.isPending ? undefined : (
            <EmptyState icon="footsteps-outline" title={m.history.stepsEmpty} />
          )
        }
        ListFooterComponent={
          moreSteps ? (
            <AppButton
              label={m.history.more}
              variant="outline"
              loading={activity.isFetching}
              onPress={() => setStepCount((count) => Math.min(100, count + STEP_PAGE))}
            />
          ) : undefined
        }
        renderItem={({ item }) => (
          <ActivityStep step={item} onPress={() => openJob(item.workOrder.id)} />
        )}
      />
    );
  }

  return (
    <FlatList
      data={visible}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      ListHeaderComponent={
        <View style={{ gap: spacing.md, marginBottom: spacing.xs }}>
          {summary}
          <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 999 }}>
            <SearchField value={search} onChangeText={setSearch} placeholder={m.work.search} />
          </View>
          <View style={{ marginHorizontal: -spacing.lg }}>
            <ChipRow<Filter>
              label={m.work.filter}
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: m.history.all, count: items.length },
                {
                  value: 'verified',
                  label: m.history.verified,
                  count: items.filter((job) => job.status === 'RESOLVED').length,
                },
                {
                  value: 'waiting',
                  label: m.history.waiting,
                  count: items.filter((job) => job.status === 'PENDING_VERIFICATION').length,
                },
              ]}
            />
          </View>
          {history.error ? <Message text={m.common.error} /> : null}
        </View>
      }
      ListEmptyComponent={
        history.isPending ? undefined : (
          <EmptyState icon="file-tray-outline" title={m.history.empty} />
        )
      }
      renderItem={({ item }) => <JobCard job={item} onPress={() => openJob(item.id)} />}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  sectionTitle: { fontSize: 18, fontWeight: '800', color: colors.foreground },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: { flexBasis: '47%', flexGrow: 1 },
});
