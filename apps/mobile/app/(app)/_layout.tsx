import { Redirect, Stack } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useI18n } from '../../src/i18n';
import { useSession } from '../../src/lib/session';
import { colors } from '../../src/theme';

/** Everything in this group requires a signed-in technician or supervisor. */
export default function AppLayout() {
  const { status } = useSession();
  const { messages: m } = useI18n();

  if (status === 'loading') {
    return (
      <View
        accessibilityLabel={m.common.loading}
        style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
      >
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }
  if (status === 'signedOut') {
    return <Redirect href="/login" />;
  }
  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: colors.navy },
        headerTintColor: colors.onNavy,
        headerTitleStyle: { fontWeight: '800' },
        contentStyle: { backgroundColor: colors.background },
      }}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="job/[id]" options={{ title: '' }} />
      <Stack.Screen name="history" options={{ title: m.history.title }} />
      <Stack.Screen name="notifications" options={{ title: m.notifications.title }} />
      <Stack.Screen name="password" options={{ title: m.profile.changePassword }} />
      {/* Control-room side (municipal admins and operators). */}
      <Stack.Screen name="control" options={{ headerShown: false }} />
      <Stack.Screen name="manage/pole/[id]" options={{ title: m.control.pole.title }} />
      <Stack.Screen name="manage/zone/[id]" options={{ title: m.control.zone.title }} />
      <Stack.Screen name="manage/new-job" options={{ title: m.control.newJob.title }} />
      <Stack.Screen name="manage/team" options={{ title: m.control.team.title }} />
      <Stack.Screen name="manage/technician/[id]" options={{ title: m.control.technician.title }} />
      <Stack.Screen name="manage/reports" options={{ title: m.control.reports.title }} />
      <Stack.Screen name="manage/complaints" options={{ title: m.control.complaints.title }} />
    </Stack>
  );
}
