import { TECHNICIAN_ACTIVITY_DAYS } from '@smart-light/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, Linking, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ActivityStep } from '../../../../src/components/ActivityStep';
import { PillGroup, useNumber } from '../../../../src/components/control';
import { EmptyState, Icon, StatTile } from '../../../../src/components/kit';
import { AppButton, Badge, Message } from '../../../../src/components/ui';
import { useI18n, useRelativeTime } from '../../../../src/i18n';
import { useTechnicianActivity } from '../../../../src/lib/control-queries';
import { colors, radius, spacing } from '../../../../src/theme';

const STEP_PAGE = 30;

/** One technician: numbers for the period and every recorded step. */
export default function TechnicianScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { messages, format } = useI18n();
  const m = messages.control.technician;
  const h = messages.history;
  const router = useRouter();
  const relative = useRelativeTime();
  const number = useNumber();
  const [days, setDays] = useState<number>(30);
  const [count, setCount] = useState(STEP_PAGE);
  const activity = useTechnicianActivity(id, days, count);

  const data = activity.data;
  const person = data?.technician;
  const stats = data?.stats;
  const onTime =
    stats && stats.verified > 0
      ? Math.round((stats.verifiedWithinSla / stats.verified) * 100)
      : null;
  const steps = data?.events ?? [];
  const more = data !== undefined && data.eventsPagination.totalItems > steps.length && count < 100;

  return (
    <>
      <Stack.Screen options={{ title: person?.name ?? m.title }} />
      <FlatList
        data={steps}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={activity.isRefetching}
            onRefresh={() => void activity.refetch()}
          />
        }
        ListHeaderComponent={
          <View style={{ gap: spacing.md }}>
            {activity.error ? <Message text={messages.common.error} /> : null}
            {person ? (
              <View style={styles.profile}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.name} accessibilityRole="header">
                    {person.name}
                  </Text>
                  {person.agency ? <Text style={styles.onNavy}>{person.agency.name}</Text> : null}
                  <Text style={styles.onNavyMuted}>
                    {person.lastLoginAt
                      ? format(messages.control.team.lastLogin, {
                          time: relative(person.lastLoginAt),
                        })
                      : messages.control.team.never}
                  </Text>
                  {person.status !== 'ACTIVE' ? (
                    <View style={{ flexDirection: 'row' }}>
                      <Badge label={messages.control.team.status.DISABLED} tone="neutral" />
                    </View>
                  ) : null}
                </View>
                {person.phone ? (
                  <AppButton
                    label={m.call}
                    icon={<Icon name="call" size={18} color={colors.onPrimary} />}
                    onPress={() => void Linking.openURL(`tel:${person.phone}`)}
                  />
                ) : null}
              </View>
            ) : null}

            <Text accessibilityRole="header" style={styles.section}>
              {m.summary}
            </Text>
            <PillGroup<number>
              label={m.summary}
              value={days}
              onChange={(next) => {
                setDays(next);
                setCount(STEP_PAGE);
              }}
              options={TECHNICIAN_ACTIVITY_DAYS.map((value) => ({
                value,
                label: format(h.period, { days: value }),
              }))}
            />
            <View style={styles.grid}>
              <StatTile
                style={styles.tile}
                icon="briefcase"
                tone="info"
                label={h.openNow}
                value={stats ? number(stats.openNow) : '—'}
                hint={
                  stats && stats.overdueNow > 0
                    ? format(h.overdue, { count: stats.overdueNow })
                    : undefined
                }
              />
              <StatTile
                style={styles.tile}
                icon="checkmark-done"
                tone="warning"
                label={h.completed}
                value={stats ? number(stats.completed) : '—'}
                hint={stats ? format(h.started, { count: stats.started }) : undefined}
              />
              <StatTile
                style={styles.tile}
                icon="shield-checkmark"
                tone="success"
                label={h.approved}
                value={stats ? number(stats.verified) : '—'}
                hint={onTime === null ? undefined : format(h.onTime, { share: onTime })}
              />
              <StatTile
                style={styles.tile}
                icon="timer-outline"
                tone="info"
                label={h.repairTime}
                value={
                  stats && stats.averageRepairHours !== null
                    ? format(h.hours, { hours: stats.averageRepairHours })
                    : '—'
                }
              />
              <StatTile
                style={styles.tile}
                icon="arrow-undo"
                tone="danger"
                label={h.sentBack}
                value={stats ? number(stats.sentBack) : '—'}
                hint={h.sentBackHint}
              />
            </View>
            <Text accessibilityRole="header" style={styles.section}>
              {m.steps}
            </Text>
          </View>
        }
        ListEmptyComponent={
          activity.isPending ? undefined : (
            <EmptyState icon="footsteps-outline" title={h.stepsEmpty} />
          )
        }
        ListFooterComponent={
          more ? (
            <AppButton
              label={h.more}
              variant="outline"
              loading={activity.isFetching}
              onPress={() => setCount((value) => Math.min(100, value + STEP_PAGE))}
            />
          ) : undefined
        }
        renderItem={({ item }) => (
          <ActivityStep
            step={item}
            onPress={() =>
              router.push({ pathname: '/job/[id]', params: { id: item.workOrder.id } })
            }
          />
        )}
      />
    </>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  profile: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.navy,
  },
  name: { fontSize: 21, fontWeight: '900', color: colors.onNavy },
  onNavy: { fontSize: 15, color: colors.lamp, fontWeight: '700' },
  onNavyMuted: { fontSize: 13, color: colors.onNavyMuted },
  section: { fontSize: 18, fontWeight: '800', color: colors.foreground, marginTop: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: { flexBasis: '47%', flexGrow: 1 },
});
