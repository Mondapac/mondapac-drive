import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { Icon } from '../ui/Icon';
import { space, useTheme } from '../ui/theme';

const SCORES = [1, 2, 3, 4, 5] as const;

/**
 * Five stars in reading order (a right-to-left language mirrors them with the row). With
 * `onChange` each is a large button; without it the row only shows a given score.
 */
export function Stars({
  score,
  onChange,
  disabled,
  testID,
}: {
  readonly score: number;
  readonly onChange?: (score: number) => void;
  readonly disabled?: boolean;
  readonly testID: string;
}) {
  const palette = useTheme();
  const star = (value: number, size: number) => (
    <Icon
      name={value <= score ? 'star' : 'star-outline'}
      size={size}
      color={value <= score ? palette.warning : palette.muted}
    />
  );
  if (!onChange) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={t('feedback.rating.stars', { score })}
        style={styles.row}
        testID={testID}
      >
        {SCORES.map((value) => (
          <View key={value}>{star(value, 24)}</View>
        ))}
      </View>
    );
  }
  return (
    <View style={[styles.row, styles.spread]} testID={testID}>
      {SCORES.map((value) => (
        <Pressable
          key={value}
          accessibilityRole="button"
          accessibilityLabel={t('feedback.rating.stars', { score: value })}
          accessibilityState={{ selected: value === score, disabled: disabled === true }}
          disabled={disabled}
          onPress={() => onChange(value)}
          testID={`${testID}-${value}`}
          style={styles.target}
        >
          {star(value, 40)}
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: space.xs },
  spread: { justifyContent: 'space-between' },
  target: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
