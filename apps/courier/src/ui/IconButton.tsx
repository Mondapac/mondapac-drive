import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon, type IconName } from './Icon';
import { elevation, makeStyles, radius, space, text, useTheme } from './theme';

interface Props {
  readonly icon: IconName;
  /** Read out, and shown under the icon when `caption` is set. */
  readonly label: string;
  readonly onPress: () => void;
  /** A word under the icon (the job's Navigate and Call row): the label, or a shorter text. */
  readonly caption?: boolean | string;
  readonly tone?: 'neutral' | 'primary' | 'danger';
  /** Floats over the map with a shadow. */
  readonly floating?: boolean;
  readonly badge?: boolean;
  readonly disabled?: boolean;
  readonly testID?: string;
}

/** A round icon control: floating map buttons, and the job's Navigate / Call row. */
export function IconButton({
  icon,
  label,
  onPress,
  caption,
  tone = 'neutral',
  floating,
  badge,
  disabled,
  testID,
}: Props) {
  const styles = useStyles();
  const palette = useTheme();
  const fill =
    tone === 'primary' ? palette.primary : tone === 'danger' ? palette.danger : palette.surface;
  const ink = tone === 'neutral' ? palette.text : palette.primaryText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
      hitSlop={6}
      style={({ pressed }) => [styles.wrap, pressed && styles.pressed, disabled && styles.inactive]}
    >
      <View
        style={[
          styles.circle,
          { backgroundColor: fill },
          tone === 'neutral' && !floating && styles.outlined,
          floating && styles.floating,
        ]}
      >
        <Icon name={icon} color={ink} size={24} />
        {badge ? (
          <View style={styles.badge} testID={testID ? `${testID}-badge` : undefined} />
        ) : null}
      </View>
      {caption ? (
        <Text style={styles.caption} numberOfLines={1} importantForAccessibility="no">
          {typeof caption === 'string' ? caption : label}
        </Text>
      ) : null}
    </Pressable>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    wrap: { alignItems: 'center', gap: space.xs, minWidth: 64 },
    circle: {
      width: 52,
      height: 52,
      borderRadius: radius.pill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    outlined: { backgroundColor: c.raised },
    floating: { ...elevation(c) },
    caption: { fontSize: text.caption, fontWeight: '700', color: c.text },
    badge: {
      position: 'absolute',
      top: 6,
      end: 6,
      width: 11,
      height: 11,
      borderRadius: 6,
      backgroundColor: c.danger,
      borderWidth: 2,
      borderColor: c.surface,
    },
    pressed: { opacity: 0.75, transform: [{ scale: 0.96 }] },
    inactive: { opacity: 0.4 },
  }),
);
