import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatTime } from '../domain/format';
import { t } from '../i18n';
import { makeStyles, radius, space, text } from '../ui/theme';
import type { ChatMessage } from './chat-schemas';

/**
 * One message as plain text: the courier's own on the trailing side. Holding another person's
 * message (or the screen reader's "Report" action) reports it.
 */
export function MessageBubble({
  message,
  locale,
  onReport,
}: {
  readonly message: ChatMessage;
  readonly locale: string;
  readonly onReport: () => void;
}) {
  const styles = useStyles();
  const mine = message.mine === true;
  const reportable = !mine && message.author !== 'system';
  const author = mine ? t('chat.authors.you') : t(`chat.authors.${message.author}`);
  const meta = [
    author,
    formatTime(message.createdAt, locale),
    ...(message.via === 'sms' ? [t('chat.sms')] : []),
    ...(message.filtered ? [t('chat.filtered')] : []),
  ];
  return (
    <View style={[styles.line, mine ? styles.mineLine : styles.theirsLine]}>
      <Pressable
        testID={`chat-message-${message.id}`}
        accessible
        accessibilityLabel={[...meta, message.body].join(', ')}
        accessibilityHint={reportable ? t('chat.reportHint') : undefined}
        accessibilityActions={reportable ? [{ name: 'report', label: t('chat.report') }] : []}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'report') onReport();
        }}
        onLongPress={reportable ? onReport : undefined}
        style={[styles.bubble, mine ? styles.mine : styles.theirs]}
      >
        <Text style={[styles.body, mine && styles.mineText]}>{message.body}</Text>
      </Pressable>
      <View style={styles.meta}>
        {meta.map((part, index) => (
          <Text key={index} style={styles.metaText}>
            {part}
          </Text>
        ))}
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    line: { maxWidth: '85%', gap: space.xs },
    mineLine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
    theirsLine: { alignSelf: 'flex-start', alignItems: 'flex-start' },
    bubble: {
      minHeight: 44,
      justifyContent: 'center',
      borderRadius: radius.lg,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
    },
    mine: { backgroundColor: c.primary, borderBottomEndRadius: space.xs },
    theirs: { backgroundColor: c.surface, borderBottomStartRadius: space.xs },
    body: { fontSize: text.label, lineHeight: 23, color: c.text },
    mineText: { color: c.primaryText },
    meta: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.sm },
    metaText: { fontSize: text.caption, color: c.muted },
  }),
);
