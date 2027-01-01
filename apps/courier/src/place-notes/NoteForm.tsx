import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Notice } from '../ui/Notice';
import { TextField } from '../ui/TextField';
import { makeStyles, radius, space, text, useTheme } from '../ui/theme';
import type { PlaceNoteInput, StopPlace } from './schemas';

/** The API's longest gate or door code (places domain MAX_ACCESS_CODE). */
const MAX_ACCESS_CODE = 40;

interface Props {
  readonly current: StopPlace;
  readonly busy: boolean;
  /** Why the last save was refused; what was typed stays. */
  readonly error: string | null;
  readonly onSubmit: (input: PlaceNoteInput) => void;
  readonly onCancel: () => void;
}

/** Only what the courier changed is sent; an emptied field is cleared (null). */
export function noteInput(
  before: {
    readonly entrance: string;
    readonly parking: string;
    readonly accessCode: string;
  },
  typed: {
    readonly entrance: string;
    readonly parking: string;
    readonly accessCode: string;
    readonly body: string;
  },
): PlaceNoteInput {
  const input: { -readonly [K in keyof PlaceNoteInput]: PlaceNoteInput[K] } = {};
  for (const field of ['entrance', 'parking', 'accessCode'] as const) {
    const value = typed[field].trim();
    if (value !== before[field].trim()) input[field] = value || null;
  }
  if (typed.body.trim()) input.body = typed.body.trim();
  return input;
}

export function NoteForm({ current, busy, error, onSubmit, onCancel }: Props) {
  const styles = useStyles();
  const palette = useTheme();
  // What the form opened with: a refresh of the card meanwhile never overwrites what is typed.
  const [before] = useState(() => ({
    entrance: current.place?.entrance ?? '',
    parking: current.place?.parking ?? '',
    // The code is never sent to the card: the field starts empty and empty keeps it.
    accessCode: '',
  }));
  const [typed, setTyped] = useState({ ...before, body: '' });
  const [showCode, setShowCode] = useState(false);
  const [removeCode, setRemoveCode] = useState(false);
  const change = (field: keyof typeof typed) => (value: string) =>
    setTyped((now) => ({ ...now, [field]: value }));
  const changed = noteInput(before, typed);
  const input: PlaceNoteInput = removeCode ? { ...changed, accessCode: null } : changed;
  const max = current.maxNoteLength;

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>
        {t('places.form.title')}
      </Text>
      <TextField
        label={t('places.entrance')}
        value={typed.entrance}
        onChangeText={change('entrance')}
        maxLength={max}
        testID="place-form-entrance"
      />
      <TextField
        label={t('places.parking')}
        value={typed.parking}
        onChangeText={change('parking')}
        maxLength={max}
        testID="place-form-parking"
      />
      {current.accessCodesEnabled && (
        <>
          <TextField
            label={t('places.accessCode')}
            value={typed.accessCode}
            onChangeText={(value) => {
              setRemoveCode(false);
              change('accessCode')(value);
            }}
            secureTextEntry={!showCode}
            autoComplete="off"
            maxLength={Math.min(max, MAX_ACCESS_CODE)}
            testID="place-form-code"
          />
          {current.place?.hasAccessCode && (
            <>
              <Text style={styles.label}>
                {removeCode ? t('places.form.codeWillGo') : t('places.form.codeKept')}
              </Text>
              <Button
                label={removeCode ? t('places.form.keepCode') : t('places.form.removeCode')}
                variant="link"
                size="small"
                testID="place-form-remove-code"
                onPress={() => {
                  setTyped((now) => ({ ...now, accessCode: '' }));
                  setRemoveCode((remove) => !remove);
                }}
              />
            </>
          )}
          <Button
            label={showCode ? t('places.hideCode') : t('places.showCode')}
            variant="link"
            size="small"
            onPress={() => setShowCode((shown) => !shown)}
          />
        </>
      )}
      <View style={styles.field}>
        <Text style={styles.label}>{t('places.form.note')}</Text>
        <TextInput
          accessibilityLabel={t('places.form.note')}
          testID="place-form-note"
          style={styles.note}
          multiline
          maxLength={max}
          value={typed.body}
          onChangeText={change('body')}
          selectionColor={palette.primary}
          keyboardAppearance={palette.scheme}
        />
        <Text style={styles.count}>{t('places.form.count', { used: typed.body.length, max })}</Text>
        <Text style={styles.label}>{t('places.form.privacy')}</Text>
      </View>
      {error && <Notice tone="danger" text={error} />}
      <Button
        label={t('places.form.save')}
        busy={busy}
        disabled={Object.keys(input).length === 0}
        testID="place-form-save"
        onPress={() => onSubmit(input)}
      />
      <Button label={t('common.cancel')} variant="secondary" disabled={busy} onPress={onCancel} />
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    title: { color: c.text, fontSize: text.label, fontWeight: '800' },
    field: { gap: space.xs },
    label: { color: c.muted, fontSize: text.small, fontWeight: '600' },
    note: {
      minHeight: 96,
      borderWidth: 1.5,
      borderColor: c.border,
      backgroundColor: c.surface,
      borderRadius: radius.md,
      padding: space.md,
      fontSize: 18,
      color: c.text,
      textAlignVertical: 'top',
    },
    count: { color: c.muted, fontSize: text.caption, alignSelf: 'flex-end' },
  }),
);
