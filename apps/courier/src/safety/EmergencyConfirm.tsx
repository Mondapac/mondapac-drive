import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { SlideToConfirm } from '../ui/SlideToConfirm';
import { makeStyles, space, text } from '../ui/theme';
import { dial } from './dial';
import { useEmergencyStore } from './emergency-store';
import { currentPosition } from './position';

/** The call starts after the server answers, or after this long without an answer. */
export const DIAL_WAIT_MS = 2_000;

interface Props {
  readonly deliveryId: string | null;
  /** From the safety status; null when it has not loaded. */
  readonly dialNumber: string | null;
  readonly onClose: () => void;
}

/** "Slide for emergency": shares the position with operations, then calls. */
export function EmergencyConfirm({ deliveryId, dialNumber, onClose }: Props) {
  const styles = useStyles();
  const queryClient = useQueryClient();
  const { raise } = useEmergencyStore();
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    const position = await currentPosition();
    const sent = raise({ ...position, deliveryId }, queryClient);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      sent,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, DIAL_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    if (dialNumber) dial(dialNumber);
    onClose();
  };

  return (
    <View style={styles.box}>
      <Text accessibilityRole="header" style={styles.title}>
        {t('safety.emergency.confirmTitle')}
      </Text>
      <Text style={styles.body}>
        {dialNumber
          ? t('safety.emergency.confirmBody', { number: dialNumber })
          : t('safety.emergency.confirmBodyNoNumber')}
      </Text>
      <SlideToConfirm
        label={t('safety.emergency.slide')}
        busy={busy}
        testID="safety-emergency-slide"
        onConfirm={() => void start()}
      />
      <Button label={t('common.cancel')} variant="secondary" size="small" onPress={onClose} />
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    box: { gap: space.md },
    title: { fontSize: text.title, fontWeight: '800', color: c.text },
    body: { fontSize: text.body, color: c.text, lineHeight: 22 },
  }),
);
