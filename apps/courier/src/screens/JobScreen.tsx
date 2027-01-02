import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../api/client';
import type {
  CourierSettings,
  DirectDeclineReason,
  FailureReason,
  Job,
  Stop,
} from '../api/schemas';
import { checkReading, needsColdChain } from '../domain/cold-chain';
import { canDeclineDirect, canReportFailure, currentStop, nextStep } from '../domain/job-flow';
import { directionsUrlFor, webDirectionsUrl } from '../domain/navigation';
import { ContactActions } from '../chat/ContactActions';
import { ColdStrip } from '../components/ColdStrip';
import { PlaceNotes } from '../place-notes/PlaceNotes';
import { DeclineDirectForm } from '../components/DeclineDirectForm';
import { FailureForm } from '../components/FailureForm';
import { ProofOfDelivery, proofReady, type ProofDraft } from '../components/ProofOfDelivery';
import { TemperatureEntry } from '../components/TemperatureEntry';
import { discardPhoto } from '../pod/photo';
import { ScanPanel } from '../scan/ScanPanel';
import { useCustody } from '../scan/use-custody';
import {
  alreadyApplied,
  outOfOrder,
  retryable,
  shownStatus,
  type QueuedEvent,
} from '../outbox/outbox';
import { t } from '../i18n';
import { queryKeys, useOutbox, useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { JobSafetyBar } from '../safety/JobSafetyBar';
import { Card } from '../ui/Card';
import { haptics } from '../ui/haptics';
import { IconButton } from '../ui/IconButton';
import { MapStage } from '../ui/MapStage';
import { usePrefs } from '../prefs/PrefsProvider';
import { useKeepAwakeWhile } from '../ui/keep-awake';
import { SlideToConfirm } from '../ui/SlideToConfirm';
import { StepBar } from '../ui/StepBar';
import { makeStyles, radius, space, text } from '../ui/theme';

interface Props {
  readonly deliveryId: string;
  readonly onDone: () => void;
  readonly onOpenChat?: (deliveryId: string) => void;
}

export function JobScreen({ deliveryId, onDone, onOpenChat }: Props) {
  const { api } = useServices();
  const settings = useSettings();
  const job = useQuery({
    queryKey: queryKeys.job(deliveryId),
    queryFn: () => api.job(deliveryId),
  });

  if (job.isError) {
    return (
      <Screen title={t('job.title')}>
        <Notice tone="danger" text={errorMessage(job.error)} />
        <Button label={t('common.retry')} onPress={() => void job.refetch()} />
      </Screen>
    );
  }
  if (!job.data || !settings) {
    return (
      <Screen title={t('job.title')}>
        <Notice text={t('common.loading')} />
      </Screen>
    );
  }
  return <JobSteps job={job.data} settings={settings} onDone={onDone} onOpenChat={onOpenChat} />;
}

function JobSteps({
  job,
  settings,
  onDone,
  onOpenChat,
}: {
  readonly job: Job;
  readonly settings: CourierSettings;
  readonly onDone: () => void;
  readonly onOpenChat: Props['onOpenChat'];
}) {
  const { api } = useServices();
  const { outbox, entries, refusals } = useOutbox();
  const queryClient = useQueryClient();
  const { prefs } = usePrefs();
  // The screen stays on while the delivery is open, if the courier wants it (Preferences).
  useKeepAwakeWhile(prefs.keepAwake);
  const [reading, setReading] = useState('');
  const [proof, setProof] = useState<ProofDraft>({ kind: 'pin', pin: '' });
  const [failing, setFailing] = useState<{ reason?: FailureReason } | null>(null);
  const [declining, setDeclining] = useState(false);
  const [pinLocked, setPinLocked] = useState(false);
  // The last box reading this phone recorded for the job, shown in the cold-chain strip.
  const [lastReading, setLastReading] = useState<number | null>(null);
  // The photo already uploaded: a retry after a refused event sends its reference again, since
  // the file itself is deleted once it is on the server.
  const uploaded = useRef<{ readonly uri: string; readonly photoRef: string } | null>(null);
  const latestProof = useRef(proof);
  latestProof.current = proof;

  // A photo taken but never uploaded is deleted when the courier leaves the job.
  useEffect(
    () => () => {
      const left = latestProof.current;
      if (left.kind === 'photo' && left.photo) discardPhoto(left.photo.uri);
    },
    [],
  );

  // A photo the draft no longer holds (retaken, or the courier switched to the PIN) is deleted.
  const changeProof = (next: ProofDraft) => {
    const previous = latestProof.current;
    const kept = next.kind === 'photo' ? next.photo?.uri : undefined;
    if (previous.kind === 'photo' && previous.photo && previous.photo.uri !== kept) {
      discardPhoto(previous.photo.uri);
    }
    latestProof.current = next;
    setProof(next);
  };

  // Updates still waiting for signal move the screen on as if they had arrived; the server's
  // job takes over once they have.
  const waiting = entries.filter((entry) => entry.deliveryId === job.id);
  const refused = refusals.find((item) => item.deliveryId === job.id)?.error ?? null;
  const waitingNow = () => outbox.snapshot().entries.some((entry) => entry.deliveryId === job.id);
  const status = shownStatus(job.status, waiting);

  /** After an update reached the server (`updated`) or the outbox (null). */
  const settle = (updated: Job | null, temperatureCelsius: number | undefined) => {
    haptics.success(prefs.vibration);
    if (updated) queryClient.setQueryData(queryKeys.job(job.id), updated);
    if (temperatureCelsius !== undefined) setLastReading(temperatureCelsius);
    setReading('');
    setFailing(null);
    if (updated && (updated.status === 'DELIVERED' || updated.status === 'DELIVERY_FAILED')) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.status });
      void queryClient.invalidateQueries({ queryKey: queryKeys.earnings });
    }
  };

  /**
   * A send whose answer was lost may still have arrived: a refusal as out of order is checked
   * against the job before it is shown.
   */
  const sendNow = async (event: Parameters<typeof api.recordEvent>[1]): Promise<Job> => {
    try {
      return await api.recordEvent(job.id, event);
    } catch (error) {
      if (outOfOrder(error)) {
        const current = await api.job(job.id);
        if (alreadyApplied(current.status, event.type)) return current;
      }
      throw error;
    }
  };

  const record = useMutation({
    mutationFn: async (event: Exclude<QueuedEvent, { type: 'delivered' }>) => {
      outbox.dismiss(job.id);
      // Behind a waiting update, this one waits too: the server takes them in order.
      if (!waitingNow()) {
        try {
          return await sendNow(event);
        } catch (error) {
          if (!retryable(error)) throw error;
        }
      }
      await outbox.enqueue(job.id, event);
      return null;
    },
    onSuccess: (updated, event) =>
      settle(updated, 'temperatureCelsius' in event ? event.temperatureCelsius : undefined),
  });

  const deliver = useMutation({
    mutationFn: async (temperatureCelsius: number | undefined) => {
      outbox.dismiss(job.id);
      const temperature = temperatureCelsius === undefined ? {} : { temperatureCelsius };
      if (proof.kind === 'pin') {
        // The server checks the PIN while the courier is still at the door: it never queues.
        if (waitingNow()) await outbox.drain();
        if (waitingNow()) throw new ApiError(0, 'delivery.pin-needs-signal');
        try {
          return await sendNow({
            type: 'delivered',
            proof: { kind: 'pin', pin: proof.pin },
            ...temperature,
          });
        } catch (error) {
          if (retryable(error)) throw new ApiError(0, 'delivery.pin-needs-signal');
          throw error;
        }
      }
      const photo = proof.photo;
      if (!photo) throw new Error('photo missing');
      if (!waitingNow()) {
        try {
          if (uploaded.current?.uri !== photo.uri) {
            const { photoRef } = await api.uploadProofPhoto(job.id, photo);
            uploaded.current = { uri: photo.uri, photoRef };
            discardPhoto(photo.uri);
          }
          return await sendNow({
            type: 'delivered',
            proof: { kind: 'photo', photoRef: uploaded.current.photoRef },
            ...temperature,
          });
        } catch (error) {
          if (!retryable(error)) throw error;
        }
      }
      // No signal: the photo (or its reference, once uploaded) waits in the outbox.
      const sent = uploaded.current?.uri === photo.uri ? uploaded.current.photoRef : null;
      await outbox.enqueue(job.id, {
        type: 'delivered',
        proof: sent ? { kind: 'photo', photoRef: sent } : { kind: 'photo-file', file: photo },
        ...temperature,
      });
      // The outbox owns the photo now: the draft lets go of it without deleting it.
      uploaded.current = null;
      latestProof.current = { kind: 'photo', photo: null };
      setProof(latestProof.current);
      return null;
    },
    onSuccess: (updated, temperatureCelsius) => settle(updated, temperatureCelsius),
    onError: (error) => {
      if (!(error instanceof ApiError)) return;
      if (error.code === 'delivery.pin-locked' || error.code === 'delivery.photo-proof-required') {
        // PIN entry is closed for this delivery (or an admin asked for photos, handoff 99): the
        // photo is the only proof left.
        setPinLocked(true);
        changeProof({ kind: 'photo', photo: null });
      } else if (error.code === 'delivery.proof-photo-unknown') {
        // The server does not know the reference, and the file is gone: take the photo again.
        uploaded.current = null;
        changeProof({ kind: 'photo', photo: null });
      }
    },
  });

  // A delivery dispatch gave directly may be declined before pickup (employees, handoff 80).
  // Not while updates wait for signal: the server may already be past pickup.
  const mayDecline = canDeclineDirect(status) && waiting.length === 0;
  const assignment = useQuery({
    queryKey: queryKeys.assignment(job.id),
    queryFn: () => api.directAssignment(job.id),
    enabled: mayDecline,
  });
  const declineReasons =
    mayDecline && assignment.data?.direct ? assignment.data.declineReasons : [];
  const decline = useMutation({
    mutationFn: (reason: DirectDeclineReason) => api.declineDirectAssignment(job.id, reason),
    onSuccess: () => {
      // The delivery went back to dispatch: leave it as a finished one is left, for home.
      void queryClient.invalidateQueries({ queryKey: queryKeys.status });
      void queryClient.invalidateQueries({ queryKey: queryKeys.route });
      onDone();
    },
    onError: (failure) => {
      // No longer direct (picked up, or dispatch took it back): the job shows where it stands.
      if (failure instanceof ApiError && failure.code === 'dispatch.not-found') {
        void queryClient.invalidateQueries({ queryKey: queryKeys.job(job.id) });
        void queryClient.invalidateQueries({ queryKey: queryKeys.assignment(job.id) });
      }
    },
  });

  const custody = useCustody(job.id, status);
  const [scanning, setScanning] = useState(false);

  const step = nextStep(status);
  const stopKind = currentStop(status);
  const stop = stopKind === 'pickup' ? job.pickup : stopKind === 'dropoff' ? job.dropoff : null;
  const check = checkReading(job.parcel.temperature, reading, settings.coldChain);
  const readingOk = check.kind === 'ok' || check.kind === 'not-required';
  const temperatureCelsius = check.kind === 'ok' ? check.reading : undefined;
  const busy = record.isPending || deliver.isPending || decline.isPending;
  const error = record.error ?? deliver.error ?? refused;
  const waitingNotice =
    waiting.length > 0 ? (
      <>
        <Notice tone="warning" text={t('outbox.waiting', { count: waiting.length })} />
        <Button
          label={t('outbox.sendNow')}
          variant="secondary"
          size="small"
          testID="outbox-send-now"
          onPress={() => void outbox.drain()}
        />
      </>
    ) : null;

  if (step === 'finished' || step === 'waiting') {
    return (
      <Screen
        title={t(`job.status.${status}`)}
        testID="job-screen"
        footer={<Button label={t('job.backHome')} testID="job-back-home" onPress={onDone} />}
      >
        {waiting.length > 0 ? (
          <>
            <Notice tone="warning" text={t('outbox.savedOnPhone')} />
            {waitingNotice}
          </>
        ) : (
          <Notice tone={status === 'DELIVERED' ? 'success' : 'info'} text={t('job.finished')} />
        )}
      </Screen>
    );
  }

  const cold = needsColdChain(job.parcel.temperature) ? job.parcel.temperature : null;
  const slideId = 'job-slide';
  const footer =
    failing || declining ? null : (
      <>
        {step === 'arrive_at_pickup' && (
          <SlideToConfirm
            label={t('job.arrivedAtPickup')}
            busy={busy}
            testID={slideId}
            onConfirm={() => record.mutate({ type: 'arrived_at_pickup' })}
          />
        )}
        {step === 'pick_up' && (
          <SlideToConfirm
            label={t('job.pickedUp')}
            busy={busy}
            testID={slideId}
            disabled={!readingOk || custody.blocked}
            onConfirm={() =>
              record.mutate({
                type: 'picked_up',
                ...(temperatureCelsius === undefined ? {} : { temperatureCelsius }),
              })
            }
          />
        )}
        {step === 'arrive_at_dropoff' && (
          <SlideToConfirm
            label={t('job.arrivedAtDropoff')}
            busy={busy}
            testID={slideId}
            onConfirm={() => record.mutate({ type: 'arrived_at_dropoff' })}
          />
        )}
        {step === 'deliver' && (
          // The PIN or photo is the confirmation here, so a plain button completes the delivery.
          <Button
            label={t('job.deliver')}
            busy={busy}
            testID="job-deliver"
            disabled={!readingOk || !proofReady(proof) || custody.blocked}
            onPress={() => deliver.mutate(temperatureCelsius)}
          />
        )}
        {canReportFailure(status) && (
          <Button
            label={t('job.reportFailure')}
            variant="quiet"
            size="small"
            disabled={busy}
            testID="job-report-failure"
            onPress={() =>
              setFailing(check.kind === 'breach' ? { reason: 'cold_chain_breach' } : {})
            }
          />
        )}
        {declineReasons.length > 0 && (
          <Button
            label={t('job.declineDirect')}
            variant="quiet"
            size="small"
            disabled={busy}
            testID="job-decline"
            onPress={() => {
              decline.reset();
              setDeclining(true);
            }}
          />
        )}
      </>
    );

  return (
    <MapStage
      title={t(`job.status.${status}`)}
      testID="job-screen"
      eyebrow={t('job.progress', { step: STEP_NUMBER[step], total: STEPS })}
      banner={
        cold && (
          <ColdStrip temperature={cold} limits={settings.coldChain} lastReading={lastReading} />
        )
      }
      stops={
        stop && stopKind && stop.point
          ? [
              {
                kind: stopKind,
                point: stop.point,
                label: t(stopKind === 'pickup' ? 'map.pickup' : 'map.dropoff', {
                  place: stop.address,
                }),
              },
            ]
          : []
      }
      peek={0.5}
      footer={footer}
    >
      <StepBar step={STEP_NUMBER[step]} total={STEPS} />
      <JobSafetyBar deliveryId={job.id} stage={status} />
      {stop && stopKind && <StopCard stop={stop} kind={stopKind} />}
      {stopKind && <PlaceNotes key={stopKind} deliveryId={job.id} stop={stopKind} />}
      {stop && (
        <ContactActions
          deliveryId={job.id}
          recipientName={stopKind === 'dropoff' ? stop.contactName : null}
          onOpenChat={onOpenChat}
        />
      )}
      {waitingNotice}
      {error && <Notice tone="danger" text={errorMessage(error)} />}

      {declining && declineReasons.length > 0 ? (
        <DeclineDirectForm
          reasons={declineReasons}
          busy={decline.isPending}
          error={decline.error}
          onCancel={() => setDeclining(false)}
          onSubmit={(reason) => decline.mutate(reason)}
        />
      ) : failing ? (
        <FailureForm
          initialReason={failing.reason}
          busy={busy}
          onCancel={() => setFailing(null)}
          onSubmit={(reason, details) =>
            record.mutate({ type: 'delivery_failed', reason, details })
          }
        />
      ) : (
        <>
          <ScanPanel custody={custody} error={error} onCameraChange={setScanning} />
          {(step === 'pick_up' || step === 'deliver') && (
            <TemperatureEntry
              temperature={job.parcel.temperature}
              limits={settings.coldChain}
              stage={step === 'pick_up' ? 'pickup' : 'dropoff'}
              value={reading}
              onChange={setReading}
            />
          )}
          {step === 'pick_up' && check.kind === 'breach' && (
            <Button
              label={t('common.callSupport')}
              variant="secondary"
              onPress={() => void Linking.openURL(`tel:${settings.supportPhone}`)}
            />
          )}
          {step === 'deliver' && check.kind !== 'breach' && !scanning && (
            <ProofOfDelivery draft={proof} onChange={changeProof} pinLocked={pinLocked} />
          )}
          {deliver.isPending && proof.kind === 'photo' && <Notice text={t('proof.uploading')} />}
        </>
      )}
    </MapStage>
  );
}

const STEPS = 4;
const STEP_NUMBER = { arrive_at_pickup: 1, pick_up: 2, arrive_at_dropoff: 3, deliver: 4 } as const;

function StopCard({ stop, kind }: { readonly stop: Stop; readonly kind: 'pickup' | 'dropoff' }) {
  const styles = useStyles();
  const { prefs } = usePrefs();
  const navigate = () => {
    const destination = stop.point ?? stop.address;
    Linking.openURL(directionsUrlFor(destination, Platform.OS, prefs.navApp)).catch(() =>
      Linking.openURL(webDirectionsUrl(destination)),
    );
  };
  return (
    <Card raised>
      <Text style={styles.kind}>{t(kind === 'pickup' ? 'job.stopPickup' : 'job.stopDropoff')}</Text>
      <Text style={styles.address}>{stop.address}</Text>
      <Text style={styles.contact}>{stop.contactName}</Text>
      {stop.notes ? (
        <Text style={styles.notes}>{t('job.notes', { notes: stop.notes })}</Text>
      ) : null}
      <View style={styles.actions}>
        <IconButton
          icon="navigation-variant"
          label={t('job.navigate')}
          caption
          tone="primary"
          testID="job-navigate"
          onPress={navigate}
        />
      </View>
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    address: { fontSize: text.title, fontWeight: '800', color: c.text, letterSpacing: -0.2 },
    contact: { fontSize: text.body, color: c.muted },
    notes: {
      fontSize: text.body,
      color: c.text,
      backgroundColor: c.raised,
      borderRadius: radius.sm,
      padding: space.sm,
    },
    actions: { flexDirection: 'row', gap: space.lg, marginTop: space.xs },
    kind: {
      fontSize: text.caption,
      fontWeight: '800',
      color: c.primary,
      textTransform: 'uppercase',
      letterSpacing: 0.8,
    },
  }),
);
