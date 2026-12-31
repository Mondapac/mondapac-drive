'use client';

import { Banner, Button, Dialog } from '@mondapac-drive/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { AiSuggestion } from '../../ai/ai-suggestion.tsx';
import { callApi } from '../../api/client.ts';
import { messageFor } from '../../ops/errors.ts';
import { useNotice } from '../../ops/notice.tsx';
import { shortId } from '../../shared/short-id.ts';
import { etaMinutes, preselected, type RescueCandidate, type RescueOptions } from './model.ts';

type Read =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'ok'; readonly options: RescueOptions };

/**
 * Moves one late delivery to another courier (package 96): the current courier's time beside
 * the best others, the suggestion chosen already, one click to move. Open while `deliveryId`
 * is set.
 */
export function RescueDialog({
  deliveryId,
  onClose,
  nameOf,
  aiExplain,
  csrfToken,
}: {
  readonly deliveryId: string | null;
  readonly onClose: () => void;
  readonly nameOf: (courierId: string) => string;
  readonly aiExplain: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('dispatch-board.rescue');
  const root = useTranslations();
  const format = useFormatter();
  const router = useRouter();
  const notify = useNotice();
  const group = useId();
  const [read, setRead] = useState<Read>({ kind: 'loading' });
  const [chosen, setChosen] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const inFlight = useRef(false);
  // Only the newest read may land: an earlier delivery's answer is dropped.
  const latest = useRef(0);
  const translate = useRef(root);
  translate.current = root;

  const load = useCallback(async (id: string) => {
    const ticket = ++latest.current;
    setRead({ kind: 'loading' });
    setChosen(null);
    const result = await callApi<RescueOptions>(
      'GET',
      `dispatch/admin/deliveries/${id}/rescue-options`,
    );
    if (ticket !== latest.current) return;
    if (!result.ok) {
      setRead({
        kind: 'failed',
        message: messageFor(translate.current, result.failure.code, 'deliveries'),
      });
      return;
    }
    setRead({ kind: 'ok', options: result.body });
    setChosen(preselected(result.body));
  }, []);

  useEffect(() => {
    setProblem(null);
    if (deliveryId !== null) void load(deliveryId);
  }, [deliveryId, load]);

  const options =
    read.kind === 'ok' && read.options.deliveryId === deliveryId ? read.options : null;
  const candidate =
    options?.rescuable === true
      ? (options.candidates.find((item) => item.courierId === chosen) ?? null)
      : null;

  async function move(pick: RescueCandidate): Promise<void> {
    if (inFlight.current || deliveryId === null) return;
    inFlight.current = true;
    setMoving(true);
    setProblem(null);
    const result = await callApi(
      'POST',
      `dispatch/admin/deliveries/${deliveryId}/rescue`,
      { courierId: pick.courierId, vehicle: pick.vehicle },
      csrfToken,
    );
    inFlight.current = false;
    setMoving(false);
    router.refresh();
    if (!result.ok) {
      setProblem(messageFor(root, result.failure.code, 'deliveries'));
      // The list is out of date after a refusal: read it again.
      void load(deliveryId);
      return;
    }
    notify({
      tone: 'success',
      text: t('done', { number: shortId(deliveryId), name: nameOf(pick.courierId) }),
    });
    onClose();
  }

  const gain = (minutes: number) =>
    minutes > 0
      ? t('saves', { minutes })
      : minutes < 0
        ? t('slower', { minutes: -minutes })
        : t('same');

  return (
    <Dialog
      open={deliveryId !== null}
      title={t('title', { number: deliveryId === null ? '' : shortId(deliveryId) })}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
          {options?.rescuable === true && options.candidates.length > 0 ? (
            <Button
              loading={moving}
              disabled={candidate === null}
              onClick={() => {
                if (candidate !== null) void move(candidate);
              }}
            >
              {candidate === null ? t('choose') : t('move', { name: nameOf(candidate.courierId) })}
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        {read.kind === 'failed' ? (
          <div className="flex flex-col items-start gap-2">
            <Banner tone="critical">{read.message}</Banner>
            <Button
              variant="secondary"
              onClick={() => {
                if (deliveryId !== null) void load(deliveryId);
              }}
            >
              {t('retry')}
            </Button>
          </div>
        ) : options === null ? (
          <p role="status">{t('loading')}</p>
        ) : !options.rescuable ? (
          <p>{t(`reason.${options.reason ?? 'not-open'}`)}</p>
        ) : (
          <>
            <p data-testid="rescue-current">
              {options.current.courierId === null
                ? t('current-none')
                : options.current.etaSeconds === null
                  ? t('current-no-eta', { name: nameOf(options.current.courierId) })
                  : t('current', {
                      name: nameOf(options.current.courierId),
                      minutes: etaMinutes(options.current.etaSeconds),
                    })}
            </p>
            {options.candidates.length === 0 ? (
              <p>{t('none')}</p>
            ) : (
              <fieldset className="flex flex-col divide-y divide-line">
                <legend className="mb-1 font-medium text-fg">{t('candidates')}</legend>
                {options.candidates.map((item) => (
                  <label
                    key={item.courierId}
                    className="flex min-h-12 cursor-pointer items-start gap-3 py-2"
                  >
                    <input
                      type="radio"
                      name={group}
                      className="mt-1 size-5 shrink-0"
                      checked={chosen === item.courierId}
                      disabled={moving}
                      onChange={() => setChosen(item.courierId)}
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-medium text-fg">
                          {nameOf(item.courierId)}
                          {item.courierId === options.suggestedCourierId ? (
                            <span className="font-normal text-fg-muted"> ({t('suggested')})</span>
                          ) : null}
                        </span>
                        <span className="font-semibold tabular-nums text-fg">
                          {t('eta', { minutes: etaMinutes(item.etaSeconds) })}
                          {item.gainMinutes === null ? '' : `, ${gain(item.gainMinutes)}`}
                        </span>
                      </span>
                      <span className="text-sm text-fg-muted">
                        {t('detail', {
                          vehicle: root(`deliveries.vehicle.${item.vehicle}`),
                          coldBox: t(item.coldBox ? 'cold-box' : 'no-cold-box'),
                          km: format.number(item.distanceMetres / 1000, {
                            maximumFractionDigits: 1,
                          }),
                        })}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            )}
          </>
        )}
        {aiExplain && deliveryId !== null ? (
          <AiSuggestion
            key={deliveryId}
            kind="delay-explanation"
            path={`delivery/admin/deliveries/${deliveryId}/ai/delay-explanation`}
            body={{}}
            csrfToken={csrfToken}
          />
        ) : null}
      </div>
    </Dialog>
  );
}
