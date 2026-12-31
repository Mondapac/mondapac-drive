import { Pressable, StyleSheet, Text, View } from 'react-native';
import { t, type TranslationKey } from '../i18n';
import { useMessages } from '../messages/use-messages';
import { usePrefs } from '../prefs/PrefsProvider';
import { haptics } from './haptics';
import { Icon, type IconName } from './Icon';
import { makeStyles, space, text, useTheme } from './theme';

/** The part of the tab navigator's props the bar reads. */
export interface TabBarProps {
  readonly state: {
    readonly index: number;
    readonly routes: readonly { readonly key: string; readonly name: string }[];
  };
  readonly emitter: {
    emit(event: { type: 'tabPress'; target: string; canPreventDefault: true }): {
      defaultPrevented: boolean;
    };
  };
  /** Moves to the tab of a route key (expo-router 58's tab bar API). */
  readonly navigateToTab: (routeKey: string) => void;
  /** The phone's safe area, which the navigator passes in. */
  readonly insets?: { readonly bottom: number };
}

const TABS: Readonly<Record<string, { icon: IconName; active: IconName; label: TranslationKey }>> =
  {
    home: { icon: 'map-marker-radius-outline', active: 'map-marker-radius', label: 'tabs.home' },
    earnings: { icon: 'wallet-outline', active: 'wallet', label: 'tabs.earnings' },
    messages: { icon: 'message-text-outline', active: 'message-text', label: 'tabs.messages' },
    account: { icon: 'account-circle-outline', active: 'account-circle', label: 'tabs.account' },
  };

/** The bottom tab bar: big targets, an icon and a word each, a dot on the inbox when unread. */
export function TabBar({ state, emitter, navigateToTab, insets }: TabBarProps) {
  const styles = useStyles();
  const palette = useTheme();
  const { prefs } = usePrefs();
  const { unread } = useMessages();
  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { paddingBottom: Math.max(insets?.bottom ?? 0, space.sm) }]}
    >
      {state.routes.map((route, index) => {
        const tab = TABS[route.name];
        if (!tab) return null;
        const focused = state.index === index;
        const badge = route.name === 'messages' && unread > 0;
        const label = badge ? t('tabs.messagesUnread') : t(tab.label);
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: focused }}
            testID={`tab-${route.name}`}
            style={styles.tab}
            onPress={() => {
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) {
                haptics.tap(prefs.vibration);
                navigateToTab(route.key);
              }
            }}
          >
            <View>
              <Icon
                name={focused ? tab.active : tab.icon}
                size={26}
                color={focused ? palette.primary : palette.muted}
              />
              {badge ? <View style={styles.badge} testID="tab-messages-badge" /> : null}
            </View>
            <Text style={[styles.label, focused && styles.labelActive]} numberOfLines={1}>
              {t(tab.label)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row',
      backgroundColor: c.surface,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
      paddingTop: space.xs,
    },
    tab: { flex: 1, alignItems: 'center', gap: 2, minHeight: 52, justifyContent: 'center' },
    label: { fontSize: text.caption, fontWeight: '700', color: c.muted },
    labelActive: { color: c.primary },
    badge: {
      position: 'absolute',
      top: -2,
      end: -4,
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: c.danger,
      borderWidth: 2,
      borderColor: c.surface,
    },
  }),
);
