import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { DemoRibbon } from '../ui/DemoRibbon';
import { Notice } from '../ui/Notice';
import { TextField } from '../ui/TextField';
import { makeStyles, radius, space, text, useTheme } from '../ui/theme';
import {
  CHAT_CHANNELS,
  REPORT_REASON_MAX,
  type ChatChannel,
  type ChatMessage,
  type Conversation,
  type OutgoingMessage,
} from './chat-schemas';
import { activeChannel, chatErrorMessage, chatKey, textMessage, withSent } from './chat-state';
import { MessageBubble } from './MessageBubble';
import { useConversation } from './use-conversation';

/** A delivery's two chats, with the recipient and with dispatch. */
export function ChatScreen({
  deliveryId,
  onBack,
}: {
  readonly deliveryId: string;
  readonly onBack: () => void;
}) {
  const { api } = useServices();
  const locale = useSettings()?.locale ?? 'en';
  const queryClient = useQueryClient();
  const styles = useStyles();
  const palette = useTheme();
  const query = useConversation(deliveryId, { poll: true });
  const [picked, setPicked] = useState<ChatChannel | null>(null);
  // One draft per tab, so text meant for dispatch is never sent to the recipient.
  const [drafts, setDrafts] = useState<Record<ChatChannel, string>>({
    recipient: '',
    dispatch: '',
  });
  const [reporting, setReporting] = useState<ChatMessage | null>(null);
  const [reason, setReason] = useState('');
  const list = useRef<ScrollViewInstance>(null);

  const send = useMutation({
    mutationFn: (message: OutgoingMessage) => api.sendChatMessage(deliveryId, message, locale),
    onSuccess: (sent, message) => {
      queryClient.setQueryData<Conversation>(chatKey(deliveryId), (old) =>
        old ? withSent(old, sent) : old,
      );
      // A quick reply leaves what the courier was typing.
      if ('body' in message) setDrafts((old) => ({ ...old, [message.channel]: '' }));
    },
    // A refusal such as a chat closed meanwhile shows in the conversation read again.
    onError: () => void queryClient.invalidateQueries({ queryKey: chatKey(deliveryId) }),
  });
  const report = useMutation({
    mutationFn: (input: { id: string; reason: string }) =>
      api.reportMessage(input.id, input.reason),
    onSuccess: () => setReporting(null),
  });

  const data = query.data;
  const channel = data ? activeChannel(data, picked) : null;
  const messages = data && channel ? data[channel].messages : [];
  const draft = channel ? drafts[channel] : '';
  const outgoing = data && channel ? textMessage(channel, draft, data.maxLength) : null;
  const startReport = (message: ChatMessage) => {
    report.reset();
    setReason('');
    setReporting(message);
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']} testID="chat-screen">
      <DemoRibbon />
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <View style={styles.head}>
          <View style={styles.titleRow}>
            <Text accessibilityRole="header" style={styles.title}>
              {t('chat.title')}
            </Text>
            <Button
              label={t('common.back')}
              variant="secondary"
              size="small"
              testID="chat-back"
              onPress={onBack}
            />
          </View>
          {data && (
            <View accessibilityRole="tablist" style={styles.tabs}>
              {CHAT_CHANNELS.map((name) => {
                const enabled = data[name].enabled;
                const selected = channel === name;
                return (
                  <Pressable
                    key={name}
                    testID={`chat-tab-${name}`}
                    accessibilityRole="tab"
                    accessibilityLabel={t(`chat.tabs.${name}`)}
                    accessibilityState={{ selected, disabled: !enabled }}
                    disabled={!enabled}
                    onPress={() => {
                      setPicked(name);
                      setReporting(null);
                      send.reset();
                      report.reset();
                    }}
                    style={[styles.tab, selected && styles.selected, !enabled && styles.disabled]}
                  >
                    <Text style={[styles.tabText, selected && styles.selectedText]}>
                      {t(`chat.tabs.${name}`)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        <ScrollView
          ref={list}
          style={styles.fill}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => list.current?.scrollToEnd({ animated: false })}
        >
          {query.error && <Notice tone="danger" text={chatErrorMessage(query.error)} />}
          {query.error && (
            <Button
              label={t('common.retry')}
              variant="secondary"
              size="small"
              onPress={() => void query.refetch()}
            />
          )}
          {!data && !query.error && <Text style={styles.muted}>{t('common.loading')}</Text>}
          {data && !channel && <Text style={styles.muted}>{t('chat.off')}</Text>}
          {channel && messages.length === 0 && (
            <Text style={styles.muted}>{t(`chat.empty.${channel}`)}</Text>
          )}
          {messages.map((message) => (
            <MessageBubble
              key={message.id}
              message={message}
              locale={locale}
              onReport={() => startReport(message)}
            />
          ))}
        </ScrollView>

        {data && channel && (
          <View style={styles.composer}>
            {report.isSuccess && !reporting && <Notice tone="success" text={t('chat.reported')} />}
            {reporting ? (
              <>
                <Text numberOfLines={2} style={styles.muted}>
                  {reporting.body}
                </Text>
                <TextField
                  label={t('chat.reportReason')}
                  value={reason}
                  onChangeText={setReason}
                  maxLength={REPORT_REASON_MAX}
                  testID="chat-report-reason"
                />
                {report.error && <Notice tone="danger" text={chatErrorMessage(report.error)} />}
                <View style={styles.row}>
                  <Button
                    label={t('common.cancel')}
                    variant="secondary"
                    size="small"
                    grow
                    onPress={() => setReporting(null)}
                  />
                  <Button
                    label={t('chat.sendReport')}
                    size="small"
                    grow
                    busy={report.isPending}
                    disabled={!reason.trim()}
                    testID="chat-report-send"
                    onPress={() => report.mutate({ id: reporting.id, reason: reason.trim() })}
                  />
                </View>
              </>
            ) : !data.open ? (
              <Notice text={t('chat.closed')} />
            ) : (
              <>
                {send.error && <Notice tone="danger" text={chatErrorMessage(send.error)} />}
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={styles.quick}
                >
                  {data.quickReplies.map((reply) => (
                    <Pressable
                      key={reply.index}
                      accessibilityRole="button"
                      accessibilityLabel={reply.text}
                      accessibilityState={{ disabled: send.isPending }}
                      disabled={send.isPending}
                      onPress={() => send.mutate({ channel, quickReply: reply.index })}
                      style={styles.reply}
                    >
                      <Text style={styles.replyText}>{reply.text}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
                <View style={styles.row}>
                  <TextInput
                    testID="chat-input"
                    accessibilityLabel={t(`chat.input.${channel}`)}
                    placeholder={t(`chat.input.${channel}`)}
                    placeholderTextColor={palette.muted}
                    selectionColor={palette.primary}
                    keyboardAppearance={palette.scheme}
                    multiline
                    maxLength={data.maxLength}
                    value={draft}
                    onChangeText={(value) => setDrafts((old) => ({ ...old, [channel]: value }))}
                    style={styles.input}
                  />
                  <Button
                    label={t('chat.send')}
                    size="small"
                    busy={send.isPending}
                    disabled={!outgoing}
                    testID="chat-send"
                    onPress={() => outgoing && send.mutate(outgoing)}
                  />
                </View>
              </>
            )}
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.background },
    fill: { flex: 1 },
    head: { paddingHorizontal: space.md, paddingTop: space.sm, gap: space.sm },
    titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    title: {
      flex: 1,
      fontSize: text.heading,
      fontWeight: '800',
      color: c.text,
      letterSpacing: -0.4,
    },
    tabs: { flexDirection: 'row', backgroundColor: c.raised, borderRadius: radius.md, padding: 4 },
    tab: {
      flex: 1,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.sm,
    },
    selected: { backgroundColor: c.surface },
    disabled: { opacity: 0.4 },
    tabText: { fontSize: text.body, fontWeight: '700', color: c.muted },
    selectedText: { color: c.text },
    list: { padding: space.md, gap: space.md },
    muted: { fontSize: text.small, color: c.muted },
    composer: {
      padding: space.md,
      paddingTop: space.sm,
      gap: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
    quick: { gap: space.sm },
    reply: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: space.md,
      borderRadius: radius.pill,
      borderWidth: 1.5,
      borderColor: c.border,
    },
    replyText: { fontSize: text.body, fontWeight: '600', color: c.text },
    row: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
    input: {
      flex: 1,
      minHeight: 44,
      maxHeight: 120,
      borderWidth: 1.5,
      borderColor: c.border,
      backgroundColor: c.surface,
      borderRadius: radius.md,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      fontSize: text.label,
      color: c.text,
    },
  }),
);
