import { useQuery } from '@tanstack/react-query';
import { StyleSheet, Text, View } from 'react-native';
import type { CourierProfile, CourierShiftPlan } from '../api/schemas';
import { dateIn, formatPlanDate, formatShiftRange, shiftsOf } from '../domain/shift-plan';
import { t, type TranslationKey } from '../i18n';
import { queryKeys, useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { makeStyles, space, text } from '../ui/theme';

const WEEK_TITLE: readonly TranslationKey[] = ['shifts.thisWeek', 'shifts.nextWeek'];

/** What a vehicle of the courier's profile is called on a shift: its type and plate. */
function vehicleName(profile: CourierProfile | null | undefined, vehicleId: string | null) {
  const vehicle = profile?.vehicles.find((candidate) => candidate.id === vehicleId);
  if (!vehicle) return null;
  const type = t(`onboarding.vehicle.types.${vehicle.type}`);
  return vehicle.plate ? `${type} ${vehicle.plate}` : type;
}

/** The published shifts of this week and next for an employed courier; contractors set their own. */
export function ShiftsScreen({ onBack }: { readonly onBack: () => void }) {
  const { api, clock } = useServices();
  const settings = useSettings();
  const styles = useStyles();
  const profile = useQuery({ queryKey: queryKeys.profile, queryFn: () => api.profile() });
  const contractor = profile.data?.employmentType === 'contractor';
  const plan = useQuery({
    queryKey: queryKeys.shiftPlan,
    queryFn: () => api.shiftPlan(),
    enabled: profile.isSuccess && !contractor,
  });
  const locale = settings?.locale ?? 'en';
  const error = profile.error ?? plan.error;

  return (
    <Screen
      title={t('shifts.title')}
      testID="shifts-screen"
      footer={
        <View style={styles.row}>
          {!contractor && (
            <Button
              label={t('shifts.refresh')}
              variant="secondary"
              size="small"
              grow
              busy={plan.isFetching}
              onPress={() => void plan.refetch()}
            />
          )}
          <Button
            label={t('common.back')}
            variant="secondary"
            size="small"
            grow
            testID="shifts-back"
            onPress={onBack}
          />
        </View>
      }
    >
      {error && <Notice tone="danger" text={errorMessage(error)} />}
      {contractor ? (
        <Card>
          <Text accessibilityRole="header" style={styles.dayTitle}>
            {t('shifts.ownHours')}
          </Text>
          <Text style={styles.muted}>{t('shifts.ownHoursHint')}</Text>
        </Card>
      ) : plan.data ? (
        <>
          {plan.data.weeks.map((week, index) => (
            <WeekCard
              key={week.week}
              week={week}
              title={
                WEEK_TITLE[index]
                  ? t(WEEK_TITLE[index])
                  : t('shifts.weekOf', { date: formatPlanDate(week.week, locale) })
              }
              today={dateIn(clock.now(), plan.data.timeZone)}
              locale={locale}
              profile={profile.data}
            />
          ))}
          <Text style={styles.muted}>{t('shifts.timeZone', { zone: plan.data.timeZone })}</Text>
        </>
      ) : !error ? (
        <Text style={styles.muted}>{t('common.loading')}</Text>
      ) : null}
    </Screen>
  );
}

function WeekCard({
  week,
  title,
  today,
  locale,
  profile,
}: {
  readonly week: CourierShiftPlan['weeks'][number];
  readonly title: string;
  readonly today: string;
  readonly locale: string;
  readonly profile: CourierProfile | null | undefined;
}) {
  const styles = useStyles();
  const shifts = shiftsOf(week);
  return (
    <Card label={title}>
      <Text accessibilityRole="header" style={styles.weekTitle}>
        {title}
      </Text>
      {week.publishedAt === null ? (
        <>
          <Text style={styles.dayTitle}>{t('shifts.notPublished')}</Text>
          <Text style={styles.muted}>{t('shifts.notPublishedHint')}</Text>
        </>
      ) : shifts.length === 0 ? (
        <Text style={styles.muted}>{t('shifts.none')}</Text>
      ) : (
        shifts.map((shift) => {
          const vehicle = vehicleName(profile, shift.vehicleId);
          return (
            <View
              key={shift.date}
              accessible
              testID={`shift-${shift.date}`}
              style={[styles.day, shift.date === today && styles.dayToday]}
            >
              <Text style={styles.dayTitle}>{formatPlanDate(shift.date, locale)}</Text>
              <Text style={styles.time}>{formatShiftRange(shift, locale)}</Text>
              <Text style={styles.muted}>{t('shifts.area', { area: shift.serviceAreaCode })}</Text>
              {vehicle && <Text style={styles.muted}>{t('shifts.vehicle', { vehicle })}</Text>}
            </View>
          );
        })
      )}
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: space.sm },
    weekTitle: { fontSize: text.label, fontWeight: '800', color: c.text },
    day: {
      gap: 2,
      paddingVertical: space.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
    dayToday: { borderStartWidth: 3, borderStartColor: c.primary, paddingStart: space.sm },
    dayTitle: { fontSize: text.body, fontWeight: '700', color: c.text },
    time: { fontSize: text.label, fontWeight: '800', color: c.text, fontVariant: ['tabular-nums'] },
    muted: { fontSize: text.body, color: c.muted },
  }),
);
