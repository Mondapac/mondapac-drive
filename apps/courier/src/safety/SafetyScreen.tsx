import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { formatDateTime } from '../domain/format';
import { t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { TextField } from '../ui/TextField';
import { makeStyles, space, text } from '../ui/theme';
import { KIND_LABEL } from './ReportForm';
import { REPORT_KINDS, type EmergencyContact } from './schemas';
import { patchStatus, safetyKeys, useSafetyStatus } from './status';

/** A phone number as people type one; the server decides what it accepts. */
const PHONE = /^\+?[0-9 ()-]{3,20}$/;

/** The courier's emergency contact and the places they asked not to be sent to. */
export function SafetyScreen({ onBack }: { readonly onBack: () => void }) {
  const styles = useStyles();
  const status = useSafetyStatus(null);
  return (
    <Screen
      title={t('safety.settings.title')}
      testID="safety-screen"
      footer={<Button label={t('job.backHome')} variant="secondary" onPress={onBack} />}
    >
      <Text accessibilityRole="header" style={styles.heading}>
        {t('safety.contact.title')}
      </Text>
      {status.data ? (
        // A new form when the saved contact changes, so the fields show what the server has.
        <ContactForm key={status.data.contact?.updatedAt ?? ''} saved={status.data.contact} />
      ) : status.isError ? (
        <>
          <Notice tone="danger" text={errorMessage(status.error)} />
          <Button label={t('common.retry')} onPress={() => void status.refetch()} />
        </>
      ) : (
        <Notice text={t('common.loading')} />
      )}
      <Text accessibilityRole="header" style={styles.heading}>
        {t('safety.avoids.title')}
      </Text>
      <Avoids />
    </Screen>
  );
}

function ContactForm({ saved }: { readonly saved: EmergencyContact | null }) {
  const styles = useStyles();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [name, setName] = useState(saved?.name ?? '');
  const [phone, setPhone] = useState(saved?.phone ?? '');
  const [relation, setRelation] = useState(saved?.relation ?? '');
  const valid = name.trim().length > 0 && PHONE.test(phone.trim());
  const apply = (contact: EmergencyContact | null) =>
    patchStatus(queryClient, (current) => ({ ...current, contact }));

  const save = useMutation({
    mutationFn: () =>
      api.saveEmergencyContact({
        name: name.trim(),
        phone: phone.trim(),
        relation: relation.trim() || null,
      }),
    onSuccess: apply,
  });
  const remove = useMutation({
    mutationFn: () => api.removeEmergencyContact(),
    onSuccess: () => apply(null),
  });
  const error = save.error ?? remove.error;

  return (
    <View style={styles.form}>
      <Text style={styles.meta}>{t('safety.contact.hint')}</Text>
      <TextField label={t('safety.contact.name')} value={name} onChangeText={setName} />
      <TextField
        label={t('safety.contact.phone')}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
      />
      <TextField label={t('safety.contact.relation')} value={relation} onChangeText={setRelation} />
      {error && <Notice tone="danger" text={errorMessage(error)} />}
      {save.isSuccess && <Notice tone="success" text={t('safety.contact.saved')} />}
      <Button
        label={t('safety.contact.save')}
        disabled={!valid}
        busy={save.isPending}
        testID="safety-contact-save"
        onPress={() => save.mutate()}
      />
      {saved && (
        <Button
          label={t('safety.contact.remove')}
          variant="quiet"
          size="small"
          busy={remove.isPending}
          onPress={() => remove.mutate()}
        />
      )}
    </View>
  );
}

function Avoids() {
  const styles = useStyles();
  const { api } = useServices();
  const locale = useSettings()?.locale ?? 'en';
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: safetyKeys.avoids, queryFn: () => api.avoidedPlaces() });
  const remove = useMutation({
    mutationFn: (id: string) => api.removeAvoidedPlace(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: safetyKeys.avoids }),
  });

  if (list.isError) {
    return (
      <>
        <Notice tone="danger" text={errorMessage(list.error)} />
        <Button label={t('common.retry')} onPress={() => void list.refetch()} />
      </>
    );
  }
  if (!list.data) return <Notice text={t('common.loading')} />;
  if (list.data.length === 0) return <Notice text={t('safety.avoids.empty')} />;
  return (
    <>
      <Text style={styles.meta}>{t('safety.report.avoidNote')}</Text>
      {remove.error && <Notice tone="danger" text={errorMessage(remove.error)} />}
      {list.data.map((item) => {
        const kind = REPORT_KINDS.find((value) => value === item.kind) ?? 'other';
        return (
          <Card key={item.id}>
            <Text style={styles.place}>{item.place}</Text>
            <Text style={styles.meta}>{t(KIND_LABEL[kind])}</Text>
            <Text style={styles.meta}>
              {item.avoidUntil
                ? t('safety.avoids.until', { date: formatDateTime(item.avoidUntil, locale) })
                : t('safety.avoids.added', { date: formatDateTime(item.createdAt, locale) })}
            </Text>
            <Button
              label={t('safety.avoids.remove', { place: item.place })}
              variant="secondary"
              size="small"
              disabled={remove.isPending}
              onPress={() => remove.mutate(item.id)}
            />
          </Card>
        );
      })}
    </>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    heading: { fontSize: text.title, fontWeight: '800', color: c.text },
    form: { gap: space.sm },
    place: { fontSize: text.label, fontWeight: '800', color: c.text },
    meta: { fontSize: text.body, color: c.muted },
  }),
);
