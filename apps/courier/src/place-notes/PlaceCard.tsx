import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { formatDateTime } from '../domain/format';
import { directionsUrl, webDirectionsUrl } from '../domain/navigation';
import { t } from '../i18n';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Chip } from '../ui/Chip';
import { Notice } from '../ui/Notice';
import { makeStyles, space, text } from '../ui/theme';
import { AccessCode } from './AccessCode';
import type { GeoPoint } from '../api/schemas';
import type { StopPlace } from './schemas';

interface Props {
  readonly data: StopPlace;
  readonly locale: string;
  readonly pinBusy: boolean;
  /** Outcome of the last "pin is wrong". */
  readonly pinError: string | null;
  readonly pinSaved: boolean;
  readonly revealCode: () => Promise<string | null>;
  readonly onEdit: () => void;
  readonly onPinWrong: () => void;
}

function navigateTo(point: GeoPoint) {
  Linking.openURL(directionsUrl(point, Platform.OS)).catch(() =>
    Linking.openURL(webDirectionsUrl(point)),
  );
}

/** What is known about getting in at this stop. */
export function PlaceCard({
  data,
  locale,
  pinBusy,
  pinError,
  pinSaved,
  revealCode,
  onEdit,
  onPinWrong,
}: Props) {
  const styles = useStyles();
  const { place } = data;
  const hasCode = data.accessCodesEnabled && place?.hasAccessCode === true;
  const pin = place?.pin ?? null;
  const details = [
    ['building', place?.building],
    ['entrance', place?.entrance],
    ['parking', place?.parking],
  ] as const;
  const known = Boolean(
    hasCode || pin || place?.notes.length || details.some(([, value]) => value),
  );

  return (
    <Card>
      <Text accessibilityRole="header" style={styles.title}>
        {t(`places.title.${data.stop}`)}
      </Text>
      {data.lowConfidence && <Notice tone="warning" text={t('places.lowConfidence')} />}
      {!known && <Text style={styles.muted}>{t('places.empty')}</Text>}

      {hasCode && <AccessCode reveal={revealCode} />}

      {details.map(([field, value]) =>
        value ? (
          <View key={field}>
            <Text style={styles.muted}>{t(`places.${field}`)}</Text>
            <Text style={styles.body}>{value}</Text>
          </View>
        ) : null,
      )}

      {place && place.notes.length > 0 && (
        <View style={styles.notes}>
          <Text style={styles.muted}>{t('places.notes')}</Text>
          {place.notes.map((note) => (
            <View key={note.id} style={styles.note}>
              <Text style={styles.body}>{note.body}</Text>
              <View style={styles.meta}>
                {note.mine && <Chip label={t('places.yours')} />}
                <Text style={styles.muted}>{formatDateTime(note.createdAt, locale)}</Text>
              </View>
            </View>
          ))}
        </View>
      )}

      {pin && (
        <View style={styles.pin}>
          <Button
            label={t('places.navigatePin')}
            size="small"
            testID="place-navigate-pin"
            onPress={() => navigateTo(pin)}
          />
          <Text style={styles.muted}>{t(`places.pinSource.${pin.source}`)}</Text>
        </View>
      )}

      {pinSaved && <Notice tone="success" text={t('places.pinSaved')} />}
      {pinError && <Notice tone="danger" text={pinError} />}
      {data.notesEnabled && (
        <Button
          label={t('places.add')}
          variant="secondary"
          size="small"
          testID="place-add"
          onPress={onEdit}
        />
      )}
      <Button
        label={t('places.pinWrong')}
        variant="link"
        size="small"
        busy={pinBusy}
        testID="place-pin-wrong"
        onPress={onPinWrong}
      />
    </Card>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    title: { color: c.text, fontSize: text.label, fontWeight: '800' },
    muted: { color: c.muted, fontSize: text.small, fontWeight: '600' },
    body: { color: c.text, fontSize: text.body, lineHeight: 21 },
    notes: { gap: space.sm },
    note: {
      gap: space.xs,
      borderStartWidth: 3,
      borderStartColor: c.border,
      paddingStart: space.sm,
    },
    meta: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    pin: { gap: space.xs },
  }),
);
