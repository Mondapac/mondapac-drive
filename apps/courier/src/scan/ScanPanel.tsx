import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../api/client';
import { t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Chip } from '../ui/Chip';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { makeStyles, radius, space, text } from '../ui/theme';
import { CodeScanner } from './CodeScanner';
import { lastKnownPoint } from './last-point';
import { ManualEntry } from './ManualEntry';
import {
  CODE_PATTERN,
  type DeliveryParcels,
  type ParcelScan,
  type ScanResult,
  type ScanStage,
} from './schemas';
import { parcelsKey, type Custody } from './use-custody';

/** A code still in front of the camera is one read; it must leave for this long to count again. */
const REREAD_MS = 3_000;

interface Props {
  readonly custody: Custody;
  /** The job screen's last failed update; a parcel refusal brings the panel up. */
  readonly error: unknown;
  /** The camera is open: the job screen closes its own (one camera at a time). */
  readonly onCameraChange: (open: boolean) => void;
}

/** The parcels of the stop the courier is on, or nothing where the Market does not scan. */
export function ScanPanel({ custody, error, onCameraChange }: Props) {
  const queryClient = useQueryClient();
  const { deliveryId, stage, query } = custody;
  const refused =
    error instanceof ApiError &&
    (error.code === 'parcel.scan-required' || error.code === 'parcel.wrong-parcel');

  // The server knows better than what the screen last loaded.
  useEffect(() => {
    if (refused) void queryClient.invalidateQueries({ queryKey: parcelsKey(deliveryId) });
  }, [refused, error, queryClient, deliveryId]);

  if (!stage) return null;
  if (!query.data) {
    return query.isError ? (
      <>
        <Notice tone="warning" text={t('scan.loadFailed')} />
        <Button
          label={t('common.retry')}
          variant="secondary"
          size="small"
          onPress={() => void query.refetch()}
        />
      </>
    ) : null;
  }
  if (query.data.policy[stage] === 'off' && !refused) return null;
  return (
    <StagePanel
      // A new stop starts clean: its own warnings, the camera closed.
      key={stage}
      deliveryId={deliveryId}
      stage={stage}
      data={query.data}
      blocked={custody.blocked}
      refused={refused}
      onRefresh={() => void query.refetch()}
      onCameraChange={onCameraChange}
    />
  );
}

function StagePanel({
  deliveryId,
  stage,
  data,
  blocked,
  refused,
  onRefresh,
  onCameraChange,
}: {
  readonly deliveryId: string;
  readonly stage: ScanStage;
  readonly data: DeliveryParcels;
  readonly blocked: boolean;
  readonly refused: boolean;
  readonly onRefresh: () => void;
  readonly onCameraChange: (open: boolean) => void;
}) {
  const styles = useStyles();
  const { api, clock } = useServices();
  const settings = useSettings();
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<'closed' | 'camera' | 'manual'>('closed');
  const [extras, setExtras] = useState<ScanResult['extra']>([]);
  const [failure, setFailure] = useState<{ error: unknown; scan: ParcelScan } | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const [busy, setBusy] = useState(false);
  const seen = useRef(new Map<string, number>());
  // Scans go one at a time, in the order they were read: the last one decides the guard.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const camera = mode === 'camera';
  useEffect(() => {
    onCameraChange(camera);
    return () => onCameraChange(false);
  }, [camera, onCameraChange]);

  const post = async (scan: ParcelScan) => {
    setBusy(true);
    setFailure(null);
    try {
      const point = await lastKnownPoint();
      const result = await api.scanParcels(deliveryId, {
        stage,
        scans: [scan],
        ...(point ? { point } : {}),
      });
      setExtras((known) => [
        ...known.filter((item) => !result.extra.some((extra) => extra.code === item.code)),
        ...result.extra,
      ]);
      if (scan.method === 'manual') setMode('closed');
      await queryClient.invalidateQueries({ queryKey: parcelsKey(deliveryId) });
    } catch (error) {
      // It may be read again straight away.
      seen.current.delete(scan.code);
      setFailure({ error, scan });
    } finally {
      setBusy(false);
    }
  };
  const send = (scan: ParcelScan) => {
    setUnreadable(!CODE_PATTERN.test(scan.code));
    if (!CODE_PATTERN.test(scan.code)) return;
    queue.current = queue.current.then(() => post(scan));
  };
  const read = (raw: string) => {
    const code = raw.trim();
    const now = clock.now();
    const last = seen.current.get(code);
    seen.current.set(code, now);
    if (last !== undefined && now - last < REREAD_MS) return;
    send({ code, method: 'camera' });
  };

  const scanned = (parcel: DeliveryParcels['parcels'][number]) =>
    stage === 'pickup' ? parcel.pickedUp : parcel.droppedOff;
  const missing = data.parcels.filter((parcel) => !scanned(parcel)).map((parcel) => parcel.code);
  const done = data.parcels.length - missing.length;
  const guard = data.guards[stage];
  const wrongParcel = guard.state === 'blocked' && guard.code === 'parcel.wrong-parcel';
  const started = done > 0 || extras.length > 0;
  // The server's wording for a failed send without an answer of its own is about the signal.
  const failureText =
    failure &&
    (failure.error instanceof ApiError && failure.error.code.startsWith('parcel.')
      ? errorMessage(failure.error)
      : t('scan.notSaved'));

  return (
    <Card label={t('scan.title')}>
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          {t('scan.title')}
        </Text>
        <Chip
          label={t('scan.count', { done, total: data.parcels.length })}
          tone={missing.length === 0 ? 'success' : 'neutral'}
        />
      </View>

      <View>
        {data.parcels.map((parcel) => {
          const ticked = scanned(parcel);
          return (
            <View
              key={parcel.seq}
              accessible
              accessibilityLabel={t('scan.rowLabel', {
                number: parcel.seq,
                code: parcel.code,
                state: t(ticked ? 'scan.stateScanned' : 'scan.stateNotScanned'),
              })}
              style={styles.row}
            >
              <View style={[styles.tick, ticked && styles.ticked]}>
                {ticked && <Text style={styles.check}>✓</Text>}
              </View>
              <View style={styles.rowText}>
                <Text style={styles.code}>{parcel.code}</Text>
                <Text style={styles.number}>{t('scan.parcel', { number: parcel.seq })}</Text>
              </View>
            </View>
          );
        })}
      </View>

      {extras.map((extra) => (
        <Notice
          key={extra.code}
          tone="danger"
          text={
            extra.otherDeliveryNumber === undefined
              ? t('scan.wrong', { code: extra.code })
              : t('scan.otherDelivery', {
                  code: extra.code,
                  number: extra.otherDeliveryNumber,
                })
          }
        />
      ))}
      {started && missing.length > 0 && (
        <Notice tone="warning" text={t('scan.missing', { codes: missing.join(', ') })} />
      )}
      {missing.length === 0 && <Notice tone="success" text={t('scan.complete')} />}
      {wrongParcel && !refused && <Notice tone="danger" text={t('scan.refusedWrong')} />}
      {blocked && !wrongParcel && <Notice tone="warning" text={t('scan.required')} />}
      {unreadable && <Notice tone="danger" text={t('scan.unreadable')} />}
      {failureText && <Notice tone="danger" text={failureText} />}
      {failure && (
        <Button
          label={t('scan.sendAgain')}
          variant="secondary"
          size="small"
          onPress={() => send(failure.scan)}
        />
      )}

      {mode === 'manual' ? (
        <ManualEntry
          busy={busy}
          onCancel={() => setMode('closed')}
          onSubmit={(code, reason) => send({ code, method: 'manual', reason })}
        />
      ) : (
        <>
          {camera && <CodeScanner onCode={read} />}
          <Button
            label={t(camera ? 'scan.close' : 'scan.open')}
            variant={camera || missing.length === 0 ? 'secondary' : 'primary'}
            testID="scan-camera"
            onPress={() => {
              seen.current.clear();
              setMode(camera ? 'closed' : 'camera');
            }}
          />
          {data.policy.allowManualEntry && (
            <Button
              label={t('scan.manual')}
              variant="link"
              size="small"
              testID="scan-manual"
              onPress={() => setMode('manual')}
            />
          )}
        </>
      )}

      {(blocked || wrongParcel || refused) && (
        <View style={styles.actions}>
          {settings && (
            <Button
              label={t('scan.callDispatch')}
              variant="secondary"
              size="small"
              grow
              onPress={() => void Linking.openURL(`tel:${settings.supportPhone}`)}
            />
          )}
          <Button
            label={t('scan.checkAgain')}
            variant="secondary"
            size="small"
            grow
            onPress={onRefresh}
          />
        </View>
      )}
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
    title: { fontSize: text.title, fontWeight: '800', color: c.text },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      paddingVertical: space.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: c.border,
    },
    tick: {
      width: 32,
      height: 32,
      borderRadius: radius.pill,
      borderWidth: 2,
      borderColor: c.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    ticked: { backgroundColor: c.primary, borderColor: c.primary },
    check: { color: c.primaryText, fontSize: 18, fontWeight: '900' },
    rowText: { flex: 1 },
    code: {
      color: c.text,
      fontSize: text.label,
      fontWeight: '700',
      letterSpacing: 1,
      fontVariant: ['tabular-nums'],
    },
    number: { color: c.muted, fontSize: text.small },
    actions: { flexDirection: 'row', gap: space.sm },
  }),
);
