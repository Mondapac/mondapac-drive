import { useQuery } from '@tanstack/react-query';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { RouteVisit } from '../api/schemas';
import { nextVisit, visitName } from '../components/VisitLabel';
import { formatTime, formatTimeRange } from '../domain/format';
import { t } from '../i18n';
import { queryKeys, useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Chip } from '../ui/Chip';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { makeStyles, radius, space, text } from '../ui/theme';

/** How often the route screen asks for the route while it is open. */
export const ROUTE_SCREEN_POLL_MS = 15_000;

interface Props {
  readonly onOpenJob: (deliveryId: string) => void;
  readonly onBack: () => void;
}

/** The released route: every pickup and drop-off in visit order; a tap opens that delivery. */
export function RouteScreen({ onOpenJob, onBack }: Props) {
  const { api } = useServices();
  const settings = useSettings();
  const styles = useStyles();
  const route = useQuery({
    queryKey: queryKeys.route,
    queryFn: () => api.route(),
    refetchInterval: ROUTE_SCREEN_POLL_MS,
  });
  const locale = settings?.locale ?? 'en';
  const data = route.data ?? null;
  const next = data ? nextVisit(data.visits) : null;

  return (
    <Screen
      title={t('route.title')}
      testID="route-screen"
      footer={
        <View style={styles.row}>
          <Button
            label={t('route.refresh')}
            variant="secondary"
            size="small"
            grow
            busy={route.isFetching}
            testID="route-refresh"
            onPress={() => void route.refetch()}
          />
          <Button
            label={t('common.back')}
            variant="secondary"
            size="small"
            grow
            testID="route-back"
            onPress={onBack}
          />
        </View>
      }
    >
      {route.error && <Notice tone="danger" text={errorMessage(route.error)} />}
      {data ? (
        <>
          <Card label={t('route.title')}>
            <Text style={styles.window} testID="route-window">
              {formatTimeRange(data.window.start, data.window.end, locale)}
            </Text>
            <Text style={styles.muted}>{t('route.deliveries', { count: data.deliveries })}</Text>
            {data.vehicle ? (
              <Text style={styles.muted}>{t('route.vehicle', { vehicle: data.vehicle })}</Text>
            ) : null}
          </Card>
          {data.visits.map((visit, index) => (
            <VisitRow
              key={`${visit.deliveryId}-${visit.kind}`}
              visit={visit}
              index={index}
              isNext={visit === next}
              locale={locale}
              onPress={() => onOpenJob(visit.deliveryId)}
            />
          ))}
        </>
      ) : route.isSuccess ? (
        <Card>
          <Text accessibilityRole="header" style={styles.visit} testID="route-empty">
            {t('route.none')}
          </Text>
          <Text style={styles.muted}>{t('route.noneHint')}</Text>
        </Card>
      ) : !route.error ? (
        <Text style={styles.muted} testID="route-loading">
          {t('common.loading')}
        </Text>
      ) : null}
    </Screen>
  );
}

function VisitRow({
  visit,
  index,
  isNext,
  locale,
  onPress,
}: {
  readonly visit: RouteVisit;
  readonly index: number;
  readonly isNext: boolean;
  readonly locale: string;
  readonly onPress: () => void;
}) {
  const styles = useStyles();
  const time = formatTime(visit.at, locale);
  const name = visitName(visit);
  const state = visit.done ? 'route.stateDone' : isNext ? 'route.stateNext' : 'route.statePending';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('route.visitLabel', { visit: name, time, state: t(state) })}
      testID={`route-visit-${index}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.rowCard,
        isNext && styles.rowNext,
        visit.done && styles.rowDone,
        pressed && styles.pressed,
      ]}
    >
      <View
        style={[styles.icon, visit.kind === 'pickup' ? styles.iconPickup : styles.iconDropoff]}
        testID={`route-visit-${index}-icon`}
      >
        {/* The glyph is decorative: the row's label already says pick up or drop off. */}
        <Text
          importantForAccessibility="no"
          style={[styles.iconText, visit.kind === 'dropoff' && styles.iconTextOn]}
        >
          {visit.kind === 'pickup' ? '↑' : '↓'}
        </Text>
      </View>
      <View style={styles.body}>
        <Text style={[styles.visit, visit.done && styles.struck]}>{name}</Text>
        <Text style={styles.muted}>{t('route.estimated', { time })}</Text>
      </View>
      {visit.done ? (
        <Chip label={t('route.done')} tone="success" />
      ) : isNext ? (
        <Chip label={t('route.next')} />
      ) : null}
    </Pressable>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: space.sm },
    window: { fontSize: text.heading, fontWeight: '800', color: c.text },
    muted: { fontSize: text.body, color: c.muted, fontVariant: ['tabular-nums'] },
    rowCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      minHeight: 64,
      padding: space.md,
      borderRadius: radius.lg,
      backgroundColor: c.surface,
    },
    rowNext: { borderWidth: 2, borderColor: c.primary },
    rowDone: { opacity: 0.6 },
    pressed: { opacity: 0.8 },
    icon: {
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 2,
      borderColor: c.primary,
    },
    iconPickup: { backgroundColor: 'transparent' },
    iconDropoff: { backgroundColor: c.primary },
    iconText: { fontSize: text.heading, fontWeight: '800', color: c.text },
    iconTextOn: { color: c.primaryText },
    body: { flex: 1, gap: 2 },
    visit: { fontSize: text.body, fontWeight: '700', color: c.text },
    struck: { textDecorationLine: 'line-through' },
  }),
);
