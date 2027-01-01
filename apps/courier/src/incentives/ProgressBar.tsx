import { StyleSheet, View } from 'react-native';
import { makeStyles, radius } from '../ui/theme';

/** How far along a goal is; the words beside it say the same for those who cannot see it. */
export function ProgressBar({
  value,
  max,
  label,
  onHero,
  testID,
}: {
  readonly value: number;
  readonly max: number;
  readonly label: string;
  /** On the dark hero panel rather than a card. */
  readonly onHero?: boolean;
  readonly testID?: string;
}) {
  const styles = useStyles();
  const now = Math.min(value, max);
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max, now }}
      testID={testID}
      style={[styles.track, onHero && styles.trackHero]}
    >
      <View
        style={[
          styles.fill,
          onHero && styles.fillHero,
          { width: `${max > 0 ? (now / max) * 100 : 100}%` },
        ]}
      />
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    track: {
      height: 8,
      borderRadius: radius.pill,
      overflow: 'hidden',
      backgroundColor: c.raised,
    },
    trackHero: { backgroundColor: c.scheme === 'dark' ? c.raised : '#FFFFFF40' },
    fill: { height: '100%', borderRadius: radius.pill, backgroundColor: c.primary },
    fillHero: { backgroundColor: c.scheme === 'dark' ? c.primary : c.heroText },
  }),
);
