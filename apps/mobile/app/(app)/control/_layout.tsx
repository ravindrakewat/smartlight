import { Redirect, Tabs } from 'expo-router';
import { Platform, StyleSheet, View, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '../../../src/components/kit';
import { useI18n } from '../../../src/i18n';
import { useOpenAlertCount } from '../../../src/lib/queries';
import { isControlRole } from '../../../src/lib/roles';
import { useSession } from '../../../src/lib/session';
import { colors } from '../../../src/theme';

function tabIcon(name: IconName, active: IconName) {
  return function TabIcon({ focused, color }: { focused: boolean; color: ColorValue }) {
    return <Icon name={focused ? active : name} size={24} color={String(color)} />;
  };
}

/** Raised amber power button in the middle of the tab bar: remote control. */
function PowerIcon({ focused }: { focused: boolean }) {
  return (
    <View style={[styles.power, focused && styles.powerFocused]}>
      <Icon name="power" size={28} color={colors.navy} />
    </View>
  );
}

/** Control-room side of the app: municipal administrators and operators. */
export default function ControlLayout() {
  const { messages: m } = useI18n();
  const { user } = useSession();
  const insets = useSafeAreaInsets();
  const alerts = useOpenAlertCount();
  const c = m.control.nav;

  if (user && !isControlRole(user.role)) {
    return <Redirect href="/" />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.lamp,
        tabBarInactiveTintColor: colors.onNavyMuted,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '700' },
        tabBarStyle: {
          height: 66 + Math.max(insets.bottom, Platform.OS === 'web' ? 6 : 0),
          paddingTop: 6,
          backgroundColor: colors.navy,
          borderTopColor: colors.navySoft,
        },
        sceneStyle: { backgroundColor: colors.background },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: c.overview, tabBarIcon: tabIcon('grid-outline', 'grid') }}
      />
      <Tabs.Screen
        name="jobs"
        options={{ title: c.jobs, tabBarIcon: tabIcon('construct-outline', 'construct') }}
      />
      <Tabs.Screen
        name="remote"
        options={{
          title: c.remote,
          tabBarIcon: PowerIcon,
          tabBarLabelStyle: { fontSize: 12, fontWeight: '800', marginTop: 10 },
        }}
      />
      <Tabs.Screen
        name="alerts"
        options={{
          title: c.alerts,
          tabBarIcon: tabIcon('notifications-outline', 'notifications'),
          tabBarBadge: alerts ? (alerts > 99 ? '99+' : alerts) : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.danger, fontWeight: '800' },
        }}
      />
      <Tabs.Screen
        name="more"
        options={{ title: c.more, tabBarIcon: tabIcon('menu-outline', 'menu') }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  power: {
    width: 60,
    height: 60,
    borderRadius: 30,
    marginTop: -26,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.lampCore,
    borderWidth: 4,
    borderColor: colors.navy,
    shadowColor: colors.lampCore,
    shadowOpacity: 0.55,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  powerFocused: { backgroundColor: colors.lamp },
});
