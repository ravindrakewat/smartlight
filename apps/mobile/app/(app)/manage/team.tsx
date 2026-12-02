import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useNumber } from '../../../src/components/control';
import { EmptyState, Icon, SearchField } from '../../../src/components/kit';
import { Badge, Message } from '../../../src/components/ui';
import { useI18n, useRelativeTime } from '../../../src/i18n';
import { useOpenJobs, useTechnicians } from '../../../src/lib/control-queries';
import { canSeeStaff } from '../../../src/lib/roles';
import { useSession } from '../../../src/lib/session';
import { colors, MIN_TOUCH, radius, shadow, spacing } from '../../../src/theme';

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/** Technicians with the jobs in their hands, busiest and late ones first. */
export default function TeamScreen() {
  const { messages, format } = useI18n();
  const m = messages.control.team;
  const router = useRouter();
  const relative = useRelativeTime();
  const number = useNumber();
  const { user } = useSession();
  const allowed = canSeeStaff(user?.role);
  const technicians = useTechnicians(allowed);
  const jobs = useOpenJobs(allowed);
  const [search, setSearch] = useState('');

  const load = useMemo(() => {
    const byTechnician = new Map<string, { open: number; overdue: number }>();
    for (const job of jobs.data?.items ?? []) {
      if (!job.technician) continue;
      const entry = byTechnician.get(job.technician.id) ?? { open: 0, overdue: 0 };
      entry.open += 1;
      if (job.overdue) entry.overdue += 1;
      byTechnician.set(job.technician.id, entry);
    }
    return byTechnician;
  }, [jobs.data]);

  if (!allowed) {
    return (
      <View style={styles.list}>
        <Message tone="warning" text={m.noAccess} />
      </View>
    );
  }

  const query = search.trim().toLowerCase();
  const visible = (technicians.data?.items ?? [])
    .filter(
      (person) =>
        !query ||
        person.name.toLowerCase().includes(query) ||
        (person.agency?.name ?? '').toLowerCase().includes(query),
    )
    .sort((a, b) => {
      const left = load.get(a.id);
      const right = load.get(b.id);
      return (
        (right?.overdue ?? 0) - (left?.overdue ?? 0) ||
        (right?.open ?? 0) - (left?.open ?? 0) ||
        a.name.localeCompare(b.name)
      );
    });

  return (
    <FlatList
      data={visible}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      refreshControl={
        <RefreshControl
          refreshing={technicians.isRefetching || jobs.isRefetching}
          onRefresh={() => {
            void technicians.refetch();
            void jobs.refetch();
          }}
        />
      }
      ListHeaderComponent={
        <View style={{ gap: spacing.md }}>
          <Text style={styles.subtitle}>{m.subtitle}</Text>
          <View style={styles.searchBox}>
            <SearchField value={search} onChangeText={setSearch} placeholder={m.search} />
          </View>
          {technicians.error ? <Message text={messages.common.error} /> : null}
        </View>
      }
      ListEmptyComponent={
        technicians.isPending ? undefined : <EmptyState icon="people-outline" title={m.empty} />
      }
      renderItem={({ item }) => {
        const counts = load.get(item.id);
        return (
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              router.push({ pathname: '/manage/technician/[id]', params: { id: item.id } })
            }
            style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
          >
            <View style={[styles.avatar, item.status !== 'ACTIVE' && styles.avatarOff]}>
              <Text style={styles.avatarText}>{initials(item.name)}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name} numberOfLines={1}>
                {item.name}
              </Text>
              {item.agency ? (
                <Text style={styles.muted} numberOfLines={1}>
                  {item.agency.name}
                </Text>
              ) : null}
              <Text style={styles.small}>
                {item.lastLoginAt
                  ? format(m.lastLogin, { time: relative(item.lastLoginAt) })
                  : m.never}
              </Text>
              <View style={styles.badges}>
                {item.status !== 'ACTIVE' ? (
                  <Badge label={m.status[item.status]} tone="neutral" />
                ) : null}
                {counts ? (
                  <Badge label={format(m.inHand, { count: number(counts.open) })} tone="info" />
                ) : (
                  <Badge label={m.free} tone="success" />
                )}
                {counts?.overdue ? (
                  <Badge
                    label={format(m.overdue, { count: number(counts.overdue) })}
                    tone="danger"
                  />
                ) : null}
              </View>
            </View>
            <Icon name="chevron-forward" size={20} color={colors.muted} />
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  subtitle: { fontSize: 15, color: colors.muted },
  searchBox: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill },
  card: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow,
  },
  avatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarOff: { backgroundColor: colors.neutral },
  avatarText: { fontSize: 18, fontWeight: '900', color: colors.onPrimary },
  name: { fontSize: 17, fontWeight: '800', color: colors.foreground },
  muted: { fontSize: 14, color: colors.muted },
  small: { fontSize: 13, color: colors.muted },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: 4 },
});
