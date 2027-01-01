import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatMoney } from '../domain/format';
import { dateIn } from '../domain/shift-plan';
import { t } from '../i18n';
import { useServices, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Chip } from '../ui/Chip';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { Screen } from '../ui/Screen';
import { makeStyles, radius, space, text } from '../ui/theme';
import { DemandSection } from './DemandSection';
import {
  conditions,
  inOrder,
  progressLabel,
  ruleSentence,
  share,
  tierName,
  type Wording,
} from './domain';
import { INCENTIVES_KEY } from './keys';
import { ProgressBar } from './ProgressBar';
import type { CourierCampaign, CourierIncentives } from './schemas';

const TABS = ['rewards', 'demand'] as const;
type Tab = (typeof TABS)[number];

interface Props {
  readonly onBack?: () => void;
  /** False while another screen covers this one: the demand map then stops asking. */
  readonly focused?: boolean;
}

/**
 * Courier incentives (handoff 98): the week's awards and tier, the campaigns with their rule in
 * plain words, and where it is busy now.
 */
export function IncentivesScreen({ onBack, focused = true }: Props) {
  const styles = useStyles();
  const { api, clock } = useServices();
  const locale = useSettings()?.locale ?? 'en';
  const [tab, setTab] = useState<Tab>('rewards');
  const query = useQuery({ queryKey: INCENTIVES_KEY, queryFn: () => api.incentives() });
  const data = query.data;
  const queryClient = useQueryClient();

  return (
    <Screen
      title={t('incentives.title')}
      testID="incentives-screen"
      footer={
        <View style={styles.footer}>
          <Button
            label={t('incentives.refresh')}
            variant="secondary"
            size="small"
            grow
            busy={query.isFetching}
            // The prefix covers the busy areas too.
            onPress={() => void queryClient.invalidateQueries({ queryKey: INCENTIVES_KEY })}
          />
          {onBack ? (
            <Button
              label={t('common.back')}
              variant="secondary"
              size="small"
              grow
              testID="incentives-back"
              onPress={onBack}
            />
          ) : null}
        </View>
      }
    >
      {query.error ? <Notice tone="danger" text={errorMessage(query.error)} /> : null}
      {!data && !query.error ? <Notice text={t('common.loading')} /> : null}
      {data && !data.offered ? (
        <View testID="incentives-not-offered">
          <Notice text={t('incentives.notOffered')} />
        </View>
      ) : null}
      {data?.offered ? (
        <>
          <View style={styles.tabs} accessibilityRole="tablist">
            {TABS.map((value) => (
              <Pressable
                key={value}
                accessibilityRole="tab"
                accessibilityLabel={t(`incentives.tabs.${value}`)}
                accessibilityState={{ selected: tab === value }}
                testID={`incentives-tab-${value}`}
                onPress={() => setTab(value)}
                style={[styles.tab, tab === value && styles.tabOn]}
              >
                <Text style={[styles.tabText, tab === value && styles.tabTextOn]}>
                  {t(`incentives.tabs.${value}`)}
                </Text>
              </Pressable>
            ))}
          </View>
          {tab === 'rewards' ? (
            <Rewards
              data={data}
              words={{
                locale,
                currency: data.currency,
                today: dateIn(clock.now(), data.timeZone),
              }}
            />
          ) : (
            <DemandSection focused={focused} timeZone={data.timeZone} />
          )}
        </>
      ) : null}
    </Screen>
  );
}

function Rewards({ data, words }: { readonly data: CourierIncentives; readonly words: Wording }) {
  const styles = useStyles();
  return (
    <>
      <Summary data={data} locale={words.locale} />
      <Text accessibilityRole="header" style={styles.section}>
        {t('incentives.campaigns')}
      </Text>
      {data.campaigns.length === 0 ? <Notice text={t('incentives.none')} /> : null}
      {inOrder(data.campaigns).map((campaign) => (
        <Campaign key={campaign.id} campaign={campaign} words={words} />
      ))}
    </>
  );
}

/** The week's awards and the tier, on the one dark panel of the screen. */
function Summary({ data, locale }: { readonly data: CourierIncentives; readonly locale: string }) {
  const styles = useStyles();
  const { tier } = data;
  return (
    <View style={styles.hero}>
      <View accessible testID="incentives-week">
        <Text style={styles.heroAmount}>{formatMoney(data.earnedThisWeek, locale)}</Text>
        <Text style={styles.heroMeta}>{t('incentives.earnedThisWeek')}</Text>
      </View>
      {tier ? (
        <View style={styles.tier} testID="incentives-tier">
          <Text accessibilityRole="header" style={styles.tierName}>
            {t('incentives.tier.level', { level: tierName(tier.code) })}
          </Text>
          <Text style={styles.heroMeta}>
            {t('incentives.tier.deliveries', {
              count: tier.deliveries,
              days: tier.windowDays,
            })}
          </Text>
          {tier.next ? (
            <>
              <ProgressBar
                onHero
                value={tier.deliveries}
                max={tier.next.minDeliveries}
                label={t('incentives.tier.progress', { level: tierName(tier.next.code) })}
                testID="incentives-tier-progress"
              />
              <Text style={styles.heroText}>
                {t('incentives.tier.toNext', {
                  count: Math.max(0, tier.next.minDeliveries - tier.deliveries),
                  level: tierName(tier.next.code),
                })}
              </Text>
            </>
          ) : (
            <Text style={styles.heroText}>{t('incentives.tier.top')}</Text>
          )}
          {tier.earlyBookingMinutes > 0 ? (
            <Text style={styles.heroText}>
              {t('incentives.tier.early', { minutes: tier.earlyBookingMinutes })}
            </Text>
          ) : null}
          <Text style={styles.heroMeta}>{t('incentives.tier.fair')}</Text>
        </View>
      ) : null}
    </View>
  );
}

function Campaign({
  campaign,
  words,
}: {
  readonly campaign: CourierCampaign;
  readonly words: Wording;
}) {
  const styles = useStyles();
  const { progress } = campaign;
  const upcoming = !campaign.liveNow && campaign.schedule.from > words.today;
  const done = progressLabel(campaign);
  return (
    <Card>
      <View style={styles.campaign} testID={`campaign-${campaign.id}`}>
        <View style={styles.head}>
          <Text style={styles.name}>{campaign.name}</Text>
          {campaign.liveNow ? <Chip tone="success" label={t('incentives.liveNow')} /> : null}
          {upcoming ? <Chip label={t('incentives.upcoming')} /> : null}
          {progress.completed ? <Chip tone="success" label={t('incentives.completed')} /> : null}
        </View>
        <Text style={styles.rule}>{ruleSentence(campaign, words)}</Text>
        {conditions(campaign, words).map((line) => (
          <Text key={line} style={styles.meta}>
            {line}
          </Text>
        ))}
        {progress.target !== null ? (
          <ProgressBar
            value={share(progress.count, progress.target) * progress.target}
            max={progress.target}
            label={done}
          />
        ) : null}
        <View style={styles.foot}>
          <Text style={styles.count}>{done}</Text>
          <Text style={styles.earned}>
            {t('incentives.earned', { amount: formatMoney(progress.earned, words.locale) })}
          </Text>
        </View>
      </View>
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    footer: { flexDirection: 'row', gap: space.sm },
    tabs: {
      flexDirection: 'row',
      gap: space.xs,
      padding: space.xs,
      borderRadius: radius.pill,
      backgroundColor: c.raised,
    },
    tab: {
      flex: 1,
      minHeight: 44,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: radius.pill,
    },
    tabOn: { backgroundColor: c.surface },
    tabText: { fontSize: text.body, fontWeight: '700', color: c.muted },
    tabTextOn: { color: c.text },
    hero: {
      gap: space.md,
      padding: space.lg,
      borderRadius: radius.xl,
      backgroundColor: c.hero,
    },
    heroAmount: {
      fontSize: text.display,
      fontWeight: '900',
      color: c.heroText,
      fontVariant: ['tabular-nums'],
    },
    heroMeta: { fontSize: text.small, color: c.heroMuted },
    heroText: { fontSize: text.body, color: c.heroText },
    tier: { gap: space.sm },
    tierName: { fontSize: text.title, fontWeight: '800', color: c.heroText },
    section: { fontSize: text.title, fontWeight: '800', color: c.text },
    campaign: { gap: space.sm },
    head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
    name: { fontSize: text.small, fontWeight: '700', color: c.muted, flexGrow: 1, flexShrink: 1 },
    rule: { fontSize: text.label, fontWeight: '800', color: c.text, lineHeight: 22 },
    meta: { fontSize: text.small, color: c.muted },
    foot: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
      gap: space.sm,
    },
    count: { fontSize: text.small, color: c.text, fontVariant: ['tabular-nums'] },
    earned: {
      fontSize: text.small,
      fontWeight: '800',
      color: c.success,
      fontVariant: ['tabular-nums'],
    },
  }),
);
