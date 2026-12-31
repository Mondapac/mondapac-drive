import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps } from 'react';
import { useTheme } from './theme';

export type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

interface Props {
  readonly name: IconName;
  readonly size?: number;
  /** A palette colour; the text colour by default. */
  readonly color?: string;
}

/**
 * One icon set for the whole app (Material Community Icons, bundled with Expo). Icons are
 * decoration: the control around them carries the words for a screen reader.
 */
export function Icon({ name, size = 22, color }: Props) {
  const palette = useTheme();
  return (
    <MaterialCommunityIcons
      name={name}
      size={size}
      color={color ?? palette.text}
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
