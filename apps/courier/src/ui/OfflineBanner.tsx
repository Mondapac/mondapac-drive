import { StyleSheet, Text, View } from 'react-native';
import { t } from '../i18n';
import { Icon } from './Icon';
import { makeStyles, space, text, useTheme } from './theme';

/** Edge to edge at the top while the server cannot be reached (Uber's "no connection" bar). */
export function OfflineBanner() {
  const styles = useStyles();
  const palette = useTheme();
  return (
    <View
      style={styles.bar}
      accessibilityRole="alert"
      accessibilityLiveRegion="assertive"
      testID="connection-lost"
    >
      <Icon name="wifi-off" size={18} color={palette.warning} />
      <Text style={styles.text}>{t('connection.lost')}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      paddingHorizontal: space.md,
      paddingVertical: space.sm,
      backgroundColor: c.warningSurface,
    },
    text: { flex: 1, color: c.warning, fontSize: text.small, fontWeight: '700' },
  }),
);
