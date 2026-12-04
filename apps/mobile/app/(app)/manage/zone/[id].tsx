import type { PoleDto } from '@smart-light/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Panel, SegmentBar, useNumber } from '../../../../src/components/control';
import { ChipRow, Icon } from '../../../../src/components/kit';
import { PressScale, Reveal } from '../../../../src/components/motion';
import { LampGlyph } from '../../../../src/components/smart';
import { AppButton, Message } from '../../../../src/components/ui';
import { useI18n } from '../../../../src/i18n';
import { useZonePoles, useZones } from '../../../../src/lib/control-queries';
import { colors, radius, spacing, tones, type ToneName } from '../../../../src/theme';

type Status = PoleDto['lightStatus'];
const FILTERS = ['all', 'on', 'off', 'fault', 'offline'] as const;
type Filter = (typeof FILTERS)[number];

const MATCH: Record<Filter, (status: Status) => boolean> = {
  all: () => true,
  on: (status) => status === 'ON' || status === 'DIMMED',
  off: (status) => status === 'OFF' || status === 'UNKNOWN',
  fault: (status) => status === 'FAULT',
  offline: (status) => status === 'OFFLINE',
};
const TONES: Record<Status, ToneName> = {
  ON: 'success',
  DIMMED: 'success',
  OFF: 'neutral',
  FAULT: 'danger',
  OFFLINE: 'warning',
  UNKNOWN: 'neutral',
};

/** Every light in a zone as a picture of the lamp; tap one to control it. */
export default function ZoneScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { messages, format } = useI18n();
  const z = messages.control.zone;
  const router = useRouter();
  const number = useNumber();
  const [filter, setFilter] = useState<Filter>('all');
  const zones = useZones();
  const poles = useZonePoles(id);

  const zone = zones.data?.find((item) => item.id === id);
  const items = poles.data?.items ?? [];
  const count = (key: Filter) => items.filter((pole) => MATCH[key](pole.lightStatus)).length;
  const shown = items.filter((pole) => MATCH[filter](pole.lightStatus));
  const total = poles.data?.pagination.totalItems ?? 0;

  return (
    <>
      <Stack.Screen options={{ title: zone?.name ?? z.title }} />
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl refreshing={poles.isRefetching} onRefresh={() => void poles.refetch()} />
        }
      >
        <Panel>
          <Text accessibilityRole="header" style={styles.title}>
            {zone?.name ?? z.title}
          </Text>
          {poles.data ? (
            <>
              <Text style={styles.muted}>
                {format(z.summary, { total: number(total), on: number(count('on')) })}
              </Text>
              <SegmentBar
                label={zone?.name ?? z.title}
                segments={[
                  { key: 'on', label: z.filters.on, value: count('on'), tone: 'success' },
                  { key: 'fault', label: z.filters.fault, value: count('fault'), tone: 'danger' },
                  {
                    key: 'offline',
                    label: z.filters.offline,
                    value: count('offline'),
                    tone: 'warning',
                  },
                  { key: 'off', label: z.filters.off, value: count('off'), tone: 'neutral' },
                ]}
              />
            </>
          ) : null}
          <AppButton
            label={z.controlZone}
            icon={<Icon name="power" size={20} color={colors.onPrimary} />}
            onPress={() => router.push({ pathname: '/control/remote', params: { zoneId: id } })}
          />
        </Panel>

        <View style={styles.chips}>
          <ChipRow<Filter>
            label={z.title}
            value={filter}
            onChange={setFilter}
            options={FILTERS.map((key) => ({
              value: key,
              label: z.filters[key],
              count: poles.data ? count(key) : undefined,
            }))}
          />
        </View>

        {poles.error ? <Message text={messages.common.error} /> : null}
        {poles.isPending ? <Text style={styles.muted}>{messages.common.loading}</Text> : null}
        {poles.data && shown.length > 0 ? <Text style={styles.muted}>{z.tapHint}</Text> : null}
        {poles.data && shown.length === 0 ? <Text style={styles.muted}>{z.empty}</Text> : null}

        <View style={styles.grid}>
          {shown.map((pole, index) => (
            <PoleTile
              key={pole.id}
              index={index}
              pole={pole}
              onPress={() =>
                router.push({ pathname: '/manage/pole/[id]', params: { id: pole.id } })
              }
            />
          ))}
        </View>
        {total > items.length ? (
          <Text style={styles.muted}>{format(z.more, { count: number(items.length) })}</Text>
        ) : null}
      </ScrollView>
    </>
  );
}

function PoleTile({ pole, index, onPress }: { pole: PoleDto; index: number; onPress: () => void }) {
  const { messages } = useI18n();
  const status = pole.lightStatus;
  const on = status === 'ON' || status === 'DIMMED';
  const label = messages.light[status];
  return (
    <Reveal index={index} style={styles.tileOuter}>
      <PressScale
        accessibilityRole="button"
        accessibilityLabel={`${pole.code}, ${label}`}
        onPress={onPress}
        scaleTo={0.92}
        style={styles.tile}
        pressedStyle={{ borderColor: colors.primary }}
      >
        <View style={styles.tileLamp}>
          <LampGlyph
            on={on}
            level={status === 'DIMMED' ? 50 : 100}
            size={64}
            breathe={false}
            badge={
              status === 'FAULT'
                ? { icon: 'warning', tone: 'danger' }
                : status === 'OFFLINE'
                  ? { icon: 'cloud-offline', tone: 'warning' }
                  : undefined
            }
          />
        </View>
        <Text style={styles.code} numberOfLines={1}>
          {pole.code}
        </Text>
        <Text style={[styles.status, { color: tones[TONES[status]].fg }]} numberOfLines={1}>
          {label}
        </Text>
      </PressScale>
    </Reveal>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg, gap: spacing.md, paddingBottom: spacing.xxl },
  title: { fontSize: 20, fontWeight: '900', color: colors.foreground },
  muted: { fontSize: 14, color: colors.muted },
  chips: { marginHorizontal: -spacing.lg },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tileOuter: { flexBasis: '31%', flexGrow: 1, maxWidth: '33%' },
  tile: {
    alignItems: 'center',
    gap: 2,
    paddingBottom: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  tileLamp: {
    alignSelf: 'stretch',
    alignItems: 'center',
    paddingVertical: spacing.xs,
    backgroundColor: colors.navy,
    marginBottom: spacing.xs,
  },
  code: { fontSize: 12, fontWeight: '800', color: colors.foreground, fontFamily: 'monospace' },
  status: { fontSize: 12, fontWeight: '700' },
});
