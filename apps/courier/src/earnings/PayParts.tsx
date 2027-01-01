import { StyleSheet, Text, View } from 'react-native';
import type { Money } from '../api/schemas';
import { formatMoney, isZero } from '../domain/format';
import { t, type TranslationKey } from '../i18n';
import { makeStyles, space, text } from '../ui/theme';

/** One line of pay: its label key and amount. A zero line is left out unless `always`. */
export interface PayPart {
  readonly key: TranslationKey;
  readonly amount: Money;
  readonly always?: boolean;
}

/** Pay part by part (base, distance, waiting, boost, tip...), as on an offer or a delivery. */
export function PayParts({
  parts,
  locale,
  testID,
}: {
  readonly parts: readonly PayPart[];
  readonly locale: string;
  readonly testID?: string;
}) {
  const styles = useStyles();
  return (
    <View style={styles.list} testID={testID}>
      {parts
        .filter((part) => part.always === true || !isZero(part.amount))
        .map((part) => {
          const label = t(part.key);
          const amount = formatMoney(part.amount, locale);
          return (
            <View
              key={part.key}
              style={styles.row}
              accessible
              accessibilityLabel={`${label}, ${amount}`}
            >
              <Text style={styles.label}>{label}</Text>
              <Text style={styles.amount}>{amount}</Text>
            </View>
          );
        })}
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    list: { gap: 2 },
    row: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm },
    label: { fontSize: text.small, color: c.muted, fontWeight: '600' },
    amount: {
      fontSize: text.small,
      color: c.text,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
  }),
);
