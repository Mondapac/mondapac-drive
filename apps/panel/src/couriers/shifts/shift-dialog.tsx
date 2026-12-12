'use client';

import { Banner, Button, CheckboxRow, Dialog, Select, TextField } from '@mondapac-drive/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { callApi } from '../../api/client.ts';
import { messageFor } from '../../ops/errors.ts';
import { useNotice } from '../../ops/notice.tsx';
import type { PlanCourier, PlannedShift, SetShiftBody } from '../types.ts';
import { fitsInDay, lengthOptions, longDayLabel } from './week.ts';

export interface ShiftTarget {
  readonly courier: PlanCourier;
  readonly name: string;
  readonly date: string;
  readonly shift: PlannedShift | null;
}

const DEFAULT_START = '08:00';
const DEFAULT_MINUTES = 480;

/**
 * One courier's shift on one day: start, length, area, vehicle, or the day off. Saving sets the
 * shift (PUT), "day off" on a planned day removes it (POST remove); the API refuses a past day,
 * a contractor or a vehicle that is not the courier's. The form posts like every panel form.
 */
export function ShiftDialog({
  target,
  areas,
  csrfToken,
  onClose,
}: {
  readonly target: ShiftTarget;
  readonly areas: readonly string[];
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations();
  const locale = useLocale();
  const router = useRouter();
  const notify = useNotice();
  const { courier, shift } = target;
  const [start, setStart] = useState(shift?.start ?? DEFAULT_START);
  const [minutes, setMinutes] = useState(String(shift?.minutes ?? DEFAULT_MINUTES));
  const [area, setArea] = useState(shift?.serviceAreaCode ?? courier.serviceAreaCode);
  const [vehicle, setVehicle] = useState(shift?.vehicleId ?? '');
  const [dayOff, setDayOff] = useState(false);
  const [wrong, setWrong] = useState<readonly string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inFlight = useRef(false);
  const formId = `shift-${courier.courierId}-${target.date}`;
  const day = longDayLabel(target.date, locale);
  const length = Number(minutes);
  const areaChoices = [...new Set([...areas, area])].sort();

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (inFlight.current) return;
    if (dayOff && shift === null) {
      onClose();
      return;
    }
    if (!dayOff) {
      const bad: string[] = [];
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !fitsInDay(start, length)) bad.push('start');
      if (area === '') bad.push('area');
      if (bad.length > 0) {
        setWrong(bad);
        return;
      }
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const body: SetShiftBody = {
      courierId: courier.courierId,
      date: target.date,
      start,
      minutes: length,
      serviceAreaCode: area,
      vehicleId: vehicle === '' ? null : vehicle,
    };
    const result =
      dayOff && shift !== null
        ? await callApi('POST', `fleet/admin/shift-plans/shifts/${shift.id}/remove`, {}, csrfToken)
        : await callApi('PUT', 'fleet/admin/shift-plans/shifts', body, csrfToken);
    inFlight.current = false;
    setPending(false);
    if (!result.ok) {
      setProblem(messageFor(t, result.failure.code, 'shift-plans'));
      return;
    }
    notify({
      tone: 'success',
      text: t(dayOff ? 'shift-plans.dialog.removed' : 'shift-plans.dialog.saved', {
        name: target.name,
        day,
      }),
    });
    onClose();
    router.refresh();
  }

  return (
    <Dialog
      open
      title={t('shift-plans.dialog.title', { name: target.name, day })}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('ops.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            {t('shift-plans.dialog.save')}
          </Button>
        </>
      }
    >
      <form
        method="post"
        id={formId}
        onSubmit={(event) => void submit(event)}
        className="flex flex-col gap-4"
        noValidate
      >
        <p>{t('shift-plans.dialog.body')}</p>
        <CheckboxRow
          label={t('shift-plans.dialog.day-off')}
          checked={dayOff}
          onChange={(event) => setDayOff(event.target.checked)}
        />
        {dayOff ? null : (
          <>
            <TextField
              type="time"
              step={900}
              label={t('shift-plans.dialog.start')}
              value={start}
              error={wrong.includes('start') ? t('shift-plans.dialog.start-invalid') : undefined}
              onChange={(event) => {
                setStart(event.target.value);
                setWrong([]);
              }}
            />
            <Select
              label={t('shift-plans.dialog.length')}
              value={minutes}
              options={lengthOptions(shift?.minutes ?? null).map((value) => ({
                value: String(value),
                label:
                  value % 60 === 0
                    ? t('shift-plans.length.whole', { hours: value / 60 })
                    : t('shift-plans.length.part', {
                        hours: Math.floor(value / 60),
                        minutes: value % 60,
                      }),
              }))}
              onChange={(event) => {
                setMinutes(event.target.value);
                setWrong([]);
              }}
            />
            <Select
              label={t('shift-plans.dialog.area')}
              value={area}
              options={areaChoices.map((code) => ({ value: code, label: code }))}
              onChange={(event) => setArea(event.target.value)}
            />
            <Select
              label={t('shift-plans.dialog.vehicle')}
              value={vehicle}
              placeholder={t('shift-plans.dialog.any-vehicle')}
              options={courier.vehicles.map((entry) => ({
                value: entry.id,
                label: `${
                  t.has(`fleet.vehicle-type.${entry.type}`)
                    ? t(`fleet.vehicle-type.${entry.type}`)
                    : entry.type
                }${entry.plate === null ? '' : ` ${entry.plate}`}`,
              }))}
              onChange={(event) => setVehicle(event.target.value)}
            />
          </>
        )}
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
      </form>
    </Dialog>
  );
}
