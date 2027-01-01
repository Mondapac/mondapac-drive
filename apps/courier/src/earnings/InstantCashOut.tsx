import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ApiError } from '../api/client';
import type { Money } from '../api/schemas';
import { formatDateTime, formatMoney } from '../domain/format';
import { t, type TranslationKey } from '../i18n';
import { queryKeys, useServices } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { makeStyles, radius, space, text } from '../ui/theme';
import { INSTANT_REFUSALS, type InstantPayout, type InstantRefusal } from './schemas';

export const instantQueryKey = ['instant-payouts'] as const;

/** The courier-facing reason no cash-out is possible now; the general one for an unknown. */
export function refusalText(refusal: string): string {
  return INSTANT_REFUSALS.includes(refusal as InstantRefusal)
    ? t(`instant.refusals.${refusal as InstantRefusal}`)
    : t('instant.refusals.other');
}

const STATUS_KEYS: Readonly<Record<string, TranslationKey>> = {
  requested: 'instant.statuses.sending',
  transferred: 'instant.statuses.sending',
  paid: 'instant.statuses.paid',
  standard: 'instant.statuses.standard',
  failed: 'instant.statuses.failed',
  unresolved: 'instant.statuses.checking',
};

function plus(a: Money, b: Money): Money {
  return { amount: (BigInt(a.amount) + BigInt(b.amount)).toString(), currency: a.currency };
}

/** A key for one tap: a retry of the same tap sends the same key, so it is paid once. */
function tapKey(now: number): string {
  return `cash-${now.toString(36)}-${Math.floor(Math.random() * 2 ** 32).toString(36)}`;
}

/**
 * Cash out now (handoff 97): the most the courier can take now, its fee and what reaches their
 * debit card, or why not now. Hidden while the Market has it off; shadow shows nothing either.
 */
export function InstantCashOut({ locale }: { readonly locale: string }) {
  const { api, clock } = useServices();
  const queryClient = useQueryClient();
  const overview = useQuery({ queryKey: instantQueryKey, queryFn: () => api.instantOverview() });
  const pending = useRef<string | null>(null);
  const cashOut = useMutation({
    mutationFn: (amount: Money) => {
      pending.current ??= tapKey(clock.now());
      return api.requestInstant(amount, pending.current);
    },
    onSuccess: () => {
      pending.current = null;
    },
    onError: (error) => {
      // A refusal is final for this tap; a lost answer keeps the key for the retry.
      if (error instanceof ApiError && error.status !== 0) pending.current = null;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: instantQueryKey });
      void queryClient.invalidateQueries({ queryKey: queryKeys.balance });
      void queryClient.invalidateQueries({ queryKey: queryKeys.earnings });
    },
  });
  const styles = useStyles();
  const data = overview.data;
  if (!data || data.quote.state !== 'on') return null;
  const { quote, recent } = data;
  const gross = plus(quote.net, quote.fee);
  return (
    <View style={styles.card} testID="instant-cash-out">
      <Text accessibilityRole="header" style={styles.heading}>
        {t('instant.title')}
      </Text>
      {quote.refusal ? (
        <Notice text={refusalText(quote.refusal)} />
      ) : (
        <>
          <Text style={styles.amount}>{formatMoney(quote.net, locale)}</Text>
          <Text style={styles.note}>
            {t('instant.feeLine', {
              gross: formatMoney(gross, locale),
              fee: formatMoney(quote.fee, locale),
            })}
          </Text>
          <Text style={styles.note}>
            {t('instant.limits', {
              minimum: formatMoney(quote.minimum, locale),
              count: quote.remainingCount,
            })}
          </Text>
          <Button
            label={t('instant.cashOut', { amount: formatMoney(quote.net, locale) })}
            testID="instant-cash-out-button"
            busy={cashOut.isPending}
            onPress={() => cashOut.mutate(gross)}
          />
        </>
      )}
      {cashOut.isError && <Notice tone="danger" text={instantError(cashOut.error)} />}
      {cashOut.isSuccess && <Notice tone="success" text={t('instant.sent')} />}
      {recent.length > 0 && (
        <Card>
          {recent.slice(0, 3).map((payout, index) => (
            <RecentRow key={payout.id} payout={payout} locale={locale} first={index === 0} />
          ))}
        </Card>
      )}
    </View>
  );
}

function instantError(error: unknown): string {
  if (error instanceof ApiError && error.code.startsWith('payouts.instant-')) {
    const reason = error.code.slice('payouts.instant-'.length);
    if (reason === 'busy') return t('instant.busy');
    return refusalText(reason);
  }
  return errorMessage(error);
}

function RecentRow({
  payout,
  locale,
  first,
}: {
  readonly payout: InstantPayout;
  readonly locale: string;
  readonly first: boolean;
}) {
  const styles = useStyles();
  const status = t(STATUS_KEYS[payout.status] ?? 'instant.statuses.checking');
  const amount = formatMoney(payout.net, locale);
  const when = formatDateTime(payout.requestedAt, locale);
  return (
    <View
      style={[styles.row, !first && styles.divider]}
      accessible
      accessibilityLabel={`${status}, ${when}, ${amount}`}
    >
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{status}</Text>
        <Text style={styles.note}>{when}</Text>
      </View>
      <Text style={styles.rowAmount}>{amount}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    card: { backgroundColor: c.surface, borderRadius: radius.lg, padding: space.md, gap: space.sm },
    heading: { fontSize: text.label, fontWeight: '800', color: c.text },
    amount: {
      fontSize: text.title,
      fontWeight: '800',
      color: c.text,
      fontVariant: ['tabular-nums'],
    },
    note: { fontSize: text.small, color: c.muted },
    row: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      gap: space.sm,
      paddingVertical: space.sm,
    },
    divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
    rowText: { flex: 1 },
    rowLabel: { fontSize: text.label, color: c.text, fontWeight: '600' },
    rowAmount: {
      fontSize: text.label,
      color: c.text,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
  }),
);
