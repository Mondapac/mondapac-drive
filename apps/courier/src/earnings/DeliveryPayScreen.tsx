import { useQuery } from '@tanstack/react-query';
import { StyleSheet, Text, View } from 'react-native';
import { formatDateTime, formatMoney } from '../domain/format';
import { t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { makeStyles, radius, space, text } from '../ui/theme';
import { PayParts } from './PayParts';

/** What one delivery paid, part by part, after it was delivered (handoff 97). */
export function DeliveryPayScreen({
  deliveryId,
  onBack,
}: {
  readonly deliveryId: string;
  readonly onBack: () => void;
}) {
  const { api } = useServices();
  const settings = useSettings();
  const pay = useQuery({
    queryKey: ['delivery-pay', deliveryId],
    queryFn: () => api.deliveryPay(deliveryId),
  });
  const locale = settings?.locale;
  const styles = useStyles();
  return (
    <Screen
      title={t('deliveryPay.title')}
      testID="delivery-pay-screen"
      footer={
        <Button
          label={t('common.back')}
          variant="secondary"
          size="small"
          testID="delivery-pay-back"
          onPress={onBack}
        />
      }
    >
      {pay.error && <Notice tone="danger" text={errorMessage(pay.error)} />}
      {pay.data && locale ? (
        <>
          <View style={styles.hero}>
            <Text style={styles.heroLabel}>{formatDateTime(pay.data.deliveredAt, locale)}</Text>
            <Text style={styles.heroAmount}>{formatMoney(pay.data.total, locale)}</Text>
          </View>
          <Card>
            <PayParts
              locale={locale}
              testID="delivery-pay-parts"
              parts={[
                { key: 'pay.base', amount: pay.data.parts.base, always: true },
                { key: 'pay.distance', amount: pay.data.parts.distance },
                { key: 'pay.coldChain', amount: pay.data.parts.coldChain },
                { key: 'pay.waiting', amount: pay.data.parts.waiting },
                { key: 'pay.boost', amount: pay.data.parts.boost },
                { key: 'pay.tax', amount: pay.data.tax },
                { key: 'pay.tip', amount: pay.data.tip },
                { key: 'pay.reversed', amount: pay.data.reversed },
              ]}
            />
          </Card>
          {pay.data.paidWaitingMinutes > 0 && (
            <Text style={styles.note}>
              {t('deliveryPay.waited', { minutes: pay.data.paidWaitingMinutes })}
            </Text>
          )}
        </>
      ) : (
        !pay.isError && <Notice text={t('common.loading')} />
      )}
    </Screen>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    hero: { backgroundColor: c.hero, borderRadius: radius.lg, padding: space.lg, gap: space.xs },
    heroLabel: { color: c.heroMuted, fontSize: text.body, fontWeight: '600' },
    heroAmount: {
      color: c.heroText,
      fontSize: text.display,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    note: { fontSize: text.small, color: c.muted },
  }),
);
