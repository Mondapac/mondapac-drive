import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { secondsLeft } from '../domain/countdown';
import { t } from '../i18n';
import type { Clock } from '../platform/clock/clock';
import { Button } from '../ui/Button';
import { makeStyles, radius, space, text } from '../ui/theme';

interface Props {
  readonly undoUntil: string;
  readonly clock: Clock;
  readonly busy: boolean;
  readonly onUndo: () => void;
}

/** "Arrived automatically", with the time left to take it back; gone once that time is up. */
export function ArrivalBanner({ undoUntil, clock, busy, onUndo }: Props) {
  const styles = useStyles();
  const [, setTick] = useState(0);
  const left = secondsLeft(undoUntil, clock.now());
  const open = left > 0;
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), 1000);
    return () => clearInterval(timer);
  }, [open]);
  if (!open) return null;
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <View style={styles.banner} testID="place-arrival">
      <View accessibilityRole="alert" style={styles.words}>
        <Text style={styles.title}>{t('places.arrival.title')}</Text>
        <Text style={styles.time}>{t('places.arrival.timeLeft', { time })}</Text>
      </View>
      <Button
        label={t('places.arrival.undo')}
        variant="secondary"
        size="small"
        busy={busy}
        testID="place-arrival-undo"
        onPress={onUndo}
      />
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      backgroundColor: c.successSurface,
      borderRadius: radius.lg,
      padding: space.md,
    },
    words: { flex: 1, gap: 2 },
    title: { color: c.success, fontSize: text.label, fontWeight: '800' },
    time: { color: c.text, fontSize: text.small, fontVariant: ['tabular-nums'] },
  }),
);
