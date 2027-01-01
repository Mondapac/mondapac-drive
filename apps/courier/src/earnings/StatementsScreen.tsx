import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Share, StyleSheet, Text, View } from 'react-native';
import { formatMoney } from '../domain/format';
import { t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { makeStyles, space, text } from '../ui/theme';
import { PayParts } from './PayParts';
import { STATEMENT_PERIODS, type CourierStatement, type StatementPeriod } from './schemas';

export const statementQueryKey = (period: StatementPeriod) => ['statement', period] as const;

/**
 * This week's or this tax year's statement (handoff 97): pay, tips, adjustments, gross, tax,
 * cash-out fees and what was paid out, for an ABN contractor's tax return. An employee sees
 * deliveries and tips only (wages come through payroll). Shares the CSV through the phone.
 */
export function StatementsScreen({
  onBack,
  onDelivery,
}: {
  readonly onBack: () => void;
  readonly onDelivery: (deliveryId: string) => void;
}) {
  const { api } = useServices();
  const settings = useSettings();
  const [period, setPeriod] = useState<StatementPeriod>('week');
  const statement = useQuery({
    queryKey: statementQueryKey(period),
    queryFn: () => api.statement(period),
  });
  const share = useMutation({
    mutationFn: async () => {
      const csv = await api.statementCsv(period);
      await Share.share({ title: t(`statements.${period}`), message: csv });
    },
  });
  const locale = settings?.locale;
  const styles = useStyles();
  return (
    <Screen
      title={t('statements.title')}
      testID="statements-screen"
      footer={
        <View style={styles.row}>
          <Button
            label={t('statements.share')}
            variant="secondary"
            size="small"
            grow
            busy={share.isPending}
            disabled={!statement.data}
            testID="statements-share"
            onPress={() => share.mutate()}
          />
          <Button
            label={t('common.back')}
            variant="secondary"
            size="small"
            grow
            testID="statements-back"
            onPress={onBack}
          />
        </View>
      }
    >
      <View style={styles.row}>
        {STATEMENT_PERIODS.map((one) => (
          <Button
            key={one}
            label={t(`statements.${one}`)}
            variant={one === period ? 'primary' : 'secondary'}
            size="small"
            grow
            testID={`statements-${one}`}
            onPress={() => setPeriod(one)}
          />
        ))}
      </View>
      {(statement.error ?? share.error) && (
        <Notice tone="danger" text={errorMessage(statement.error ?? share.error)} />
      )}
      {statement.data && locale ? (
        <StatementBody statement={statement.data} locale={locale} onDelivery={onDelivery} />
      ) : (
        !statement.isError && <Notice text={t('common.loading')} />
      )}
    </Screen>
  );
}

function StatementBody({
  statement,
  locale,
  onDelivery,
}: {
  readonly statement: CourierStatement;
  readonly locale: string;
  readonly onDelivery: (deliveryId: string) => void;
}) {
  const styles = useStyles();
  const { totals } = statement;
  const contractor = statement.view === 'contractor';
  return (
    <>
      <Text style={styles.note}>
        {t('statements.range', {
          from: statement.period.firstDay,
          to: statement.period.lastDay,
          count: statement.deliveries,
        })}
      </Text>
      {!contractor && <Notice text={t('statements.employee')} />}
      {statement.truncated && <Notice tone="warning" text={t('statements.truncated')} />}
      <Card>
        <PayParts
          locale={locale}
          testID="statement-totals"
          parts={[
            { key: 'statements.deliveryPay', amount: totals.deliveryPay, always: true },
            { key: 'pay.tip', amount: totals.tips, always: true },
            { key: 'statements.adjustments', amount: totals.adjustments },
            { key: 'statements.reversed', amount: totals.reversed },
            { key: 'statements.gross', amount: totals.gross, always: true },
            { key: 'pay.tax', amount: totals.tax, always: contractor },
            { key: 'statements.fees', amount: totals.fees },
            { key: 'statements.paidOut', amount: totals.paidOut, always: contractor },
          ]}
        />
      </Card>
      {statement.deliveryLines.length > 0 && (
        <>
          <Text accessibilityRole="header" style={styles.heading}>
            {t('statements.deliveries')}
          </Text>
          <Card>
            {statement.deliveryLines.map((line) => (
              <Button
                key={line.deliveryId}
                label={t('statements.deliveryLine', {
                  when: line.deliveredAt.slice(0, 10),
                  amount: formatMoney(line.total, locale),
                })}
                variant="secondary"
                size="small"
                onPress={() => onDelivery(line.deliveryId)}
              />
            ))}
          </Card>
        </>
      )}
      {statement.months.length > 0 && (
        <>
          <Text accessibilityRole="header" style={styles.heading}>
            {t('statements.months')}
          </Text>
          <Card>
            {statement.months.map((month) => (
              <View key={month.month} style={styles.month}>
                <Text style={styles.label}>{month.month}</Text>
                <Text style={styles.amount}>{formatMoney(month.gross, locale)}</Text>
              </View>
            ))}
          </Card>
        </>
      )}
    </>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    row: { flexDirection: 'row', gap: space.sm },
    heading: { fontSize: text.label, fontWeight: '800', color: c.text },
    note: { fontSize: text.small, color: c.muted },
    month: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: space.xs },
    label: { fontSize: text.label, color: c.text, fontWeight: '600' },
    amount: {
      fontSize: text.label,
      color: c.text,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
  }),
);
