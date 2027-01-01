import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { PhotoFile } from '../api/client';
import { CameraCapture } from '../components/CameraCapture';
import { t } from '../i18n';
import { discardPhoto } from '../pod/photo';
import { queryKeys, useServices } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Chip } from '../ui/Chip';
import { Notice } from '../ui/Notice';
import { TextField } from '../ui/TextField';
import { makeStyles, space, text } from '../ui/theme';
import { verifyError } from './errors';
import {
  ISO_DATE,
  LAST4,
  type DocumentType,
  type IdCheckInput,
  type JobVerification,
  type RefusalReason,
  type VerificationMethod,
} from './schemas';
import { checksKey, type JobChecksState } from './use-checks';

/**
 * Package 102 on the job screen: a return or a part of a multi-seller order shows as a chip, and
 * at the drop-off of items that need it, the ID check before the hand-over. The birth date is
 * sent for the server's check and never kept, on the phone or the server.
 */
export function JobChecks({ checks }: { readonly checks: JobChecksState }) {
  const styles = useStyles();
  const data = checks.query.data;
  if (!data) return null;
  const verification = data.verification;
  const chips = data.kind === 'return' || data.order !== undefined;
  return (
    <>
      {chips && (
        <View style={styles.chips}>
          {data.kind === 'return' && (
            <Chip
              tone="warning"
              label={
                data.returnType === undefined
                  ? t('verify.returnChip')
                  : t('verify.returnChipType', { type: data.returnType })
              }
            />
          )}
          {data.order !== undefined && (
            <Chip
              label={t('verify.orderChip', {
                position: data.order.position,
                pickups: data.order.pickups,
              })}
            />
          )}
        </View>
      )}
      {data.order !== undefined && checks.status === 'ASSIGNED' && (
        <Notice text={t('verify.orderNote', { pickups: data.order.pickups })} />
      )}
      {verification !== undefined && checks.status === 'PICKED_UP' && (
        <Notice tone="warning" text={needsText(verification)} />
      )}
      {verification?.outcome === 'passed' && checks.status === 'AT_DROPOFF' && (
        <Notice tone="success" text={t('verify.passed')} />
      )}
      {checks.held && verification !== undefined && (
        <IdCheckForm deliveryId={checks.deliveryId} verification={verification} />
      )}
    </>
  );
}

function needsText(verification: JobVerification): string {
  const categories = verification.categories.join(', ');
  return verification.minimumAge === null
    ? t('verify.needsId', { categories })
    : t('verify.needsAge', { age: verification.minimumAge, categories });
}

function IdCheckForm({
  deliveryId,
  verification,
}: {
  readonly deliveryId: string;
  readonly verification: JobVerification;
}) {
  const styles = useStyles();
  const { api } = useServices();
  const queryClient = useQueryClient();
  const [refusing, setRefusing] = useState(false);
  const [method, setMethod] = useState<VerificationMethod | null>(
    verification.methods.length === 1 ? (verification.methods[0] ?? null) : null,
  );
  const [documentType, setDocumentType] = useState<DocumentType | null>(null);
  const [birth, setBirth] = useState('');
  const [expiry, setExpiry] = useState('');
  const [last4, setLast4] = useState('');
  const [reason, setReason] = useState<RefusalReason | null>(null);
  const [photo, setPhotoState] = useState<PhotoFile | null>(null);
  // An ID photo never outlives its use: a retake, a refusal or leaving the screen deletes it.
  const held = useRef<PhotoFile | null>(null);
  const setPhoto = (next: PhotoFile | null) => {
    if (held.current && held.current.uri !== next?.uri) discardPhoto(held.current.uri);
    held.current = next;
    setPhotoState(next);
  };
  useEffect(
    () => () => {
      if (held.current) discardPhoto(held.current.uri);
      held.current = null;
    },
    [],
  );

  const record = useMutation({
    mutationFn: async (input: IdCheckInput) => {
      let imageId: string | undefined;
      if (photo && input.outcome === 'passed') {
        try {
          imageId = (await api.uploadIdPhoto(deliveryId, photo)).imageId;
        } finally {
          // An ID photo stays on the phone no longer than the upload takes.
          setPhoto(null);
        }
      } else if (photo) {
        // A refusal keeps no photo.
        setPhoto(null);
      }
      return api.recordIdCheck(deliveryId, { ...input, ...(imageId ? { imageId } : {}) });
    },
    onSuccess: () => {
      // The birth date is not kept on the phone either.
      setBirth('');
      void queryClient.invalidateQueries({ queryKey: checksKey(deliveryId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(deliveryId) });
    },
  });

  const needsAge = verification.minimumAge !== null;
  const trimmedLast4 = last4.trim();
  const passReady =
    method !== null &&
    documentType !== null &&
    ISO_DATE.test(expiry.trim()) &&
    (!needsAge || ISO_DATE.test(birth.trim())) &&
    (trimmedLast4 === '' || LAST4.test(trimmedLast4));

  const pass = () => {
    if (!passReady || method === null || documentType === null) return;
    record.mutate({
      outcome: 'passed',
      method,
      documentType,
      documentExpiry: expiry.trim(),
      ...(needsAge ? { dateOfBirth: birth.trim() } : {}),
      ...(verification.askLast4AndExpiry && trimmedLast4 !== ''
        ? { documentLast4: trimmedLast4 }
        : {}),
    });
  };
  const refuse = () => {
    if (reason === null) return;
    record.mutate({
      outcome: 'refused',
      method: method ?? verification.methods[0] ?? 'visual',
      ...(documentType === null ? {} : { documentType }),
      refusalReason: reason,
    });
  };

  return (
    <Card label={t('verify.title')}>
      <Text style={styles.title} accessibilityRole="header">
        {t('verify.title')}
      </Text>
      <Notice tone="warning" text={needsText(verification)} />
      {record.error ? <Notice tone="danger" text={verifyError(record.error)} /> : null}

      {refusing ? (
        <>
          <Text style={styles.label}>{t('verify.reasonLabel')}</Text>
          {verification.refusalReasons.map((code) => (
            <Button
              key={code}
              label={`${reason === code ? '✓ ' : ''}${t(`verify.reasons.${code}`)}`}
              variant={reason === code ? 'primary' : 'secondary'}
              size="small"
              onPress={() => setReason(code)}
            />
          ))}
          <Notice text={t('verify.refuseNote')} />
          <Button
            label={t('verify.refuse')}
            variant="danger"
            busy={record.isPending}
            disabled={reason === null}
            testID="verify-refuse"
            onPress={refuse}
          />
          <Button
            label={t('common.cancel')}
            variant="secondary"
            disabled={record.isPending}
            onPress={() => setRefusing(false)}
          />
        </>
      ) : (
        <>
          <Text style={styles.label}>{t('verify.methodLabel')}</Text>
          <View style={styles.options}>
            {verification.methods.map((code) => (
              <Button
                key={code}
                label={`${method === code ? '✓ ' : ''}${t(`verify.methods.${code}`)}`}
                variant={method === code ? 'primary' : 'secondary'}
                size="small"
                onPress={() => setMethod(code)}
              />
            ))}
          </View>
          <Text style={styles.label}>{t('verify.documentLabel')}</Text>
          <View style={styles.options}>
            {verification.documentTypes.map((code) => (
              <Button
                key={code}
                label={`${documentType === code ? '✓ ' : ''}${t(`verify.documents.${code}`)}`}
                variant={documentType === code ? 'primary' : 'secondary'}
                size="small"
                onPress={() => setDocumentType(code)}
              />
            ))}
          </View>
          <TextField
            label={t('verify.expiry')}
            value={expiry}
            onChangeText={setExpiry}
            keyboardType="numbers-and-punctuation"
            maxLength={10}
            testID="verify-expiry"
          />
          {needsAge && (
            <TextField
              label={t('verify.birthDate')}
              value={birth}
              onChangeText={setBirth}
              keyboardType="numbers-and-punctuation"
              maxLength={10}
              autoComplete="off"
              testID="verify-birth"
            />
          )}
          {verification.askLast4AndExpiry && (
            <TextField
              label={t('verify.last4')}
              value={last4}
              onChangeText={setLast4}
              maxLength={4}
              autoComplete="off"
              testID="verify-last4"
            />
          )}
          {verification.idPhotos && (
            <>
              <Text style={styles.label}>{t('verify.photoLabel')}</Text>
              <CameraCapture photo={photo} onCaptured={setPhoto} />
            </>
          )}
          <Button
            label={t('verify.pass')}
            busy={record.isPending}
            disabled={!passReady}
            testID="verify-pass"
            onPress={pass}
          />
          <Button
            label={t('verify.startRefusal')}
            variant="quiet"
            size="small"
            disabled={record.isPending}
            testID="verify-start-refusal"
            onPress={() => setRefusing(true)}
          />
        </>
      )}
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    title: { fontSize: text.title, fontWeight: '800', color: c.text },
    label: { fontSize: text.label, fontWeight: '700', color: c.text },
    options: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  }),
);
