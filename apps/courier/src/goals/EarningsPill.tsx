import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { Money } from '../api/schemas';
import { formatMoney } from '../domain/format';
import { t } from '../i18n';
import { CountdownRing } from '../ui/CountdownRing';
import { Icon } from '../ui/Icon';
import { elevation, makeStyles, radius, space, text, useTheme } from '../ui/theme';
import { goalProgress } from './goal';

interface Props {
  readonly today: Money;
  readonly deliveries: number;
  readonly goal: Money | null;
  readonly locale: string;
  readonly onPress: () => void;
}

/**
 * Today's takings floating at the top of the map (Uber's earnings pill), with a ring toward the
 * courier's daily goal when one is set. A tap opens the earnings tab.
 */
export function EarningsPill({ today, deliveries, goal, locale, onPress }: Props) {
  const styles = useStyles();
  const palette = useTheme();
  const progress = goalProgress(today, goal);
  const amount = formatMoney(today, locale);
  const label = progress
    ? t('goal.pillWithGoal', {
        amount,
        goal: formatMoney(goal!, locale),
        count: deliveries,
      })
    : t('goal.pill', { amount, count: deliveries });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID="home-earnings-pill"
      style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
    >
      {progress ? (
        <CountdownRing
          progress={progress.fraction}
          size={30}
          stroke={4}
          color={progress.reached ? palette.success : palette.primary}
          testID="home-goal-ring"
        >
          {progress.reached ? <Icon name="check" size={14} color={palette.success} /> : null}
        </CountdownRing>
      ) : (
        <Icon name="wallet-outline" size={20} />
      )}
      <View>
        <Text style={styles.amount}>{amount}</Text>
        {progress ? (
          <Text style={styles.sub}>
            {progress.reached
              ? t('goal.reached')
              : t('goal.of', { goal: formatMoney(goal!, locale) })}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    pill: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'center',
      gap: space.sm,
      paddingVertical: space.sm,
      paddingHorizontal: space.md,
      borderRadius: radius.pill,
      backgroundColor: c.surface,
      minHeight: 48,
      ...elevation(c),
    },
    pressed: { opacity: 0.85 },
    amount: {
      fontSize: text.title,
      fontWeight: '800',
      color: c.text,
      fontVariant: ['tabular-nums'],
      letterSpacing: -0.3,
    },
    sub: { fontSize: text.caption, color: c.muted, fontWeight: '600' },
  }),
);
