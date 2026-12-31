import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Icon, type IconName } from './Icon';
import { makeStyles, radius, space, text, useTheme } from './theme';

interface Props {
  readonly icon: IconName;
  readonly title: string;
  /** A second line: a status, the current choice. */
  readonly detail?: string;
  readonly onPress?: () => void;
  /** A switch on the end instead of a chevron. */
  readonly toggle?: { readonly value: boolean; readonly onChange: (value: boolean) => void };
  /** Something on the end: a chip, a count. */
  readonly trailing?: ReactNode;
  readonly tone?: 'neutral' | 'danger';
  readonly testID?: string;
}

/** One row of a settings-style list (Account, Preferences). */
export function ListRow({ icon, title, detail, onPress, toggle, trailing, tone, testID }: Props) {
  const styles = useStyles();
  const palette = useTheme();
  const danger = tone === 'danger';
  const body = (
    <>
      <View style={[styles.iconWrap, danger && styles.iconDanger]}>
        <Icon name={icon} size={20} color={danger ? palette.danger : palette.text} />
      </View>
      <View style={styles.texts}>
        <Text style={[styles.title, danger && styles.titleDanger]}>{title}</Text>
        {detail ? <Text style={styles.detail}>{detail}</Text> : null}
      </View>
      {trailing}
      {toggle ? (
        <Switch
          value={toggle.value}
          onValueChange={toggle.onChange}
          accessibilityLabel={title}
          testID={testID ? `${testID}-switch` : undefined}
          trackColor={{ true: palette.primary, false: palette.raised }}
          thumbColor={palette.surface}
        />
      ) : onPress ? (
        <Icon name="chevron-right" size={22} color={palette.muted} />
      ) : null}
    </>
  );
  if (!onPress || toggle) {
    return (
      <View style={styles.row} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${title}, ${detail}` : title}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {body}
    </Pressable>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      minHeight: 60,
      paddingVertical: space.sm,
      paddingHorizontal: space.md,
      backgroundColor: c.surface,
    },
    pressed: { backgroundColor: c.raised },
    iconWrap: {
      width: 36,
      height: 36,
      borderRadius: radius.sm,
      backgroundColor: c.raised,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconDanger: { backgroundColor: c.dangerSurface },
    texts: { flex: 1, gap: 2 },
    title: { fontSize: text.label, fontWeight: '700', color: c.text },
    titleDanger: { color: c.danger },
    detail: { fontSize: text.small, color: c.muted },
  }),
);

/** Rows grouped on one rounded card, with a heading above. */
export function ListGroup({
  title,
  children,
}: {
  readonly title?: string;
  readonly children: ReactNode;
}) {
  const styles = useGroupStyles();
  return (
    <View style={styles.wrap}>
      {title ? (
        <Text accessibilityRole="header" style={styles.heading}>
          {title}
        </Text>
      ) : null}
      <View style={styles.card}>{children}</View>
    </View>
  );
}

const useGroupStyles = makeStyles((c) =>
  StyleSheet.create({
    wrap: { gap: space.sm },
    heading: {
      fontSize: text.small,
      fontWeight: '800',
      color: c.muted,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
      marginStart: space.xs,
    },
    card: {
      borderRadius: radius.lg,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
      backgroundColor: c.surface,
    },
  }),
);
