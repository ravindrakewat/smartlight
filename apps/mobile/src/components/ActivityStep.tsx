import type { TechnicianActivityDto } from '@smart-light/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useI18n } from '../i18n';
import { colors, MIN_TOUCH, radius, shadow, spacing, type ToneName } from '../theme';
import { Icon, IconCircle, type IconName } from './kit';

export type ActivityStepDto = TechnicianActivityDto['events'][number];

const STEP_ICONS: Record<ActivityStepDto['type'], { icon: IconName; tone: ToneName }> = {
  CREATED: { icon: 'add-circle', tone: 'info' },
  ASSIGNED: { icon: 'person', tone: 'info' },
  STARTED: { icon: 'construct', tone: 'info' },
  COMPLETED: { icon: 'checkmark', tone: 'warning' },
  VERIFIED: { icon: 'shield-checkmark', tone: 'success' },
  VERIFICATION_FAILED: { icon: 'close-circle', tone: 'danger' },
  REOPENED: { icon: 'refresh', tone: 'warning' },
  CANCELLED: { icon: 'ban', tone: 'neutral' },
  COMMENT: { icon: 'chatbubble', tone: 'neutral' },
  SLA_BREACHED: { icon: 'alarm', tone: 'danger' },
};

/** One recorded step of a technician: what, which job and pole, when, and where. */
export function ActivityStep({ step, onPress }: { step: ActivityStepDto; onPress: () => void }) {
  const { messages: m, format, locale } = useI18n();
  const meta = STEP_ICONS[step.type];
  const when = new Date(step.createdAt).toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.step, pressed && { opacity: 0.85 }]}
    >
      <IconCircle name={meta.icon} tone={meta.tone} size={40} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.title}>{m.events[step.type]}</Text>
        {step.resolutionCode ? (
          <Text style={styles.meta}>{m.resolution[step.resolutionCode]}</Text>
        ) : null}
        <Text style={styles.meta}>
          {step.workOrder.number} · {step.pole.code}
          {step.pole.zoneName ? ` · ${step.pole.zoneName}` : ''}
        </Text>
        <Text style={styles.meta}>{when}</Text>
        {step.distanceM !== null ? (
          <View style={styles.place}>
            <Icon name="location" size={16} color={colors.success} />
            <Text style={[styles.meta, { color: colors.success }]}>
              {format(m.history.atPole, { metres: step.distanceM })}
            </Text>
          </View>
        ) : null}
        {step.note ? <Text style={styles.note}>{step.note}</Text> : null}
      </View>
      <Icon name="chevron-forward" size={20} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  step: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow,
  },
  title: { fontSize: 16, fontWeight: '700', color: colors.foreground },
  meta: { fontSize: 14, color: colors.muted },
  place: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  note: { fontSize: 14, color: colors.foreground, marginTop: 2 },
});
