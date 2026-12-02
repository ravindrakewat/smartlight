import type { DeviceEventDto } from '@smart-light/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, View } from 'react-native';
import { AlertRow } from '../../../src/components/AlertRow';
import { ChipRow, EmptyState, Icon, NavyHeader } from '../../../src/components/kit';
import { Message } from '../../../src/components/ui';
import { useI18n } from '../../../src/i18n';
import { useAlerts } from '../../../src/lib/queries';
import { colors, radius, shadow, spacing } from '../../../src/theme';

type Filter = '' | DeviceEventDto['severity'] | 'history';

/** Controller faults in the city; tap one to see the pole live and act on it. */
export default function ControlAlertsScreen() {
  const { messages: m } = useI18n();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>('');
  const alerts = useAlerts(filter === 'history' ? '' : filter, filter === 'history');

  return (
    <View style={{ flex: 1 }}>
      <NavyHeader title={m.alerts.title} subtitle={m.alerts.subtitle}>
        <View style={{ marginHorizontal: -spacing.lg }}>
          <ChipRow<Filter>
            label={m.alerts.filter}
            onNavy
            value={filter}
            onChange={setFilter}
            options={[
              { value: '', label: m.alerts.open },
              { value: 'critical', label: m.alerts.severity.critical },
              { value: 'warning', label: m.alerts.severity.warning },
              { value: 'info', label: m.alerts.severity.info },
              { value: 'history', label: m.alerts.all },
            ]}
          />
        </View>
      </NavyHeader>
      <FlatList
        data={alerts.data?.items ?? []}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl }}
        refreshControl={
          <RefreshControl
            refreshing={alerts.isRefetching}
            onRefresh={() => void alerts.refetch()}
          />
        }
        ListHeaderComponent={alerts.error ? <Message text={m.common.error} /> : undefined}
        ListEmptyComponent={
          alerts.isPending ? undefined : (
            <EmptyState icon="shield-checkmark" title={m.alerts.empty} />
          )
        }
        renderItem={({ item }) => {
          const poleId = item.pole?.id;
          return poleId ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push({ pathname: '/manage/pole/[id]', params: { id: poleId } })}
              style={({ pressed }) => [styles.card, pressed && { opacity: 0.85 }]}
            >
              <View style={{ flex: 1 }}>
                <AlertRow alert={item} />
              </View>
              <Icon name="chevron-forward" size={20} color={colors.muted} />
            </Pressable>
          ) : (
            <View style={styles.card}>
              <View style={{ flex: 1 }}>
                <AlertRow alert={item} />
              </View>
            </View>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    ...shadow,
  },
});
