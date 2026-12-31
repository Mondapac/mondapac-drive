import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { useServices } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { makeStyles, text } from '../ui/theme';
import type { CheckIn, SafetyStatus } from './schemas';
import { patchStatus } from './status';

/** `12:05` left until the instant; `0:00` once it has passed. */
export function remaining(dueAt: string, now: number): string {
  const seconds = Math.max(Math.ceil((Date.parse(dueAt) - now) / 1000), 0);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/**
 * Starts the check-in timer at the drop-off when the delivery needs one. A failed start is tried
 * again whenever the status is read again (`readAt`).
 */
export function useCheckInStart(
  deliveryId: string,
  atDropoff: boolean,
  status: SafetyStatus | undefined,
  readAt: number,
): void {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const sending = useRef(false);
  const needed = atDropoff && status?.checkIn.required === true && status.checkIn.active === null;

  useEffect(() => {
    if (!needed || sending.current) return;
    sending.current = true;
    api
      .startCheckIn(deliveryId)
      .then((active) =>
        patchStatus(queryClient, (current) => ({
          ...current,
          checkIn: { ...current.checkIn, active },
        })),
      )
      .catch(() => undefined)
      .finally(() => {
        sending.current = false;
      });
  }, [needed, readAt, api, deliveryId, queryClient]);
}

export function CheckInCard({ checkIn }: { readonly checkIn: CheckIn }) {
  const styles = useStyles();
  const { api, clock } = useServices();
  const queryClient = useQueryClient();
  const [now, setNow] = useState(() => clock.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(clock.now()), 1000);
    return () => clearInterval(timer);
  }, [clock]);

  const ok = useMutation({
    mutationFn: () => api.checkInOk(checkIn.id),
    onSuccess: (active) => {
      setNow(clock.now());
      return patchStatus(queryClient, (current) => ({
        ...current,
        checkIn: { ...current.checkIn, active },
      }));
    },
  });
  const overdue = Date.parse(checkIn.dueAt) <= now;

  return (
    <Card label={t('safety.checkIn.title')}>
      <View testID="safety-check-in">
        <Text accessibilityRole="header" style={styles.title}>
          {t('safety.checkIn.title')}
        </Text>
        <Text style={styles.why}>
          {t(checkIn.reason === 'night' ? 'safety.checkIn.night' : 'safety.checkIn.flagged')}
        </Text>
        <Text style={[styles.time, overdue && styles.overdue]} testID="safety-check-in-time">
          {overdue
            ? t('safety.checkIn.overdue')
            : t('safety.checkIn.dueIn', { time: remaining(checkIn.dueAt, now) })}
        </Text>
      </View>
      {ok.error && <Notice tone="danger" text={errorMessage(ok.error)} />}
      <Button
        label={t('safety.imOk')}
        size="small"
        busy={ok.isPending}
        testID="safety-check-in-ok"
        onPress={() => ok.mutate()}
      />
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    title: { fontSize: text.label, fontWeight: '800', color: c.text },
    why: { fontSize: text.body, color: c.muted },
    time: {
      fontSize: text.heading,
      fontWeight: '800',
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    overdue: { color: c.danger },
  }),
);
