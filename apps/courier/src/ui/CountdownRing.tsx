import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
import { useTheme } from './theme';

interface Props {
  /** 0 (empty) to 1 (full). */
  readonly progress: number;
  readonly size?: number;
  readonly stroke?: number;
  /** The ring's colour; the primary colour by default. */
  readonly color?: string;
  /** Shown in the middle: the seconds left, or the goal's amount. */
  readonly children?: ReactNode;
  readonly testID?: string;
}

/** A ring that empties as time runs out (an offer) or fills as a goal is reached. */
export function CountdownRing({ progress, size = 76, stroke = 6, color, children, testID }: Props) {
  const palette = useTheme();
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const shown = Math.max(0, Math.min(1, progress));
  return (
    <View style={{ width: size, height: size }} testID={testID}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={palette.raised}
          strokeWidth={stroke}
          fill="none"
        />
        <Circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color ?? palette.primary}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
          strokeDasharray={`${circumference} ${circumference}`}
          strokeDashoffset={circumference * (1 - shown)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      <View style={styles.center}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
