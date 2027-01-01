import { StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { Card } from '../ui/Card';
import { Icon } from '../ui/Icon';
import { makeStyles, space, text, useTheme } from '../ui/theme';
import type { RecipientWishes } from './schemas';

const CHOICE = {
  leave_at_door: { icon: 'door-closed', key: 'feedback.recipient.leaveAtDoor' },
  hand_to_me: { icon: 'handshake-outline', key: 'feedback.recipient.handToMe' },
} as const;

/**
 * What the recipient asked for. The hand-over choice leads, large, so it reads at a glance at
 * the door; the recipient's own words follow as plain text.
 */
export function RecipientCard({ wishes }: { readonly wishes: RecipientWishes }) {
  const styles = useStyles();
  const palette = useTheme();
  const choice = wishes.dropPreference ? CHOICE[wishes.dropPreference] : null;
  const details = [
    ['safePlace', wishes.safePlace],
    ['instructions', wishes.instructions],
  ] as const;
  if (!choice && !details.some(([, value]) => value)) return null;

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>
        {t('feedback.recipient.title')}
      </Text>
      {choice && (
        <View style={styles.choice}>
          <Icon name={choice.icon} size={30} color={palette.primary} />
          <Text style={styles.choiceText}>{t(choice.key)}</Text>
        </View>
      )}
      {details.map(([field, value]) =>
        value ? (
          <View key={field}>
            <Text style={styles.label}>{t(`feedback.recipient.${field}`)}</Text>
            <Text style={styles.body}>{value}</Text>
          </View>
        ) : null,
      )}
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    title: { color: c.text, fontSize: text.label, fontWeight: '800' },
    choice: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    choiceText: { flex: 1, color: c.text, fontSize: text.title, fontWeight: '800' },
    label: { color: c.muted, fontSize: text.small, fontWeight: '600' },
    body: { color: c.text, fontSize: text.body, lineHeight: 21 },
  }),
);
