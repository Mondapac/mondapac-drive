import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { usePrefs } from '../prefs/PrefsProvider';
import { queryKeys, useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Chip } from '../ui/Chip';
import { errorMessage } from '../ui/errors';
import { haptics } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { makeStyles, space, text, useTheme } from '../ui/theme';
import { byDay, dayLabel, placesLeft, shiftEnd } from './domain';
import type { CourierOpenShift } from './schemas';

export const OPEN_SHIFTS_KEY = ['open-shifts'] as const;

interface Props {
  readonly onBack?: () => void;
}

/**
 * Open shifts dispatch wants covered (package 100's forecast): a gig courier takes one to plan
 * the day, and may give it back before it starts with no penalty.
 */
export function OpenShiftsScreen({ onBack }: Props) {
  const styles = useStyles();
  const { api } = useServices();
  const settings = useSettings();
  const { prefs } = usePrefs();
  const queryClient = useQueryClient();
  const profile = useQuery({ queryKey: queryKeys.profile, queryFn: () => api.profile() });
  const list = useQuery({ queryKey: OPEN_SHIFTS_KEY, queryFn: () => api.openShifts() });
  const [done, setDone] = useState<'taken' | 'released' | null>(null);

  const change = useMutation({
    mutationFn: ({ id, take }: { id: string; take: boolean }) =>
      take ? api.claimOpenShift(id) : api.releaseOpenShift(id),
    onSuccess: (_shift, { take }) => {
      haptics.success(prefs.vibration);
      setDone(take ? 'taken' : 'released');
    },
    onError: () => haptics.warning(prefs.vibration),
    // Full, closed or gone: the list shows where things stand now either way.
    onSettled: () => void queryClient.invalidateQueries({ queryKey: OPEN_SHIFTS_KEY }),
  });

  const locale = settings?.locale ?? 'en';
  const employee = profile.data?.employmentType === 'employee';
  const days = list.data ? byDay(list.data.shifts) : [];

  return (
    <Screen
      title={t('openShifts.title')}
      testID="open-shifts-screen"
      footer={
        <View style={styles.row}>
          <Button
            label={t('openShifts.refresh')}
            variant="secondary"
            size="small"
            grow
            busy={list.isFetching}
            onPress={() => void list.refetch()}
          />
          {onBack ? (
            <Button
              label={t('common.back')}
              variant="secondary"
              size="small"
              grow
              testID="open-shifts-back"
              onPress={onBack}
            />
          ) : null}
        </View>
      }
    >
      <Text style={styles.intro}>{t('openShifts.intro')}</Text>
      {employee && <Notice tone="info" text={t('openShifts.employee')} />}
      {done && (
        <View testID={`open-shifts-${done}`}>
          <Notice tone="success" text={t(`openShifts.${done}`)} />
        </View>
      )}
      {change.error ? <Notice tone="danger" text={errorMessage(change.error)} /> : null}
      {list.error ? <Notice tone="danger" text={errorMessage(list.error)} /> : null}
      {list.data && !list.data.offered ? <Notice text={t('openShifts.notOffered')} /> : null}
      {list.data?.offered && days.length === 0 ? <Notice text={t('openShifts.none')} /> : null}
      {!list.data && !list.error ? <Notice text={t('common.loading')} /> : null}

      {days.map((day) => (
        <View key={day.date} style={styles.day}>
          <Text accessibilityRole="header" style={styles.dayTitle}>
            {dayLabel(day.date, locale)}
          </Text>
          {day.shifts.map((shift) => (
            <ShiftCard
              key={shift.id}
              shift={shift}
              busy={change.isPending && change.variables?.id === shift.id}
              disabled={change.isPending || employee}
              onTake={() => {
                setDone(null);
                change.mutate({ id: shift.id, take: true });
              }}
              onGiveBack={() => {
                setDone(null);
                change.mutate({ id: shift.id, take: false });
              }}
            />
          ))}
        </View>
      ))}
    </Screen>
  );
}

function ShiftCard({
  shift,
  busy,
  disabled,
  onTake,
  onGiveBack,
}: {
  readonly shift: CourierOpenShift;
  readonly busy: boolean;
  readonly disabled: boolean;
  readonly onTake: () => void;
  readonly onGiveBack: () => void;
}) {
  const styles = useStyles();
  const palette = useTheme();
  const { end, nextDay } = shiftEnd(shift.start, shift.minutes);
  const left = placesLeft(shift);
  const hours = Math.round((shift.minutes / 60) * 10) / 10;
  return (
    <Card raised>
      <View style={styles.head} testID={`open-shift-${shift.id}`}>
        <Icon name="clock-outline" size={22} color={palette.primary} />
        <Text style={styles.time}>
          {t(nextDay ? 'openShifts.timeNextDay' : 'openShifts.time', { start: shift.start, end })}
        </Text>
      </View>
      <View style={styles.chips}>
        <Chip label={t('openShifts.hours', { hours })} />
        <Chip label={t('openShifts.area', { area: shift.serviceAreaCode })} />
        {shift.mine ? (
          <Chip tone="success" label={t('openShifts.mine')} />
        ) : left === 0 ? (
          <Chip tone="warning" label={t('openShifts.full')} />
        ) : (
          <Chip label={t('openShifts.left', { count: left, wanted: shift.wanted })} />
        )}
      </View>
      {shift.mine ? (
        <Button
          label={t('openShifts.giveBack')}
          variant="secondary"
          size="small"
          busy={busy}
          disabled={disabled}
          testID={`open-shift-${shift.id}-give-back`}
          onPress={onGiveBack}
        />
      ) : left > 0 ? (
        <Button
          label={t('openShifts.take')}
          size="small"
          busy={busy}
          disabled={disabled}
          testID={`open-shift-${shift.id}-take`}
          onPress={onTake}
        />
      ) : null}
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: space.sm },
    intro: { fontSize: text.body, color: c.muted },
    day: { gap: space.sm },
    dayTitle: { fontSize: text.label, fontWeight: '800', color: c.text, marginTop: space.sm },
    head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    time: {
      fontSize: text.title,
      fontWeight: '800',
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  }),
);
