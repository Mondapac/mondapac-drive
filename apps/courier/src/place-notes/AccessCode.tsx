import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { makeStyles, radius, space, text } from '../ui/theme';
import { placeError } from './errors';

/**
 * The gate or door code, fetched only when asked for. It lives in this component's state and
 * nowhere else (no query or mutation cache), so unmounting the card forgets it.
 */
export function AccessCode({ reveal }: { readonly reveal: () => Promise<string | null> }) {
  const styles = useStyles();
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const toggle = async () => {
    if (code !== null) {
      setCode(null);
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const revealed = await reveal();
      setCode(revealed);
      if (revealed === null) setProblem(t('places.noCode'));
    } catch (error) {
      setProblem(placeError(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <View style={styles.row}>
        <View style={styles.grow}>
          <Text style={styles.label}>{t('places.accessCode')}</Text>
          <Text
            testID="place-code"
            accessibilityLabel={code ?? t('places.codeHidden')}
            style={styles.code}
            selectable={code !== null}
          >
            {code ?? '••••'}
          </Text>
        </View>
        <Button
          label={code === null ? t('places.showCode') : t('places.hideCode')}
          variant="secondary"
          size="small"
          busy={busy}
          testID="place-code-show"
          onPress={() => void toggle()}
        />
      </View>
      {problem && <Notice tone="danger" text={problem} />}
    </>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    grow: { flex: 1 },
    label: { color: c.muted, fontSize: text.small, fontWeight: '600' },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      backgroundColor: c.raised,
      borderRadius: radius.md,
      padding: space.md,
    },
    // A code is typed on a keypad left to right, in every language.
    code: {
      color: c.text,
      fontSize: text.heading,
      fontWeight: '800',
      letterSpacing: 4,
      fontVariant: ['tabular-nums'],
      writingDirection: 'ltr',
      alignSelf: 'flex-start',
    },
  }),
);
