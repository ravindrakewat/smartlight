import type { ReactNode } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useI18n } from '../i18n';
import { colors, MIN_TOUCH, radius, shadow, spacing, tones, type ToneName } from '../theme';
import { Icon, IconCircle, type IconName } from './kit';
import { PressScale, useGrow } from './motion';

/** Numbers with Indian digit grouping in the current language. */
export function useNumber(): (value: number, digits?: number) => string {
  const { locale } = useI18n();
  return (value, digits = 0) =>
    value.toLocaleString(locale === 'hi' ? 'hi-IN' : 'en-IN', {
      maximumFractionDigits: digits,
      minimumFractionDigits: 0,
    });
}

/** White card with a title row; the building block of the control screens. */
export function Panel({
  title,
  action,
  children,
  style,
  grid = false,
}: {
  title?: string;
  action?: { label: string; onPress: () => void };
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Lay the children out in two columns (for Figures). */
  grid?: boolean;
}) {
  return (
    <View style={[styles.panel, style]}>
      {title ? (
        <View style={styles.panelHead}>
          <Text accessibilityRole="header" style={styles.panelTitle}>
            {title}
          </Text>
          {action ? (
            <Pressable
              accessibilityRole="link"
              onPress={action.onPress}
              hitSlop={8}
              style={styles.panelAction}
            >
              <Text style={styles.panelActionText}>{action.label}</Text>
              <Icon name="arrow-forward" size={16} color={colors.primary} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {grid ? <View style={styles.grid}>{children}</View> : children}
    </View>
  );
}

export interface Segment {
  key: string;
  label: string;
  value: number;
  tone: ToneName;
}

/**
 * Parts of a whole as one rounded bar (2 px gaps between parts) with a legend that
 * always repeats the label and number, so the colour is never the only cue.
 */
export function SegmentBar({
  segments,
  height = 14,
  legend = true,
  label,
}: {
  segments: Segment[];
  height?: number;
  legend?: boolean;
  label: string;
}) {
  const number = useNumber();
  const grow = useGrow(900);
  const total = segments.reduce((sum, segment) => sum + segment.value, 0);
  const visible = segments.filter((segment) => segment.value > 0);
  return (
    <View style={{ gap: spacing.sm }}>
      <View
        accessible
        accessibilityLabel={`${label}: ${segments
          .map((segment) => `${segment.label} ${number(segment.value)}`)
          .join(', ')}`}
        style={[styles.bar, { height, borderRadius: height / 2 }]}
      >
        {total === 0 ? (
          <View style={{ flex: 1, backgroundColor: colors.surfaceSubtle }} />
        ) : (
          <Animated.View
            style={[
              styles.barFill,
              { width: grow.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) },
            ]}
          >
            {visible.map((segment) => (
              <View
                key={segment.key}
                style={{
                  flexGrow: segment.value,
                  flexBasis: 0,
                  minWidth: 4,
                  backgroundColor: tones[segment.tone].fg,
                }}
              />
            ))}
          </Animated.View>
        )}
      </View>
      {legend ? (
        <View style={styles.legend} importantForAccessibility="no-hide-descendants">
          {segments.map((segment) => (
            <View key={segment.key} style={styles.legendItem}>
              <View style={[styles.legendDot, { backgroundColor: tones[segment.tone].fg }]} />
              <Text style={styles.legendText}>
                {segment.label} <Text style={styles.legendValue}>{number(segment.value)}</Text>
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * Small column chart of one series (e.g. faults per day). Every column carries its value
 * on top and its day underneath; the largest column is highlighted.
 */
export function MiniColumns({
  points,
  label,
  tone = 'warning',
}: {
  points: { key: string; label: string; value: number }[];
  label: string;
  tone?: ToneName;
}) {
  const number = useNumber();
  const grow = useGrow(800);
  const max = Math.max(1, ...points.map((point) => point.value));
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${points
        .map((point) => `${point.label} ${number(point.value)}`)
        .join(', ')}`}
      style={styles.columns}
    >
      {points.map((point) => {
        const share = point.value / max;
        return (
          <View key={point.key} style={styles.column}>
            <Text style={styles.columnValue}>{number(point.value)}</Text>
            <View style={styles.columnTrack}>
              <Animated.View
                style={[
                  styles.columnFill,
                  {
                    height: `${Math.max(point.value > 0 ? 8 : 0, share * 100)}%`,
                    backgroundColor: tones[tone].fg,
                    opacity: point.value === max && point.value > 0 ? 1 : 0.55,
                    transformOrigin: 'bottom',
                    transform: [{ scaleY: grow }],
                  },
                ]}
              />
            </View>
            <Text style={styles.columnLabel} numberOfLines={1}>
              {point.label}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/** Big number on a coloured tile, e.g. "Not assigned 4"; pressable to open the list. */
export function ActionTile({
  icon,
  tone,
  label,
  value,
  onPress,
  style,
}: {
  icon: IconName;
  tone: ToneName;
  label: string;
  value: string;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <PressScale
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={`${label}: ${value}`}
      disabled={!onPress}
      onPress={onPress}
      outerStyle={[styles.tileOuter, style]}
      style={[styles.tile, { borderTopColor: tones[tone].fg }]}
      pressedStyle={{ backgroundColor: tones[tone].bg }}
    >
      <View style={styles.tileTop}>
        <IconCircle name={icon} tone={tone} size={36} />
        <Text style={[styles.tileValue, { color: tones[tone].fg }]}>{value}</Text>
      </View>
      <View style={styles.tileBottom}>
        <Text style={styles.tileLabel} numberOfLines={2}>
          {label}
        </Text>
        {onPress ? <Icon name="chevron-forward" size={16} color={colors.muted} /> : null}
      </View>
    </PressScale>
  );
}

/** Label and value side by side, for figures inside a panel. */
export function Figure({
  label,
  value,
  hint,
  style,
}: {
  label: string;
  value: string;
  hint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.figure, style]} accessible>
      <Text style={styles.figureLabel} numberOfLines={2}>
        {label}
      </Text>
      <Text style={styles.figureValue}>{value}</Text>
      {hint ? <Text style={styles.figureHint}>{hint}</Text> : null}
    </View>
  );
}

/** Round icon with a caption under it, for rows of shortcuts. */
export function Shortcut({
  icon,
  tone,
  label,
  onPress,
}: {
  icon: IconName;
  tone: ToneName;
  label: string;
  onPress: () => void;
}) {
  return (
    <PressScale
      accessibilityRole="button"
      onPress={onPress}
      scaleTo={0.9}
      outerStyle={{ flex: 1 }}
      style={styles.shortcut}
    >
      <IconCircle name={icon} tone={tone} size={52} />
      <Text style={styles.shortcutLabel} numberOfLines={2}>
        {label}
      </Text>
    </PressScale>
  );
}

/** One option in a big choice list (radio card). */
export function ChoiceCard({
  icon,
  title,
  hint,
  selected,
  onPress,
  tone = 'info',
}: {
  icon: IconName;
  title: string;
  hint?: string;
  selected: boolean;
  onPress: () => void;
  tone?: ToneName;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.choice, selected && styles.choiceSelected]}
    >
      <IconCircle name={icon} tone={tone} size={40} solid={selected} />
      <View style={{ flex: 1 }}>
        <Text style={[styles.choiceTitle, selected && { color: colors.primary }]}>{title}</Text>
        {hint ? <Text style={styles.choiceHint}>{hint}</Text> : null}
      </View>
      <Icon
        name={selected ? 'radio-button-on' : 'radio-button-off'}
        size={22}
        color={selected ? colors.primary : colors.muted}
      />
    </Pressable>
  );
}

/** Wrapping row of small pill choices (brightness, duration, period). */
export function PillGroup<T extends string | number>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  label: string;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.pills}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={String(option.value)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={[styles.pill, selected && styles.pillSelected]}
          >
            <Text style={[styles.pillText, selected && { color: colors.onPrimary }]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
    ...shadow,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: spacing.md, columnGap: spacing.lg },
  panelHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  panelTitle: { flex: 1, fontSize: 17, fontWeight: '800', color: colors.foreground },
  panelAction: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  panelActionText: { fontSize: 14, fontWeight: '700', color: colors.primary },
  bar: {
    flexDirection: 'row',
    overflow: 'hidden',
    gap: 2,
    backgroundColor: colors.surfaceSubtle,
  },
  barFill: { flexDirection: 'row', gap: 2, height: '100%', backgroundColor: colors.surface },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: 4 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 10, height: 10, borderRadius: 5 },
  legendText: { fontSize: 13, color: colors.muted },
  legendValue: { fontWeight: '800', color: colors.foreground },
  columns: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, height: 132 },
  column: { flex: 1, alignItems: 'center', gap: 4, height: '100%' },
  columnValue: { fontSize: 12, fontWeight: '700', color: colors.foreground },
  columnTrack: {
    flex: 1,
    width: '100%',
    justifyContent: 'flex-end',
    borderRadius: 4,
    backgroundColor: colors.surfaceSubtle,
    overflow: 'hidden',
  },
  columnFill: { width: '100%', borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  columnLabel: { fontSize: 12, color: colors.muted },
  tileOuter: { flexBasis: '47%', flexGrow: 1 },
  tile: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderTopWidth: 4,
    borderColor: colors.border,
    padding: spacing.md,
    gap: 2,
    ...shadow,
  },
  tileTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tileBottom: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.sm },
  tileValue: { fontSize: 28, fontWeight: '900' },
  tileLabel: { flex: 1, fontSize: 14, fontWeight: '700', color: colors.foreground },
  figure: { flexBasis: '47%', flexGrow: 1, gap: 2 },
  figureLabel: { fontSize: 13, color: colors.muted },
  figureValue: { fontSize: 22, fontWeight: '900', color: colors.foreground },
  figureHint: { fontSize: 13, color: colors.muted },
  shortcut: { flex: 1, alignItems: 'center', gap: spacing.xs, minHeight: 84 },
  shortcutLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.foreground,
    textAlign: 'center',
  },
  choice: {
    minHeight: MIN_TOUCH + 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  choiceSelected: {
    borderWidth: 2,
    borderColor: colors.primary,
    backgroundColor: colors.primarySubtle,
  },
  choiceTitle: { fontSize: 16, fontWeight: '800', color: colors.foreground },
  choiceHint: { fontSize: 13, color: colors.muted },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  pill: {
    minHeight: 44,
    minWidth: 56,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pillSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillText: { fontSize: 15, fontWeight: '700', color: colors.foreground },
});
