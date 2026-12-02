import type { ComplaintStatusName } from '@smart-light/shared';
import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ChipRow, EmptyState, IconCircle } from '../../../src/components/kit';
import { Badge, Message } from '../../../src/components/ui';
import { useI18n, useRelativeTime } from '../../../src/i18n';
import { useComplaints } from '../../../src/lib/control-queries';
import { colors, radius, shadow, spacing, type ToneName } from '../../../src/theme';

type Filter = ComplaintStatusName | '';
const STATUS_TONES: Record<ComplaintStatusName, ToneName> = {
  SUBMITTED: 'danger',
  IN_PROGRESS: 'info',
  RESOLVED: 'success',
  REJECTED: 'neutral',
};

/** What citizens reported, newest first. Phone numbers stay masked. */
export default function ComplaintsScreen() {
  const { messages, format } = useI18n();
  const m = messages.control.complaints;
  const relative = useRelativeTime();
  const [filter, setFilter] = useState<Filter>('');
  const complaints = useComplaints(filter);

  return (
    <FlatList
      data={complaints.data?.items ?? []}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.list}
      refreshControl={
        <RefreshControl
          refreshing={complaints.isRefetching}
          onRefresh={() => void complaints.refetch()}
        />
      }
      ListHeaderComponent={
        <View style={{ gap: spacing.md }}>
          <View style={{ marginHorizontal: -spacing.lg }}>
            <ChipRow<Filter>
              label={m.filter}
              value={filter}
              onChange={setFilter}
              options={[
                { value: '', label: m.all },
                { value: 'SUBMITTED', label: m.status.SUBMITTED },
                { value: 'IN_PROGRESS', label: m.status.IN_PROGRESS },
                { value: 'RESOLVED', label: m.status.RESOLVED },
                { value: 'REJECTED', label: m.status.REJECTED },
              ]}
            />
          </View>
          {complaints.error ? <Message text={messages.common.error} /> : null}
        </View>
      }
      ListEmptyComponent={
        complaints.isPending ? undefined : <EmptyState icon="chatbubbles-outline" title={m.empty} />
      }
      renderItem={({ item }) => (
        <View style={styles.card} accessible>
          <IconCircle name="megaphone" tone={STATUS_TONES[item.status]} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <View style={styles.top}>
              <Text style={styles.title} numberOfLines={1}>
                {m.category[item.category]}
              </Text>
              <Badge label={m.status[item.status]} tone={STATUS_TONES[item.status]} />
            </View>
            <Text style={styles.meta}>
              {[item.number, item.poleCode].filter(Boolean).join(' · ')}
            </Text>
            {item.description ? (
              <Text style={styles.description} numberOfLines={3}>
                {item.description}
              </Text>
            ) : null}
            <Text style={styles.meta}>
              {[
                relative(item.createdAt),
                item.citizenPhoneMasked,
                item.workOrderNumber ? format(m.job, { number: item.workOrderNumber }) : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </Text>
          </View>
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  card: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1, fontSize: 16, fontWeight: '800', color: colors.foreground },
  meta: { fontSize: 13, color: colors.muted },
  description: { fontSize: 14, color: colors.foreground },
});
