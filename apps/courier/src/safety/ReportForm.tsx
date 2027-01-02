import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { t, type TranslationKey } from '../i18n';
import { useServices } from '../providers';
import { Button } from '../ui/Button';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { makeStyles, radius, space, text, useTheme } from '../ui/theme';
import type { ReportKind } from './schemas';
import { safetyKeys } from './status';

export const NOTE_MAX = 500;

export const KIND_LABEL: Readonly<Record<ReportKind, TranslationKey>> = {
  'aggressive-person': 'safety.report.kinds.aggressive-person',
  harassment: 'safety.report.kinds.harassment',
  'dangerous-animal': 'safety.report.kinds.dangerous-animal',
  'unsafe-access': 'safety.report.kinds.unsafe-access',
  'unsafe-area': 'safety.report.kinds.unsafe-area',
  other: 'safety.report.kinds.other',
};

interface Props {
  readonly deliveryId: string;
  readonly initialStop: 'pickup' | 'dropoff';
  readonly kinds: readonly ReportKind[];
  readonly onClose: () => void;
}

export function ReportForm({ deliveryId, initialStop, kinds, onClose }: Props) {
  const styles = useStyles();
  const palette = useTheme();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [stop, setStop] = useState(initialStop);
  const [kind, setKind] = useState<ReportKind | null>(null);
  const [note, setNote] = useState('');
  const [avoid, setAvoid] = useState(false);

  const send = useMutation({
    mutationFn: (chosen: ReportKind) =>
      api.reportSafetyIssue({ deliveryId, stop, kind: chosen, note: note.trim() || null, avoid }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: safetyKeys.avoids }),
  });

  if (send.isSuccess) {
    return (
      <View style={styles.form}>
        <Notice tone="success" text={t('safety.report.sent')} />
        <Button label={t('safety.done')} testID="safety-report-done" onPress={onClose} />
      </View>
    );
  }

  const option = (label: string, selected: boolean, onPress: () => void) => (
    <Pressable
      key={label}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[styles.option, selected && styles.selected]}
    >
      <Text style={[styles.optionText, selected && styles.selectedText]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={styles.form}>
      <Text accessibilityRole="header" style={styles.title}>
        {t('safety.report.title')}
      </Text>
      <Text style={styles.label}>{t('safety.report.where')}</Text>
      <View style={styles.options} accessibilityRole="radiogroup">
        {option(t('offer.pickup'), stop === 'pickup', () => setStop('pickup'))}
        {option(t('offer.dropoff'), stop === 'dropoff', () => setStop('dropoff'))}
      </View>
      <Text style={styles.label}>{t('safety.report.what')}</Text>
      <View style={styles.options} accessibilityRole="radiogroup">
        {kinds.map((value) => option(t(KIND_LABEL[value]), kind === value, () => setKind(value)))}
      </View>
      <Text style={styles.label}>{t('safety.report.note')}</Text>
      <TextInput
        accessibilityLabel={t('safety.report.note')}
        style={styles.note}
        multiline
        maxLength={NOTE_MAX}
        value={note}
        onChangeText={setNote}
        placeholderTextColor={palette.muted}
        keyboardAppearance={palette.scheme}
      />
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={t('safety.report.avoid')}
        accessibilityHint={t('safety.report.avoidNote')}
        accessibilityState={{ checked: avoid }}
        onPress={() => setAvoid(!avoid)}
        style={styles.check}
      >
        <View style={[styles.box, avoid && styles.boxChecked]}>
          {avoid && <Text style={styles.tick}>✓</Text>}
        </View>
        <View style={styles.checkCopy}>
          <Text style={styles.checkLabel}>{t('safety.report.avoid')}</Text>
          <Text style={styles.label}>{t('safety.report.avoidNote')}</Text>
        </View>
      </Pressable>
      {send.error && <Notice tone="danger" text={errorMessage(send.error)} />}
      <Button
        label={t('safety.report.send')}
        disabled={!kind}
        busy={send.isPending}
        testID="safety-report-send"
        onPress={() => kind && send.mutate(kind)}
      />
      <Button label={t('common.cancel')} variant="secondary" size="small" onPress={onClose} />
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    form: { gap: space.sm },
    title: { fontSize: text.title, fontWeight: '800', color: c.text },
    label: { fontSize: text.small, fontWeight: '600', color: c.muted },
    options: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    option: {
      minHeight: 44,
      justifyContent: 'center',
      paddingHorizontal: space.md,
      borderRadius: radius.pill,
      borderWidth: 1.5,
      borderColor: c.border,
    },
    selected: { backgroundColor: c.primary, borderColor: c.primary },
    optionText: { fontSize: text.body, fontWeight: '600', color: c.text },
    selectedText: { color: c.primaryText },
    note: {
      minHeight: 88,
      borderWidth: 1.5,
      borderColor: c.border,
      borderRadius: radius.md,
      padding: space.md,
      fontSize: text.label,
      color: c.text,
      textAlignVertical: 'top',
    },
    check: { flexDirection: 'row', gap: space.sm, paddingVertical: space.sm, minHeight: 44 },
    box: {
      width: 26,
      height: 26,
      borderRadius: 6,
      borderWidth: 2,
      borderColor: c.muted,
      alignItems: 'center',
      justifyContent: 'center',
    },
    boxChecked: { backgroundColor: c.primary, borderColor: c.primary },
    tick: { color: c.primaryText, fontWeight: '800', fontSize: text.label },
    checkCopy: { flex: 1, gap: 2 },
    checkLabel: { fontSize: text.body, fontWeight: '700', color: c.text },
  }),
);
