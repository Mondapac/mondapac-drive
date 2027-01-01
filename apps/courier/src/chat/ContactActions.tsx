import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { formatTime } from '../domain/format';
import { t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { space } from '../ui/theme';
import { chatErrorMessage, telUrl } from './chat-state';
import { useConversation } from './use-conversation';

/**
 * The job screen's Call and Message buttons. A call never uses a real number: it goes through
 * Drive's pool number, or dispatch contacts the recipient.
 */
export function ContactActions({
  deliveryId,
  recipientName,
  onOpenChat,
}: {
  readonly deliveryId: string;
  /** Null away from the drop-off, where the stop's contact is not the recipient. */
  readonly recipientName: string | null;
  /** Opens the delivery's chat; the route does the navigating, as for every screen. */
  readonly onOpenChat?: (deliveryId: string) => void;
}) {
  const { api } = useServices();
  const settings = useSettings();
  const calling = useConversation(deliveryId);
  const [dialFailed, setDialFailed] = useState(false);
  const call = useMutation({
    mutationFn: () => api.requestCall(deliveryId),
    onSuccess: (answer) => {
      if (answer.mode !== 'masked') return;
      setDialFailed(false);
      Linking.openURL(telUrl(answer.dial, answer.code)).catch(() => setDialFailed(true));
    },
  });
  const answer = call.data;
  const mayCall = calling.data ? calling.data.calling !== 'off' : calling.isError;

  return (
    <View style={styles.box}>
      <View style={styles.row}>
        {mayCall && (
          <Button
            label={
              recipientName
                ? t('job.callContact', { name: recipientName })
                : t('chat.callRecipient')
            }
            variant="secondary"
            size="small"
            grow
            busy={call.isPending}
            disabled={answer?.mode === 'relay'}
            testID="job-call"
            onPress={() => call.mutate()}
          />
        )}
        {onOpenChat && (
          <Button
            label={t('chat.message')}
            variant="secondary"
            size="small"
            grow
            testID="job-message"
            onPress={() => onOpenChat(deliveryId)}
          />
        )}
      </View>
      {answer?.mode === 'relay' && <Notice tone="warning" text={t('chat.relay')} />}
      {answer?.mode === 'masked' && (
        <Notice
          text={
            dialFailed
              ? t('chat.dialFailed', { dial: answer.dial, code: answer.code })
              : t('chat.masked', {
                  code: answer.code,
                  time: formatTime(answer.expiresAt, settings?.locale ?? 'en'),
                })
          }
        />
      )}
      {call.error && <Notice tone="danger" text={chatErrorMessage(call.error)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.sm },
  row: { flexDirection: 'row', gap: space.sm },
});
