import { useQuery } from '@tanstack/react-query';
import Constants from 'expo-constants';
import { useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fractionDigitsOf } from '../goals/goal';
import { formatMoney } from '../domain/format';
import { t, type TranslationKey } from '../i18n';
import { privacyPolicyUrl } from '../platform/legal';
import { NAV_APPS, THEME_CHOICES, parseGoal, type Prefs } from '../prefs/prefs';
import { usePrefs } from '../prefs/PrefsProvider';
import { queryKeys, useServices, useSession, useSettings } from '../providers';
import { Button } from '../ui/Button';
import { Chip } from '../ui/Chip';
import { DemoRibbon } from '../ui/DemoRibbon';
import { haptics } from '../ui/haptics';
import { Icon } from '../ui/Icon';
import { ListGroup, ListRow } from '../ui/ListRow';
import { Notice } from '../ui/Notice';
import { TextField } from '../ui/TextField';
import { makeStyles, radius, space, text, useTheme } from '../ui/theme';
import { summariseDocuments } from './documents';

interface Props {
  /** The shifts screen, offered to employed couriers only. */
  readonly onOpenShifts?: () => void;
  /** Open shifts to take (package 100), offered to gig couriers. */
  readonly onOpenOpenShifts?: () => void;
  /** The help articles (package 103). */
  readonly onOpenHelp?: () => void;
}

/**
 * The account tab (Uber's and Dasher's account menu): who the courier is, their vehicles and
 * documents, the app preferences kept on this phone, help, and sign-out.
 */
export function AccountScreen({ onOpenShifts, onOpenOpenShifts, onOpenHelp }: Props) {
  const styles = useStyles();
  const palette = useTheme();
  const { api, clock } = useServices();
  const { signOut } = useSession();
  const settings = useSettings();
  const { prefs, update } = usePrefs();
  const profile = useQuery({ queryKey: queryKeys.profile, queryFn: () => api.profile() });
  const [open, setOpen] = useState<'theme' | 'navApp' | 'goal' | null>(null);
  const toggle = (section: typeof open) => {
    haptics.tap(prefs.vibration);
    setOpen((current) => (current === section ? null : section));
  };

  const data = profile.data;
  const docs = data ? summariseDocuments(data.documents, clock.now()) : null;
  const activeVehicles = data?.vehicles.filter((vehicle) => vehicle.active).length ?? 0;
  const privacy = privacyPolicyUrl();
  const version = Constants.expoConfig?.version ?? '';

  return (
    <SafeAreaView style={styles.safe} edges={['top']} testID="account-screen">
      <DemoRibbon />
      <ScrollView contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>
          {t('account.title')}
        </Text>

        <View style={styles.profile}>
          <View style={styles.avatar}>
            <Icon name="moped" size={30} color={palette.primaryText} />
          </View>
          <View style={styles.profileText}>
            {data ? (
              <>
                <Text style={styles.name}>
                  {t(
                    data.employmentType === 'employee' ? 'account.employee' : 'account.contractor',
                  )}
                </Text>
                <Text style={styles.heroMeta}>
                  {t('account.area', { area: data.serviceAreaCode })}
                </Text>
                <Chip
                  label={t(`account.status.${data.status}` as TranslationKey)}
                  tone={data.status === 'active' ? 'success' : 'warning'}
                />
              </>
            ) : (
              <Text style={styles.meta}>{t('common.loading')}</Text>
            )}
          </View>
        </View>

        <ListGroup title={t('account.work')}>
          {data?.employmentType === 'employee' && (
            <ListRow
              icon="calendar-clock"
              title={t('account.shifts')}
              testID="account-shifts"
              onPress={() => onOpenShifts?.()}
            />
          )}
          {data?.employmentType === 'contractor' && (
            <ListRow
              icon="calendar-plus"
              title={t('account.openShifts')}
              detail={t('account.openShiftsDetail')}
              testID="account-open-shifts"
              onPress={() => onOpenOpenShifts?.()}
            />
          )}
          <ListRow
            icon="car-side"
            title={t('account.vehicles')}
            detail={
              data
                ? t('account.vehiclesCount', {
                    count: data.vehicles.length,
                    active: activeVehicles,
                  })
                : undefined
            }
            testID="account-vehicles"
          />
          <ListRow
            icon="file-document-outline"
            title={t('account.documents')}
            testID="account-documents"
            detail={
              docs
                ? docs.attention > 0
                  ? t('account.documentsAttention', { count: docs.attention })
                  : docs.expiring > 0
                    ? t('account.documentsExpiring', { count: docs.expiring })
                    : t('account.documentsOk')
                : undefined
            }
            trailing={
              docs && (docs.attention > 0 || docs.expiring > 0) ? (
                <Icon
                  name="alert-circle"
                  size={20}
                  color={docs.attention > 0 ? palette.danger : palette.warning}
                />
              ) : undefined
            }
          />
        </ListGroup>

        <ListGroup title={t('account.preferences')}>
          <ListRow
            icon="target"
            title={t('goal.title')}
            detail={
              prefs.dailyGoal && settings
                ? formatMoney(prefs.dailyGoal, settings.locale)
                : t('goal.none')
            }
            testID="account-goal"
            onPress={() => toggle('goal')}
          />
          {open === 'goal' && settings && (
            <GoalEditor
              currency={settings.currency}
              locale={settings.locale}
              onSave={(goal) => {
                update({ dailyGoal: goal });
                setOpen(null);
              }}
            />
          )}
          <ListRow
            icon="theme-light-dark"
            title={t('account.theme')}
            detail={t(`account.themes.${prefs.theme}`)}
            testID="account-theme"
            onPress={() => toggle('theme')}
          />
          {open === 'theme' && (
            <Choices
              title={t('account.theme')}
              options={THEME_CHOICES.map((value) => ({
                value,
                label: t(`account.themes.${value}`),
              }))}
              value={prefs.theme}
              onPick={(theme: Prefs['theme']) => {
                update({ theme });
                setOpen(null);
              }}
            />
          )}
          <ListRow
            icon="navigation-variant-outline"
            title={t('account.navApp')}
            detail={t(`account.navApps.${prefs.navApp}`)}
            testID="account-nav-app"
            onPress={() => toggle('navApp')}
          />
          {open === 'navApp' && (
            <Choices
              title={t('account.navApp')}
              options={NAV_APPS.map((value) => ({ value, label: t(`account.navApps.${value}`) }))}
              value={prefs.navApp}
              onPick={(navApp: Prefs['navApp']) => {
                update({ navApp });
                setOpen(null);
              }}
            />
          )}
          <ListRow
            icon="vibrate"
            title={t('account.vibration')}
            testID="account-vibration"
            toggle={{ value: prefs.vibration, onChange: (vibration) => update({ vibration }) }}
          />
          <ListRow
            icon="cellphone-screenshot"
            title={t('account.keepAwake')}
            testID="account-keep-awake"
            toggle={{ value: prefs.keepAwake, onChange: (keepAwake) => update({ keepAwake }) }}
          />
        </ListGroup>

        <ListGroup title={t('account.help')}>
          <ListRow
            icon="help-circle-outline"
            title={t('assistant.title')}
            detail={t('assistant.entryDetail')}
            testID="account-help"
            onPress={() => onOpenHelp?.()}
          />
          {settings && (
            <ListRow
              icon="lifebuoy"
              title={t('account.callSupport')}
              testID="account-support"
              onPress={() => void Linking.openURL(`tel:${settings.supportPhone}`)}
            />
          )}
          {privacy && (
            <ListRow
              icon="shield-lock-outline"
              title={t('account.privacy')}
              testID="account-privacy"
              onPress={() => void Linking.openURL(privacy)}
            />
          )}
          <ListRow
            icon="logout"
            title={t('account.signOut')}
            tone="danger"
            testID="account-sign-out"
            onPress={() =>
              // Offer pushes stop while the session is still valid, then the session ends.
              void api
                .removePushDevice()
                .catch(() => undefined)
                .then(signOut)
            }
          />
        </ListGroup>
        {version ? <Text style={styles.version}>{t('account.version', { version })}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Choices<T extends string>({
  title,
  options,
  value,
  onPick,
}: {
  readonly title: string;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly value: T;
  readonly onPick: (value: T) => void;
}) {
  const styles = useStyles();
  const palette = useTheme();
  return (
    <View
      style={styles.choices}
      accessibilityRole="radiogroup"
      accessibilityLabel={t('account.pick', { title })}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked: selected }}
            testID={`choice-${option.value}`}
            onPress={() => onPick(option.value)}
            style={[styles.choice, selected && styles.choiceOn]}
          >
            <Icon
              name={selected ? 'radiobox-marked' : 'radiobox-blank'}
              size={20}
              color={selected ? palette.primary : palette.muted}
            />
            <Text style={styles.choiceText}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function GoalEditor({
  currency,
  locale,
  onSave,
}: {
  readonly currency: string;
  readonly locale: string;
  readonly onSave: (goal: Prefs['dailyGoal']) => void;
}) {
  const styles = useStyles();
  const { prefs } = usePrefs();
  const digits = fractionDigitsOf(currency, locale);
  const current =
    prefs.dailyGoal && prefs.dailyGoal.currency === currency
      ? (Number(prefs.dailyGoal.amount) / 10 ** digits).toFixed(digits)
      : '';
  const [value, setValue] = useState(current);
  const [invalid, setInvalid] = useState(false);
  return (
    <View style={styles.choices} testID="goal-editor">
      <TextField
        label={t('goal.label', { currency })}
        value={value}
        onChangeText={(next) => {
          setInvalid(false);
          setValue(next);
        }}
        keyboardType="decimal-pad"
        maxLength={10}
        testID="goal-input"
      />
      <Text style={styles.meta}>{t('goal.hint')}</Text>
      {invalid && <Notice tone="danger" text={t('goal.invalid')} />}
      <Button
        label={t('goal.save')}
        size="small"
        testID="goal-save"
        onPress={() => {
          const minor = parseGoal(value, digits);
          if (minor === undefined) {
            setInvalid(true);
            return;
          }
          onSave(minor === null ? null : { amount: String(minor), currency });
        }}
      />
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.background },
    content: { padding: space.md, gap: space.lg, paddingBottom: space.xl },
    title: { fontSize: text.heading, fontWeight: '800', color: c.text, letterSpacing: -0.4 },
    profile: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.md,
      padding: space.md,
      borderRadius: radius.lg,
      backgroundColor: c.hero,
    },
    avatar: {
      width: 60,
      height: 60,
      borderRadius: 30,
      backgroundColor: c.primary,
      alignItems: 'center',
      justifyContent: 'center',
    },
    profileText: { flex: 1, gap: space.xs },
    name: { fontSize: text.title, fontWeight: '800', color: c.heroText },
    meta: { fontSize: text.small, color: c.muted },
    heroMeta: { fontSize: text.small, color: c.heroMuted },
    choices: {
      gap: space.sm,
      padding: space.md,
      backgroundColor: c.raised,
    },
    choice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      minHeight: 44,
      paddingHorizontal: space.sm,
      borderRadius: radius.sm,
    },
    choiceOn: { backgroundColor: c.surface },
    choiceText: { fontSize: text.body, fontWeight: '600', color: c.text },
    version: { textAlign: 'center', fontSize: text.caption, color: c.muted },
  }),
);
