import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../api/client';
import { currentLocale, t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Icon, type IconName } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { TextField } from '../ui/TextField';
import { makeStyles, space, text, useTheme } from '../ui/theme';
import { HELP_TOPICS, MAX_QUESTION_LENGTH, type HelpArticle, type HelpTopic } from './schemas';

export const SEARCH_DELAY_MS = 300;

const TOPIC_ICONS: Readonly<Record<HelpTopic, IconName>> = {
  pay: 'cash',
  offers: 'bell-ring-outline',
  deliveries: 'package-variant-closed',
  'cold-chain': 'snowflake',
  proof: 'camera-outline',
  safety: 'shield-check-outline',
  account: 'account-outline',
  app: 'cellphone',
};

/** The typed question once the courier pauses; an emptied box counts at once. */
function useSettledQuestion(typed: string): string {
  const [settled, setSettled] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSettled(typed), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  return typed ? settled : '';
}

/**
 * Courier help (package 103): the Market's own help articles, browsed by topic or searched.
 * No model answers here, and the question is neither stored nor logged.
 */
export function HelpScreen({ onBack }: { readonly onBack?: () => void }) {
  const styles = useStyles();
  const { api } = useServices();
  const settings = useSettings();
  const [typed, setTyped] = useState('');
  const question = useSettledQuestion(typed.trim());
  const language = currentLocale().code;
  const help = useQuery({
    queryKey: ['courier-help', language, question],
    queryFn: () => api.courierHelp(language, question || undefined),
    // A question is dropped from memory as soon as the screen moves on from it.
    ...(question ? { gcTime: 0 } : {}),
    // Offline or refused: say so at once, with a button to try again.
    retry: false,
  });

  const unavailable = help.data?.enabled === false;
  const articles = help.data?.enabled ? help.data.articles : [];
  const empty = help.data?.enabled === true && articles.length === 0;
  const offline = help.error instanceof ApiError && help.error.code === 'network.unavailable';
  const tooLong =
    help.error instanceof ApiError && help.error.code === 'assistant.question-too-long';

  const callSupport = settings ? (
    <Button
      label={t('common.callSupport')}
      variant="secondary"
      testID="help-call-support"
      onPress={() => void Linking.openURL(`tel:${settings.supportPhone}`)}
    />
  ) : null;

  return (
    <Screen
      title={t('assistant.title')}
      testID="help-screen"
      footer={
        onBack ? (
          <Button
            label={t('common.back')}
            variant="secondary"
            size="small"
            testID="help-back"
            onPress={onBack}
          />
        ) : undefined
      }
    >
      {unavailable ? (
        <>
          <Notice text={t('assistant.unavailable')} />
          {callSupport}
        </>
      ) : (
        <>
          <View style={styles.search}>
            <TextField
              label={t('assistant.ask')}
              value={typed}
              onChangeText={setTyped}
              maxLength={MAX_QUESTION_LENGTH}
              testID="help-question"
            />
            <Text style={styles.source}>{t('assistant.source')}</Text>
          </View>

          {help.isPending && (
            <Notice text={t(question ? 'assistant.searching' : 'common.loading')} />
          )}
          {help.error ? (
            <>
              <Notice
                tone={offline ? 'warning' : 'danger'}
                text={
                  offline
                    ? t('assistant.offline')
                    : tooLong
                      ? t('assistant.tooLong')
                      : errorMessage(help.error)
                }
              />
              {tooLong ? null : (
                <Button
                  label={t('common.retry')}
                  size="small"
                  testID="help-retry"
                  onPress={() => void help.refetch()}
                />
              )}
              {callSupport}
            </>
          ) : null}
          {empty && (
            <>
              <Notice text={t(question ? 'assistant.noAnswer' : 'assistant.noArticles')} />
              {callSupport}
            </>
          )}

          {question
            ? articles.map((article) => <Article key={article.id} article={article} showTopic />)
            : HELP_TOPICS.map((topic) => {
                const inTopic = articles.filter((article) => article.topic === topic);
                if (inTopic.length === 0) return null;
                return (
                  <View key={topic} style={styles.topic}>
                    <View style={styles.topicHead}>
                      <TopicIcon topic={topic} />
                      <Text accessibilityRole="header" style={styles.topicTitle}>
                        {t(`assistant.topics.${topic}`)}
                      </Text>
                    </View>
                    {inTopic.map((article) => (
                      <Article key={article.id} article={article} />
                    ))}
                  </View>
                );
              })}
        </>
      )}
    </Screen>
  );
}

function TopicIcon({ topic }: { readonly topic: HelpTopic }) {
  const palette = useTheme();
  return <Icon name={TOPIC_ICONS[topic]} size={20} color={palette.primary} />;
}

/** One article: its title, opening to the text. A search result also names its topic. */
function Article({
  article,
  showTopic,
}: {
  readonly article: HelpArticle;
  readonly showTopic?: boolean;
}) {
  const styles = useStyles();
  const palette = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <Card>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={article.title}
        accessibilityState={{ expanded: open }}
        aria-expanded={open}
        testID={`help-article-${article.id}`}
        onPress={() => setOpen((was) => !was)}
        style={styles.head}
      >
        <View style={styles.headText}>
          <Text style={styles.title}>{article.title}</Text>
          {showTopic ? (
            <Text style={styles.source}>{t(`assistant.topics.${article.topic}`)}</Text>
          ) : null}
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={22} color={palette.muted} />
      </Pressable>
      {open ? <Text style={styles.body}>{article.body}</Text> : null}
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    search: { gap: space.sm },
    source: { fontSize: text.small, color: c.muted, lineHeight: 18 },
    topic: { gap: space.sm, marginTop: space.sm },
    topicHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    topicTitle: { fontSize: text.label, fontWeight: '800', color: c.text },
    head: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
    headText: { flex: 1, gap: 2 },
    title: { fontSize: text.label, fontWeight: '700', color: c.text, lineHeight: 22 },
    body: { fontSize: text.body, color: c.text, lineHeight: 23 },
  }),
);
