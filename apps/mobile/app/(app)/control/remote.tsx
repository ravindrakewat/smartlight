import {
  ApiClientError,
  type ControlResultDto,
  type LightingCommandRequest,
  type PoleDto,
} from '@smart-light/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ChoiceCard, Panel, PillGroup, useNumber } from '../../../src/components/control';
import { confirmAction, Icon, NavyHeader, SearchField } from '../../../src/components/kit';
import { AppButton, Badge, Message } from '../../../src/components/ui';
import { useI18n } from '../../../src/i18n';
import { api } from '../../../src/lib/api';
import { usePole, usePoleSearch, useZones } from '../../../src/lib/control-queries';
import { useSession } from '../../../src/lib/session';
import { colors, MIN_TOUCH, radius, spacing, type ToneName } from '../../../src/theme';

type Target = 'city' | 'zone' | 'pole';
type Action = 'on' | 'off' | 'auto';

/** Same choices as the web console. */
const DURATIONS = [30, 60, 120, 240, 480, 720, 1440] as const;
const DIMS = [100, 75, 50, 30] as const;
const LIGHT_TONES: Record<PoleDto['lightStatus'], ToneName> = {
  ON: 'success',
  DIMMED: 'success',
  OFF: 'neutral',
  FAULT: 'danger',
  OFFLINE: 'warning',
  UNKNOWN: 'neutral',
};

/** Switch the whole city, a zone or one pole; overrides always end by themselves. */
export default function RemoteControlScreen() {
  const { messages, format, locale } = useI18n();
  const m = messages.control.remote;
  const number = useNumber();
  const { user } = useSession();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ zoneId?: string; poleId?: string }>();

  const [target, setTarget] = useState<Target>('zone');
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [pole, setPole] = useState<PoleDto | null>(null);
  const [search, setSearch] = useState('');
  const [action, setAction] = useState<Action>('on');
  const [dim, setDim] = useState<number>(100);
  const [duration, setDuration] = useState<number>(120);

  const zones = useZones();
  const poles = usePoleSearch(target === 'pole' && !pole ? search : '');
  const preset = usePole(params.poleId ?? '', Boolean(params.poleId));

  // Opened from a zone or a pole: preselect it.
  useEffect(() => {
    if (params.zoneId) {
      setTarget('zone');
      setZoneId(params.zoneId);
    }
  }, [params.zoneId]);
  useEffect(() => {
    if (params.poleId && preset.data) {
      setTarget('pole');
      setPole(preset.data);
    }
  }, [params.poleId, preset.data]);

  const send = useMutation({
    mutationFn: (request: LightingCommandRequest) =>
      api.request<ControlResultDto>('/v1/lighting/commands', { method: 'POST', body: request }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['control'] });
    },
  });

  const zone = zones.data?.find((item) => item.id === zoneId) ?? null;
  const city = user?.tenant ? (locale === 'hi' ? user.tenant.nameHi : user.tenant.name) : '';
  const time = (minutes: number) =>
    minutes < 60
      ? format(m.minutes, { count: minutes })
      : format(m.hoursShort, { count: minutes / 60 });

  const ready = target === 'city' || (target === 'zone' && zone) || (target === 'pole' && pole);
  const where =
    target === 'city'
      ? format(m.targetCity, { city })
      : target === 'zone' && zone
        ? format(m.targetZone, { zone: zone.name, count: number(zone.poleCount) })
        : target === 'pole' && pole
          ? format(m.targetPole, { code: pole.code })
          : '';
  const what =
    action === 'on'
      ? format(m.summaryOn, { dim, time: time(duration) })
      : action === 'off'
        ? format(m.summaryOff, { time: time(duration) })
        : m.summaryAuto;

  async function submit() {
    const request: LightingCommandRequest['target'] | null =
      target === 'city'
        ? { type: 'city' }
        : target === 'zone' && zone
          ? { type: 'zone', zoneId: zone.id }
          : target === 'pole' && pole
            ? { type: 'pole', poleId: pole.id }
            : null;
    if (!request) return;
    const ok = await confirmAction({
      title: m.confirmTitle,
      message: `${what} · ${where}${target === 'city' ? `\n\n${m.cityWarning}` : ''}`,
      confirm: m.send,
      cancel: messages.job.cancel,
      destructive: action === 'off' || target === 'city',
    });
    if (!ok) return;
    send.mutate({
      target: request,
      control:
        action === 'on'
          ? { action: 'on', dimPercent: dim, durationMinutes: duration }
          : action === 'off'
            ? { action: 'off', durationMinutes: duration }
            : { action: 'auto' },
    });
  }

  const error =
    send.error instanceof ApiClientError && send.error.status === 403
      ? m.forbidden
      : send.error instanceof ApiClientError && send.error.code !== 'NETWORK_ERROR'
        ? send.error.message
        : send.error
          ? messages.common.error
          : null;

  return (
    <View style={{ flex: 1 }}>
      <NavyHeader title={m.title} subtitle={m.subtitle} />
      <ScrollView
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <Panel title={`1 · ${m.where}`}>
          <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
            <ChoiceCard
              icon="business"
              tone="warning"
              title={m.targets.city}
              hint={city}
              selected={target === 'city'}
              onPress={() => setTarget('city')}
            />
            <ChoiceCard
              icon="map"
              title={m.targets.zone}
              selected={target === 'zone'}
              onPress={() => setTarget('zone')}
            />
            <ChoiceCard
              icon="location"
              tone="success"
              title={m.targets.pole}
              selected={target === 'pole'}
              onPress={() => setTarget('pole')}
            />
          </View>

          {target === 'zone' ? (
            <View style={{ gap: spacing.sm }}>
              <Text style={styles.label}>{m.chooseZone}</Text>
              {zones.isPending ? <Text style={styles.muted}>{messages.common.loading}</Text> : null}
              <View style={styles.zoneGrid} accessibilityRole="radiogroup">
                {(zones.data ?? []).map((item) => {
                  const selected = item.id === zoneId;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      onPress={() => setZoneId(item.id)}
                      style={[styles.zone, selected && styles.zoneSelected]}
                    >
                      <Text
                        style={[styles.zoneName, selected && { color: colors.onPrimary }]}
                        numberOfLines={2}
                      >
                        {item.name}
                      </Text>
                      <Text style={[styles.zoneMeta, selected && { color: colors.onPrimary }]}>
                        {item.code} · {format(m.poles, { count: number(item.poleCount) })}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          {target === 'pole' ? (
            pole ? (
              <View style={styles.chosen}>
                <Icon name="location" size={22} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.code}>{pole.code}</Text>
                  {pole.address ? <Text style={styles.muted}>{pole.address}</Text> : null}
                </View>
                <AppButton
                  label={messages.control.newJob.change}
                  variant="ghost"
                  onPress={() => setPole(null)}
                />
              </View>
            ) : (
              <View style={{ gap: spacing.sm }}>
                <Text style={styles.label}>{m.choosePole}</Text>
                <View style={styles.searchBox}>
                  <SearchField
                    value={search}
                    onChangeText={setSearch}
                    placeholder={messages.control.newJob.poleSearch}
                  />
                </View>
                {(poles.data?.items ?? []).slice(0, 8).map((item) => (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    onPress={() => setPole(item)}
                    style={({ pressed }) => [styles.poleRow, pressed && { opacity: 0.8 }]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={styles.code}>{item.code}</Text>
                      <Text style={styles.muted} numberOfLines={1}>
                        {[item.address, item.zone?.name].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                    <Badge
                      label={messages.light[item.lightStatus]}
                      tone={LIGHT_TONES[item.lightStatus]}
                    />
                  </Pressable>
                ))}
              </View>
            )
          ) : null}
        </Panel>

        <Panel title={`2 · ${m.what}`}>
          <View accessibilityRole="radiogroup" style={{ gap: spacing.sm }}>
            <ChoiceCard
              icon="bulb"
              tone="warning"
              title={m.actions.on}
              hint={m.actionHints.on}
              selected={action === 'on'}
              onPress={() => setAction('on')}
            />
            <ChoiceCard
              icon="moon"
              tone="neutral"
              title={m.actions.off}
              hint={m.actionHints.off}
              selected={action === 'off'}
              onPress={() => setAction('off')}
            />
            <ChoiceCard
              icon="calendar"
              tone="success"
              title={m.actions.auto}
              hint={m.actionHints.auto}
              selected={action === 'auto'}
              onPress={() => setAction('auto')}
            />
          </View>
          {action === 'on' ? (
            <View style={{ gap: spacing.sm }}>
              <Text style={styles.label}>{m.brightness}</Text>
              <PillGroup<number>
                label={m.brightness}
                value={dim}
                onChange={setDim}
                options={DIMS.map((value) => ({ value, label: `${value}%` }))}
              />
            </View>
          ) : null}
          {action !== 'auto' ? (
            <View style={{ gap: spacing.sm }}>
              <Text style={styles.label}>{m.duration}</Text>
              <PillGroup<number>
                label={m.duration}
                value={duration}
                onChange={setDuration}
                options={DURATIONS.map((value) => ({ value, label: time(value) }))}
              />
            </View>
          ) : null}
        </Panel>

        <View style={styles.summary}>
          <Text style={styles.summaryLabel}>{m.summary}</Text>
          <Text style={styles.summaryWhat}>{what}</Text>
          <Text style={styles.summaryWhere}>{ready ? where : m.pickFirst}</Text>
          {action !== 'auto' ? <Text style={styles.summaryNote}>{m.autoReturn}</Text> : null}
          <AppButton
            label={send.isPending ? m.sending : m.send}
            loading={send.isPending}
            disabled={!ready}
            variant={target === 'city' ? 'danger' : 'primary'}
            icon={<Icon name="paper-plane" size={20} color={colors.onPrimary} />}
            onPress={() => void submit()}
            style={styles.send}
          />
        </View>

        {error ? <Message text={error} /> : null}
        {send.data ? (
          <Message
            tone={send.data.queued > 0 ? 'success' : 'warning'}
            text={[
              send.data.queued > 0
                ? format(m.sent, { count: number(send.data.queued) })
                : m.nothing,
              send.data.withoutController > 0
                ? format(m.skipped, { count: number(send.data.withoutController) })
                : null,
            ]
              .filter(Boolean)
              .join(' ')}
          />
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  label: { fontSize: 15, fontWeight: '700', color: colors.foreground },
  muted: { fontSize: 14, color: colors.muted },
  zoneGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  zone: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: MIN_TOUCH + 16,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
    gap: 2,
  },
  zoneSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  zoneName: { fontSize: 15, fontWeight: '800', color: colors.foreground },
  zoneMeta: { fontSize: 13, color: colors.muted },
  searchBox: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.pill },
  poleRow: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  chosen: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.primarySubtle,
  },
  code: { fontSize: 16, fontWeight: '800', color: colors.foreground, fontFamily: 'monospace' },
  summary: {
    backgroundColor: colors.navy,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: 4,
  },
  summaryLabel: { fontSize: 13, color: colors.onNavyMuted, fontWeight: '700' },
  summaryWhat: { fontSize: 20, fontWeight: '900', color: colors.lamp },
  summaryWhere: { fontSize: 16, fontWeight: '700', color: colors.onNavy },
  summaryNote: { fontSize: 13, color: colors.onNavyMuted, marginTop: 4 },
  send: { marginTop: spacing.md, minHeight: 56, borderRadius: radius.lg },
});
