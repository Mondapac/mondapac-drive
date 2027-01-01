import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { makeStyles, radius, space, text, useTheme } from '../ui/theme';
import type { OwnRating, RatingStop, RatingTag, StopRatingInput } from './schemas';
import { Stars } from './Stars';

interface Props {
  readonly stop: RatingStop;
  readonly given: OwnRating | null;
  readonly tags: readonly RatingTag[];
  /** 0 switches comments off. */
  readonly commentMaxLength: number;
  readonly busy: boolean;
  /** Why the last send was refused; what was chosen stays. */
  readonly error: string | null;
  readonly onSubmit: (input: StopRatingInput) => void;
}

/**
 * One stop's rating. A star is the only required tap; tags and a comment then open, and nothing
 * is sent until "Send rating", since a rating cannot be changed afterwards.
 */
export function RatingCard(props: Props) {
  const { stop, given, tags, commentMaxLength, busy, error, onSubmit } = props;
  const styles = useStyles();
  const palette = useTheme();
  const [score, setScore] = useState(0);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [comment, setComment] = useState('');

  if (given) {
    const labels = given.tags.flatMap((code) => tags.find((tag) => tag.code === code)?.label ?? []);
    return (
      <Card>
        <Text accessibilityRole="header" style={styles.title}>
          {t(`feedback.rating.given.${stop}`)}
        </Text>
        <Stars score={given.score} testID={`rating-${stop}-given`} />
        {labels.length > 0 && (
          <View style={styles.tags}>
            {labels.map((label) => (
              <View key={label} style={styles.tag}>
                <Text style={styles.tagText}>{label}</Text>
              </View>
            ))}
          </View>
        )}
        {given.comment ? <Text style={styles.body}>{given.comment}</Text> : null}
      </Card>
    );
  }

  const toggle = (code: string) =>
    setChosen((now) =>
      now.includes(code) ? now.filter((other) => other !== code) : [...now, code],
    );

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>
        {t(`feedback.rating.ask.${stop}`)}
      </Text>
      <Stars score={score} onChange={setScore} disabled={busy} testID={`rating-${stop}`} />
      {score > 0 && (
        <>
          {tags.length > 0 && (
            <>
              <Text style={styles.label}>{t('feedback.rating.tags')}</Text>
              <View style={styles.tags}>
                {tags.map((tag) => {
                  const on = chosen.includes(tag.code);
                  return (
                    <Pressable
                      key={tag.code}
                      accessibilityRole="checkbox"
                      accessibilityLabel={tag.label}
                      accessibilityState={{ checked: on, disabled: busy }}
                      disabled={busy}
                      onPress={() => toggle(tag.code)}
                      style={[styles.tag, styles.choosable, on && styles.tagOn]}
                    >
                      {on && <Icon name="check" size={18} color={palette.primaryText} />}
                      <Text style={[styles.tagText, on && styles.tagTextOn]}>{tag.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          )}
          {commentMaxLength > 0 && (
            <View style={styles.field}>
              <Text style={styles.label}>{t('feedback.rating.comment')}</Text>
              <TextInput
                accessibilityLabel={t('feedback.rating.comment')}
                testID={`rating-${stop}-comment`}
                style={styles.comment}
                multiline
                editable={!busy}
                maxLength={commentMaxLength}
                value={comment}
                onChangeText={setComment}
                selectionColor={palette.primary}
                keyboardAppearance={palette.scheme}
              />
            </View>
          )}
          {error && <Notice tone="danger" text={error} />}
          <Button
            label={t('feedback.rating.send')}
            busy={busy}
            testID={`rating-${stop}-send`}
            onPress={() =>
              onSubmit({
                target: stop,
                score,
                // A tag the Market has dropped since it was ticked is not sent.
                tags: chosen.filter((code) => tags.some((tag) => tag.code === code)),
                ...(comment.trim() ? { comment: comment.trim() } : {}),
              })
            }
          />
        </>
      )}
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    title: { color: c.text, fontSize: text.label, fontWeight: '800' },
    label: { color: c.muted, fontSize: text.small, fontWeight: '600' },
    body: { color: c.text, fontSize: text.body, lineHeight: 21 },
    tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    tag: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.xs,
      borderRadius: radius.pill,
      backgroundColor: c.raised,
      paddingHorizontal: space.md,
      paddingVertical: space.xs,
    },
    choosable: { minHeight: 44 },
    tagOn: { backgroundColor: c.primary },
    tagText: { color: c.text, fontSize: text.body, fontWeight: '600' },
    tagTextOn: { color: c.primaryText },
    field: { gap: space.xs },
    comment: {
      minHeight: 72,
      borderWidth: 1.5,
      borderColor: c.border,
      backgroundColor: c.surface,
      borderRadius: radius.md,
      padding: space.md,
      fontSize: 18,
      color: c.text,
      textAlignVertical: 'top',
    },
  }),
);
