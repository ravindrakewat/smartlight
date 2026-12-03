/**
 * Pieces for the smart pole screens: a lamp drawn with views, a brightness slider,
 * a one-row segmented control and a 24-hour power chart. Built from React Native
 * primitives only (no extra dependencies), and usable on the web build too.
 */
import { useState } from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { colors, MIN_TOUCH, radius, spacing, tones, type ToneName } from '../theme';
import { useNumber } from './control';
import { Icon, type IconName } from './kit';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * A street lamp seen from below: a glow whose strength follows the brightness, a
 * bright core, and an icon when the lamp is faulty or unreachable. Decorative; the
 * screen always says the same thing in text.
 */
export function LampGlyph({
  on,
  level = 100,
  color = colors.lampCore,
  size = 120,
  badge,
}: {
  on: boolean;
  level?: number;
  color?: string;
  size?: number;
  badge?: { icon: IconName; tone: ToneName };
}) {
  const strength = on ? 0.25 + (clamp(level, 0, 100) / 100) * 0.75 : 0;
  const core = size * 0.36;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
    >
      {on ? (
        <>
          <View
            style={[
              styles.glow,
              { width: size, height: size, borderRadius: size / 2 },
              { backgroundColor: color, opacity: strength * 0.18 },
            ]}
          />
          <View
            style={[
              styles.glow,
              { width: size * 0.7, height: size * 0.7, borderRadius: size * 0.35 },
              { backgroundColor: color, opacity: strength * 0.35 },
            ]}
          />
        </>
      ) : null}
      <View
        style={{
          width: core,
          height: core,
          borderRadius: core / 2,
          backgroundColor: on ? color : colors.lampOff,
          opacity: on ? 0.55 + strength * 0.45 : 1,
          borderWidth: 3,
          borderColor: on ? colors.onPrimary : colors.navySoft,
        }}
      />
      {badge ? (
        <View style={[styles.lampBadge, { backgroundColor: tones[badge.tone].fg }]}>
          <Icon name={badge.icon} size={16} color={colors.onPrimary} />
        </View>
      ) : null}
    </View>
  );
}

/**
 * Brightness slider (drag or tap the track) with − and + buttons for precise steps.
 * The track is the only touch target, so positions are always measured against it.
 */
export function LevelSlider({
  value,
  onChange,
  label,
  min = 10,
  max = 100,
  step = 10,
  disabled = false,
}: {
  value: number;
  onChange: (next: number) => void;
  label: string;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const share = (clamp(value, min, max) - min) / (max - min);
  const fromTouch = (event: GestureResponderEvent) => {
    if (width <= 0) return;
    const raw = min + (event.nativeEvent.locationX / width) * (max - min);
    onChange(clamp(Math.round(raw / step) * step, min, max));
  };
  const nudge = (direction: 1 | -1) => onChange(clamp(value + direction * step, min, max));

  return (
    <View style={[styles.sliderRow, disabled && { opacity: 0.5 }]}>
      <StepButton
        icon="remove"
        label={`${label} −`}
        onPress={() => nudge(-1)}
        disabled={disabled}
      />
      <View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ min, max, now: value, text: `${value}%` }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={(event) =>
          nudge(event.nativeEvent.actionName === 'increment' ? 1 : -1)
        }
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => !disabled}
        onMoveShouldSetResponder={() => !disabled}
        onResponderTerminationRequest={() => false}
        onResponderGrant={fromTouch}
        onResponderMove={fromTouch}
        style={styles.track}
      >
        <View pointerEvents="none" style={styles.trackRail}>
          <View style={[styles.trackFill, { width: `${share * 100}%` }]} />
        </View>
        <View
          pointerEvents="none"
          style={[styles.thumb, { left: Math.max(0, share * width - THUMB / 2) }]}
        />
      </View>
      <StepButton icon="add" label={`${label} +`} onPress={() => nudge(1)} disabled={disabled} />
    </View>
  );
}

const THUMB = 28;

function StepButton({
  icon,
  label,
  onPress,
  disabled,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  disabled: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.step, pressed && { backgroundColor: colors.border }]}
    >
      <Icon name={icon} size={22} color={colors.foreground} />
    </Pressable>
  );
}

/** Equal-width choices in one row (periods, durations). Wraps never; keep labels short. */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  label,
  style,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  label: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={[styles.segmented, style]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={[styles.segment, selected && styles.segmentSelected]}
          >
            <Text
              numberOfLines={1}
              style={[styles.segmentText, selected && styles.segmentTextSelected]}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export interface PowerPoint {
  at: string;
  powerW: number;
}

/**
 * Power over the last 24 hours as thin columns. Tapping a column shows its time and
 * value above the chart; the accessible label gives the peak and the latest value.
 */
export function PowerChart({
  points,
  label,
  timeLabel,
  peakLabel,
  columns = 36,
}: {
  points: PowerPoint[];
  label: string;
  timeLabel: (iso: string) => string;
  /** e.g. "Peak 92 W", given the formatted number. */
  peakLabel: (value: string) => string;
  columns?: number;
}) {
  const number = useNumber();
  const [picked, setPicked] = useState<number | null>(null);
  const size = Math.max(1, Math.ceil(points.length / columns));
  const buckets: PowerPoint[] = [];
  for (let index = 0; index < points.length; index += size) {
    const slice = points.slice(index, index + size);
    const last = slice[slice.length - 1];
    if (!last) continue;
    const average = slice.reduce((sum, point) => sum + point.powerW, 0) / slice.length;
    buckets.push({ at: last.at, powerW: average });
  }
  const peak = Math.max(1, ...buckets.map((point) => point.powerW));
  const latest = buckets[buckets.length - 1];
  const shown = picked === null ? latest : buckets[picked];

  return (
    <View style={{ gap: spacing.sm }}>
      <View style={styles.chartHead}>
        <Text style={styles.chartValue}>{shown ? `${number(shown.powerW, 1)} W` : '—'}</Text>
        <Text style={styles.chartTime}>{shown ? timeLabel(shown.at) : ''}</Text>
      </View>
      <View
        accessible
        accessibilityLabel={`${label}: ${peakLabel(number(peak, 1))}, ${
          latest ? `${number(latest.powerW, 1)} W` : '—'
        }`}
        style={styles.chart}
      >
        <View pointerEvents="none" style={[styles.gridLine, { top: 0 }]} />
        <View pointerEvents="none" style={[styles.gridLine, { top: '50%' }]} />
        {buckets.map((point, index) => (
          <Pressable
            key={point.at}
            onPress={() => setPicked(index === picked ? null : index)}
            style={styles.chartSlot}
            importantForAccessibility="no"
            accessibilityElementsHidden
          >
            <View
              style={[
                styles.chartBar,
                {
                  height: `${Math.max(point.powerW > 0 ? 3 : 0, (point.powerW / peak) * 100)}%`,
                  backgroundColor:
                    index === picked || (picked === null && index === buckets.length - 1)
                      ? colors.primary
                      : colors.navyAccent,
                },
              ]}
            />
          </Pressable>
        ))}
      </View>
      <View style={styles.chartAxis}>
        <Text style={styles.chartTime}>{buckets[0] ? timeLabel(buckets[0].at) : ''}</Text>
        <Text style={styles.chartTime}>{peakLabel(number(peak, 0))}</Text>
      </View>
    </View>
  );
}

/** A meter value on a soft tile: label, big number with unit, optional hint. */
export function MeterTile({
  icon,
  label,
  value,
  unit,
  hint,
  tone = 'info',
}: {
  icon: IconName;
  label: string;
  value: string;
  unit?: string;
  hint?: string;
  tone?: ToneName;
}) {
  return (
    <View style={styles.meter} accessible accessibilityLabel={`${label}: ${value} ${unit ?? ''}`}>
      <View style={styles.meterHead}>
        <Icon name={icon} size={16} color={tones[tone].fg} />
        <Text style={styles.meterLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text style={styles.meterValue} numberOfLines={1}>
        {value}
        {unit && value !== '—' ? <Text style={styles.meterUnit}> {unit}</Text> : null}
      </Text>
      {hint ? (
        <Text style={styles.meterHint} numberOfLines={2}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  glow: { position: 'absolute' },
  lampBadge: {
    position: 'absolute',
    right: '18%',
    bottom: '18%',
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: colors.onPrimary,
  },
  sliderRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  track: { flex: 1, height: MIN_TOUCH, justifyContent: 'center' },
  trackRail: {
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.surfaceSubtle,
    overflow: 'hidden',
  },
  trackFill: { height: '100%', borderRadius: 5, backgroundColor: colors.lampCore },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: colors.surface,
    borderWidth: 3,
    borderColor: colors.lampCore,
  },
  step: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceSubtle,
  },
  segmented: {
    flexDirection: 'row',
    padding: 4,
    gap: 4,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
  },
  segment: {
    flex: 1,
    minHeight: 44,
    borderRadius: radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  segmentSelected: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  segmentText: { fontSize: 14, fontWeight: '700', color: colors.muted },
  segmentTextSelected: { color: colors.primary, fontWeight: '800' },
  chartHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  chartValue: { fontSize: 22, fontWeight: '900', color: colors.foreground },
  chartTime: { fontSize: 13, color: colors.muted },
  chart: {
    height: 110,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 2,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  gridLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: colors.surfaceSubtle,
  },
  chartSlot: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  chartBar: { width: '100%', borderTopLeftRadius: 3, borderTopRightRadius: 3 },
  chartAxis: { flexDirection: 'row', justifyContent: 'space-between' },
  meter: {
    flexBasis: '47%',
    flexGrow: 1,
    padding: spacing.md,
    gap: 2,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceSubtle,
  },
  meterHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meterLabel: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.muted },
  meterValue: { fontSize: 22, fontWeight: '900', color: colors.foreground },
  meterUnit: { fontSize: 14, fontWeight: '700', color: colors.muted },
  meterHint: { fontSize: 12, color: colors.muted },
});
