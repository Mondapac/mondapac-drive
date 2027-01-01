import { useQuery } from '@tanstack/react-query';
import { StyleSheet, View } from 'react-native';
import { formatMoney } from '../domain/format';
import { t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { ListRow } from '../ui/ListRow';
import { makeStyles, radius } from '../ui/theme';
import { INCENTIVES_KEY } from './keys';

/** The home sheet's way to incentives: nothing at all unless they are offered here. */
export function IncentivesEntry({ onPress }: { readonly onPress: () => void }) {
  const styles = useStyles();
  const { api } = useServices();
  const settings = useSettings();
  const { data } = useQuery({ queryKey: INCENTIVES_KEY, queryFn: () => api.incentives() });
  if (!data?.offered) return null;
  const live = data.campaigns.filter((campaign) => campaign.liveNow).length;
  return (
    <View style={styles.box}>
      <ListRow
        icon="trophy-outline"
        title={t('incentives.title')}
        detail={
          live > 0
            ? t(live === 1 ? 'incentives.entry.liveOne' : 'incentives.entry.live', { count: live })
            : t('incentives.entry.week', {
                amount: formatMoney(data.earnedThisWeek, settings?.locale ?? 'en'),
              })
        }
        testID="home-incentives"
        onPress={onPress}
      />
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    box: {
      borderRadius: radius.md,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: c.border,
    },
  }),
);
