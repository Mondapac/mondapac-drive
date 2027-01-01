import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ShiftState } from '../api/schemas';
import { OfferCard, OfferTakeover } from '../components/OfferCard';
import { EarningsPill } from '../goals/EarningsPill';
import { IncentivesEntry } from '../incentives/IncentivesEntry';
import { usePrefs } from '../prefs/PrefsProvider';
import { retryable } from '../outbox/outbox';
import { haptics } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { IconButton } from '../ui/IconButton';
import { MapStage } from '../ui/MapStage';
import { OfflineBanner } from '../ui/OfflineBanner';
import { formatMoney, formatTime, formatTimeRange } from '../domain/format';
import { nextVisit, visitName } from '../components/VisitLabel';
import { Card } from '../ui/Card';
import { dateIn, formatShiftRange, shiftOn } from '../domain/shift-plan';
import { useMessages } from '../messages/use-messages';
import type { MapStop } from '../map/LiveMap';
import { offerArea } from '../components/OfferCard';
import { devicePush } from '../push/device-push';
import type { PushService } from '../push/push-service';
import { useOfferPush } from '../push/use-offer-push';
import { t, type TranslationKey } from '../i18n';
import { queryKeys, useOutbox, useServices, useSession, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { elevation, makeStyles, radius, space, text, useTheme } from '../ui/theme';

/** How often the app asks for a new offer while online and offer pushes are off. */
export const OFFER_POLL_MS = 5_000;
/** The fallback poll once this device gets offer pushes. */
export const OFFER_POLL_PUSH_MS = 30_000;
/** How often the home screen asks whether dispatch released or changed a route. */
export const ROUTE_POLL_MS = 30_000;

const SHIFT_LABEL: Readonly<Record<ShiftState, TranslationKey>> = {
  offline: 'home.offline',
  online: 'home.online',
  on_delivery: 'home.onDelivery',
  paused: 'home.paused',
};

const FORCED_REASON: Readonly<Record<string, TranslationKey>> = {
  'shift-ended': 'forcedOffline.reasons.shift-ended',
  'vehicle-problem': 'forcedOffline.reasons.vehicle-problem',
  'document-expired': 'forcedOffline.reasons.document-expired',
  conduct: 'forcedOffline.reasons.conduct',
};

/** A reason code in words; a code this app does not know reads as "other". */
function forcedReason(reason: string): TranslationKey {
  return FORCED_REASON[reason] ?? 'forcedOffline.reasons.other';
}

interface Props {
  readonly onOpenJob: (deliveryId: string) => void;
  readonly onOpenEarnings: () => void;
  /** The shifts screen, offered to employed couriers only. */
  readonly onOpenShifts?: () => void;
  /** Open shifts to take (package 100), offered to gig couriers. */
  readonly onOpenOpenShifts?: () => void;
  /** Bonuses, tier and busy areas (package 98). */
  readonly onOpenIncentives?: () => void;
  readonly onOpenMessages?: () => void;
  /** The released multi-drop route's screen. */
  readonly onOpenRoute?: () => void;
  readonly onNeedLocation: () => void;
  /** Brings the home screen forward when an offer push arrives or is tapped. */
  readonly onOfferPush?: () => void;
  /** The device's push notifications; tests pass a fake. */
  readonly push?: PushService;
  /** Back from the location screen with access granted: carry on going online, once. */
  readonly goOnline?: boolean;
  readonly onWentOnline?: () => void;
}

export function HomeScreen({
  onOpenJob,
  onOpenEarnings,
  onOpenShifts,
  onOpenOpenShifts,
  onOpenIncentives,
  onOpenMessages,
  onOpenRoute,
  onNeedLocation,
  onOfferPush,
  push = devicePush,
  goOnline = false,
  onWentOnline,
}: Props) {
  const { api, clock, tracking } = useServices();
  const { session } = useSession();
  const settings = useSettings();
  const queryClient = useQueryClient();
  const { entries: waiting, outbox } = useOutbox();

  const styles = useStyles();
  const palette = useTheme();
  const { prefs } = usePrefs();

  const status = useQuery({ queryKey: queryKeys.status, queryFn: () => api.status() });
  // Today's takings in the status panel; the panel simply leaves them out if the call fails.
  const earnings = useQuery({ queryKey: queryKeys.earnings, queryFn: () => api.earnings() });
  const profile = useQuery({ queryKey: queryKeys.profile, queryFn: () => api.profile() });
  const employee = profile.data?.employmentType === 'employee';
  // Today's shift is a hint only: the panel leaves it out if the plan cannot be read.
  const plan = useQuery({
    queryKey: queryKeys.shiftPlan,
    queryFn: () => api.shiftPlan(),
    enabled: employee,
  });
  // A released route is a hint on top of the single job: the card is left out if it cannot be read.
  const route = useQuery({
    queryKey: queryKeys.route,
    queryFn: () => api.route(),
    enabled: session !== null,
    refetchInterval: ROUTE_POLL_MS,
  });
  const { unread } = useMessages();
  const todaysShift = plan.data
    ? shiftOn(plan.data, dateIn(clock.now(), plan.data.timeZone))
    : null;
  const online = status.data?.shift === 'online';
  // On a delivery the courier may still get an offer (handoff 82): a second order from the same
  // pickup, or the next one near the drop-off.
  const working = online || status.data?.shift === 'on_delivery';
  const activeDeliveryId = status.data?.activeDeliveryId ?? null;

  const { registered } = useOfferPush(push, api, session !== null, () => {
    onOfferPush?.();
    void queryClient.invalidateQueries({ queryKey: queryKeys.offer });
  });

  const offer = useQuery({
    queryKey: queryKeys.offer,
    queryFn: () => api.currentOffer(),
    // While carrying a delivery too: dispatch may offer a second job from the same pickup, or
    // the next job near the drop-off (handoff 82).
    enabled: working,
    // Pushes bring offers in at once; polling stays as the fallback.
    refetchInterval: registered ? OFFER_POLL_PUSH_MS : OFFER_POLL_MS,
  });

  const shift = useMutation({
    mutationFn: async (next: 'online' | 'offline') => {
      if (next === 'online') {
        if ((await tracking.access()) !== 'granted') return null;
        const updated = await api.setShift('online');
        await tracking.start();
        return updated;
      }
      // Sharing stops on the device first, whatever the server answers.
      await tracking.stop();
      return api.setShift('offline');
    },
    onSuccess: (updated, next) => {
      if (!updated) {
        if (next === 'online') onNeedLocation();
        return;
      }
      queryClient.setQueryData(queryKeys.status, updated);
      if (next === 'offline') queryClient.setQueryData(queryKeys.offer, null);
    },
  });

  const respond = useMutation({
    mutationFn: async ({ id, accept }: { id: string; accept: boolean }) => {
      if (!accept) {
        await api.declineOffer(id);
        return null;
      }
      return (await api.acceptOffer(id)).deliveryId;
    },
    onSettled: () => {
      queryClient.setQueryData(queryKeys.offer, null);
      void queryClient.invalidateQueries({ queryKey: queryKeys.status });
    },
    onSuccess: (deliveryId) => {
      if (deliveryId) onOpenJob(deliveryId);
    },
  });

  // Once per return from the location screen, and only from offline with the status known.
  const resumed = useRef(false);
  useEffect(() => {
    if (!goOnline || resumed.current || !status.data || shift.isPending) return;
    resumed.current = true;
    onWentOnline?.();
    if (status.data.shift === 'offline' && !status.data.activeDeliveryId) shift.mutate('online');
  }, [goOnline, status.data, shift, onWentOnline]);

  const shiftState = status.data?.shift ?? 'offline';
  const routeData = route.data ?? null;
  const routeNext = routeData ? nextVisit(routeData.visits) : null;
  const inRoute = routeData?.visits.some((visit) => visit.deliveryId === activeDeliveryId) ?? false;
  const locale = settings?.locale ?? 'en';
  const forced = shiftState === 'offline' ? (status.data?.forcedOffline ?? null) : null;
  // No signal: the status cannot be read for a network reason (not a refusal).
  const connectionLost = status.isError && retryable(status.error);
  const error = shift.error ?? respond.error ?? (connectionLost ? null : status.error);
  const today = earnings.data && settings ? earnings.data : null;
  // An offer's stops are areas (suburb and postcode), shown as pins until the courier decides.
  const shown = working ? offer.data : null;
  // The other deliveries carried now (stacking), each opened on its own.
  const alsoCarrying = (status.data?.openDeliveryIds ?? []).filter((id) => id !== activeDeliveryId);
  const offerCard =
    working && offer.data && settings ? (
      <>
        {activeDeliveryId && (
          <View testID="home-offer-with-job">
            <Notice tone="info" text={t('home.offerWithJob')} />
          </View>
        )}
        <OfferCard
          offer={offer.data}
          settings={settings}
          clock={clock}
          busy={respond.isPending}
          onAccept={() => respond.mutate({ id: offer.data!.id, accept: true })}
          onDecline={() => respond.mutate({ id: offer.data!.id, accept: false })}
          onExpired={() => void queryClient.invalidateQueries({ queryKey: queryKeys.offer })}
        />
      </>
    ) : null;
  const offerStops: MapStop[] = shown
    ? [
        {
          kind: 'pickup',
          point: shown.pickup.point,
          label: t('map.pickup', { place: offerArea(shown.pickup) }),
        },
        {
          kind: 'dropoff',
          point: shown.dropoff.point,
          label: t('map.dropoff', { place: offerArea(shown.dropoff) }),
        },
      ]
    : [];

  const shiftButton = activeDeliveryId ? null : online ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('home.goOffline')}
      accessibilityState={{ busy: shift.isPending, disabled: shift.isPending }}
      disabled={shift.isPending}
      testID="home-go-offline"
      onPress={() => {
        haptics.tap(prefs.vibration);
        shift.mutate('offline');
      }}
      style={({ pressed }) => [styles.stop, pressed && styles.pressed]}
    >
      <Icon name="hand-back-left-outline" size={20} />
      <Text style={styles.stopLabel}>{t('home.stopShort')}</Text>
    </Pressable>
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('home.goOnline')}
      accessibilityState={{ busy: shift.isPending, disabled: !status.data || shift.isPending }}
      disabled={!status.data || shift.isPending}
      testID="home-go-online"
      onPress={() => {
        haptics.success(prefs.vibration);
        shift.mutate('online');
      }}
      style={({ pressed }) => [
        styles.go,
        (!status.data || shift.isPending) && styles.inactive,
        pressed && styles.pressed,
      ]}
    >
      {shift.isPending ? (
        <ActivityIndicator color={palette.primaryText} />
      ) : (
        <Text style={styles.goLabel}>{t('home.goOnlineShort')}</Text>
      )}
    </Pressable>
  );

  const topBar = (
    <View style={styles.topBar} pointerEvents="box-none">
      <View style={styles.topSide}>
        {employee && (
          <IconButton
            icon="calendar-clock"
            label={t('home.shifts')}
            floating
            testID="home-shifts"
            onPress={() => onOpenShifts?.()}
          />
        )}
        {profile.data?.employmentType === 'contractor' && onOpenOpenShifts && (
          <IconButton
            icon="calendar-plus"
            label={t('openShifts.title')}
            floating
            testID="home-open-shifts"
            onPress={onOpenOpenShifts}
          />
        )}
      </View>
      {today && settings ? (
        <EarningsPill
          today={today.today}
          deliveries={today.deliveriesToday}
          goal={prefs.dailyGoal}
          locale={settings.locale}
          onPress={onOpenEarnings}
        />
      ) : (
        <View />
      )}
      <View style={[styles.topSide, styles.topEnd]}>
        <IconButton
          icon="message-text-outline"
          label={unread > 0 ? t('home.messagesUnread') : t('home.messages')}
          floating
          badge={unread > 0}
          testID="home-messages"
          onPress={() => onOpenMessages?.()}
        />
      </View>
    </View>
  );

  return (
    <MapStage
      testID="home-screen"
      stops={offerStops}
      top={topBar}
      banner={connectionLost ? <OfflineBanner /> : undefined}
      floating={shiftButton}
      overlay={offerCard ? <OfferTakeover>{offerCard}</OfferTakeover> : undefined}
    >
      <View style={styles.statusRow} testID="home-shift-state-row">
        <View style={[styles.light, shiftState === 'offline' ? styles.lightOff : styles.lightOn]} />
        <Text
          accessibilityRole="header"
          accessibilityLiveRegion="polite"
          style={styles.shift}
          testID="home-shift-state"
        >
          {t(SHIFT_LABEL[shiftState])}
        </Text>
      </View>
      {shiftState === 'offline' ? (
        <Text style={styles.hint}>{t('home.offlineHint')}</Text>
      ) : online && !activeDeliveryId && !offer.data ? (
        <View style={styles.searching}>
          <ActivityIndicator color={palette.primary} />
          <Text style={styles.hint}>{t('home.waiting')}</Text>
        </View>
      ) : null}
      {employee && todaysShift && settings && plan.data && (
        <Text style={styles.hint} testID="home-shift-today">
          {t('home.shiftToday', {
            time: formatShiftRange(todaysShift, settings.locale),
            area: todaysShift.serviceAreaCode,
          })}
        </Text>
      )}
      {today && settings && (
        <Text style={styles.today}>
          {t('home.todaySummary', {
            amount: formatMoney(today.today, settings.locale),
            count: today.deliveriesToday,
          })}
        </Text>
      )}

      {onOpenIncentives && <IncentivesEntry onPress={onOpenIncentives} />}

      {forced && (
        <View testID="home-forced-offline">
          <Notice
            tone="warning"
            text={t('home.forcedOffline', { reason: t(forcedReason(forced.reason)) })}
          />
        </View>
      )}

      {waiting.length > 0 ? (
        <>
          <Notice
            tone="warning"
            text={`${t('outbox.waiting', { count: waiting.length })} ${t('outbox.signOutWarning')}`}
          />
          <Button
            label={t('outbox.sendNow')}
            variant="secondary"
            size="small"
            testID="outbox-send-now"
            onPress={() => void outbox.drain()}
          />
        </>
      ) : null}
      {error && <Notice tone="danger" text={errorMessage(error)} />}

      {activeDeliveryId && (!routeData || !inRoute) ? (
        <Button
          label={t('home.activeJob')}
          testID="home-active-job"
          onPress={() => onOpenJob(activeDeliveryId)}
        />
      ) : null}
      {!inRoute &&
        alsoCarrying.map((id, index) => (
          <Button
            key={id}
            label={t('home.alsoCarrying', { position: index + 2 })}
            variant="secondary"
            testID={`home-also-carrying-${index + 2}`}
            onPress={() => onOpenJob(id)}
          />
        ))}
      {routeData && (
        <Card label={t('home.routeTitle')}>
          <View testID="home-route">
            <Text accessibilityRole="header" style={styles.routeTitle}>
              {t('home.routeTitle')}
            </Text>
            <Text style={styles.routeMeta} testID="home-route-window">
              {formatTimeRange(routeData.window.start, routeData.window.end, locale)}
            </Text>
            <Text style={styles.routeMeta} testID="home-route-count">
              {t('route.deliveries', { count: routeData.deliveries })}
            </Text>
          </View>
          {routeNext ? (
            <Button
              label={t('home.routeNext', {
                visit: visitName(routeNext),
                time: formatTime(routeNext.at, locale),
              })}
              testID="home-route-next"
              onPress={() => onOpenRoute?.()}
            />
          ) : (
            <Text style={styles.routeMeta} testID="home-route-done">
              {t('home.routeAllDone')}
            </Text>
          )}
          <Button
            label={t('home.openRoute')}
            variant="secondary"
            size="small"
            testID="home-open-route"
            onPress={() => onOpenRoute?.()}
          />
        </Card>
      )}
    </MapStage>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    topSide: { width: 64, alignItems: 'flex-start' },
    topEnd: { alignItems: 'flex-end' },
    go: {
      width: 92,
      height: 92,
      borderRadius: 46,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 5,
      borderColor: c.surface,
      ...elevation(c),
    },
    goLabel: { color: c.primaryText, fontSize: 26, fontWeight: '900', letterSpacing: 1 },
    stop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      minHeight: 48,
      paddingHorizontal: space.lg,
      borderRadius: radius.pill,
      backgroundColor: c.surface,
      ...elevation(c),
    },
    stopLabel: { fontSize: text.label, fontWeight: '800', color: c.text },
    inactive: { opacity: 0.5 },
    pressed: { opacity: 0.85, transform: [{ scale: 0.97 }] },
    statusRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    light: { width: 12, height: 12, borderRadius: 6 },
    lightOn: { backgroundColor: c.success },
    lightOff: { backgroundColor: c.muted },
    shift: { fontSize: text.heading, fontWeight: '800', color: c.text, letterSpacing: -0.4 },
    searching: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    hint: { fontSize: text.body, color: c.muted, flexShrink: 1 },
    today: {
      fontSize: text.label,
      fontWeight: '700',
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    routeTitle: { fontSize: text.heading, fontWeight: '800', color: c.text },
    routeMeta: { fontSize: text.body, color: c.muted, fontVariant: ['tabular-nums'] },
  }),
);
