import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { useServices } from '../providers';
import { Button } from '../ui/Button';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { makeStyles, space, text } from '../ui/theme';
import { EmergencyConfirm } from './EmergencyConfirm';
import type { SafetyStatus } from './schemas';
import { patchStatus } from './status';

/** "Are you OK?", over everything, when the server saw no movement off a stop. */
export function LongStopPrompt({
  status,
  deliveryId,
}: {
  readonly status: SafetyStatus;
  readonly deliveryId: string | null;
}) {
  const styles = useStyles();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [helping, setHelping] = useState(false);
  // A check answered here stays closed even if a status read before the answer still has it.
  const [answered, setAnswered] = useState<string | null>(null);
  const check = status.pendingCheck;

  const close = (id: string) => {
    setAnswered(id);
    setHelping(false);
    void patchStatus(queryClient, (current) => ({ ...current, pendingCheck: null }));
  };
  const ok = useMutation({
    mutationFn: (id: string) => api.answerCheck(id),
    onSuccess: (_, id) => close(id),
  });

  if (!check || check.id === answered) return null;
  return (
    <Modal visible animationType="fade" onRequestClose={() => setHelping(false)}>
      <SafeAreaView style={styles.safe} testID="safety-long-stop">
        <ScrollView contentContainerStyle={styles.content}>
          {helping ? (
            <EmergencyConfirm
              deliveryId={deliveryId}
              dialNumber={status.emergency.dialNumber}
              onClose={() => setHelping(false)}
            />
          ) : (
            <View style={styles.ask}>
              <Text accessibilityRole="header" style={styles.title}>
                {t('safety.longStop.title')}
              </Text>
              <Text style={styles.body}>{t('safety.longStop.body')}</Text>
              {ok.error && <Notice tone="danger" text={errorMessage(ok.error)} />}
              <Button
                label={t('safety.imOk')}
                busy={ok.isPending}
                testID="safety-long-stop-ok"
                onPress={() => ok.mutate(check.id)}
              />
              <Button
                label={t('safety.longStop.help')}
                variant="danger"
                testID="safety-long-stop-help"
                onPress={() => setHelping(true)}
              />
            </View>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.background },
    content: { flexGrow: 1, justifyContent: 'center', padding: space.lg },
    ask: { gap: space.md },
    title: { fontSize: text.display, fontWeight: '800', color: c.text },
    body: { fontSize: text.label, color: c.muted, lineHeight: 24, marginBottom: space.md },
  }),
);
