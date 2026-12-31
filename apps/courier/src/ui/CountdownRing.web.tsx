import type { ReactNode } from 'react';
import { View } from 'react-native';
import { useTheme } from './theme';

interface Props {
  readonly progress: number;
  readonly size?: number;
  readonly stroke?: number;
  readonly color?: string;
  readonly children?: ReactNode;
  readonly testID?: string;
}

/**
 * The web preview's ring: react-native-svg's native components do not load in the web export,
 * so a CSS conic gradient draws the same ring.
 */
export function CountdownRing({ progress, size = 76, stroke = 6, color, children, testID }: Props) {
  const palette = useTheme();
  const shown = Math.max(0, Math.min(1, progress));
  const ring = color ?? palette.primary;
  return (
    <View
      testID={testID}
      style={
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: 'center',
          justifyContent: 'center',
          // Web-only style: react-native-web passes it through to CSS.
          backgroundImage: `conic-gradient(${ring} ${shown * 360}deg, ${palette.raised} 0deg)`,
        } as object
      }
    >
      <View
        style={{
          width: size - stroke * 2,
          height: size - stroke * 2,
          borderRadius: (size - stroke * 2) / 2,
          backgroundColor: palette.surface,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {children}
      </View>
    </View>
  );
}
