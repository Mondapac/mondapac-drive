import { useQuery } from '@tanstack/react-query';
import { StyleSheet, Text, View } from 'react-native';
import { formatTime } from '../domain/format';
import { t } from '../i18n';
import { LiveMap, type MapArea } from '../map/LiveMap';
import { mapsAvailable } from '../map/map-support';
import { useServices, useSettings } from '../providers';
import { Card } from '../ui/Card';
import { Chip, type ChipTone } from '../ui/Chip';
import { errorMessage } from '../ui/errors';
import { Notice } from '../ui/Notice';
import { makeStyles, space, text, useTheme, type Palette } from '../ui/theme';
import { areaName, busiestFirst } from './domain';
import { DEMAND_KEY } from './keys';
import type { DemandArea } from './schemas';

type Level = DemandArea['level'];

const TONE: Readonly<Record<Level, ChipTone>> = {
  busy: 'warning',
  steady: 'success',
  quiet: 'neutral',
};

const colourOf = (level: Level, palette: Palette) =>
  level === 'busy' ? palette.warning : level === 'steady' ? palette.primary : palette.muted;

/** The market's clock, not the phone's. */
function updatedAt(instant: string, timeZone: string | undefined, locale: string): string {
  const ms = Date.parse(instant);
  if (!timeZone || Number.isNaN(ms)) return formatTime(instant, locale);
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone }).format(
    ms,
  );
}

const point = ([lng, lat]: readonly [number, number]) => ({ lat, lng });

/** Where it is busy: the map (where the build has one) and the same areas as a list. */
export function DemandSection({
  focused,
  timeZone,
}: {
  /** Asks again only while the courier is looking. */
  readonly focused: boolean;
  readonly timeZone: string | undefined;
}) {
  const styles = useStyles();
  const palette = useTheme();
  const { api } = useServices();
  const locale = useSettings()?.locale ?? 'en';
  const { data, error } = useQuery({
    queryKey: DEMAND_KEY,
    queryFn: () => api.demandMap(),
    enabled: focused,
    staleTime: 0,
    refetchInterval: (query) => (focused ? (query.state.data?.refreshSeconds ?? 60) * 1000 : false),
  });

  if (!data) {
    return error ? (
      <Notice tone="danger" text={errorMessage(error)} />
    ) : (
      <Notice text={t('common.loading')} />
    );
  }
  if (!data.offered) return <Notice text={t('incentives.notOffered')} />;

  const areas = busiestFirst(data.areas);
  const drawn: MapArea[] = areas.flatMap((area) =>
    area.boundary || area.centre
      ? [
          {
            id: area.code,
            boundary: area.boundary?.map(point) ?? [],
            centre: area.centre ? point(area.centre) : null,
            colour: colourOf(area.level, palette),
            marker: area.bonusNow
              ? t('incentives.demand.bonusIn', { area: areaName(area.code) })
              : null,
          },
        ]
      : [],
  );
  const showMap = drawn.length > 0 && mapsAvailable();

  return (
    <View style={styles.section} testID="demand-section">
      {error ? <Notice tone="danger" text={errorMessage(error)} /> : null}
      <Text style={styles.meta}>
        {t(data.source === 'forecast' ? 'incentives.demand.forecast' : 'incentives.demand.recent')}
      </Text>
      <Text style={styles.meta}>
        {t('incentives.demand.updated', {
          time: updatedAt(data.generatedAt, timeZone, locale),
        })}
      </Text>
      {showMap ? (
        <>
          <LiveMap areas={drawn} height={280} label={t('incentives.demand.mapLabel')} />
          <View style={styles.legend} testID="demand-legend">
            {(['busy', 'steady', 'quiet'] as const).map((level) => (
              <View key={level} style={styles.legendItem}>
                <View style={[styles.swatch, { backgroundColor: colourOf(level, palette) }]} />
                <Text style={styles.meta}>{t(`incentives.demand.levels.${level}`)}</Text>
              </View>
            ))}
          </View>
        </>
      ) : null}
      {areas.length === 0 ? <Notice text={t('incentives.demand.none')} /> : null}
      {areas.length > 0 ? (
        <Card>
          {areas.map((area) => {
            const name = areaName(area.code);
            const level = t(`incentives.demand.levels.${area.level}`);
            return (
              <View
                key={area.code}
                style={styles.row}
                testID={`demand-area-${area.code}`}
                accessible
                accessibilityLabel={t(
                  area.bonusNow ? 'incentives.demand.rowBonus' : 'incentives.demand.row',
                  { area: name, level },
                )}
              >
                <Text style={styles.name}>{name}</Text>
                {area.bonusNow ? (
                  <View>
                    <Chip tone="cold" label={t('incentives.demand.bonus')} />
                  </View>
                ) : null}
                <View>
                  <Chip tone={TONE[area.level]} label={level} />
                </View>
              </View>
            );
          })}
        </Card>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    section: { gap: space.sm },
    meta: { fontSize: text.small, color: c.muted },
    legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
    legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
    swatch: { width: 12, height: 12, borderRadius: 3 },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 36 },
    name: { flex: 1, fontSize: text.label, fontWeight: '700', color: c.text },
  }),
);
