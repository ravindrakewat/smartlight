import {
  ApiClientError,
  type ControlResultDto,
  type DeviceCommandDto,
  type LightControlInput,
  type PoleDto,
} from '@smart-light/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { Linking, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AlertRow } from '../../../../src/components/AlertRow';
import { Figure, Panel, useNumber } from '../../../../src/components/control';
import { confirmAction, Icon, IconCircle } from '../../../../src/components/kit';
import { AppButton, Badge, DetailRow, Message } from '../../../../src/components/ui';
import { useI18n, useRelativeTime } from '../../../../src/i18n';
import { api } from '../../../../src/lib/api';
import { usePole, usePoleLive } from '../../../../src/lib/control-queries';
import { colors, radius, spacing, type ToneName } from '../../../../src/theme';

const LIGHT_TONES: Record<PoleDto['lightStatus'], ToneName> = {
  ON: 'success',
  DIMMED: 'success',
  OFF: 'neutral',
  FAULT: 'danger',
  OFFLINE: 'warning',
  UNKNOWN: 'neutral',
};
const COMMAND_TONES: Record<DeviceCommandDto['status'], ToneName> = {
  PENDING: 'neutral',
  SENT: 'info',
  ACCEPTED: 'info',
  REJECTED: 'danger',
  COMPLETED: 'success',
  FAILED: 'danger',
  EXPIRED: 'warning',
};
const QUICK_MINUTES = 60;

/** One pole: its live reading, a quick switch, recent commands and alerts. */
export default function PoleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { messages, format } = useI18n();
  const m = messages.control.pole;
  const router = useRouter();
  const relative = useRelativeTime();
  const number = useNumber();
  const queryClient = useQueryClient();
  const pole = usePole(id);
  const live = usePoleLive(id, Boolean(pole.data?.device));

  const control = useMutation({
    mutationFn: (request: LightControlInput) =>
      api.request<ControlResultDto>('/v1/lighting/commands', {
        method: 'POST',
        body: { target: { type: 'pole', poleId: id }, control: request },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['control', 'pole-live', id] });
    },
  });

  async function quick(request: LightControlInput, label: string) {
    const ok = await confirmAction({
      title: messages.control.remote.confirmTitle,
      message: `${label} · ${pole.data?.code ?? ''}`,
      confirm: messages.control.remote.send,
      cancel: messages.job.cancel,
    });
    if (ok) control.mutate(request);
  }

  const data = pole.data;
  const device = live.data?.device ?? null;
  const commandLabel = (command: DeviceCommandDto) =>
    command.action === 'set_output'
      ? command.on
        ? format(m.commandOn, { dim: command.dimPercent ?? 100 })
        : m.commandOff
      : command.action === 'set_auto'
        ? m.commandAuto
        : command.action === 'set_schedule'
          ? m.commandSchedule
          : command.action === 'reboot'
            ? m.commandReboot
            : m.commandOther;
  const controlError =
    control.error instanceof ApiClientError && control.error.status === 403
      ? messages.control.remote.forbidden
      : control.error
        ? messages.common.error
        : null;

  return (
    <>
      <Stack.Screen options={{ title: data?.code ?? m.title }} />
      <ScrollView
        contentContainerStyle={styles.body}
        refreshControl={
          <RefreshControl
            refreshing={pole.isRefetching || live.isRefetching}
            onRefresh={() => {
              void pole.refetch();
              void live.refetch();
            }}
          />
        }
      >
        {pole.error ? <Message text={messages.common.error} /> : null}
        {pole.isPending ? <Text style={styles.muted}>{messages.common.loading}</Text> : null}

        {data ? (
          <>
            <View style={styles.hero}>
              <IconCircle
                name={data.lightStatus === 'FAULT' ? 'warning' : 'bulb'}
                tone={LIGHT_TONES[data.lightStatus]}
                size={56}
                solid
              />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={styles.code} accessibilityRole="header">
                  {data.code}
                </Text>
                {data.address ? <Text style={styles.heroText}>{data.address}</Text> : null}
                <View style={{ flexDirection: 'row', gap: spacing.xs, flexWrap: 'wrap' }}>
                  <Badge
                    label={`${m.light}: ${messages.light[data.lightStatus]}`}
                    tone={LIGHT_TONES[data.lightStatus]}
                  />
                  {data.lightStatusAt ? (
                    <Text style={styles.heroMuted}>{relative(data.lightStatusAt)}</Text>
                  ) : null}
                </View>
              </View>
            </View>

            <Panel>
              {data.zone ? <DetailRow label={m.zone} value={data.zone.name} /> : null}
              {data.ward ? <DetailRow label={m.ward} value={data.ward} /> : null}
              {data.lampType || data.wattage ? (
                <DetailRow
                  label={m.lamp}
                  value={[
                    data.lampType,
                    data.wattage ? format(m.watts, { value: data.wattage }) : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                />
              ) : null}
              <DetailRow
                label={m.controller}
                value={
                  data.device
                    ? `${data.device.deviceId} · ${data.device.online ? m.online : m.offline}`
                    : m.none
                }
              />
              {data.device?.lastSeenAt ? (
                <Text style={styles.muted}>
                  {format(m.lastSeen, { time: relative(data.device.lastSeenAt) })}
                </Text>
              ) : null}
              <AppButton
                label={m.map}
                variant="outline"
                icon={<Icon name="navigate" size={20} color={colors.foreground} />}
                onPress={() =>
                  void Linking.openURL(
                    `https://www.google.com/maps/search/?api=1&query=${data.latitude},${data.longitude}`,
                  )
                }
              />
            </Panel>

            {data.device ? (
              <Panel title={m.live}>
                {device?.lastTelemetryAt ? (
                  <>
                    <Text style={styles.lampLine}>
                      {device.lampOn
                        ? format(m.lamp_on, { dim: device.dimPercent ?? 100 })
                        : m.lamp_off}
                      {' · '}
                      <Text style={styles.muted}>{relative(device.lastTelemetryAt)}</Text>
                    </Text>
                    <View style={styles.figures}>
                      <Figure
                        label={m.power}
                        value={device.powerW === null ? '—' : `${number(device.powerW, 1)} W`}
                      />
                      <Figure
                        label={m.voltage}
                        value={device.voltageV === null ? '—' : `${number(device.voltageV, 1)} V`}
                      />
                      <Figure
                        label={m.current}
                        value={device.currentA === null ? '—' : `${number(device.currentA, 2)} A`}
                      />
                      <Figure
                        label={m.signal}
                        value={
                          device.rssiDbm === null
                            ? '—'
                            : `${device.rssiDbm} dBm${device.network ? ` · ${device.network}` : ''}`
                        }
                      />
                      {device.boardTempC !== null ? (
                        <Figure
                          label={m.temperature}
                          value={`${number(device.boardTempC, 1)} °C`}
                        />
                      ) : null}
                    </View>
                  </>
                ) : (
                  <Text style={styles.muted}>
                    {live.isPending ? messages.common.loading : m.noReading}
                  </Text>
                )}
                <DetailRow
                  label={m.schedule}
                  value={
                    live.data?.schedule
                      ? live.data.schedule.fromZone
                        ? format(m.scheduleZone, { name: live.data.schedule.name })
                        : live.data.schedule.name
                      : m.cityDefault
                  }
                />
              </Panel>
            ) : null}

            {data.device ? (
              <Panel title={m.quick}>
                <Text style={styles.muted}>{m.quickHint}</Text>
                {controlError ? <Message text={controlError} /> : null}
                {control.data ? (
                  <Message
                    tone="success"
                    text={format(messages.control.remote.sent, { count: control.data.queued })}
                  />
                ) : null}
                <View style={styles.quickRow}>
                  <AppButton
                    label={messages.control.remote.actions.on}
                    loading={control.isPending}
                    icon={<Icon name="bulb" size={20} color={colors.onPrimary} />}
                    onPress={() =>
                      void quick(
                        { action: 'on', dimPercent: 100, durationMinutes: QUICK_MINUTES },
                        messages.control.remote.actions.on,
                      )
                    }
                    style={{ flex: 1 }}
                  />
                  <AppButton
                    label={messages.control.remote.actions.off}
                    variant="outline"
                    disabled={control.isPending}
                    icon={<Icon name="moon" size={20} color={colors.foreground} />}
                    onPress={() =>
                      void quick(
                        { action: 'off', durationMinutes: QUICK_MINUTES },
                        messages.control.remote.actions.off,
                      )
                    }
                    style={{ flex: 1 }}
                  />
                </View>
                <AppButton
                  label={messages.control.remote.actions.auto}
                  variant="ghost"
                  disabled={control.isPending}
                  onPress={() =>
                    void quick({ action: 'auto' }, messages.control.remote.actions.auto)
                  }
                />
                <AppButton
                  label={m.moreOptions}
                  variant="ghost"
                  onPress={() =>
                    router.push({ pathname: '/control/remote', params: { poleId: data.id } })
                  }
                />
              </Panel>
            ) : null}

            {data.device ? (
              <Panel title={m.commands}>
                {(live.data?.commands ?? []).slice(0, 5).map((command) => (
                  <View key={command.id} style={styles.command}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.commandTitle}>{commandLabel(command)}</Text>
                      <Text style={styles.muted}>
                        {relative(command.createdAt)}
                        {command.createdBy
                          ? ` · ${format(m.by, { name: command.createdBy.name })}`
                          : ''}
                      </Text>
                    </View>
                    <Badge
                      label={m.commandStatus[command.status]}
                      tone={COMMAND_TONES[command.status]}
                    />
                  </View>
                ))}
                {live.data && live.data.commands.length === 0 ? (
                  <Text style={styles.muted}>{m.noCommands}</Text>
                ) : null}
              </Panel>
            ) : null}

            {data.device ? (
              <Panel title={m.events}>
                {(live.data?.events ?? []).slice(0, 5).map((event) => (
                  <AlertRow key={event.id} alert={event} />
                ))}
                {live.data && live.data.events.length === 0 ? (
                  <Text style={styles.muted}>{m.noEvents}</Text>
                ) : null}
              </Panel>
            ) : null}

            <AppButton
              label={m.createJob}
              icon={<Icon name="construct" size={20} color={colors.onPrimary} />}
              onPress={() =>
                router.push({ pathname: '/manage/new-job', params: { poleCode: data.code } })
              }
              style={styles.big}
            />
          </>
        ) : null}
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  hero: {
    flexDirection: 'row',
    gap: spacing.md,
    padding: spacing.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.navy,
  },
  code: { fontSize: 22, fontWeight: '900', color: colors.onNavy, fontFamily: 'monospace' },
  heroText: { fontSize: 15, color: colors.onNavy },
  heroMuted: { fontSize: 13, color: colors.onNavyMuted, alignSelf: 'center' },
  muted: { fontSize: 14, color: colors.muted },
  lampLine: { fontSize: 16, fontWeight: '800', color: colors.foreground },
  figures: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md, columnGap: spacing.lg },
  quickRow: { flexDirection: 'row', gap: spacing.sm },
  command: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: spacing.xs,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  commandTitle: { fontSize: 15, fontWeight: '700', color: colors.foreground },
  big: { minHeight: 56, borderRadius: radius.lg },
});
