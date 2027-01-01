import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { t } from '../i18n';
import { queryKeys, useOutbox, useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { ArrivalBanner } from './ArrivalBanner';
import { currentPosition, type ReadPosition } from './current-position';
import { placeError } from './errors';
import { NoteForm } from './NoteForm';
import { PlaceCard } from './PlaceCard';
import type { PlaceNoteInput, PlaceStop, StopPlace } from './schemas';

/** How often the job asks whether the geofence has recorded the arrival, while it may. */
export const ARRIVAL_POLL_MS = 10_000;

interface Props {
  readonly deliveryId: string;
  readonly stop: PlaceStop;
  /** The device's position; tests pass a fake. */
  readonly readPosition?: ReadPosition;
}

/**
 * The job screen's address memory for the current stop: the automatic-arrival banner and the
 * place card. Render it with `key={stop}`, so nothing of one stop stays for the next. It never
 * blocks the job: without signal it only says that the details could not be loaded.
 */
export function PlaceNotes({ deliveryId, stop, readPosition = currentPosition }: Props) {
  const { api, clock } = useServices();
  const settings = useSettings();
  const { entries } = useOutbox();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const queryKey = ['place', deliveryId, stop] as const;

  const place = useQuery({
    queryKey,
    queryFn: () => api.stopPlace(deliveryId, stop),
    refetchInterval: (query) => {
      const arrival = query.state.data?.autoArrival;
      return arrival?.mode === 'on' && !arrival.arrivedAt ? ARRIVAL_POLL_MS : false;
    },
  });
  const show = (data: StopPlace) => queryClient.setQueryData(queryKey, data);
  const refreshJob = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.job(deliveryId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.status });
    void queryClient.invalidateQueries({ queryKey: queryKeys.route });
  };

  // The server moved the delivery on by itself: fetch the job, so the screen's step follows.
  const arrivedAt = place.data?.autoArrival.arrivedAt ?? null;
  useEffect(() => {
    if (arrivedAt) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(deliveryId) });
    }
  }, [arrivedAt, deliveryId, queryClient]);

  const save = useMutation({
    mutationFn: (input: PlaceNoteInput) => api.addPlaceNote(deliveryId, stop, input),
    onSuccess: (data) => {
      show(data);
      setEditing(false);
    },
    onError: () => void place.refetch(),
  });
  const pin = useMutation({
    mutationFn: async () => {
      const { lat, lng } = await readPosition();
      return api.correctPlacePin(deliveryId, stop, { lat, lng });
    },
    onSuccess: show,
  });
  const undo = useMutation({
    mutationFn: () => api.undoAutoArrival(deliveryId, stop),
    onSuccess: (data) => {
      show(data);
      refreshJob();
    },
    onError: () => {
      void place.refetch();
      refreshJob();
    },
  });

  const data = place.data;
  if (!data) {
    if (place.isError) {
      return (
        <>
          <Notice text={t('places.unavailable')} />
          <Button
            label={t('common.retry')}
            variant="secondary"
            size="small"
            testID="place-retry"
            onPress={() => void place.refetch()}
          />
        </>
      );
    }
    return <Notice text={t('places.loading')} />;
  }

  // With job updates still waiting for signal the courier has moved on: no undo then.
  const undoUntil = entries.some((entry) => entry.deliveryId === deliveryId)
    ? null
    : data.autoArrival.undoUntil;

  return (
    <>
      {arrivedAt && undoUntil && (
        <ArrivalBanner
          undoUntil={undoUntil}
          clock={clock}
          busy={undo.isPending}
          onUndo={() => undo.mutate()}
        />
      )}
      {undo.error && <Notice tone="danger" text={placeError(undo.error)} />}
      {editing && data.notesEnabled ? (
        <NoteForm
          current={data}
          busy={save.isPending}
          error={save.error ? placeError(save.error) : null}
          onSubmit={(input) => save.mutate(input)}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <>
          {/* A refused save that closed the form (notes switched off) still says why. */}
          {save.error && !data.notesEnabled && (
            <Notice tone="danger" text={placeError(save.error)} />
          )}
          <PlaceCard
            key={`${deliveryId}:${stop}`}
            revealCode={async () => (await api.revealAccessCode(deliveryId, stop)).accessCode}
            data={data}
            locale={settings?.locale ?? 'en'}
            pinBusy={pin.isPending}
            pinError={pin.error ? placeError(pin.error) : null}
            pinSaved={pin.isSuccess}
            onEdit={() => {
              save.reset();
              setEditing(true);
            }}
            onPinWrong={() => pin.mutate()}
          />
        </>
      )}
    </>
  );
}
