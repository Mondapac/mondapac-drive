import { useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { LiveMap, type MapStop } from '../map/LiveMap';
import { mapsAvailable } from '../map/map-support';
import { DemoRibbon } from './DemoRibbon';
import { elevation, makeStyles, radius, space, text } from './theme';

interface Props {
  /** The sheet's heading: the job's step. Home leaves it out and heads the sheet itself. */
  readonly title?: string;
  readonly eyebrow?: string;
  /** Edge to edge at the top, above everything: the cold-chain strip, the no-signal banner. */
  readonly banner?: ReactNode;
  /** Floating over the top of the map: the earnings pill, the menu. */
  readonly top?: ReactNode;
  /** Floating just above the sheet: the big Go button. */
  readonly floating?: ReactNode;
  /** Pins on the map. */
  readonly stops?: readonly MapStop[];
  /** Kept at the bottom, always in reach: the screen's main action. */
  readonly footer?: ReactNode;
  /** Over everything, the whole screen: an incoming offer. */
  readonly overlay?: ReactNode;
  /** How much of the screen the sheet takes when collapsed (0 to 1). */
  readonly peek?: number;
  readonly children: ReactNode;
  readonly testID?: string;
  /** Forces the layout without a map (tests of both layouts). */
  readonly withMap?: boolean;
}

/** How much of the screen the expanded sheet takes. */
const EXPANDED = 0.86;

/**
 * The driver-app layout (Uber Driver, Dasher): the live map fills the screen, controls float on
 * it, and the details sit on a bottom sheet the courier drags up or down. A build without a map
 * (no Maps key yet, web) keeps the same layout over a drawn street pattern.
 */
export function MapStage({
  title,
  eyebrow,
  banner,
  top,
  floating,
  stops = [],
  footer,
  overlay,
  peek = 0.44,
  children,
  testID,
  withMap = mapsAvailable(),
}: Props) {
  const styles = useStyles();
  const head = title ? (
    <View style={styles.head}>
      {eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}
      <Text accessibilityRole="header" accessibilityLiveRegion="polite" style={styles.title}>
        {title}
      </Text>
    </View>
  ) : null;

  return (
    <View style={styles.safe} testID={testID}>
      {withMap ? <LiveMap fill label={t('map.label')} stops={stops} /> : <MapBackdrop />}
      <SafeAreaView style={styles.layer} edges={['top']} pointerEvents="box-none">
        <DemoRibbon />
        {banner}
        <View style={styles.mapTop} pointerEvents="box-none">
          {top}
        </View>
        <Sheet peek={peek} floating={floating}>
          {head}
          {children}
        </Sheet>
        {footer ? <View style={styles.footer}>{footer}</View> : null}
      </SafeAreaView>
      {overlay}
    </View>
  );
}

/** The draggable sheet: collapsed shows the summary, expanded the whole content. */
function Sheet({
  peek,
  floating,
  children,
}: {
  readonly peek: number;
  readonly floating?: ReactNode;
  readonly children: ReactNode;
}) {
  const styles = useStyles();
  const [room, setRoom] = useState(0);
  const [open, setOpen] = useState(false);
  const height = useRef(new Animated.Value(0)).current;
  const latest = useRef({ room, open, peek });
  latest.current = { room, open, peek };
  const start = useRef(0);

  const snapTo = (expand: boolean) => {
    const { room: space_, peek: p } = latest.current;
    setOpen(expand);
    Animated.spring(height, {
      toValue: space_ * (expand ? EXPANDED : p),
      useNativeDriver: false,
      bounciness: 4,
    }).start();
  };

  const onLayout = (event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.height;
    if (next <= 0 || next === latest.current.room) return;
    setRoom(next);
    height.setValue(next * (latest.current.open ? EXPANDED : latest.current.peek));
  };

  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dy) > 6,
      onPanResponderGrant: () => {
        const { room: r, open: o, peek: p } = latest.current;
        start.current = r * (o ? EXPANDED : p);
      },
      onPanResponderMove: (_e, g) => {
        const { room: r, peek: p } = latest.current;
        const next = Math.max(r * p * 0.6, Math.min(r * EXPANDED, start.current - g.dy));
        height.setValue(next);
      },
      onPanResponderRelease: (_e, g) => {
        if (g.dy < -40 || g.vy < -0.5) snapTo(true);
        else if (g.dy > 40 || g.vy > 0.5) snapTo(false);
        else snapTo(latest.current.open);
      },
    }),
  ).current;

  return (
    <View style={styles.sheetRoom} onLayout={onLayout} pointerEvents="box-none">
      <Animated.View style={[styles.sheetWrap, room > 0 ? { height } : styles.sheetDefault]}>
        {floating ? (
          <View style={styles.floating} pointerEvents="box-none">
            {floating}
          </View>
        ) : null}
        <View style={styles.sheet}>
          <View {...pan.panHandlers}>
            {/* A tap toggles the sheet as well as a drag does; screen readers activate it. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={open ? t('sheet.collapse') : t('sheet.expand')}
              onPress={() => snapTo(!open)}
              style={styles.handleArea}
              testID="sheet-handle"
            >
              <View style={styles.handle} />
            </Pressable>
          </View>
          <ScrollView
            contentContainerStyle={styles.sheetContent}
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>
        </View>
      </Animated.View>
    </View>
  );
}

/** Where a build has no map: a quiet street grid in the map's place, so the layout holds. */
function MapBackdrop() {
  const styles = useStyles();
  return (
    <View
      style={styles.backdrop}
      testID="map-backdrop"
      importantForAccessibility="no-hide-descendants"
    >
      {STREETS.map((street, index) => (
        <View
          key={index}
          style={[
            styles.street,
            {
              top: `${street.top}%`,
              width: street.major ? 14 : 6,
              transform: [{ rotate: `${street.angle}deg` }],
            },
          ]}
        />
      ))}
    </View>
  );
}

/** A few crossing roads; numbers chosen to look like a suburb, nothing more. */
const STREETS = [
  { top: -30, angle: 28, major: true },
  { top: -25, angle: -62, major: false },
  { top: -20, angle: 64, major: false },
  { top: -28, angle: -24, major: true },
  { top: -30, angle: 8, major: false },
  { top: -30, angle: 90, major: false },
  { top: -30, angle: -40, major: false },
] as const;

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    safe: { flex: 1, backgroundColor: c.background },
    backdrop: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      overflow: 'hidden',
      backgroundColor: c.scheme === 'dark' ? '#18211D' : '#E4ECE7',
      alignItems: 'center',
    },
    street: {
      position: 'absolute',
      height: '160%',
      backgroundColor: c.scheme === 'dark' ? '#25302B' : '#FFFFFF',
      borderRadius: 4,
    },
    layer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
    mapTop: { paddingHorizontal: space.md, paddingTop: space.sm },
    head: { gap: 2 },
    eyebrow: { color: c.muted, fontSize: text.small, fontWeight: '700' },
    title: { fontSize: text.heading, fontWeight: '800', color: c.text, letterSpacing: -0.4 },
    sheetRoom: { flex: 1, justifyContent: 'flex-end' },
    sheetWrap: { justifyContent: 'flex-end' },
    sheetDefault: { height: '44%' },
    floating: { alignItems: 'center', paddingBottom: space.lg },
    sheet: {
      flex: 1,
      backgroundColor: c.background,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      ...elevation(c, 2),
    },
    handleArea: { alignItems: 'center', paddingVertical: space.sm },
    handle: { width: 44, height: 5, borderRadius: radius.pill, backgroundColor: c.border },
    sheetContent: { paddingHorizontal: space.md, paddingBottom: space.lg, gap: space.md },
    footer: {
      paddingHorizontal: space.md,
      paddingTop: space.sm,
      paddingBottom: space.sm,
      gap: space.sm,
      backgroundColor: c.background,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.border,
    },
  }),
);
