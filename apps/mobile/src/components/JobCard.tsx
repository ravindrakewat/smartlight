import type { WorkOrderSummaryDto } from '@smart-light/shared';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useI18n, useRelativeTime } from '../i18n';
import { faultLabel, PRIORITY_TONES, STATUS_TONES } from '../lib/labels';
import { colors, radius, shadow, spacing, tones, type ToneName } from '../theme';
import { Icon, IconCircle, type IconName } from './kit';
import { Badge } from './ui';

/** What the technician can do next with this job. */
export function nextAction(status: WorkOrderSummaryDto['status']): 'start' | 'continue' | 'view' {
  if (status === 'ASSIGNED' || status === 'OPEN') return 'start';
  if (status === 'IN_PROGRESS') return 'continue';
  return 'view';
}

function iconFor(job: WorkOrderSummaryDto): { name: IconName; tone: ToneName } {
  if (job.status === 'RESOLVED') return { name: 'checkmark-circle', tone: 'success' };
  if (job.status === 'PENDING_VERIFICATION') return { name: 'hourglass', tone: 'warning' };
  if (job.status === 'IN_PROGRESS') return { name: 'construct', tone: 'info' };
  if (job.faultType === 'offline') return { name: 'cloud-offline', tone: 'warning' };
  return { name: 'bulb', tone: job.overdue ? 'danger' : PRIORITY_TONES[job.priority] };
}

/**
 * One work order in a list: what, where, how urgent, and the next step.
 * `control` shows it the way the control room needs it: who has it, and assign/verify.
 */
export function JobCard({
  job,
  onPress,
  control = false,
}: {
  job: WorkOrderSummaryDto;
  onPress: () => void;
  control?: boolean;
}) {
  const { messages: m, format } = useI18n();
  const relative = useRelativeTime();
  const icon = iconFor(job);
  const action = nextAction(job.status);
  const actionLabel = control
    ? job.status === 'OPEN'
      ? m.control.jobs.assign
      : job.status === 'PENDING_VERIFICATION'
        ? m.control.jobs.verify
        : m.work.view
    : action === 'start'
      ? m.work.start
      : action === 'continue'
        ? m.work.continue
        : m.work.view;
  const solid = control
    ? job.status === 'OPEN' || job.status === 'PENDING_VERIFICATION'
    : action !== 'view';
  const accent = job.overdue
    ? colors.danger
    : job.status === 'RESOLVED'
      ? colors.success
      : tones[PRIORITY_TONES[job.priority]].fg;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={actionLabel}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        control && styles.compact,
        { borderLeftColor: accent },
        pressed && { opacity: 0.9 },
      ]}
    >
      <View style={styles.top}>
        <IconCircle name={icon.name} tone={icon.tone} size={control ? 40 : 48} />
        <View style={{ flex: 1, gap: 4 }}>
          <View style={styles.badges}>
            <Badge label={m.priority[job.priority]} tone={PRIORITY_TONES[job.priority]} />
            <Badge label={m.status[job.status]} tone={STATUS_TONES[job.status]} />
          </View>
          <Text style={styles.fault}>{faultLabel(m, job.faultType)}</Text>
          <Text style={styles.number}>
            {job.number} · <Text style={styles.code}>{job.pole.code}</Text>
          </Text>
        </View>
      </View>

      {job.pole.address || job.pole.zoneName ? (
        <View style={styles.line}>
          <Icon name="location-outline" size={18} color={colors.muted} />
          <Text style={styles.lineText} numberOfLines={control ? 1 : 2}>
            {[job.pole.address, job.pole.zoneName].filter(Boolean).join(' · ')}
          </Text>
        </View>
      ) : null}

      {control ? (
        <View style={styles.line}>
          <Icon
            name={job.technician ? 'person-outline' : 'person-add-outline'}
            size={18}
            color={job.technician ? colors.muted : colors.danger}
          />
          <Text
            style={[
              styles.lineText,
              !job.technician && { color: colors.danger, fontWeight: '700' },
            ]}
            numberOfLines={1}
          >
            {job.technician
              ? [job.technician.name, job.agency?.name].filter(Boolean).join(' · ')
              : m.control.jobs.nobody}
          </Text>
        </View>
      ) : null}

      <View style={styles.bottom}>
        <View style={{ flex: 1, gap: 2 }}>
          {/* The control room reads the deadline; the age of the job is on its page. */}
          {!control ? (
            <View style={styles.line}>
              <Icon name="calendar-outline" size={16} color={colors.muted} />
              <Text style={styles.small}>
                {format(m.work.assigned, { time: relative(job.createdAt) })}
              </Text>
            </View>
          ) : null}
          {job.status !== 'RESOLVED' && job.status !== 'CANCELLED' ? (
            <View style={styles.line}>
              <Icon
                name={job.overdue ? 'alert-circle' : 'time-outline'}
                size={16}
                color={job.overdue ? colors.danger : colors.muted}
              />
              <Text
                style={[styles.small, job.overdue && { color: colors.danger, fontWeight: '800' }]}
              >
                {job.overdue
                  ? `${m.jobs.overdue} · ${relative(job.slaDueAt)}`
                  : format(m.jobs.due, { time: relative(job.slaDueAt) })}
              </Text>
            </View>
          ) : null}
        </View>
        <View
          style={[
            styles.action,
            !solid
              ? { backgroundColor: colors.primarySubtle }
              : { backgroundColor: colors.primary },
          ]}
        >
          <Text style={[styles.actionText, { color: solid ? colors.onPrimary : colors.primary }]}>
            {actionLabel}
          </Text>
          <Icon name="arrow-forward" size={16} color={solid ? colors.onPrimary : colors.primary} />
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderLeftWidth: 5,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow,
  },
  compact: { padding: spacing.md, gap: spacing.sm },
  top: { flexDirection: 'row', gap: spacing.md },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  fault: { fontSize: 19, fontWeight: '800', color: colors.foreground },
  number: { fontSize: 14, color: colors.muted },
  code: { fontFamily: 'monospace', color: colors.foreground, fontWeight: '700' },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  lineText: { flex: 1, fontSize: 15, color: colors.muted },
  small: { fontSize: 14, color: colors.muted },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.md },
  action: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
  },
  actionText: { fontSize: 15, fontWeight: '800' },
});
