import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { JobCard } from '../../../src/components/JobCard';
import { ChipRow, EmptyState, Icon, NavyHeader, SearchField } from '../../../src/components/kit';
import { Message } from '../../../src/components/ui';
import { useI18n } from '../../../src/i18n';
import {
  JOB_FILTERS,
  needsAction,
  useCityJobs,
  type JobFilter,
} from '../../../src/lib/control-queries';
import { colors, radius, shadow, spacing } from '../../../src/theme';

/** Every open job in the city, with the ones that wait for a decision first. */
export default function CityJobsScreen() {
  const { messages } = useI18n();
  const m = messages.control.jobs;
  const router = useRouter();
  const params = useLocalSearchParams<{ filter?: string }>();
  const [filter, setFilter] = useState<JobFilter>('action');
  const [search, setSearch] = useState('');
  const jobs = useCityJobs(filter);

  // Tiles on the overview open this tab with a filter.
  useEffect(() => {
    if (params.filter && (JOB_FILTERS as readonly string[]).includes(params.filter)) {
      setFilter(params.filter as JobFilter);
    }
  }, [params.filter]);

  const query = search.trim().toLowerCase();
  const visible = (jobs.data?.items ?? [])
    .filter((job) => filter !== 'action' || needsAction(job))
    .filter(
      (job) =>
        !query ||
        [
          job.number,
          job.pole.code,
          job.pole.address,
          job.pole.zoneName,
          job.technician?.name,
          job.agency?.name,
        ].some((value) => value?.toLowerCase().includes(query)),
    )
    // Overdue first, then the nearest deadline.
    .sort(
      (a, b) =>
        Number(b.overdue) - Number(a.overdue) ||
        new Date(a.slaDueAt).getTime() - new Date(b.slaDueAt).getTime(),
    );

  return (
    <View style={{ flex: 1 }}>
      <NavyHeader title={m.title} subtitle={m.subtitle}>
        <SearchField value={search} onChangeText={setSearch} placeholder={m.search} />
        <View style={{ marginHorizontal: -spacing.lg }}>
          <ChipRow<JobFilter>
            label={m.filter}
            onNavy
            value={filter}
            onChange={setFilter}
            options={JOB_FILTERS.map((value) => ({
              value,
              label: m.filters[value],
              count:
                value === filter && jobs.data && !jobs.isPlaceholderData
                  ? visible.length
                  : undefined,
            }))}
          />
        </View>
      </NavyHeader>

      <FlatList
        data={visible}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl refreshing={jobs.isRefetching} onRefresh={() => void jobs.refetch()} />
        }
        ListHeaderComponent={jobs.error ? <Message text={messages.common.error} /> : undefined}
        ListEmptyComponent={
          jobs.isPending ? undefined : (
            <EmptyState icon="checkmark-done" title={query ? m.noMatch : m.empty} />
          )
        }
        renderItem={({ item }) => (
          <JobCard
            control
            job={item}
            onPress={() => router.push({ pathname: '/job/[id]', params: { id: item.id } })}
          />
        )}
      />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={m.new}
        onPress={() => router.push('/manage/new-job')}
        style={({ pressed }) => [styles.fab, pressed && { backgroundColor: colors.primaryPressed }]}
      >
        <Icon name="add" size={26} color={colors.onPrimary} />
        <Text style={styles.fabText}>{m.new}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.md, paddingBottom: 104 },
  fab: {
    position: 'absolute',
    right: spacing.lg,
    bottom: spacing.lg,
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
    ...shadow,
    shadowOpacity: 0.25,
  },
  fabText: { fontSize: 16, fontWeight: '800', color: colors.onPrimary },
});
