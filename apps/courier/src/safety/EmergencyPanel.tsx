import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { useServices } from '../providers';
import { Button } from '../ui/Button';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { makeStyles, radius, space, text } from '../ui/theme';
import { dial } from './dial';
import { EmergencyConfirm } from './EmergencyConfirm';
import { useEmergencyStore } from './emergency-store';
import type { SafetyStatus } from './schemas';
import { Sheet } from './Sheet';
import { patchStatus } from './status';

interface Props {
  readonly status: SafetyStatus | undefined;
  readonly deliveryId: string | null;
  /** Offline with nothing open, the button is not offered (the banners still are). */
  readonly offerButton: boolean;
  /** The other action of the row, next to the emergency button. */
  readonly beside?: ReactNode;
}

/** The emergency button and, once pressed, the banner that stays until it is over. */
export function EmergencyPanel({ status, deliveryId, offerButton, beside }: Props) {
  const styles = useStyles();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const { state, cancel } = useEmergencyStore();
  const [confirming, setConfirming] = useState(false);
  const open = status?.openEmergency ?? null;
  const dialNumber = status?.emergency.dialNumber ?? null;
  const unsafe = state !== 'idle' || (open !== null && open.courierSafeAt === null);
  // Without a status (no signal since the app started) the button stays: the server decides.
  const enabled = status ? status.emergency.enabled : true;

  const safe = useMutation({
    mutationFn: (id: string) => api.markSafe(id),
    onSuccess: (updated) =>
      patchStatus(queryClient, (current) => ({ ...current, openEmergency: updated })),
  });

  const imSafe = () => {
    cancel();
    if (open) safe.mutate(open.id);
  };

  return (
    <View style={styles.wrap}>
      {unsafe ? (
        <View style={styles.banner} accessibilityRole="alert" testID="safety-banner">
          <Text style={styles.bannerTitle}>
            {state === 'unsent'
              ? t('safety.emergency.unsent')
              : state === 'refused'
                ? t('safety.emergency.refused')
                : t('safety.emergency.sharing')}
          </Text>
          {!dialNumber && <Text style={styles.bannerText}>{t('safety.emergency.callLocal')}</Text>}
          <View style={styles.row}>
            {dialNumber && (
              <Button
                label={t('safety.emergency.call', { number: dialNumber })}
                variant="secondary"
                size="small"
                grow
                onPress={() => dial(dialNumber)}
              />
            )}
            <Button
              label={t('safety.emergency.imSafe')}
              variant="secondary"
              size="small"
              grow
              busy={safe.isPending}
              testID="safety-im-safe"
              onPress={imSafe}
            />
          </View>
        </View>
      ) : (
        open && <Notice tone="info" text={t('safety.emergency.markedSafe')} />
      )}
      {safe.error && <Notice tone="danger" text={errorMessage(safe.error)} />}
      <View style={styles.row}>
        {offerButton && enabled && !unsafe && (
          <Button
            label={t('safety.emergency.button')}
            variant="danger"
            size="small"
            grow
            testID="safety-emergency"
            onPress={() => setConfirming(true)}
          />
        )}
        {beside}
      </View>
      {confirming && (
        <Sheet onClose={() => setConfirming(false)}>
          <EmergencyConfirm
            deliveryId={deliveryId}
            dialNumber={dialNumber}
            onClose={() => setConfirming(false)}
          />
        </Sheet>
      )}
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    wrap: { gap: space.sm },
    row: { flexDirection: 'row', gap: space.sm },
    // The one loud thing on the screen: a solid block in the danger colour.
    banner: {
      backgroundColor: c.dangerSurface,
      borderWidth: 2,
      borderColor: c.danger,
      borderRadius: radius.lg,
      padding: space.md,
      gap: space.sm,
    },
    bannerTitle: { fontSize: text.title, fontWeight: '800', color: c.danger },
    bannerText: { fontSize: text.body, color: c.text },
  }),
);
