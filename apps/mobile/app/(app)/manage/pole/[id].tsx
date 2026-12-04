import {
  ApiClientError,
  type ControlResultDto,
  type DeviceCommandDto,
  type LightControlInput,
  type PoleDto,
} from '@smart-light/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  Linking,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { AlertRow } from '../../../../src/components/AlertRow';
import { Panel, useNumber } from '../../../../src/components/control';
import { Icon, type IconName } from '../../../../src/components/kit';
import {
  LampGlyph,
  LevelSlider,
  MeterTile,
  PowerChart,
  Segmented,
} from '../../../../src/components/smart';
import { PressScale, PulseDot, Reveal } from '../../../../src/components/motion';
import { AppButton, Badge, DetailRow, Message } from '../../../../src/components/ui';
import { useI18n, useRelativeTime } from '../../../../src/i18n';
import { api } from '../../../../src/lib/api';
import { usePole, usePoleLive } from '../../../../src/lib/control-queries';
import {
  colors,
  LAMP_PREVIEW,
  MIN_TOUCH,
  radius,
  spacing,
  tones,
  type LampPreview,
  type ToneName,
} from '../../../../src/theme';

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
const DURATIONS = [1, 4, 12] as const;
const PREVIEWS = Object.keys(LAMP_PREVIEW) as LampPreview[];
/** A reading older than this is shown as out of date. */
const STALE_MS = 15 * 60 * 1000;
/** Stop polling fast for an answer after this long. */
const ANSWER_WAIT_MS = 60 * 1000;

type Feedback = 'sending' | 'waiting' | 'done' | 'failed' | 'expired' | 'offline';

/**
 * One pole as a smart device: switch and dim it, preview a colour, and read its meter
 * and sensors. Every value comes from the pole's controller; nothing is made up, and
 * values the controller does not measure say so.
 */
export default function PoleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { messages, format, locale } = useI18n();
  const m = messages.control.pole;
  const s = messages.control.smart;
  const router = useRouter();
  const relative = useRelativeTime();
  const number = useNumber();
  const queryClient = useQueryClient();
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [level, setLevel] = useState<number | null>(null);
  const [hours, setHours] = useState<(typeof DURATIONS)[number]>(1);
  const [preview, setPreview] = useState<LampPreview>('warm');
  const [now, setNow] = useState(() => Date.now());

  const pole = usePole(id);
  const waiting = sentAt !== null && now - sentAt < ANSWER_WAIT_MS;
  const live = usePoleLive(id, Boolean(pole.data?.device), waiting);
  const device = live.data?.device ?? null;

  // Start the slider where the lamp is, once its reading arrives.
  useEffect(() => {
    if (level === null && device?.dimPercent) setLevel(device.dimPercent);
  }, [device?.dimPercent, level]);
  // Keep "waiting" and "old reading" honest as time passes.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, []);

  const control = useMutation({
    mutationFn: (request: LightControlInput) =>
      api.request<ControlResultDto>('/v1/lighting/commands', {
        method: 'POST',
        body: { target: { type: 'pole', poleId: id }, control: request },
      }),
    onMutate: () => setSentAt(null),
    onSuccess: () => {
      setSentAt(Date.now());
      setNow(Date.now());
      void queryClient.invalidateQueries({ queryKey: ['control', 'pole-live', id] });
    },
  });

  const data = pole.data;
  const minutes = hours * 60;
  const dim = level ?? 100;
  const send = (request: LightControlInput) => control.mutate(request);

  // The answer to the command sent from this screen: the newest command after we sent.
  const latest = live.data?.commands[0];
  const ours = sentAt !== null && latest && Date.parse(latest.createdAt) >= sentAt - 10_000;
  const answer = (): Feedback | null => {
    if (control.isPending) return 'sending';
    if (sentAt === null) return null;
    if (!ours || !latest) return 'waiting';
    if (latest.status === 'COMPLETED') return 'done';
    if (latest.status === 'REJECTED' || latest.status === 'FAILED') return 'failed';
    if (latest.status === 'EXPIRED') return 'expired';
    // Still pending: a controller that is away gets it when it comes back.
    if (device && !device.online) return 'offline';
    return waiting ? 'waiting' : 'expired';
  };
  const feedback = answer();

  const lastAt = device?.lastTelemetryAt ?? null;
  const stale = lastAt !== null && now - Date.parse(lastAt) > STALE_MS;
  // "Online" only while readings keep coming; a silent controller is not shown as live.
  const reachable = Boolean(data?.device?.online) && !stale;
  const lampOn = device?.lampOn ?? (data ? ['ON', 'DIMMED'].includes(data.lightStatus) : false);
  const lampLevel = device?.dimPercent ?? 100;
  const readings = live.data?.readings ?? [];
  const first = readings[0];
  const last = readings[readings.length - 1];
  const usedWh =
    first && last && readings.length > 1 ? Math.max(0, last.energyWh - first.energyWh) : null;
  const apparent =
    device?.voltageV !== null && device?.currentA !== null && device
      ? device.voltageV * device.currentA
      : null;
  const timeLabel = (iso: string) =>
    new Date(iso).toLocaleTimeString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
  const uptime = (seconds: number) => {
    const totalHours = Math.floor(seconds / 3600);
    return totalHours >= 24
      ? format(s.uptimeDays, { days: Math.floor(totalHours / 24), hours: totalHours % 24 })
      : format(s.uptimeHours, { hours: totalHours, minutes: Math.floor((seconds % 3600) / 60) });
  };
  const value = (reading: number | null | undefined, digits: number) =>
    reading === null || reading === undefined ? '—' : number(reading, digits);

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
            {/* ── Hero: the lamp as it is now ── */}
            <Reveal index={0} style={styles.hero}>
              <View style={styles.heroTop}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.code} accessibilityRole="header">
                    {data.code}
                  </Text>
                  {data.address ? (
                    <Text style={styles.heroText} numberOfLines={2}>
                      {data.address}
                    </Text>
                  ) : null}
                </View>
                {data.device ? (
                  <View style={styles.onlinePill}>
                    <PulseDot
                      color={reachable ? colors.live : colors.onNavyMuted}
                      active={reachable}
                    />
                    <Text style={styles.onlineText}>{reachable ? m.online : m.offline}</Text>
                  </View>
                ) : null}
              </View>
              <View style={styles.heroLamp}>
                <LampGlyph
                  on={lampOn}
                  level={lampLevel}
                  color={LAMP_PREVIEW[preview]}
                  size={150}
                  badge={
                    data.lightStatus === 'FAULT'
                      ? { icon: 'warning', tone: 'danger' }
                      : data.lightStatus === 'OFFLINE'
                        ? { icon: 'cloud-offline', tone: 'warning' }
                        : undefined
                  }
                />
              </View>
              <Text style={styles.state}>
                {device?.lampOn === null || !device
                  ? messages.light[data.lightStatus]
                  : device.lampOn
                    ? format(s.stateOn, { level: lampLevel })
                    : s.stateOff}
              </Text>
              <View style={styles.heroBadges}>
                <Badge
                  label={`${m.light}: ${messages.light[data.lightStatus]}`}
                  tone={LIGHT_TONES[data.lightStatus]}
                />
                {lastAt ? (
                  <Text style={[styles.heroMuted, stale && { color: colors.lamp }]}>
                    {format(stale ? s.stale : s.updated, { time: relative(lastAt) })}
                  </Text>
                ) : null}
              </View>
            </Reveal>

            {!data.device ? <Message tone="warning" text={s.noController} /> : null}

            {/* ── Remote ── */}
            {data.device ? (
              <Reveal index={1}>
                <Panel title={s.remote}>
                  <View style={styles.powerRow}>
                    <PowerButton
                      icon="bulb"
                      label={s.on}
                      active={device?.lampOn === true && device.mode === 'manual'}
                      tone="success"
                      disabled={control.isPending}
                      onPress={() =>
                        send({ action: 'on', dimPercent: dim, durationMinutes: minutes })
                      }
                    />
                    <PowerButton
                      icon="moon"
                      label={s.off}
                      active={device?.lampOn === false && device.mode === 'manual'}
                      tone="neutral"
                      disabled={control.isPending}
                      onPress={() => send({ action: 'off', durationMinutes: minutes })}
                    />
                    <PowerButton
                      icon="time"
                      label={s.auto}
                      active={device?.mode === 'auto'}
                      tone="info"
                      disabled={control.isPending}
                      onPress={() => send({ action: 'auto' })}
                    />
                  </View>

                  {feedback ? (
                    <Reveal key={feedback}>
                      <FeedbackLine kind={feedback} />
                    </Reveal>
                  ) : null}
                  {controlError ? <Message text={controlError} /> : null}

                  <View style={styles.levelHead}>
                    <Text style={styles.label}>{s.brightness}</Text>
                    <Text style={styles.levelValue}>{dim}%</Text>
                  </View>
                  <LevelSlider value={dim} onChange={setLevel} label={s.brightness} />
                  <AppButton
                    label={format(s.apply, { level: dim })}
                    variant="outline"
                    loading={control.isPending}
                    icon={<Icon name="sunny" size={20} color={colors.foreground} />}
                    onPress={() =>
                      send({ action: 'on', dimPercent: dim, durationMinutes: minutes })
                    }
                  />

                  <Text style={styles.label}>{s.duration}</Text>
                  <Segmented
                    label={s.duration}
                    value={hours}
                    onChange={setHours}
                    options={DURATIONS.map((count) => ({
                      value: count,
                      label: format(s.hours, { count }),
                    }))}
                  />
                  <Text style={styles.muted}>{s.durationHint}</Text>
                </Panel>
              </Reveal>
            ) : null}

            {/* ── Colour preview (screen only) ── */}
            {data.device ? (
              <Reveal index={2}>
                <Panel title={s.colour}>
                  <View
                    accessibilityRole="radiogroup"
                    accessibilityLabel={s.colour}
                    style={styles.swatches}
                  >
                    {PREVIEWS.map((key) => {
                      const selected = key === preview;
                      return (
                        <Pressable
                          key={key}
                          accessibilityRole="radio"
                          accessibilityLabel={s.colours[key]}
                          accessibilityState={{ selected }}
                          onPress={() => setPreview(key)}
                          style={[styles.swatch, selected && styles.swatchSelected]}
                        >
                          <View style={[styles.swatchDot, { backgroundColor: LAMP_PREVIEW[key] }]}>
                            {selected ? (
                              <Icon name="checkmark" size={18} color={colors.navy} />
                            ) : null}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={styles.swatchName}>{s.colours[preview]}</Text>
                  <View style={styles.note}>
                    <Icon name="information-circle" size={18} color={colors.info} />
                    <Text style={styles.noteText}>{s.colourNote}</Text>
                  </View>
                </Panel>
              </Reveal>
            ) : null}

            {/* ── Smart meter ── */}
            {data.device ? (
              <Reveal index={3}>
                <Panel title={s.meter}>
                  {stale && lastAt ? (
                    <Message
                      tone="warning"
                      text={`${format(s.stale, { time: relative(lastAt) })}. ${s.staleHint}`}
                    />
                  ) : null}
                  {device?.lastTelemetryAt ? (
                    <>
                      <View style={styles.meters}>
                        <MeterTile
                          icon="flash"
                          label={s.voltage}
                          value={value(device.voltageV, 1)}
                          unit="V"
                        />
                        <MeterTile
                          icon="pulse"
                          label={s.current}
                          value={value(device.currentA, 2)}
                          unit="A"
                        />
                        <MeterTile
                          icon="speedometer"
                          label={s.power}
                          value={value(device.powerW, 1)}
                          unit="W"
                          tone="warning"
                        />
                        <MeterTile
                          icon="analytics"
                          label={s.powerFactor}
                          value={value(device.powerFactor, 2)}
                          hint={device.powerFactor === null ? s.notMeasured : undefined}
                          tone="success"
                        />
                        <MeterTile
                          icon="git-merge"
                          label={s.apparent}
                          value={value(apparent, 1)}
                          unit="VA"
                          tone="neutral"
                        />
                        <MeterTile
                          icon="calendar"
                          label={s.energyDay}
                          value={usedWh === null ? '—' : number(usedWh / 1000, 2)}
                          unit="kWh"
                          tone="warning"
                        />
                      </View>
                      <View style={styles.meterReading}>
                        <Icon name="speedometer-outline" size={22} color={colors.onNavy} />
                        <View style={{ flex: 1 }}>
                          <Text style={styles.meterReadingLabel}>{s.energyTotal}</Text>
                          <Text style={styles.meterReadingValue}>
                            {device.energyWh === null ? '—' : number(device.energyWh / 1000, 2)}
                            <Text style={styles.meterReadingUnit}> kWh</Text>
                          </Text>
                        </View>
                      </View>
                      <Text style={styles.muted}>{s.meterHint}</Text>
                    </>
                  ) : (
                    <Text style={styles.muted}>
                      {live.isPending ? messages.common.loading : m.noReading}
                    </Text>
                  )}
                </Panel>
              </Reveal>
            ) : null}

            {/* ── 24 h power ── */}
            {data.device && live.data ? (
              <Reveal index={4}>
                <Panel title={s.chart}>
                  {readings.length > 1 ? (
                    <PowerChart
                      label={s.chart}
                      points={readings}
                      timeLabel={timeLabel}
                      peakLabel={(peak) => format(s.peak, { value: peak })}
                    />
                  ) : (
                    <Text style={styles.muted}>{s.chartEmpty}</Text>
                  )}
                </Panel>
              </Reveal>
            ) : null}

            {/* ── Sensors ── */}
            {data.device && device?.lastTelemetryAt ? (
              <Reveal index={5}>
                <Panel title={s.sensors}>
                  <View style={styles.meters}>
                    <MeterTile
                      icon="sunny"
                      label={s.ambient}
                      value={value(device.ambientLux, 1)}
                      unit={device.ambientLux === null ? undefined : 'lux'}
                      hint={device.ambientLux === null ? s.notMeasured : undefined}
                      tone="warning"
                    />
                    <MeterTile
                      icon="walk"
                      label={s.motion}
                      value={
                        device.motionDetected === null
                          ? '—'
                          : device.motionDetected
                            ? s.motionYes
                            : s.motionNo
                      }
                      tone="info"
                    />
                    <MeterTile
                      icon={device.isDark ? 'moon' : 'partly-sunny'}
                      label={s.sky}
                      value={device.isDark === null ? '—' : device.isDark ? s.night : s.day}
                      tone="neutral"
                    />
                    <MeterTile
                      icon="thermometer"
                      label={s.boardTemp}
                      value={value(device.boardTempC, 1)}
                      unit={device.boardTempC === null ? undefined : '°C'}
                      tone="danger"
                    />
                    <MeterTile
                      icon="cellular"
                      label={s.signal}
                      value={device.rssiDbm === null ? '—' : String(device.rssiDbm)}
                      unit={device.rssiDbm === null ? undefined : 'dBm'}
                      hint={device.network ?? undefined}
                      tone="success"
                    />
                    <MeterTile
                      icon="timer"
                      label={s.uptime}
                      value={device.uptimeSec === null ? '—' : uptime(device.uptimeSec)}
                      tone="neutral"
                    />
                  </View>
                  <DetailRow label={s.firmware} value={device.firmwareVersion ?? '—'} />
                </Panel>
              </Reveal>
            ) : null}

            {/* ── Details ── */}
            <Reveal index={6}>
              <Panel title={s.details}>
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
                  value={data.device ? data.device.deviceId : m.none}
                />
                {data.device ? (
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
            </Reveal>

            {data.device ? (
              <Reveal index={7}>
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
              </Reveal>
            ) : null}

            {data.device ? (
              <Reveal index={8}>
                <Panel title={m.events}>
                  {(live.data?.events ?? []).slice(0, 5).map((event) => (
                    <AlertRow key={event.id} alert={event} />
                  ))}
                  {live.data && live.data.events.length === 0 ? (
                    <Text style={styles.muted}>{m.noEvents}</Text>
                  ) : null}
                </Panel>
              </Reveal>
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

/** Big round switch with its label underneath; filled when it is the lamp's current mode. */
function PowerButton({
  icon,
  label,
  active,
  tone,
  disabled,
  onPress,
}: {
  icon: IconName;
  label: string;
  active: boolean;
  tone: ToneName;
  disabled: boolean;
  onPress: () => void;
}) {
  const palette = tones[tone];
  return (
    <PressScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={onPress}
      scaleTo={0.92}
      outerStyle={{ flex: 1 }}
      style={[
        styles.powerButton,
        { borderColor: active ? palette.fg : colors.border },
        active && { backgroundColor: palette.bg },
        disabled && { opacity: 0.6 },
      ]}
      pressedStyle={{ backgroundColor: palette.bg }}
    >
      <View
        style={[styles.powerIcon, { backgroundColor: active ? palette.fg : colors.surfaceSubtle }]}
      >
        <Icon name={icon} size={26} color={active ? colors.onPrimary : palette.fg} />
      </View>
      <Text style={[styles.powerLabel, active && { color: palette.fg }]}>{label}</Text>
    </PressScale>
  );
}

const FEEDBACK: Record<Feedback, { icon: IconName; tone: ToneName }> = {
  sending: { icon: 'paper-plane', tone: 'info' },
  waiting: { icon: 'hourglass', tone: 'info' },
  done: { icon: 'checkmark-circle', tone: 'success' },
  failed: { icon: 'close-circle', tone: 'danger' },
  expired: { icon: 'alert-circle', tone: 'warning' },
  offline: { icon: 'cloud-offline', tone: 'warning' },
};

/** What happened to the command just sent, in words and an icon. */
function FeedbackLine({ kind }: { kind: Feedback }) {
  const { messages } = useI18n();
  const s = messages.control.smart;
  const text = {
    sending: s.sending,
    waiting: s.waiting,
    done: s.done,
    failed: s.failed,
    expired: s.expired,
    offline: s.queuedOffline,
  }[kind];
  const { icon, tone } = FEEDBACK[kind];
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.feedback, { backgroundColor: tones[tone].bg }]}
    >
      <Icon name={icon} size={20} color={tones[tone].fg} />
      <Text style={[styles.feedbackText, { color: tones[tone].fg }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  hero: {
    padding: spacing.lg,
    borderRadius: radius.xl,
    backgroundColor: colors.navy,
    gap: spacing.sm,
  },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  code: { fontSize: 22, fontWeight: '900', color: colors.onNavy, fontFamily: 'monospace' },
  heroText: { fontSize: 14, color: colors.onNavyMuted },
  heroLamp: { alignItems: 'center', paddingVertical: spacing.sm },
  state: { fontSize: 24, fontWeight: '900', color: colors.lamp, textAlign: 'center' },
  heroBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroMuted: { fontSize: 13, color: colors.onNavyMuted },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: colors.navySoft,
  },
  onlineText: { fontSize: 12, fontWeight: '800', color: colors.onNavy },
  muted: { fontSize: 14, color: colors.muted },
  label: { fontSize: 15, fontWeight: '800', color: colors.foreground },
  powerRow: { flexDirection: 'row', gap: spacing.sm },
  powerButton: {
    flex: 1,
    minHeight: 96,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    borderRadius: radius.lg,
    borderWidth: 2,
    backgroundColor: colors.surface,
  },
  powerIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  powerLabel: { fontSize: 15, fontWeight: '800', color: colors.foreground },
  feedback: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
  },
  feedbackText: { flex: 1, fontSize: 14, fontWeight: '700' },
  levelHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  levelValue: { fontSize: 22, fontWeight: '900', color: colors.foreground },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  swatch: {
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchSelected: { borderColor: colors.foreground },
  swatchDot: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  swatchName: { fontSize: 15, fontWeight: '700', color: colors.foreground },
  note: {
    flexDirection: 'row',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.infoSubtle,
  },
  noteText: { flex: 1, fontSize: 13, color: colors.foreground },
  meters: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  meterReading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    backgroundColor: colors.navy,
  },
  meterReadingLabel: { fontSize: 13, color: colors.onNavyMuted },
  meterReadingValue: {
    fontSize: 26,
    fontWeight: '900',
    color: colors.lamp,
    fontFamily: 'monospace',
  },
  meterReadingUnit: { fontSize: 15, color: colors.onNavyMuted },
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
