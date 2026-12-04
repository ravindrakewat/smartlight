/**
 * Pieces for the smart pole screens: a lamp drawn with views, a brightness slider,
 * a one-row segmented control and a 24-hour power chart. Built from React Native
 * primitives only (no extra dependencies), and usable on the web build too.
 */
import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { colors, MIN_TOUCH, radius, shadow, spacing, tones, type ToneName } from '../theme';
import { useNumber } from './control';
import { Icon, type IconName } from './kit';
import { NATIVE_DRIVER, useBreath, useGrow, useReducedMotion } from './motion';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * A street-light pole: post, arm and lamp head, with a cone of light and a pool on the
 * ground whose strength follows the brightness, and an icon when the lamp is faulty or
 * unreachable. Decorative; the screen always says the same thing in text.
 */
export function LampGlyph({
  on,
  level = 100,
  color = colors.lampCore,
  size = 120,
  badge,
  breathe = true,
}: {
  on: boolean;
  level?: number;
  color?: string;
  size?: number;
  badge?: { icon: IconName; tone: ToneName };
  /** Let the light breathe slowly while lit (big poles only; grids keep still). */
  breathe?: boolean;
}) {
  const strength = on ? 0.25 + (clamp(level, 0, 100) / 100) * 0.75 : 0;
  const reduced = useReducedMotion();
  // Starts dark and warms up to the real brightness, like a lamp switching on.
  const power = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      power.setValue(strength);
      return;
    }
    const animation = Animated.timing(power, {
      toValue: strength,
      duration: 650,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: NATIVE_DRIVER,
    });
    animation.start();
    return () => animation.stop();
  }, [power, strength, reduced]);
  const breath = useBreath(on && breathe);
  const glow = Animated.multiply(
    power,
    breath.interpolate({ inputRange: [0, 1], outputRange: [0.72, 1] }),
  );

  // Geometry, all relative to the square box.
  const postX = size * 0.3;
  const postW = Math.max(3, size * 0.05);
  const top = size * 0.1;
  const armH = Math.max(2, size * 0.035);
  const headW = size * 0.26;
  const headH = Math.max(4, size * 0.075);
  const headX = size * 0.5;
  const headCenter = headX + headW / 2;
  const coneTop = top + headH;
  const coneH = size * 0.9 - coneTop;
  const coneHalf = size * 0.24;
  const halo = size * 0.34;
  const pool = size * 0.62;

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size }}
    >
      {/* Light on the ground */}
      <Animated.View
        style={{
          position: 'absolute',
          left: headCenter - pool / 2,
          top: size * 0.86,
          width: pool,
          height: size * 0.09,
          borderRadius: pool / 2,
          backgroundColor: color,
          opacity: Animated.multiply(glow, 0.45),
        }}
      />
      {/* Cone of light under the head */}
      <Animated.View
        style={{
          position: 'absolute',
          left: headCenter - coneHalf,
          top: coneTop,
          width: 0,
          height: 0,
          borderLeftWidth: coneHalf,
          borderRightWidth: coneHalf,
          borderBottomWidth: coneH,
          borderLeftColor: 'transparent',
          borderRightColor: 'transparent',
          borderBottomColor: color,
          opacity: Animated.multiply(glow, 0.3),
        }}
      />
      {/* Halo round the head */}
      <Animated.View
        style={{
          position: 'absolute',
          left: headCenter - halo / 2,
          top: top + headH / 2 - halo / 2,
          width: halo,
          height: halo,
          borderRadius: halo / 2,
          backgroundColor: color,
          opacity: Animated.multiply(glow, 0.35),
          transform: [
            { scale: breath.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1.1] }) },
          ],
        }}
      />
      {/* Post with a base */}
      <View
        style={[
          styles.post,
          { left: postX, top, width: postW, height: size * 0.9 - top, borderRadius: postW / 2 },
        ]}
      />
      <View
        style={[
          styles.post,
          {
            left: postX - postW,
            top: size * 0.86,
            width: postW * 3,
            height: Math.max(3, size * 0.04),
            borderRadius: 2,
          },
        ]}
      />
      {/* Arm out to the head */}
      <View
        style={[
          styles.post,
          {
            left: postX,
            top: top - armH / 2 + headH / 2,
            width: headX - postX + headW * 0.2,
            height: armH,
            borderRadius: armH / 2,
          },
        ]}
      />
      {/* Lamp head: dark when off, the light colour when on */}
      <View
        style={{
          position: 'absolute',
          left: headX,
          top,
          width: headW,
          height: headH,
          borderRadius: headH / 2,
          backgroundColor: colors.lampOff,
          borderWidth: 1,
          borderColor: on ? colors.onPrimary : colors.navySoft,
          overflow: 'hidden',
        }}
      >
        <Animated.View
          style={{
            flex: 1,
            backgroundColor: color,
            opacity: power.interpolate({
              inputRange: [0, 0.25, 1],
              outputRange: [0, 0.75, 1],
              extrapolate: 'clamp',
            }),
          }}
        />
      </View>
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
          style={[styles.thumb, { left: Math.max(0, share * (width - THUMB)) }]}
        />
      </View>
      <StepButton icon="add" label={`${label} +`} onPress={() => nudge(1)} disabled={disabled} />
    </View>
  );
}

const THUMB = 28;
const SEGMENT_PAD = 4;
const SEGMENT_GAP = 4;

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
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const selectedIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const count = Math.max(1, options.length);
  const segmentWidth =
    width > 0 ? (width - SEGMENT_PAD * 2 - SEGMENT_GAP * (count - 1)) / count : 0;
  const target = selectedIndex * (segmentWidth + SEGMENT_GAP);
  const slide = useRef(new Animated.Value(target)).current;
  useEffect(() => {
    if (reduced || segmentWidth === 0) {
      slide.setValue(target);
      return;
    }
    const animation = Animated.spring(slide, {
      toValue: target,
      speed: 18,
      bounciness: 6,
      useNativeDriver: NATIVE_DRIVER,
    });
    animation.start();
    return () => animation.stop();
  }, [slide, target, reduced, segmentWidth]);

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.segmented, style]}
    >
      {segmentWidth > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.segmentThumb, { width: segmentWidth, transform: [{ translateX: slide }] }]}
        />
      ) : null}
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={[styles.segment, selected && width === 0 && styles.segmentSelected]}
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
  const grow = useGrow(800);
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
            <Animated.View
              style={[
                styles.chartBar,
                {
                  height: `${Math.max(point.powerW > 0 ? 3 : 0, (point.powerW / peak) * 100)}%`,
                  backgroundColor:
                    index === picked || (picked === null && index === buckets.length - 1)
                      ? colors.primary
                      : colors.navyAccent,
                  transformOrigin: 'bottom',
                  transform: [{ scaleY: grow }],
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
    <View
      style={[styles.meter, { borderLeftColor: tones[tone].fg }]}
      accessible
      accessibilityLabel={`${label}: ${value} ${unit ?? ''}`}
    >
      <View style={styles.meterHead}>
        <Icon name={icon} size={16} color={tones[tone].fg} />
        <Text style={styles.meterLabel} numberOfLines={2}>
          {label}
        </Text>
      </View>
      <Text style={styles.meterValue} numberOfLines={2}>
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
  post: { position: 'absolute', backgroundColor: '#8b98b0' },
  lampBadge: {
    position: 'absolute',
    right: '4%',
    top: '26%',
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
  segmentThumb: {
    position: 'absolute',
    top: SEGMENT_PAD,
    bottom: SEGMENT_PAD,
    left: SEGMENT_PAD,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    ...shadow,
    // Elevation would lift the thumb above the labels on Android.
    elevation: 0,
  },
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
    borderLeftWidth: 4,
  },
  meterHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  meterLabel: { flex: 1, fontSize: 13, fontWeight: '600', color: colors.muted },
  meterValue: { fontSize: 22, fontWeight: '900', color: colors.foreground },
  meterUnit: { fontSize: 14, fontWeight: '700', color: colors.muted },
  meterHint: { fontSize: 12, color: colors.muted },
});
