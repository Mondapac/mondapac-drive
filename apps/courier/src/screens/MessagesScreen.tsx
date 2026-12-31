import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatDateTime } from '../domain/format';
import { t } from '../i18n';
import { useMessages } from '../messages/use-messages';
import { useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { makeStyles, space, text } from '../ui/theme';

/** What dispatch has written to the courier, newest first. Opening it marks them all as seen. */
export function MessagesScreen({ onBack }: { readonly onBack?: () => void }) {
  const settings = useSettings();
  const { messages, items, markSeen } = useMessages();
  const styles = useStyles();
  const newest = items[0]?.id;

  useEffect(() => {
    if (newest) markSeen(newest);
  }, [newest, markSeen]);

  return (
    <Screen
      title={t('messages.title')}
      testID="messages-screen"
      footer={
        <View style={styles.row}>
          <Button
            label={t('messages.refresh')}
            variant="secondary"
            size="small"
            grow
            busy={messages.isFetching}
            onPress={() => void messages.refetch()}
          />
          {onBack ? (
            <Button
              label={t('common.back')}
              variant="secondary"
              size="small"
              grow
              testID="messages-back"
              onPress={onBack}
            />
          ) : null}
        </View>
      }
    >
      {messages.error && <Notice tone="danger" text={errorMessage(messages.error)} />}
      {messages.data ? (
        items.length === 0 ? (
          <Text style={styles.muted}>{t('messages.none')}</Text>
        ) : (
          items.map((message) => (
            <Card key={message.id}>
              <Text style={styles.body}>{message.text}</Text>
              <Text style={styles.muted}>
                {t('messages.sentAt', {
                  when: formatDateTime(message.sentAt, settings?.locale ?? 'en'),
                })}
              </Text>
            </Card>
          ))
        )
      ) : !messages.error ? (
        <Text style={styles.muted}>{t('common.loading')}</Text>
      ) : null}
      {items.length > 0 && <Text style={styles.muted}>{t('messages.keptFor')}</Text>}
    </Screen>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: space.sm },
    body: { fontSize: text.label, color: c.text, lineHeight: 24 },
    muted: { fontSize: text.small, color: c.muted },
  }),
);
