import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { confirmAction, ListRow } from '../../../src/components/kit';
import { useI18n } from '../../../src/i18n';
import { useUnreadNotifications } from '../../../src/lib/queries';
import { canSeeStaff } from '../../../src/lib/roles';
import { useSession } from '../../../src/lib/session';
import { colors, radius, shadow, spacing } from '../../../src/theme';

function initials(name: string): string {
  return name
    .replace(/\(.*?\)/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/** Profile, the less frequent control-room screens, and settings. */
export default function MoreScreen() {
  const { messages, locale, toggleLocale } = useI18n();
  const m = messages.control;
  const { user, signOut } = useSession();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const unread = useUnreadNotifications();

  async function logout() {
    const ok = await confirmAction({
      title: messages.common.signOut,
      message: messages.profile.signOutConfirm,
      confirm: messages.common.signOut,
      cancel: messages.job.cancel,
      destructive: true,
    });
    if (ok) await signOut();
  }

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: spacing.xxl }}>
      <View style={[styles.header, { paddingTop: insets.top + spacing.lg }]}>
        <Text accessibilityRole="header" style={styles.screenTitle}>
          {m.more.title}
        </Text>
        {user ? (
          <View style={styles.person}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{initials(user.name)}</Text>
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.name}>{user.name}</Text>
              <Text style={styles.role}>{messages.roles[user.role]}</Text>
              <Text style={styles.email} numberOfLines={1}>
                {user.email}
              </Text>
              {user.tenant ? (
                <Text style={styles.email} numberOfLines={1}>
                  {locale === 'hi' ? user.tenant.nameHi : user.tenant.name}
                </Text>
              ) : null}
            </View>
          </View>
        ) : null}
      </View>

      <Text style={styles.groupTitle}>{m.more.manage}</Text>
      <View style={styles.group}>
        {canSeeStaff(user?.role) ? (
          <>
            <ListRow
              icon="people-outline"
              tone="success"
              label={m.team.title}
              onPress={() => router.push('/manage/team')}
            />
            <View style={styles.divider} />
          </>
        ) : null}
        <ListRow
          icon="chatbubbles-outline"
          tone="warning"
          label={m.complaints.title}
          onPress={() => router.push('/manage/complaints')}
        />
        <View style={styles.divider} />
        <ListRow
          icon="bar-chart-outline"
          label={m.reports.title}
          onPress={() => router.push('/manage/reports')}
        />
        <View style={styles.divider} />
        <ListRow
          icon="mail-outline"
          label={m.more.notifications}
          value={unread.data?.unread ? String(unread.data.unread) : undefined}
          onPress={() => router.push('/notifications')}
        />
      </View>

      <Text style={styles.groupTitle}>{m.more.account}</Text>
      <View style={styles.group}>
        <ListRow
          icon="lock-closed-outline"
          label={messages.profile.changePassword}
          onPress={() => router.push('/password')}
        />
        <View style={styles.divider} />
        <ListRow
          icon="language-outline"
          label={messages.profile.language}
          right={
            <View style={styles.segment} accessibilityRole="radiogroup">
              {(['hi', 'en'] as const).map((code) => {
                const selected = locale === code;
                return (
                  <Pressable
                    key={code}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      if (!selected) toggleLocale();
                    }}
                    style={[styles.segmentItem, selected && styles.segmentSelected]}
                  >
                    <Text style={[styles.segmentText, selected && { color: colors.onPrimary }]}>
                      {code === 'hi' ? 'हिन्दी' : 'English'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          }
        />
        <View style={styles.divider} />
        <ListRow
          icon="information-circle-outline"
          label={messages.profile.about}
          value={`v${Constants.expoConfig?.version ?? '—'}`}
        />
        <View style={styles.divider} />
        <ListRow
          icon="log-out-outline"
          label={messages.common.signOut}
          danger
          onPress={() => void logout()}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: colors.navy,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    gap: spacing.lg,
  },
  screenTitle: { fontSize: 22, fontWeight: '800', color: colors.onNavy },
  person: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  avatar: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: colors.lampCore,
    borderWidth: 3,
    borderColor: colors.lamp,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 28, fontWeight: '900', color: colors.navy },
  name: { fontSize: 21, fontWeight: '800', color: colors.onNavy },
  role: { fontSize: 15, color: colors.lamp, fontWeight: '700' },
  email: { fontSize: 14, color: colors.onNavyMuted },
  groupTitle: {
    marginHorizontal: spacing.lg,
    marginTop: spacing.xl,
    marginBottom: spacing.sm,
    fontSize: 13,
    fontWeight: '800',
    color: colors.muted,
    textTransform: 'uppercase',
  },
  group: {
    marginHorizontal: spacing.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
    ...shadow,
  },
  divider: { height: 1, backgroundColor: colors.border, marginLeft: 52 },
  segment: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: radius.pill,
    padding: 3,
  },
  segmentItem: {
    minHeight: 40,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    justifyContent: 'center',
  },
  segmentSelected: { backgroundColor: colors.primary },
  segmentText: { fontSize: 15, fontWeight: '700', color: colors.foreground },
});
