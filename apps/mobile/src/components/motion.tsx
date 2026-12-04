/**
 * Small motion kit built on React Native's own Animated API (no extra dependencies):
 * cards that rise into place, a pulsing "live" dot, numbers that count up and a press
 * that gives way under the finger. Everything is skipped when the phone asks for
 * reduced motion, and nothing here carries meaning that the text does not.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  View,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

/** The native driver is not available on the web build. */
export const NATIVE_DRIVER = Platform.OS !== 'web';

/** True when the user asked the system for less motion. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (alive) setReduced(value);
      })
      .catch(() => undefined);
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);
  return reduced;
}

/** Fades and lifts its children into place; `index` staggers siblings. */
export function Reveal({
  index = 0,
  children,
  style,
}: {
  index?: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration: 420,
      delay: Math.min(index, 10) * 60,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: NATIVE_DRIVER,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, index, reduced]);
  return (
    <Animated.View
      style={[
        style,
        {
          opacity: progress,
          transform: [
            { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) },
          ],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/** A status dot with a soft ring that keeps spreading out while `active`. */
export function PulseDot({
  color,
  size = 9,
  active = true,
}: {
  color: string;
  size?: number;
  active?: boolean;
}) {
  const reduced = useReducedMotion();
  const ring = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!active || reduced) {
      ring.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(ring, {
        toValue: 1,
        duration: 1600,
        easing: Easing.out(Easing.quad),
        useNativeDriver: NATIVE_DRIVER,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [ring, active, reduced]);
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {active && !reduced ? (
        <Animated.View
          style={{
            position: 'absolute',
            width: size,
            height: size,
            borderRadius: size / 2,
            backgroundColor: color,
            opacity: ring.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }),
            transform: [{ scale: ring.interpolate({ inputRange: [0, 1], outputRange: [1, 2.8] }) }],
          }}
        />
      ) : null}
      <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </View>
  );
}

/** A number that runs up to its new value; null stays null. */
export function useCountUp(target: number | null, duration = 900): number | null {
  const reduced = useReducedMotion();
  const current = useRef(0);
  const [shown, setShown] = useState<number | null>(target === null ? null : 0);
  useEffect(() => {
    if (target === null) {
      setShown(null);
      return;
    }
    if (reduced) {
      current.current = target;
      setShown(target);
      return;
    }
    const value = new Animated.Value(current.current);
    const listener = value.addListener(({ value: next }) => {
      current.current = next;
      setShown(next);
    });
    const animation = Animated.timing(value, {
      toValue: target,
      duration,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start();
    return () => {
      animation.stop();
      value.removeListener(listener);
    };
  }, [target, duration, reduced]);
  return shown;
}

/** One value that goes 0 → 1 once on mount, for growing bars and charts. */
export function useGrow(duration = 700, delay = 120): Animated.Value {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration,
      delay,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: false,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, duration, delay, reduced]);
  return progress;
}

type PressScaleProps = Omit<PressableProps, 'style' | 'children'> & {
  children: ReactNode;
  /** Look of the pressable surface. */
  style?: StyleProp<ViewStyle>;
  /** Layout of the outer box (flex basis, width) when it sits in a grid. */
  outerStyle?: StyleProp<ViewStyle>;
  /** Extra look while pressed. */
  pressedStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
};

/** A Pressable that sinks a little under the finger and springs back. */
export function PressScale({
  children,
  style,
  outerStyle,
  pressedStyle,
  scaleTo = 0.95,
  onPressIn,
  onPressOut,
  ...rest
}: PressScaleProps) {
  const reduced = useReducedMotion();
  const scale = useRef(new Animated.Value(1)).current;
  const springTo = (toValue: number) =>
    Animated.spring(scale, {
      toValue,
      speed: 40,
      bounciness: toValue === 1 ? 8 : 0,
      useNativeDriver: NATIVE_DRIVER,
    }).start();
  return (
    <Animated.View style={[outerStyle, { transform: [{ scale }] }]}>
      <Pressable
        {...rest}
        onPressIn={(event: GestureResponderEvent) => {
          if (!reduced) springTo(scaleTo);
          onPressIn?.(event);
        }}
        onPressOut={(event: GestureResponderEvent) => {
          if (!reduced) springTo(1);
          onPressOut?.(event);
        }}
        style={({ pressed }) => [{ flexGrow: 1 }, style, pressed && pressedStyle]}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}

/** A value that breathes between 0 and 1 forever (for glows), or stays at 1. */
export function useBreath(active: boolean, duration = 2400): Animated.Value {
  const reduced = useReducedMotion();
  const breath = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!active || reduced) {
      breath.setValue(1);
      return;
    }
    const half = {
      duration: duration / 2,
      easing: Easing.inOut(Easing.sin),
      useNativeDriver: NATIVE_DRIVER,
    };
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breath, { ...half, toValue: 0 }),
        Animated.timing(breath, { ...half, toValue: 1 }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [breath, active, duration, reduced]);
  return breath;
}
