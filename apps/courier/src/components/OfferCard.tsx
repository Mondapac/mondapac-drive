import { useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { usePrefs } from '../prefs/PrefsProvider';
import { CountdownRing } from '../ui/CountdownRing';
import { haptics } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import type { CourierSettings, Offer, OfferStop } from '../api/schemas';
import { secondsLeft } from '../domain/countdown';
import { formatDistance, formatMoney } from '../domain/format';
import { t } from '../i18n';
import type { Clock } from '../platform/clock/clock';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { Notice } from '../ui/Notice';
import { SlideToConfirm } from '../ui/SlideToConfirm';
import { elevation, makeStyles, radius, space, text, useTheme } from '../ui/theme';
import { OfferPayBreakdown } from '../earnings/OfferPayBreakdown';

interface Props {
  readonly offer: Offer;
  readonly settings: CourierSettings;
  readonly clock: Clock;
  readonly busy: boolean;
  readonly onAccept: () => void;
  readonly onDecline: () => void;
  /** Called once when the countdown reaches zero. */
  readonly onExpired: () => void;
}

/** The suburb and postcode of a stop, or the postcode alone when delivery has no suburb. */
export function offerArea(stop: OfferStop): string {
  return stop.suburb
    ? t('offer.area', { suburb: stop.suburb, postcode: stop.postcode })
    : stop.postcode;
}

export function OfferCard({ offer, settings, clock, busy, onAccept, onDecline, onExpired }: Props) {
  const styles = useStyles();
  const palette = useTheme();
  const { prefs } = usePrefs();
  const [left, setLeft] = useState(() => secondsLeft(offer.expiresAt, clock.now()));
  // The countdown ring is measured against the time the offer had when it first showed.
  const [total] = useState(() => Math.max(left, 1));

  useEffect(() => {
    setLeft(secondsLeft(offer.expiresAt, clock.now()));
    const timer = setInterval(() => setLeft(secondsLeft(offer.expiresAt, clock.now())), 1000);
    return () => clearInterval(timer);
  }, [offer.expiresAt, clock]);

  // Each new offer buzzes once, the way a driver app gets attention in a phone mount.
  const vibration = prefs.vibration;
  useEffect(() => {
    haptics.offer(vibration);
    return () => haptics.stop();
  }, [offer.id, vibration]);

  const expired = left === 0;
  const latestOnExpired = useRef(onExpired);
  latestOnExpired.current = onExpired;
  useEffect(() => {
    // Once per offer, when it runs out.
    if (expired) latestOnExpired.current();
  }, [expired, offer.id]);

  const urgent = left <= 5;
  return (
    <View style={styles.card} accessibilityLabel={t('offer.title')} testID="offer-card">
      <View style={styles.head}>
        <View style={styles.headText}>
          <Text style={styles.eyebrow}>{t('offer.incoming')}</Text>
          <Text accessibilityRole="header" style={styles.title}>
            {t('offer.title')}
          </Text>
        </View>
        {!expired && (
          <CountdownRing
            progress={Math.min(left / total, 1)}
            size={64}
            color={urgent ? palette.warning : palette.primary}
            testID="offer-countdown"
          >
            <Text style={styles.ringSeconds}>{t('offer.secondsShort', { seconds: left })}</Text>
          </CountdownRing>
        )}
      </View>
      {!expired && (
        <Text accessibilityLiveRegion="polite" style={styles.countdown}>
          {t('offer.expiresIn', { seconds: left })}
        </Text>
      )}

      {/* An estimate (no waiting time); null is "unavailable", never a zero. */}
      {offer.earnings ? (
        <View>
          <Text style={styles.payLabel}>{t('offer.payLabel')}</Text>
          <Text style={styles.pay}>{formatMoney(offer.earnings, settings.locale)}</Text>
          <OfferPayBreakdown offer={offer} locale={settings.locale} />
        </View>
      ) : (
        <Text style={styles.hint}>{t('offer.payUnavailable')}</Text>
      )}

      <View style={styles.chips}>
        <Chip
          label={t('offer.distance', {
            distance: formatDistance(offer.distanceMetres, settings.distanceUnit, settings.locale),
          })}
        />
        {offer.temperature !== 'ambient' && (
          <Chip
            tone="cold"
            label={t('offer.coldChain', { temperature: t(`temperature.${offer.temperature}`) })}
          />
        )}
      </View>

      <View style={styles.route}>
        <StopLine kind="pickup" heading={t('offer.pickup')} place={offerArea(offer.pickup)} />
        <View style={styles.connector} />
        <StopLine kind="dropoff" heading={t('offer.dropoff')} place={offerArea(offer.dropoff)} />
      </View>
      <Text style={styles.hint}>{t('offer.addressAfterAccept')}</Text>

      {expired ? (
        <Notice tone="warning" text={t('offer.expired')} />
      ) : (
        <View style={styles.actions}>
          <SlideToConfirm
            label={t('offer.accept')}
            onConfirm={() => {
              haptics.success(vibration);
              onAccept();
            }}
            busy={busy}
            testID="offer-accept"
          />
          <Button
            label={t('offer.decline')}
            variant="secondary"
            size="small"
            onPress={onDecline}
            disabled={busy}
            testID="offer-decline"
          />
        </View>
      )}
    </View>
  );
}

/**
 * The incoming offer over the whole screen (Uber's request card): the map shows through a dimmed
 * layer, the card sits at the bottom within thumb reach.
 */
export function OfferTakeover({ children }: { readonly children: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.takeover} testID="offer-takeover">
      <View style={styles.scrim} />
      {children}
    </View>
  );
}

function StopLine({
  kind,
  heading,
  place,
}: {
  readonly kind: 'pickup' | 'dropoff';
  readonly heading: string;
  readonly place: string;
}) {
  const styles = useStyles();
  const palette = useTheme();
  return (
    <View style={styles.stop}>
      <View style={[styles.pin, kind === 'pickup' ? styles.pickupPin : styles.dropoffPin]}>
        <Icon
          name={kind === 'pickup' ? 'storefront-outline' : 'home-map-marker'}
          size={16}
          color={kind === 'pickup' ? palette.text : palette.primaryText}
        />
      </View>
      <View style={styles.stopText}>
        <Text style={styles.stopHeading}>{heading}</Text>
        <Text style={styles.place}>{place}</Text>
      </View>
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    takeover: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      justifyContent: 'flex-end',
    },
    scrim: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      backgroundColor: '#000000',
      opacity: 0.45,
    },
    card: {
      backgroundColor: c.surface,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      padding: space.lg,
      paddingBottom: space.xl,
      gap: space.md,
      ...elevation(c, 2),
    },
    head: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: space.sm,
    },
    headText: { flex: 1, gap: 2 },
    eyebrow: {
      fontSize: text.caption,
      fontWeight: '800',
      color: c.primary,
      textTransform: 'uppercase',
      letterSpacing: 0.8,
    },
    title: { fontSize: text.title, fontWeight: '800', color: c.text },
    ringSeconds: {
      fontSize: text.title,
      fontWeight: '800',
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    countdown: {
      fontSize: text.small,
      fontWeight: '700',
      color: c.muted,
      fontVariant: ['tabular-nums'],
    },
    payLabel: { color: c.muted, fontSize: text.small, fontWeight: '600' },
    pay: {
      color: c.text,
      fontSize: text.display,
      fontWeight: '800',
      letterSpacing: -1,
      fontVariant: ['tabular-nums'],
    },
    hint: { color: c.muted, fontSize: text.small },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    route: { gap: 2 },
    stop: { flexDirection: 'row', gap: space.md, alignItems: 'flex-start' },
    pin: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
    pickupPin: { borderRadius: radius.sm, backgroundColor: c.raised },
    dropoffPin: { borderRadius: 14, backgroundColor: c.primary },
    connector: { width: 2, height: 14, marginStart: 13, backgroundColor: c.border },
    stopText: { flex: 1, justifyContent: 'center' },
    stopHeading: { color: c.muted, fontSize: text.caption, fontWeight: '700' },
    place: { color: c.text, fontSize: text.label, fontWeight: '700' },
    actions: { gap: space.sm, marginTop: space.xs },
  }),
);
